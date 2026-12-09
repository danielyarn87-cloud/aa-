"""API 자료로 경기 자료(JSON)를 자동으로 만들고, 끝난 경기 결과를 자동으로 채점한다.

경기 하나당 API-Football 호출: 팀 통계 2 + 부상자 1 + 상대 전적 1 + 직전 경기 2 = 6회
(리그마다 일정 1회 + 순위 1회 추가, 모두 캐시됨). --light 면 상대 전적과 직전 경기를 건너뛰어 3회.
"""
from __future__ import annotations

import re

import json
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from .config import Company
from .ledger import Ledger
from .sources.api_football import ApiFootball
from .sources.cache import ApiCache, BudgetExceeded
from .teams_ko import ko as ko_name
from .sources.odds_api import OddsApi

SHRINK_GAMES = 3  # 경기 수가 적을 때 리그 평균 쪽으로 당기는 강도 (가상의 리그 평균 경기 3개를 섞음)


def _f(x) -> float:
    try:
        return float(x)
    except (TypeError, ValueError):
        return 0.0


def _shrink(avg: float, n: int, league: float) -> float:
    return round((avg * n + league * SHRINK_GAMES) / (n + SHRINK_GAMES), 3)


def league_averages(standings: list) -> dict:
    hg = hp = ag = ap = 0.0
    for row in standings:
        hg += _f(row["home"]["goals"]["for"])
        hp += _f(row["home"]["played"])
        ag += _f(row["away"]["goals"]["for"])
        ap += _f(row["away"]["played"])
    home = hg / hp if hp else 1.5
    away = ag / ap if ap else 1.2
    return {"설명": "이번 시즌 리그 평균 경기당 득점 (순위표 기준)", "home_goals": round(home, 3), "away_goals": round(away, 3)}


def _row(standings: list, team_id: int) -> dict | None:
    return next((r for r in standings if r["team"]["id"] == team_id), None)


def _venue_stats(ts: dict, side: str, league_avg: dict) -> dict:
    played = int(_f(ts["fixtures"]["played"][side]))
    gf = _f(ts["goals"]["for"]["average"][side])
    ga = _f(ts["goals"]["against"]["average"][side])
    lf = league_avg["home_goals"] if side == "home" else league_avg["away_goals"]
    la = league_avg["away_goals"] if side == "home" else league_avg["home_goals"]
    return {
        "설명": f"{'홈' if side == 'home' else '원정'} 경기 경기당 득실 ({played}경기, 리그 평균 쪽으로 {SHRINK_GAMES}경기만큼 보정)",
        "xg_for": _shrink(gf, played, lf),
        "xg_against": _shrink(ga, played, la),
        "raw_goals_for": gf,
        "raw_goals_against": ga,
        "played": played,
        "record": f"{ts['fixtures']['wins'][side]}승 {ts['fixtures']['draws'][side]}무 {ts['fixtures']['loses'][side]}패",
        "form": (ts.get("form") or "")[-5:],
    }


def _venue_from_table(row: dict | None, side: str, league_avg: dict) -> dict:
    """팀 통계를 따로 부르지 않고 순위표의 홈/원정 성적으로 득실을 낸다 (호출 절약용, 경기 목록에만 쓰는 수준)."""
    v = (row or {}).get(side) or {}
    played = int(_f(v.get("played")))
    goals = v.get("goals") or {}
    gf = round(_f(goals.get("for")) / played, 3) if played else 0.0
    ga = round(_f(goals.get("against")) / played, 3) if played else 0.0
    lf = league_avg["home_goals"] if side == "home" else league_avg["away_goals"]
    la = league_avg["away_goals"] if side == "home" else league_avg["home_goals"]
    out = {
        "설명": f"{'홈' if side == 'home' else '원정'} 경기 경기당 득실 ({played}경기, 순위표 기준, 리그 평균 쪽으로 {SHRINK_GAMES}경기만큼 보정)",
        "xg_for": _shrink(gf, played, lf),
        "xg_against": _shrink(ga, played, la),
        "raw_goals_for": gf,
        "raw_goals_against": ga,
        "played": played,
    }
    if "win" in v:
        out["record"] = f"{v['win']}승 {v.get('draw', 0)}무 {v.get('lose', 0)}패"
    return out


