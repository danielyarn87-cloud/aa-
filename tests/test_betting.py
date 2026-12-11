"""AI 가상 배팅 게임과 여러 리그를 날짜별로 한 번에 받기."""
import json
from datetime import datetime
from zoneinfo import ZoneInfo

from aa import betting
from aa.collect import collect
from test_collect import FakeAF, company, fake_odds  # noqa: F401

KST = ZoneInfo("Asia/Seoul")


def _run(mid, day, hour, probs, over, odds, engine="Claude"):
    ko = datetime(2026, 11, day, hour, 0, tzinfo=KST)
    ops = [{"member_id": m, "probs": dict(zip(("home", "draw", "away"), probs)), "over_prob": over}
           for m in ("kim_data", "park_field", "lee_contra")]
    return {"match": {"id": mid, "home": f"H{mid}", "away": f"A{mid}", "kickoff": ko.strftime("%Y-%m-%d %H:%M KST"),
                      "odds": dict(odds, line=2.5), "data": {"kickoff_iso": ko.isoformat()}},
            "decision": {"line": 2.5}, "final": ops, "engine": engine}


ODDS = {"home": 1.8, "draw": 3.6, "away": 4.5, "over": 1.9, "under": 1.9}


def test_slips_follow_rules(company):
    now = datetime(2026, 11, 24, 18, 0, tzinfo=KST)
    runs = [_run(f"M{i}", 24 if i < 4 else 25, 22, (0.6, 0.25, 0.15), 0.55, ODDS) for i in range(12)]
    runs.append(_run("LATE", 26, 20, (0.9, 0.05, 0.05), 0.5, ODDS))                 # 사흘째 → 못 씀
    runs.append(_run("MOCK", 24, 23, (0.9, 0.05, 0.05), 0.5, ODDS, engine="모의"))    # 모의 → 못 씀
    runs.append(_run("NOODDS", 24, 23, (0.9, 0.05, 0.05), 0.5, {}))                  # 배당 없음 → 못 씀
    book = {"start_bankroll": 1_000_000, "accounts": {}, "slips": []}
    assert betting.place(company, book, runs, now, log=lambda *_: None) == 15        # 3명 × 5장 (12/11 MIX: 12경기로 2경기 4장 + 3경기 1장, 남은 1경기로는 못 채움)
    for s in book["slips"]:
        assert betting.MIN_STAKE <= s["stake"] <= betting.MAX_STAKE and s["stake"] % 1000 == 0
        ids = [l["match_id"] for l in s["legs"]]
        assert len(ids) == len(set(ids)) == s["size"]                                 # 경기당 하나
        assert not {"LATE", "MOCK", "NOODDS"} & set(ids)
        assert set(s["days"]) <= {"2026-11-24", "2026-11-25"}                         # 이틀 안
        assert all(l["prob"] >= betting.MIN_LEG_PROB for l in s["legs"])
        assert betting.MIN_LEGS <= s["size"] <= betting.MAX_LEGS                       # 한 장에 2~5경기
    for m in ("kim_data", "park_field", "lee_contra"):
        mine = [s for s in book["slips"] if s["member_id"] == m]
        assert sorted(s["game"] for s in mine) == [1, 2, 3, 4, 5]
        assert sorted(s["size"] for s in mine) == [2, 2, 2, 2, 3]
        ids = [l["match_id"] for s in mine for l in s["legs"]]
        assert len(ids) == len(set(ids))                                              # 장끼리 경기 안 겹침
    acc = book["accounts"]["kim_data"]
    spent = sum(s["stake"] for s in book["slips"] if s["member_id"] == "kim_data")
    assert acc["bankroll"] == 1_000_000 - spent
    # 세 자리가 다 차 있으면 더 걸지 않는다
    assert betting.place(company, book, runs, now, log=lambda *_: None) == 0


def test_settle_win_and_loss(company):
    now = datetime(2026, 11, 24, 18, 0, tzinfo=KST)
    runs = [_run(f"M{i}", 24, 22, (0.6, 0.25, 0.15), 0.55, ODDS) for i in range(7)]
    book = {"start_bankroll": 1_000_000, "accounts": {}, "slips": []}
    betting.place(company, book, runs, now, log=lambda *_: None)
    s3 = next(s for s in book["slips"] if s["member_id"] == "kim_data" and s["game"] == 1)
    results = {}
    for l in s3["legs"]:                                   # 게임 1의 선택이 모두 맞게 결과를 만든다
        results[l["match_id"]] = {"home_goals": 2, "away_goals": 1} if l["pick"] in ("home", "over") else {"home_goals": 0, "away_goals": 0}
    before = book["accounts"]["kim_data"]["bankroll"]
    betting.settle(book, results, now, log=lambda *_: None)
    assert s3["status"] == "won" and s3["payout"] == int(s3["stake"] * s3["combined_odds"])
    assert book["accounts"]["kim_data"]["bankroll"] == before + s3["payout"]
    # 하나라도 틀리면 나머지 경기를 기다리지 않고 실패
    s5 = next(s for s in book["slips"] if s["member_id"] == "park_field" and s["game"] == 2)
    first = s5["legs"][0]
    betting.settle(book, {first["match_id"]: {"home_goals": 0, "away_goals": 3}}, now, log=lambda *_: None)
    assert s5["status"] == "lost" and s5["payout"] == 0


def test_many_leagues_use_one_call_per_day(company):
    af = FakeAF()
    collect(company, days=1, leagues=[39, 140, 2], af_transport=af, odds_transport=fake_odds,
            today=datetime(2026, 11, 28), light=True, log=lambda *_: None)
    fx = [p for p, q in af.calls if p == "/fixtures"]
    assert len(fx) == 2 and all("date" in q for p, q in af.calls if p == "/fixtures")  # 리그 3개라도 날짜 2번


