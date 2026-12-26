"""쇼츠 모양 4가지 (12/26): 토론형 talk · 퀴즈형 quiz · 결과 공개형 score · 한국 선수형 korea.

경기마다 하나가 정해진다(경기 번호로 섞어 뽑음 → 다시 만들어도 같은 모양). 한국 선수 팀 경기는 korea.
자료(맞대결·채점 기록)가 모자란 모양은 그 경기의 후보에서 뺀다. Claude 비용 없음(이미 있는 분석·기록만 씀).
"""
from __future__ import annotations

import datetime as _dt
import hashlib
import json
import re
import sqlite3
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw

import make_short as S

ROOT = Path(__file__).resolve().parent.parent
FORMAT_FROM = _dt.date(2026, 12, 28)   # 이날 킥오프부터 (그 전 경기는 예전 모양 그대로)
W, H, L, R = S.W, S.H, 70, S.W - 150
RED, WHITE = (200, 16, 46), (255, 255, 255)
PAL = {
    "talk": {"bg": (185, 211, 230), "ink": (18, 35, 47), "sub": (51, 73, 90), "hi": RED, "card": WHITE, "bar": (13, 92, 53)},
    "quiz": {"bg": (255, 210, 31), "ink": (22, 22, 22), "sub": (74, 60, 0), "hi": (228, 0, 43), "card": WHITE, "bar": (22, 22, 22)},
    "score": {"bg": (243, 241, 234), "ink": (26, 26, 26), "sub": (102, 98, 90), "hi": (13, 107, 61), "card": WHITE, "bar": (13, 107, 61)},
    "korea": {"bg": (198, 12, 48), "ink": WHITE, "sub": (255, 226, 226), "hi": (255, 216, 74), "card": (150, 6, 34), "bar": (255, 216, 74)},
}
WHO = {"고광렬": (13, 92, 53), "고니": (29, 78, 216), "아귀": RED}


# ---------- 자료 ----------
def h2h(rep: dict) -> list[dict]:
    """최근 맞대결(최대 5). 두 팀 이름이 정확히 맞는 줄만."""
    m = rep["match"]
    names, out = {m["home"], m["away"]}, []
    for s in (m.get("data") or {}).get("head_to_head") or []:
        g = re.match(r"(\d{4}-\d{2}-\d{2}) (.+?) (\d+)-(\d+) (.+)$", str(s))
        if g and {g[2], g[5]} == names:
            out.append({"d": g[1], "h": g[2], "a": g[5], "x": int(g[3]), "y": int(g[4])})
    return out[:5]


@lru_cache(None)
def _graded() -> dict:
    """리그 이름 → 채점된 승무패 예측 (최근 순)."""
    out: dict = {}
    c = sqlite3.connect(ROOT / "data" / "ledger.sqlite")
    q = """SELECT d.match_id, d.kickoff, d.pick_1x2, r.home_goals, r.away_goals FROM decisions d JOIN results r ON r.match_id=d.match_id
           WHERE d.pick_1x2 IS NOT NULL AND d.mock=0 AND d.match_id LIKE 'AF-%' ORDER BY d.kickoff DESC, d.match_id"""
    for mid, ko, pick, x, y in c.execute(q):
        try:
            m = json.load(open(ROOT / "data" / "matches" / f"{mid}.json", encoding="utf-8"))
        except Exception:
            continue
        res = "home" if x > y else "away" if x < y else "draw"
        name = {"home": f"{m['home']} 승", "away": f"{m['away']} 승", "draw": "무승부"}[pick]
        out.setdefault(S.league_label(m.get("league", "")), []).append(
            {"h": m["home"], "a": m["away"], "x": x, "y": y, "p": name, "ok": pick == res})
    return out


def graded(league: str) -> list[dict]:
    """그 리그의 가장 최근 7경기. 맞은 것만 고르지 않는다(최근 순 그대로)."""
    try:
        return _graded().get(league, [])[:7]
    except Exception:
        return []