GROUP_KO = {"East": "동부", "West": "서부", "Eastern Conference": "동부 콘퍼런스", "Western Conference": "서부 콘퍼런스",
            "East Region": "동아시아", "West Region": "서아시아", "K-League: Championship Group": "파이널A",
            "K-League: Relegation Group": "파이널B", "K-League: Regular season": "정규"}


def group_ko(g: str | None) -> str:
    """순위표 조 이름을 한국어로 ('Group H' → 'H조')."""
    g = (g or "").strip()
    if g in GROUP_KO:
        return GROUP_KO[g]
    m = re.match(r"^(?:.*:\s*)?Group\s+([A-Z0-9]+)$", g)
    return f"{m.group(1)}조" if m else g


def _injuries(items: list, team_id: int) -> tuple[list[str], list[str]]:
    out, doubt = [], []
    for it in items:
        if it["team"]["id"] != team_id:
            continue
        p = it["player"]
        text = f"{p['name']} ({p.get('reason') or '사유 미상'})"
        (doubt if (p.get("type") or "").lower().startswith("question") else out).append(text)
    return out, doubt


def _days_between(a: str, b: str) -> int | None:
    try:
        return (datetime.fromisoformat(b) - datetime.fromisoformat(a)).days
    except ValueError:
        return None


def build_match(af: ApiFootball, league_cfg: dict, fixture: dict, odds_events: list | None, aliases: dict,
                line: float, light: bool = False, tz: str = "Asia/Seoul") -> dict:
    fx, lg, teams = fixture["fixture"], fixture["league"], fixture["teams"]
    home, away = teams["home"], teams["away"]
    season = league_cfg["season"]
    standings = af.standings(league_cfg["api_football_id"], season)
    lavg = league_averages(standings)
    rh, ra = _row(standings, home["id"]), _row(standings, away["id"])
    if light:  # 목록용: 리그당 한 번 받은 순위표만 쓰고 경기별 호출은 하지 않는다
        st_h, st_a = _venue_from_table(rh, "home", lavg), _venue_from_table(ra, "away", lavg)
        h_out = h_doubt = a_out = a_doubt = []
        lineup_status = "skipped"
        lineup_note = "호출 절약 수집이라 부상자 목록을 받지 않음"
    else:
        st_h = _venue_stats(af.team_stats(league_cfg["api_football_id"], season, home["id"]), "home", lavg)
        st_a = _venue_stats(af.team_stats(league_cfg["api_football_id"], season, away["id"]), "away", lavg)
        inj = af.injuries(fx["id"])
        h_out, h_doubt = _injuries(inj, home["id"])
        a_out, a_doubt = _injuries(inj, away["id"])
        try:
            cov = (af.coverage(league_cfg["api_football_id"], season) or {}).get("injuries")
        except Exception:  # 자료 범위를 못 받아도 수집은 계속
            cov = None
        if cov is False:
            lineup_status = "unsupported"
            lineup_note = "API-Football 이 이 리그의 결장자 자료를 제공하지 않음 (결장자가 없다는 뜻이 아님), 라인업 미발표"
        elif h_out or h_doubt or a_out or a_doubt:
            lineup_status = "listed"
            lineup_note = "API-Football 부상자 목록 기준, 라인업 미발표"
        else:
            lineup_status = "none"
            lineup_note = "API-Football 부상자 목록 기준 보고된 결장자 없음, 라인업 미발표"

    kickoff = datetime.fromisoformat(fx["date"]).astimezone(ZoneInfo(tz))
    data: dict = {
        "id": f"AF-{fx['id']}",
        "sport": "soccer",
        "league": f"{league_cfg['name']} {lg.get('round', '')}".strip(),
        "league_id": league_cfg["api_football_id"],
        "league_name": league_cfg["name"],
        "kickoff": kickoff.strftime("%Y-%m-%d %H:%M KST"),
        "kickoff_iso": kickoff.isoformat(),
        "home": ko_name(home["name"]),
        "away": ko_name(away["name"]),
        "home_en": home["name"],
        "away_en": away["name"],
        "odds": {"line": line},
        "league_avg": lavg,
        "stats": {
            "basis": "venue",
            "metric": "goals",
            "설명": "API-Football 홈/원정 경기당 득실 (xG 아님)",
            "home": st_h,
            "away": st_a,
        },
        "lineup": {"home_absent": h_out, "home_doubtful": h_doubt, "away_absent": a_out, "away_doubtful": a_doubt,
                   "confirmed": False, "status": lineup_status, "설명": lineup_note},
        "collected_detail": "light" if light else "full",
        "venue": (fx.get("venue") or {}).get("name"),
        "source_ids": {"api_football_fixture": fx["id"], "home_team": home["id"], "away_team": away["id"],
                       "league": league_cfg["api_football_id"], "season": season},
    }
    if rh and ra:
        def t(r):
            a = r["all"]
            grp = f"{group_ko(r.get('group'))} " if r.get("_multi") else ""
            return f"{grp}{r['rank']}위 {r['points']}점 ({a['win']}승{a['draw']}무{a['lose']}패, 득실 {r['goalsDiff']:+d})"
        data["table"] = f"{data['home']} {t(rh)} / {data['away']} {t(ra)}"

    if not light:
        h2h = af.h2h(home["id"], away["id"])
        data["head_to_head"] = [
            f"{x['fixture']['date'][:10]} {ko_name(x['teams']['home']['name'])} {x['goals']['home']}-{x['goals']['away']} {ko_name(x['teams']['away']['name'])}"
            for x in h2h
        ] or "자료 없음"
        sched = {}
        for side, team in (("home", home), ("away", away)):
            last = af.last_fixture(team["id"])
            if last:
                sched[f"{side}_prev"] = f"{last['fixture']['date'][:10]} {last['league']['name']}"
                d = _days_between(last["fixture"]["date"], fx["date"])
                if d is not None:
                    sched[f"{side}_days_rest"] = d
        data["schedule"] = sched or "자료 없음"

    if not light and league_cfg.get("api_football_id") in CONTINENTAL:
        dom = {}
        for side, team in (("home", home), ("away", away)):
            try:
                d = af.domestic(team["id"])
            except BudgetExceeded:
                raise
            except Exception:
                d = None
            dom[data[side]] = d or "자료 없음"
        data["자국 리그 기록 (대륙 대회 참고)"] = {
            "설명": "이번 대회 기록은 경기 수가 적어 팀 수준이 잘 안 드러남. 각 팀 자국 리그의 이번 시즌 기록 (리그가 다르면 수준이 다르니 그대로 비교하지 말 것. 컵 대회는 1부·2부 팀이 섞여 있음)",
            **dom}

    if odds_events is not None:
        ev = OddsApi.find_event(odds_events, home["name"], away["name"], aliases)
        if not ev and league_cfg.get("odds_key") and not light:   # 12/8: The Odds API 에서 못 찾으면 API-Football 에서 한 번 더
            try:
                ev = af.odds_event(fixture)
            except BudgetExceeded:
                raise
            except Exception:
                ev = None
        if ev:
            data["odds"] = OddsApi.consensus(ev, fallback_line=line)  # 기준점은 경기마다 시장의 주 기준점
            if ev.get("af_fixture"):   # 12/8: API-Football 배당 (1시간마다 다시 받기는 The Odds API 경기만)
                data["odds"]["source"] = data["odds"]["source"].replace("The Odds API", "API-Football")
                data["odds"]["provider"] = "api_football"
            else:
                # 1시간마다 배당을 다시 받을 때(functions/api/odds.js) 이 경기를 바로 찾도록
                data["odds"]["event_id"], data["odds"]["sport"] = ev.get("id"), league_cfg.get("odds_key")
        elif league_cfg.get("odds_key"):
            data["odds"]["note"] = "The Odds API 에서 이 경기를 찾지 못함 (팀 이름 별칭을 확인하세요)"
        else:
            data["odds"]["note"] = "API-Football 에 이 경기 배당이 아직 없음"
    src = "The Odds API (배당)" if league_cfg.get("odds_key") else "API-Football (배당)"
    data["sources"] = ["API-Football (일정·순위·팀 통계·부상자·상대 전적)"] + ([src] if odds_events else [])
    data["collected_at"] = datetime.now(ZoneInfo(tz)).strftime("%Y-%m-%d %H:%M KST")
    if not light:
        data["빠진 자료"] = missing_data(data) or "없음"
    return data


