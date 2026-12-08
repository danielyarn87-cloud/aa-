"""주간 성적표 쇼츠 (12/1): 지난주 월요일 09:00 ~ 이번 주 월요일 08:00 KST 에 킥오프한 경기의 채점 결과를
세로 영상(1080x1920)으로 만든다. 월요일 새벽 유럽 경기까지 그 주에 들어간다.

사용: python tools/make_weekly.py <폴더>     (<폴더>/weekly/ 에 영상·썸네일·index.json)
- 만들 때까지 결과가 안 나온 경기는 다음 주 성적표로 넘긴다 (index.json 의 carry).
- '하루'는 아침 9시 ~ 다음 날 아침 8시 59분 (자정을 넘기는 유럽 경기를 한 날로 묶음).
- BEST DAY = 하루 10경기 이상인 날 중 승무패 적중률이 가장 높은 날.
- GitHub Actions(weekly.yml)가 월요일 10시에 돌려 'shorts' 브랜치에 올리고, 운영자 '쇼츠' 화면 맨 위에 보인다.
Claude 비용 없음.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import subprocess
import sys
import tempfile
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT))
import make_short as S  # noqa: E402
from make_short import (W, LEFT, RIGHT, GOLD, CHALK, MUTED, INK, text, rrect, put, logo, fit_size, prog, font)  # noqa: E402
from PIL import ImageDraw  # noqa: E402

KST = dt.timezone(dt.timedelta(hours=9))
GREEN = (46, 204, 113)
DESIGN = "w1"
WD = "월화수목금토일"
MIN_DAY = 10   # BEST DAY 후보: 하루 경기 수 이상
KR_STARS = {"아틀레티코 마드리드": "이강인", "바이에른 뮌헨": "김민재", "LAFC": "손흥민"}
KR_CLUBS = ["FC 서울", "울산", "전북", "포항", "수원", "대전", "광주", "강원", "인천", "대구", "제주", "김천", "안양"]
BIG = ["아스널", "첼시", "리버풀", "맨체스터 시티", "맨체스터 유나이티드", "토트넘", "레알 마드리드", "바르셀로나", "아틀레티코 마드리드",
       "바이에른 뮌헨", "도르트문트", "레버쿠젠", "파리 생제르맹", "인터 밀란", "AC 밀란", "유벤투스", "나폴리", "LAFC"]


def kick(m) -> dt.datetime | None:
    try:
        return dt.datetime.strptime(str(m["kickoff"])[:16], "%Y-%m-%d %H:%M").replace(tzinfo=KST)
    except (KeyError, ValueError):
        return None


def week_window(now: dt.datetime) -> tuple[dt.datetime, dt.datetime]:
    """가장 최근 월요일 08:00 이 끝, 그 7일 전 월요일 09:00 이 시작."""
    hi = (now - dt.timedelta(days=now.weekday())).replace(hour=8, minute=0, second=0, microsecond=0)
    if hi > now:
        hi -= dt.timedelta(days=7)
    return hi - dt.timedelta(days=7) + dt.timedelta(hours=1), hi


def day_of(k: dt.datetime) -> dt.date:
    return (k - dt.timedelta(hours=9)).date()   # 아침 9시 ~ 다음 날 8시 59분 = 하루


def highlight_score(m) -> int:
    h, a = m["home"], m["away"]
    if any(t in KR_STARS for t in (h, a)) or any(str(x).startswith(c) for x in (h, a) for c in KR_CLUBS):
        return 3
    if any(str(x).startswith(b) for x in (h, a) for b in BIG):
        return 2
    return 1


def collect(now: dt.datetime, carry: list[str]) -> dict:
    from aa.config import load_company
    from aa.web.app import create_app
    from export_static import build_picks

    c = create_app(load_company(ROOT / "company.yaml")).test_client()
    ms = [m for m in c.get("/api/matches").get_json()["matches"] if m.get("status") == "analyzed"]
    lo, hi = week_window(now)
    inwin = [m for m in ms if (k := kick(m)) and lo <= k < hi]
    carried = [m for m in ms if m["id"] in set(carry) and m not in inwin]
    pool = inwin + carried
    fin = [m for m in pool if m.get("result") and m["result"].get("hit_1x2") is not None]
    pending = [m["id"] for m in pool if not m.get("result")]
    n = len(fin)
    h1 = sum(bool(m["result"]["hit_1x2"]) for m in fin)
    ho = sum(bool(m["result"].get("hit_ou")) for m in fin)
    both = sum(bool(m["result"]["hit_1x2"]) and bool(m["result"].get("hit_ou")) for m in fin)
    lg = Counter(m.get("league_name") or m.get("league") for m in fin)
    days: dict = {}
    for m in fin:
        d = day_of(kick(m))
        x = days.setdefault(d, {"n": 0, "h": 0, "ms": []})
        x["n"] += 1
        x["h"] += bool(m["result"]["hit_1x2"])
        x["ms"].append(m)
    cand = [(d, x) for d, x in days.items() if x["n"] >= MIN_DAY] or list(days.items())
    best = max(cand, key=lambda dx: (dx[1]["h"] / dx[1]["n"], dx[1]["n"])) if cand else None
    hl = []
    if best:
        hits = [m for m in best[1]["ms"] if m["result"]["hit_1x2"]]
        hits.sort(key=lambda m: (-highlight_score(m), kick(m)))
        hl = [{"league": (m.get("league_name") or m.get("league") or "").split(" League")[0], "home": m["home"], "away": m["away"],
               "score": m["result"]["score"]} for m in hits[:5]]
    details = {m["id"]: c.get(f"/api/matches/{m['id']}").get_json() for m in fin}
    members = build_picks(fin, details, _prev=True)["members"]
    members = [x for x in members if x["n"]]
    members.sort(key=lambda x: (-(x["hit"] / x["n"]), -(x["ou"] / x["n"])))
    style = S.ANALYST_STYLE
    last = hi - dt.timedelta(hours=1)
    return {
        "lo": lo, "hi": hi, "n": n, "h1": h1, "ho": ho, "both": both, "miss": n - h1,
        "leagues": len(lg), "top_league": lg.most_common(1)[0] if lg else ("-", 0),
        "best": {"date": best[0], "n": best[1]["n"], "h": best[1]["h"]} if best else None,
        "hl": hl, "pending": pending,
        "rank": [{"name": x["name"].replace("호구형", "호구"), "style": style.get(x["name"], ""), "hit": x["hit"], "n": x["n"]} for x in members[:4]],
        "range": f"{lo.month}/{lo.day}({WD[lo.weekday()]}) ~ {last.month}/{last.day}({WD[last.weekday()]})",
    }


# ---------- 장면 ----------
def head(img, D, a=1.0):
    put(img, logo(84), LEFT, 110, a)
    text(img, "RAISE 주간 성적표", "Black", 40, CHALK, LEFT + 104, 118, a)
    text(img, D["range"], "Medium", 28, MUTED, LEFT + 104, 168, a)


def bd_label(D) -> str:
    d = D["best"]["date"]
    return f"{d.month}/{d.day} ({WD[d.weekday()]})"


def scene_intro(img, D, t):
    head(img, D)
    a = prog(t, 0.0)
    text(img, "지난주 RAISE는", "Black", 64, CHALK, W // 2, 380 + 20 * (1 - a), a, "c")
    g = prog(t, 0.2, 1.0)
    text(img, f"{round(D['n'] * g)}", "Black", 300, GOLD, W // 2, 470, prog(t, 0.2, 0.3), "c")
    b = prog(t, 0.9)
    text(img, "경기를 예측했어요", "Black", 64, CHALK, W // 2, 820 + 20 * (1 - b), b, "c")
    c = prog(t, 1.3)
    rrect(img, (LEFT, 950, RIGHT, 1150), 30, (0, 0, 0, 95), c)
    tl = D["top_league"]
    for i, (k, v) in enumerate((("리그", f"{D['leagues']}개 리그"), ("가장 많이", f"{tl[0]} {tl[1]}경기"))):
        text(img, k, "Medium", 32, MUTED, LEFT + 36, 984 + i * 90, c)
        text(img, v, "Black", fit_size(v, "Black", 44, 560), CHALK, RIGHT - 36, 978 + i * 90, c, "r")
    if D["best"]:
        e = prog(t, 1.7)
        rrect(img, (LEFT, 1180, RIGHT, 1470), 30, (0, 0, 0, 120), e)
        rrect(img, (LEFT + 36, 1210, LEFT + 290, 1280), 35, GOLD, e)
        text(img, "BEST DAY", "Black", 44, INK, LEFT + 163, 1218, e, "c")
        text(img, bd_label(D), "Black", 52, CHALK, RIGHT - 36, 1218, e, "r")
        f = prog(t, 2.0)
        text(img, f"적중률 {D['best']['h'] / D['best']['n'] * 100:.1f}%", "Black", 96, GOLD, W // 2, 1310 + 20 * (1 - f), f, "c")


def scene_acc(img, D, t):
    head(img, D)
    a = prog(t, 0.0)
    text(img, "얼마나 맞혔을까?", "Black", 72, CHALK, LEFT, 330 + 20 * (1 - a), a)
    n = max(D["n"], 1)
    for i, (label, h, col, y) in enumerate((("승무패", D["h1"], GOLD, 500), ("골 수 (언더·오버)", D["ho"], CHALK, 760))):
        e = prog(t, 0.3 + i * 0.4)
        g = prog(t, 0.5 + i * 0.4, 1.0)
        p = h / n
        text(img, label, "Bold", 40, CHALK, LEFT, y, e)
        text(img, f"{p * 100 * g:.1f}%", "Black", 64, col, RIGHT, y - 12, e, "r")
        rrect(img, (LEFT, y + 76, RIGHT, y + 116), 20, (0, 0, 0, 90), e)
        if g > 0.01:
            rrect(img, (LEFT, y + 76, LEFT + int((RIGHT - LEFT) * p * g), y + 116), 20, col, e)
        text(img, f"{D['n']}경기 중 {h}경기 적중", "Medium", 30, MUTED, LEFT, y + 130, e)
    b = prog(t, 1.6)
    rrect(img, (LEFT, 1040, RIGHT, 1220), 30, GOLD, b)
    text(img, "둘 다 맞힌 경기", "Bold", 34, INK, LEFT + 36, 1066, b)
    text(img, f"{D['both']}경기", "Black", 80, INK, RIGHT - 36, 1070, b, "r")
    c = prog(t, 2.0)
    text(img, f"빗나간 {D['miss']}경기도 사이트에 모두 공개돼 있어요", "Medium", 30, MUTED, LEFT, 1250, c)


def scene_best(img, D, t):
    head(img, D)
    a = prog(t, 0.0)
    rrect(img, (W // 2 - 210, 300, W // 2 + 210, 390), 45, GOLD, a)
    text(img, "BEST DAY", "Black", 58, INK, W // 2, 312, a, "c")
    text(img, bd_label(D), "Black", 76, CHALK, W // 2, 420, prog(t, 0.15), "c")
    g = prog(t, 0.3, 0.9)
    text(img, f"{D['best']['h'] / D['best']['n'] * 100 * g:.1f}%", "Black", 200, GOLD, W // 2, 520, prog(t, 0.3, 0.2), "c")
    text(img, f"{D['best']['n']}경기 중 {D['best']['h']}경기 적중", "Bold", 44, CHALK, W // 2, 770, prog(t, 0.8), "c")
    y = 870
    d = ImageDraw.Draw(img)
    for i, x in enumerate(D["hl"]):
        e = prog(t, 1.0 + i * 0.18)
        if e <= 0:
            continue
        dx = int(60 * (1 - e))
        rrect(img, (LEFT + dx, y, RIGHT + dx, y + 108), 24, (0, 0, 0, 95), e)
        text(img, x["league"], "Medium", 24, MUTED, LEFT + 28 + dx, y + 12, e)
        sc = x["score"].replace("-", " : ")
        line = f"{x['home']} {sc} {x['away']}"
        text(img, line, "Black", fit_size(line, "Black", 40, RIGHT - LEFT - 150), CHALK, LEFT + 28 + dx, y + 46, e)
        if e > 0.6:
            cx, cy, r = RIGHT - 60 + dx, y + 54, 30
            rrect(img, (cx - r, cy - r, cx + r, cy + r), r, GREEN, e)
            k = r * 0.45
            d.line([(cx - k, cy), (cx - k * 0.25, cy + k * 0.8), (cx + k, cy - k * 0.7)], fill=INK, width=7, joint="curve")
        y += 120


def scene_rank(img, D, t):
    head(img, D)
    a = prog(t, 0.0)
    text(img, "분석가 주간 순위", "Black", 72, CHALK, LEFT, 330 + 20 * (1 - a), a)
    text(img, "토론 전 처음 판단 · 승무패 기준", "Medium", 30, MUTED, LEFT, 420, a)
    y = 500
    for i, r in enumerate(D["rank"]):
        e = prog(t, 0.3 + (len(D["rank"]) - 1 - i) * 0.25)   # 4위부터 차례로, 1위가 마지막
        top = i == 0
        dx = int(80 * (1 - e))
        rrect(img, (LEFT + dx, y, RIGHT + dx, y + 170), 28, GOLD if top else (0, 0, 0, 95), e)
        c1, c2 = (INK, INK) if top else (CHALK, MUTED)
        text(img, f"{i + 1}위", "Black", 56, c1, LEFT + 32 + dx, y + 50, e)
        text(img, r["name"], "Black", 50, c1, LEFT + 170 + dx, y + 30, e)
        text(img, r["style"], "Medium", 28, c2, LEFT + 170 + dx, y + 100, e)
        text(img, f"{r['hit'] / r['n'] * 100:.1f}%", "Black", 60, c1, RIGHT - 32 + dx, y + 46, e, "r")
        y += 190


def scenes(D):
    out = [("intro", scene_intro, 3.6), ("acc", scene_acc, 3.4)]
    if D["best"] and D["hl"]:
        out.append(("best", scene_best, 3.8))
    if D["rank"]:
        out.append(("rank", scene_rank, 3.2))
    out.append(("end", S.scene_end, 2.8))
    return out


def render(D, out: Path) -> None:
    with tempfile.TemporaryDirectory() as td:
        parts = []
        for name, fn, dur in scenes(D):
            f = os.path.join(td, f"{name}.mp4")
            S.render_scene(fn, D, dur, f)
            parts.append(f)
        lst = os.path.join(td, "list.txt")
        open(lst, "w").write("".join(f"file '{p}'\n" for p in parts))
        joined = os.path.join(td, "joined.mp4")
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", joined], check=True)
        tmp = str(out) + ".part.mp4"
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", joined, "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
                        "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-shortest", "-movflags", "+faststart", tmp], check=True)
        os.replace(tmp, out)


def copy_text(D) -> dict:
    """유튜브 제목·설명, 인스타 글. 회원 사이트 규칙: 'AI'·배당·배팅 단어 없음, 1336 안내."""
    p1 = D["h1"] / max(D["n"], 1) * 100
    bd = f"BEST DAY {bd_label(D)} 적중률 {D['best']['h'] / D['best']['n'] * 100:.1f}%" if D["best"] else ""
    top = D["rank"][0] if D["rank"] else None
    # 제목 (12/1 운영자 요청): 평균 대신 BEST DAY 적중률을 앞세움
    if D["best"]:
        title = f"[RAISE] 지난주{D['range']} {D['n']}경기 예측 성적표 최고 적중률 {D['best']['h'] / D['best']['n'] * 100:.1f}% !! #shorts"
    else:
        title = f"[RAISE] 지난주{D['range']} {D['n']}경기 예측 성적표 #shorts"
    url = "https://raise-fulltime.com/yt"
    lines = [f"📊 RAISE 주간 성적표 ({D['range']})", "",
             f"⚽ 예측한 경기 {D['n']}개 · {D['leagues']}개 리그",
             f"✅ 승무패 {D['h1']}/{D['n']} ({p1:.1f}%) · 언더·오버 {D['ho']}/{D['n']} ({D['ho'] / max(D['n'], 1) * 100:.1f}%)",
             f"❌ 빗나간 {D['miss']}경기도 사이트에 모두 공개돼 있어요"]
    if bd:
        lines.append(f"🏆 {bd}")
    if top:
        lines.append(f"👑 이번 주 1위 분석가: {top['name']} ({top['hit'] / top['n'] * 100:.1f}%)")
    lines += ["", "👉 경기별 분석 전체 보기 " + url, "", "※ 예측은 참고용이에요. 도박 문제 상담 1336"]
    tags = "#축구 #승부예측 #축구분석 #주간성적 #레이즈풀타임 #shorts"
    insta = "\n".join([f"📊 지난주 RAISE 성적표", f"{D['range']}", "",
                       f"⚽ {D['n']}경기 예측 · 승무패 {p1:.1f}% 적중"] + ([f"🏆 {bd}"] if bd else [])
                      + ([f"👑 1위 분석가 {top['name']}"] if top else [])
                      + ["", "🔗 경기별 분석은 프로필 링크에서", "", "※ 예측은 참고용이에요. 도박 문제 상담 1336", "",
                         "#축구 #승부예측 #축구분석 #주간성적 #레이즈풀타임"])   # 12/8: 인스타 해시태그 5개까지
    return {"title": title, "desc": "\n".join(lines) + "\n\n" + tags, "insta": insta, "tags": tags}


def main() -> None:
    out = Path(sys.argv[1]) / "weekly"
    out.mkdir(parents=True, exist_ok=True)
    now = dt.datetime.now(KST)
    if len(sys.argv) > 2:   # 시험용: 기준 시각 지정 (예: 2026-11-30T10:00)
        now = dt.datetime.fromisoformat(sys.argv[2]).replace(tzinfo=KST)
    idxp = out / "index.json"
    idx = json.load(open(idxp, encoding="utf-8")) if idxp.exists() else {"items": []}
    lo, hi = week_window(now)
    key = lo.strftime("%Y%m%d")
    prev = [x for x in idx.get("items", []) if x.get("week") != key]
    carry = prev[0].get("carry", []) if prev else []
    D = collect(now, carry)
    if not D["n"]:
        print("채점된 경기가 없어 주간 성적표를 건너뜀")
        return
    dg = hashlib.sha1(json.dumps([DESIGN, D["n"], D["h1"], D["ho"], D["rank"], D["hl"]], ensure_ascii=False, default=str).encode()).hexdigest()[:10]
    name = f"WEEK-{key}-{dg}"
    mp4, jpg = out / f"{name}.mp4", out / f"{name}-t1.jpg"
    if not mp4.exists():
        render(D, mp4)
        th = S.background().copy()
        scene_intro(th, D, 5.0)
        S.risk_bar(th)
        th.convert("RGB").save(jpg, quality=90)
    item = {"id": f"WEEK-{key}", "week": key, "file": mp4.name, "thumb": jpg.name, "range": D["range"],
            "n": D["n"], "h1": D["h1"], "ho": D["ho"], "both": D["both"],
            "best": ({"date": D["best"]["date"].isoformat(), "n": D["best"]["n"], "h": D["best"]["h"]} if D["best"] else None),
            "rank": D["rank"], "carry": D["pending"], "bytes": mp4.stat().st_size,
            "made_at": now.strftime("%Y-%m-%d %H:%M KST"), **copy_text(D)}
    items = [item] + prev
    items = items[:8]   # 최근 8주만
    keep = {x["file"] for x in items} | {x["thumb"] for x in items}
    for p in list(out.glob("*.mp4")) + list(out.glob("*.jpg")):
        if p.name not in keep:
            p.unlink()
    idxp.write_text(json.dumps({"items": items}, ensure_ascii=False, indent=1, default=str) + "\n", encoding="utf-8")
    print(f"주간 성적표 {item['range']}: {D['n']}경기, 승무패 {D['h1']}, 결과 대기 {len(D['pending'])}경기는 다음 주로")


if __name__ == "__main__":
    main()