def choose(rep: dict) -> str:
    """이 경기의 모양. 예전 모양을 쓸 경기면 ''."""
    m = rep["match"]
    g = re.match(r"(\d{4})-(\d{2})-(\d{2})", str(m.get("kickoff", "")))
    if not g or _dt.date(*map(int, g.groups())) < FORMAT_FROM:
        return ""
    if m["home"] in S.KR_STARS or m["away"] in S.KR_STARS:
        return "korea"
    c = ["talk"] + (["quiz"] if len(h2h(rep)) >= 4 else []) + (["score"] if len(graded(S.league_label(m.get("league", "")))) >= 5 else [])
    return c[int(hashlib.sha1(str(m["id"]).encode()).hexdigest(), 16) % len(c)]


# ---------- 공통 ----------
def bg(fmt: str) -> Image.Image:
    im = Image.new("RGBA", (W, H), PAL[fmt]["bg"] + (255,))
    if fmt == "korea":
        ImageDraw.Draw(im).polygon([(0, 1230), (W, 1000), (W, H), (0, H)], fill=(11, 42, 107, 255))
    return im


def T(img, s, wt, size, col, x, y, a=1.0, anchor="l", maxw=None):
    """줄 맨 위 기준이 글자 모양에 흔들리지 않게 그린다."""
    if maxw:
        size = S.fit_size(s, wt, size, maxw)
    if a <= 0.01:
        return size
    off = S.font(wt, size).getbbox(s)[1] - S.font(wt, size).getbbox("가")[1]
    S.put(img, S.text_sprite(s, wt, size, col), x, y + off, a, anchor)
    return size


def lines(img, s, wt, size, col, x, y, maxw, n, a=1.0, lh=1.35):
    for ln in S.wrap(s, wt, size, maxw, n):
        T(img, ln, wt, size, col, x, y, a)
        y += int(size * lh)
    return y


def top(img, D, P):
    S.put(img, S.logo(72), L, 100)
    T(img, "RAISE", "Black", 40, P["ink"], L + 92, 104)
    T(img, f"{D['league']} · {D['kickoff']}", "Bold", 27, P["sub"], L + 92, 150)