CONTINENTAL = {2, 3, 848, 17, 18, 102}   # 챔스·유로파·컨퍼런스·AFC 엘리트·AFC 2 + 컵 대회(일왕배): 자국 리그 기록을 같이 준다


def missing_data(data: dict) -> list[str]:
    """12/8: 분석 전에 빠진 자료를 적는다 (분석가에게 그대로 보이고, 운영자 화면에 '자료 부족'으로 표시)."""
    out = []
    if not (data.get("odds") or {}).get("home"):
        out.append("배당 (시장 예상과 비교 못 함)")
    if (data.get("lineup") or {}).get("status") == "unsupported":
        out.append("결장자 (이 리그는 자료 제공 안 됨)")
    st = data.get("stats") or {}
    # stats.home 은 홈팀의 홈 경기, stats.away 는 원정팀의 원정 경기 기록 (12/8: 문구를 실제 뜻에 맞춤)
    small = [f"{data.get(k)} {w} {st[k].get('played') or 0}경기" for k, w in (("home", "홈"), ("away", "원정"))
             if isinstance(st.get(k), dict) and (st[k].get("played") or 0) < 3]
    if small:
        out.append("홈·원정 기록 3경기 미만: " + ", ".join(small))
    dom = data.get("자국 리그 기록 (대륙 대회 참고)")
    if isinstance(dom, dict) and any(v == "자료 없음" for v in dom.values()):
        out.append("자국 리그 기록 일부")
    if not data.get("table"):
        out.append("순위표")
    return out