def test_real_plan_limit_from_status(company):
    from aa.collect import _clients
    from aa.sources.cache import ApiCache

    def af(url, params, headers):
        assert url.endswith("/status")
        return {"errors": [], "response": {"subscription": {"plan": "Pro", "active": True},
                                           "requests": {"current": 120, "limit_day": 7500}}}, {}
    a, _ = _clients(company, ApiCache(company.base_dir / "data" / "c.sqlite"), af_transport=af)
    assert a.daily_limit == 7380 and a.plan["plan"] == "Pro"                 # 남은 실제 횟수만큼
    assert json.loads((company.base_dir / "data" / "api_plan.json").read_text(encoding="utf-8"))["limit_day"] == 7500


def test_odds_limit_follows_remaining_header(company):
    from aa.sources.cache import ApiCache
    from aa.sources.odds_api import OddsApi

    o = OddsApi(ApiCache(company.base_dir / "data" / "c2.sqlite"), monthly_credits=500, api_key="k",
                transport=lambda u, p, h: ([], {"x-requests-last": "2", "x-requests-remaining": "19800"}))
    o.odds("soccer_epl")
    assert o.remaining == 19800 and o.monthly == 2 + 19800


def test_topups_are_added_once_and_not_counted_as_profit(company):
    p = betting.topups_path(company)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps({"topups": [{"id": "t1", "member_id": "hogu", "amount": 500000},
                                        {"id": "t2", "member_id": "없는사람", "amount": 9}]}), encoding="utf-8")
    book = betting.load(company)
    assert book["accounts"]["hogu"]["bankroll"] == 1_500_000 and book["accounts"]["hogu"]["deposited"] == 500_000
    betting.save(company, book)
    book = betting.load(company)                    # 다시 읽어도 두 번 넣지 않는다
    assert book["accounts"]["hogu"]["bankroll"] == 1_500_000
    acc = next(a for a in betting.summary(company)["accounts"] if a["member_id"] == "hogu")
    assert acc["value"] == 1_500_000 and acc["profit"] == 0 and acc["deposited"] == 500_000


def test_monthly_season_rollover(company):
    """매달 1일 모두 시작 금액으로. 지난달 표는 지난 시즌 계좌로 정산되고, 다 끝나면 우승자."""
    now = datetime(2026, 11, 30, 18, 0, tzinfo=KST)
    runs = [_run(f"M{i}", 30, 22, (0.6, 0.25, 0.15), 0.55, ODDS) for i in range(7)]
    book = {"start_bankroll": 1_000_000, "accounts": {}, "slips": []}
    betting.rollover(book, now, log=lambda *_: None)
    betting.place(company, book, runs, now, log=lambda *_: None)
    assert book["season"] == "2026-11" and all(s["season"] == "2026-11" for s in book["slips"])
    nov_kim = book["accounts"]["kim_data"]["bankroll"]
    dec = datetime(2026, 12, 1, 14, 0, tzinfo=KST)
    assert betting.rollover(book, dec, log=lambda *_: None)
    assert book["season"] == "2026-12" and all(a["bankroll"] == 1_000_000 for a in book["accounts"].values())
    assert not betting.rollover(book, dec, log=lambda *_: None)          # 같은 달엔 다시 안 함
    # 지난달 kim 게임 1이 맞으면 11월 계좌로 들어가고 12월 계좌는 그대로
    s = next(x for x in book["slips"] if x["member_id"] == "kim_data" and x["game"] == 1)
    win = {l["match_id"]: {"home_goals": 2, "away_goals": 1} if l["pick"] in ("home", "over") else {"home_goals": 0, "away_goals": 0}
           for l in s["legs"]}
    betting.settle(book, win, dec, log=lambda *_: None)
    nov = book["seasons"][0]
    assert nov["accounts"]["kim_data"]["bankroll"] == nov_kim + s["payout"]
    assert book["accounts"]["kim_data"]["bankroll"] == 1_000_000
    assert not nov["final"]                                              # 아직 안 끝난 11월 표가 있음
    lose = {l["match_id"]: {"home_goals": 0, "away_goals": 9} for x in book["slips"] for l in x["legs"]}
    betting.settle(book, lose, dec, log=lambda *_: None)
    assert nov["final"] and "kim_data" in nov["winners"]                 # 셋이 같은 표를 맞혀 공동 우승도 가능
    prof = {m: a["bankroll"] - 1_000_000 for m, a in nov["accounts"].items()}
    assert set(nov["winners"]) == {m for m, v in prof.items() if v == max(prof.values())}


def test_up_to_ten_slips_and_early_loss_frees_slot(company):
    """경기가 많으면 한 사람이 10장까지. 한 경기라도 틀리면 바로 실패로 정산돼 빈자리에 새로 건다."""
    now = datetime(2026, 11, 5, 12, 0, tzinfo=KST)
    runs = [_run(f"T{i}", 5, 20 + (i % 3), (0.62, 0.22, 0.16), 0.55, ODDS) for i in range(40)]
    book = {"start_bankroll": 1_000_000, "accounts": {}, "slips": []}
    betting.place(company, book, runs, now, log=lambda *_: None)
    kim = [s for s in book["slips"] if s["member_id"] == "kim_data"]
    assert len(kim) == betting.GAMES == 10
    s = kim[0]
    first = s["legs"][0]
    lose = {first["match_id"]: {"home_goals": 0, "away_goals": 3}}   # 첫 경기만 끝났고 틀림
    betting.settle(book, lose, now, log=lambda *_: None)
    assert s["status"] == "lost"
    assert betting.place(company, book, runs, now, log=lambda *_: None) >= 1
    assert len([x for x in book["slips"] if x["member_id"] == "kim_data" and x["status"] == "open"]) == 10