def scene_verdict(img, D, t):
    P = PAL[D["fmt"]]
    top(img, D, P)
    T(img, {"quiz": "그럼 이번 경기는?", "score": "이번 경기 예측은?", "korea": "분석가들의 예측"}.get(D["fmt"], "토론 끝, 최종 결론"), "Black", 88, P["ink"], L, 270)
    T(img, f"{D['home']} vs {D['away']}", "Bold", 44, P["sub"], L, 392, maxw=R - L)
    mx = max(p for _, p, _ in D["probs"])
    for i, (lab, p, key) in enumerate(D["probs"]):
        y, e, g = 500 + i * 200, S.prog(t, 0.1 + i * 0.12), S.prog(t, 0.3 + i * 0.15, 0.8)
        hot = key == D["pick"]
        T(img, lab, "Black", 46, P["ink"], L, y, e, maxw=560)
        T(img, f"{p * 100 * g:.0f}%", "Black", 72, P["hi"] if hot else P["ink"], R, y - 16, e, "r")
        S.rrect(img, (L, y + 76, R, y + 124), 24, P["card"], e)
        S.rrect(img, (L, y + 76, L + (R - L) * p * g, y + 124), 24, P["bar"] if hot else tuple(int(a * .55 + b * .45) for a, b in zip(P["sub"], P["card"])), e)
    v = S.prog(t, 1.4, 0.35)
    box = (11, 30, 80) if D["fmt"] == "korea" else P["ink"]
    S.rrect(img, (L, 1130, R, 1330), 30, box, v)
    T(img, D["verdict"], "Black", 72, PAL["korea"]["hi"], (L + R) // 2, 1154, v, "c", maxw=R - L - 70)
    T(img, D["sub"], "Bold", 38, WHITE, (L + R) // 2, 1254, v, "c", maxw=R - L - 70)


def scene_bye(img, D, t):
    P = PAL[D["fmt"]]
    q = {"talk": ("여러분은", "누구 편이에요?"), "quiz": ("몇 번을", "골랐어요?"), "score": ("다음 채점도", "그대로 공개!"), "korea": ("스코어를", "맞혀 보세요")}[D["fmt"]]
    S.put(img, S.logo(150), W // 2, 300, 1, "c")
    T(img, q[0], "Black", 110, P["ink"], W // 2, 520, 1, "c")
    T(img, q[1], "Black", 110, P["ink"], W // 2, 660, 1, "c")
    a = S.prog(t, 0.3)
    T(img, "댓글로 알려 주세요", "Bold", 52, P["sub"], W // 2, 830, a, "c")
    b = S.prog(t, 0.6)
    S.rrect(img, (150, 1010, 520, 1130), 60, (255, 0, 51) if D["fmt"] != "korea" else WHITE, b)
    T(img, "구독", "Black", 54, WHITE if D["fmt"] != "korea" else RED, 335, 1038, b, "c")
    S.rrect(img, (560, 1010, 930, 1130), 60, (22, 22, 22), b)
    T(img, "좋아요", "Black", 54, WHITE, 745, 1038, b, "c")
    T(img, "전체 분석은 raise-fulltime.com", "Bold", 40, P["ink"], W // 2, 1230, S.prog(t, 0.9), "c")


# ---------- 1. 토론형 ----------
def scene_talk(img, D, t):
    P = PAL["talk"]
    if D["pick"]:
        k = {key: p for _, p, key in D["probs"]}[D["pick"]]
        q1, q2 = f"{D['home'] if D['pick'] == 'home' else D['away'] if D['pick'] == 'away' else ''} {'승리' if D['pick'] != 'draw' else '무승부'} {k * 100:.0f}%?".strip(), "정말일까?"
    else:
        q1, q2 = "의견이 갈렸다!", "누구 말이 맞을까?"
    T(img, q1, "Black", 100, P["hi"], L, 180, maxw=R - L + 60)
    T(img, q2, "Black", 100, P["ink"], L, 306)
    T(img, f"{D['home']} vs {D['away']} · {D['kickoff']}", "Bold", 36, P["sub"], L, 444, maxw=R - L)
    y = 524
    for i, a in enumerate([x for x in D["analysts"] if x["name"] in WHO][:3]):
        e = 1.0 if i == 0 else S.prog(t, i * 2.1, 0.3)
        if i and 0 < t - (i * 2.1 - 0.8) and e == 0:   # 입력 중 점 세 개
            S.rrect(img, (L + 118, y + 50, L + 270, y + 126), 34, WHITE, 0.8)
            for j in range(3):
                S.rrect(img, (L + 150 + j * 34, y + 80, L + 166 + j * 34, y + 96), 8, P["sub"], 0.4 + 0.6 * (int(t * 6) % 3 == j))
        S.rrect(img, (L, y, L + 96, y + 96), 34, WHO[a["name"]], e)
        T(img, a["name"][0], "Black", 46, WHITE, L + 48, y + 20, e, "c")
        T(img, a["name"], "Black", 32, P["ink"], L + 118, y - 4, e)
        ln = S.wrap(a["line"], "Bold", 36, R - L - 118 - 56, 3)
        hh = 26 + 47 * len(ln)
        yy = y + 46 + int(24 * (1 - e))
        S.rrect(img, (L + 118, yy, R, yy + hh + 58), 32, (255, 225, 77) if i == 1 else WHITE, e)
        T(img, f"{a['pick']}!", "Black", 40, P["hi"], L + 146, yy + 18, e, maxw=R - L - 180)
        for j, s in enumerate(ln):
            T(img, s, "Bold", 36, P["ink"], L + 146, yy + 68 + j * 47, e)
        y += 300


# ---------- 2. 퀴즈형 ----------
def quiz_data(rep) -> dict:
    g = h2h(rep)
    team = rep["match"]["home"]
    win = sum(1 for x in g if (x["x"] > x["y"] and x["h"] == team) or (x["y"] > x["x"] and x["a"] == team))
    seed = int(hashlib.sha1(("q" + str(rep["match"]["id"])).encode()).hexdigest(), 16)
    rest = sorted((v for v in range(len(g) + 1) if v != win), key=lambda v: hashlib.sha1(f"{seed}{v}".encode()).hexdigest())[:2]
    return {"games": g, "team": team, "win": win, "opts": sorted([win] + rest)}


def scene_quiz(img, D, t):
    P, Q = PAL["quiz"], D["quiz"]
    n, ans = len(Q["games"]), t >= 5.2
    S.rrect(img, (L, 170, L + 230, 240), 0, P["ink"])
    T(img, "축구 퀴즈", "Black", 42, P["bg"], L + 115, 178, 1, "c")
    T(img, f"최근 {n}번 맞대결에서", "Black", 78, P["ink"], L, 280, maxw=R - L + 60)
    T(img, Q["team"], "Black", 112, P["hi"], L, 386, maxw=R - L + 60)
    T(img, "몇 번 이겼을까?", "Black", 100, P["ink"], L, 530)
    T(img, f"상대: {D['away']}", "Bold", 42, P["sub"], L, 664, maxw=R - L)
    for i, v in enumerate(Q["opts"]):
        y, w = 760 + i * 170, 690
        good = ans and v == Q["win"]
        dim = 0.35 if ans and not good else 1.0
        S.rrect(img, (L, y, L + w, y + 140), 0, P["ink"], dim)
        S.rrect(img, (L + 140, y + 7, L + w - 7, y + 133), 0, (30, 160, 85) if good else WHITE, dim)
        T(img, "ABC"[i], "Black", 66, WHITE, L + 70, y + 34, dim, "c")
        T(img, "한 번도 없다" if v == 0 else f"{v}번", "Black", 66, WHITE if good else P["ink"], L + 180, y + 34, dim)
    if not ans:
        k = 3 - int(max(0, t - 2.2))
        z = 1 - S.ease(((t - 2.2) % 1) / 0.25) if t > 2.2 else 0
        r = int(92 + 16 * z)
        S.rrect(img, (R - 10 - r, 1000 - r, R - 10 + r, 1000 + r), r, P["hi"])
        T(img, str(k), "Black", 120, WHITE, R - 10, 938, 1, "c")
    a = S.prog(t, 5.4)
    s = "  ".join(f"{x['x']}-{x['y']}" for x in Q["games"])
    T(img, "정답!" if ans else "정답은 바로 뒤에!", "Black", 48, P["ink"], L, 1290)
    if ans:
        T(img, f"{Q['team']} {Q['win']}승", "Black", 48, P["hi"], L + 150, 1290, a, maxw=R - L - 150)
        T(img, f"최근 점수(홈-원정) {s}", "Bold", 34, P["sub"], L, 1370, a, maxw=R - L)


# ---------- 3. 결과 공개형 ----------
def scene_score(img, D, t):
    P, G = PAL["score"], D["graded"]
    n, step, st = len(G), 0.62, 0.5
    shown = min(n, max(0, int((t - st) / step) + 1)) if t >= st else 0
    done = t > st + step * n + 0.2
    S.rrect(img, (L, 170, R, 180), 0, P["ink"])
    T(img, f"{D['league']} 최근 예측 채점", "Bold", 44, P["ink"], L, 206, maxw=R - L)
    if done:
        T(img, f"{n}경기 중 {sum(x['ok'] for x in G)}개 적중", "Black", 108, P["hi"], L, 284, maxw=R - L)
    else:
        T(img, f"{n}경기, 몇 개 맞혔을까?", "Black", 92, P["ink"], L, 292, maxw=R - L)
    for i, x in enumerate(G):
        y = 452 + i * 132
        S.rrect(img, (L, y, R, y + 3), 0, (201, 197, 184))
        T(img, f"{x['h']} vs {x['a']}", "Black", 40, P["ink"], L, y + 18, maxw=560)
        T(img, f"우리 예측: {x['p']}", "Bold", 30, P["sub"], L, y + 76, maxw=560)
        if i < shown:
            T(img, f"{x['x']}-{x['y']}", "Black", 54, P["ink"], R - 190, y + 30, 1, "c")
            z = S.prog(t, st + i * step, 0.2)
            lay = Image.new("RGBA", (84, 84), (0, 0, 0, 0))
            d = ImageDraw.Draw(lay)
            if x["ok"]:
                d.ellipse((6, 6, 78, 78), outline=P["hi"] + (255,), width=14)
            else:
                d.line((14, 14, 70, 70), fill=RED + (255,), width=15)
                d.line((70, 14, 14, 70), fill=RED + (255,), width=15)
            S.put(img, lay, R - 84, y + 24, z)
        else:
            T(img, "?", "Black", 54, (180, 175, 162), R - 42, y + 30, 1, "c")
    T(img, "틀린 것도 그대로 보여드려요", "Black", 40, P["ink"], L, 1420, S.prog(t, st + step * n + 0.3))


# ---------- 4. 한국 선수형 ----------
def scene_korea(img, D, t):
    P = PAL["korea"]
    T(img, "코리안리거 출격", "Black", 60, P["hi"], L, 190)
    T(img, D["star"], "Black", 290, WHITE, L - 8, 290, maxw=R - L + 60)
    T(img, "팀, 이길 수 있을까?", "Black", 92, WHITE, L, 650, maxw=R - L + 60)
    for i, nm in enumerate((D["home"], D["away"])):
        e = S.prog(t, 0.5 + i * 0.3)
        star = nm in S.KR_STARS
        T(img, nm, "Black", 84, P["hi"] if star else WHITE, L + int(120 * (1 - e)), 1130 + i * 116, e, maxw=R - L)
    T(img, f"{D['league']} · {D['kickoff']}", "Bold", 40, WHITE, L, 1376, S.prog(t, 1.1), maxw=R - L)


FIRST = {"talk": (scene_talk, 8.6), "quiz": (scene_quiz, 8.4), "score": (scene_score, 7.4), "korea": (scene_korea, 4.4)}
STILL_T = {"talk": 8.0, "quiz": 1.0, "score": 0.3, "korea": 3.0}   # 썸네일 순간: 퀴즈·채점은 답을 숨긴 화면


def load(path: str, fmt: str | None = None) -> dict | None:
    rep = json.load(open(path, encoding="utf-8"))
    fmt = fmt or choose(rep)
    if not fmt:
        return None
    D = S.load(path)
    D["fmt"] = fmt
    if fmt == "quiz":
        D["quiz"] = quiz_data(rep)
    elif fmt == "score":
        D["graded"] = graded(D["league"])
    elif fmt == "korea":
        D["star"] = "·".join(S.KR_STARS[t] for t in (D["home"], D["away"]) if t in S.KR_STARS)
    return D


def scenes(D) -> list:
    fn, dur = FIRST[D["fmt"]]
    if D["fmt"] == "score":
        dur = 0.5 + 0.62 * len(D["graded"]) + 2.4
    return [("first", fn, dur), ("verdict", scene_verdict, 4.0), ("end", scene_bye, 2.8)]


def frame(fn, D, t, dur) -> Image.Image:
    im = bg(D["fmt"])
    fn(im, D, t)
    S.risk_bar(im)
    return im.convert("RGB")


def thumbnail(D) -> Image.Image:
    fn, dur = FIRST[D["fmt"]]
    return frame(fn, D, STILL_T[D["fmt"]], dur)