def _clients(company: Company, cache: ApiCache, af_transport=None, odds_transport=None):
    ds = company.data_sources
    afc, oc = ds.get("api_football", {}), ds.get("odds_api", {})
    kw_af = {"transport": af_transport} if af_transport else {}
    kw_od = {"transport": odds_transport} if odds_transport else {}
    lim = afc.get("daily_limit", "auto")
    af = ApiFootball(cache, daily_limit=100 if lim == "auto" else int(lim), cache_hours=float(afc.get("cache_hours", 6)), **kw_af)
    if lim == "auto":  # 계정의 실제 요금제 한도를 읽는다 (못 읽으면 무료 기준 100)
        try:
            plan = af.sync_plan()
            (company.base_dir / "data").mkdir(exist_ok=True)
            (company.base_dir / "data" / "api_plan.json").write_text(
                json.dumps({**plan, "checked_at": datetime.now(ZoneInfo("Asia/Seoul")).strftime("%Y-%m-%d %H:%M KST")},
                           ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception:
            pass
    od = OddsApi(cache, monthly_credits=int(oc.get("monthly_credits", 500)), regions=oc.get("regions", "eu"),
                 markets=oc.get("markets", "h2h,totals"), cache_hours=float(oc.get("cache_hours", 3)), **kw_od)
    return af, od


def collect(company: Company, days: int = 3, leagues: list[int] | None = None, limit: int | None = None,
            light: bool = False, with_odds: bool = True, af_transport=None, odds_transport=None,
            today: datetime | None = None, log=print, full_within_hours: float | None = None) -> list[Path]:
    """full_within_hours 가 있으면, 킥오프가 그 시간 안인 경기만 자세히(상대 전적·직전 경기까지) 모으고
    나머지는 가볍게 모은다. 분석할 경기에만 호출을 쓰기 위함."""
    ds = company.data_sources
    tz = ds.get("timezone", "Asia/Seoul")
    cache = ApiCache(company.base_dir / "data" / "api_cache.sqlite")
    af, od = _clients(company, cache, af_transport, odds_transport)
    dept = company.department_for_sport("soccer")
    out_dir = company.base_dir / "data" / "matches"
    out_dir.mkdir(parents=True, exist_ok=True)
    now = today or datetime.now(ZoneInfo(tz))
    if now.tzinfo is None:
        now = now.replace(tzinfo=ZoneInfo(tz))
    start = now.date()
    end = start + timedelta(days=days)
    written: list[Path] = []
    chosen = [lc for lc in ds.get("leagues", []) if not leagues or lc["api_football_id"] in leagues]
    by_league: dict[int, list] | None = None
    if len(chosen) >= 3:  # 리그가 많으면 날짜별로 한 번씩만 불러 리그별로 나눈다 (리그 16개도 하루 1회)
        by_league = {}
        seen: set = set()
        try:
            for i in range(days + 1):
                for f in af.fixtures_on((start + timedelta(days=i)).isoformat(), tz):
                    fid = f["fixture"]["id"]
                    if fid not in seen:
                        seen.add(fid)
                        by_league.setdefault(f["league"]["id"], []).append(f)
        except BudgetExceeded as e:
            log(f"경기 일정: {e}")
    for lc in chosen:
        try:
            pre = None if by_league is None else by_league.get(lc["api_football_id"], [])
            written += _collect_league(af, od, lc, ds, dept, out_dir, now, start, end, tz, light, with_odds,
                                       full_within_hours, None if limit is None else limit - len(written), log,
                                       fixtures=pre)
        except BudgetExceeded as e:  # 한도에 닿으면 이 리그는 건너뛴다 (이미 받아 둔 자료로 되는 리그는 계속)
            log(f"{lc['name']}: {e}")
            continue
        if limit is not None and len(written) >= limit:
            break
    log(f"API-Football 오늘 사용량: {cache.used('api_football', 'day')} / {af.daily_limit}, "
        f"The Odds API 이번 달 사용량: {cache.used('odds_api', 'month')} / {od.monthly}")
    return written


# 12/9: 다루지 않을 경기 (사장님 결정). 90분 경기가 아니어서 분석·언더오버 기준이 맞지 않는 경기 등
SKIP_FIXTURES = {
    1570410: "라요 바예카노 vs 아틀레틱 빌바오: 10/10 중단 경기를 12/9 재개 (0:0, 남은 약 65분)",
}


def _collect_league(af, od, lc, ds, dept, out_dir, now, start, end, tz, light, with_odds, full_within_hours,
                    room, log, fixtures: list | None = None) -> list[Path]:
    written: list[Path] = []
    if fixtures is None:
        fixtures = af.fixtures(lc["api_football_id"], lc["season"], start.isoformat(), end.isoformat(), tz)
    fixtures = [f for f in fixtures if f["fixture"]["status"]["short"] in ("NS", "TBD") and f["fixture"]["id"] not in SKIP_FIXTURES]
    if not fixtures:
        return written
    events = None
    if with_odds and lc.get("odds_key"):
        try:
            events = od.odds(lc["odds_key"])
        except Exception as e:  # 배당이 없어도 경기 자료는 만든다
            log(f"  배당 수집 실패 ({lc['name']}): {e}" + ("" if light else " → 경기마다 API-Football 배당으로 대신"))
            events = None if light else []   # 12/9: 빈 목록이면 build_match 가 경기마다 API-Football 배당을 찾는다 (한도 초과 등)
    elif with_odds and not light:   # 12/8: The Odds API 에 없는 리그 → API-Football 배당 (경기마다 1회)
        events = []
        for f in fixtures:
            try:
                ev = af.odds_event(f)
            except BudgetExceeded:
                break
            except Exception as e:
                log(f"  API-Football 배당 실패 ({lc['name']} {f['fixture']['id']}): {e}")
                continue
            if ev:
                events.append(ev)
    log(f"{lc['name']}: 예정 경기 {len(fixtures)}개")
    for f in fixtures:
        if room is not None and len(written) >= room:
            return written
        this_light = light
        if not light and full_within_hours is not None:
            ko = datetime.fromisoformat(f["fixture"]["date"])
            this_light = ko > now + timedelta(hours=full_within_hours)
        try:
            m = build_match(af, lc, f, events, ds.get("team_aliases", {}), dept.over_under_line, this_light, tz)
        except BudgetExceeded:
            if this_light:
                raise
            log("  API 한도가 가까워 이 경기부터는 호출 절약 방식으로 모읍니다")
            light = True
            m = build_match(af, lc, f, events, ds.get("team_aliases", {}), dept.over_under_line, True, tz)
        path = out_dir / f"{m['id']}.json"
        if m.get("collected_detail") == "light" and path.exists():  # 자세히 모은 자료는 배당만 새로 고친다
            old = json.loads(path.read_text(encoding="utf-8"))
            if old.get("collected_detail", "full") == "full":
                for k in ("odds", "kickoff", "kickoff_iso", "home", "away", "home_en", "away_en", "league_id", "league_name"):
                    old[k] = m.get(k, old.get(k))
                m = old
        # 처음 등록했을 때의 배당은 남겨 둔다 (배당이 어떻게 움직였는지 비교용)
        first = json.loads(path.read_text(encoding="utf-8")).get("odds_first") if path.exists() else None
        if not first and m.get("odds", {}).get("home"):
            first = {**{k: v for k, v in m["odds"].items() if not k.startswith("best_") and k != "source"},
                     "at": m.get("collected_at")}
        if first:
            m["odds_first"] = first
        path.write_text(json.dumps(m, ensure_ascii=False, indent=2), encoding="utf-8")
        written.append(path)
        log(f"  - {m['kickoff']} {m['home']} vs {m['away']} (언더/오버 {m['odds'].get('line')}) → {path.name}")
        for en in (m.get("home_en"), m.get("away_en")):
            if en and ko_name(en) == en:
                log(f"    한글 이름 없음: {en} → aa/teams_ko.py 에 더하세요")
    return written


def sync_results(company: Company, ledger: Ledger, af_transport=None, log=print) -> int:
    """기록부에서 결과가 없는 API 경기(AF-…)를 찾아, 끝났으면 점수를 넣는다."""
    cache = ApiCache(company.base_dir / "data" / "api_cache.sqlite")
    af, _ = _clients(company, cache, af_transport)
    pending = ledger.db.execute(
        "SELECT d.match_id FROM decisions d LEFT JOIN results r ON r.match_id = d.match_id"
        " WHERE r.match_id IS NULL AND d.match_id LIKE 'AF-%'"
    ).fetchall()
    done = 0
    for (mid,) in pending:
        fx = af.get("/fixtures", cache_hours=0.5, id=int(mid[3:]))
        if not fx:
            continue
        fx = fx[0]
        if fx["fixture"]["status"]["short"] in ("FT", "AET", "PEN"):
            # 승무패·언더/오버는 90분 기준이므로 연장·승부차기 경기는 정규시간 점수를 쓴다
            score = fx.get("score", {}).get("fulltime") or fx["goals"]
            ledger.settle(mid, int(score["home"]), int(score["away"]))
            log(f"{mid} 결과 {score['home']}-{score['away']} 기록")
            done += 1
    return done
