"""한 리그·한 주 경기를 모아 가로 롱폼 영상(1920x1080, 30fps)을 만든다. 목소리 없음(시험판).

사용: python tools/make_longform.py <리그 이름 앞부분> <시작일> <끝일> <출력 폴더>
  예) python tools/make_longform.py 프리미어리그 2026-11-28 2026-11-30 /tmp/lf
출력: 영상(…mp4), 썸네일(…jpg), 유튜브 설명·챕터(…txt)

장면: 오프닝 → 한눈에 보기(표) → 경기마다 [확률·골] [분석가 4명] (빅매치는 [핵심 근거] 하나 더) → 마무리.
장면은 정지 화면 + 짧은 페이드 (한 장면 = 한 파일, 같은 설정으로 이어 붙임). 모든 화면 아래 위험성 안내.
"""
from __future__ import annotations

import glob
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw

sys.path.insert(0, os.path.dirname(__file__))
import make_short as S  # noqa: E402  (글꼴·글자·로고·분석 읽기 재사용)

W, H, FPS = 1920, 1080, 30
ROOT = Path(__file__).resolve().parent.parent
L, R = 110, W - 110
BIG = ["아스널", "첼시", "리버풀", "맨체스터 시티", "맨체스터 유나이티드", "토트넘", "레알 마드리드", "바르셀로나",
       "바이에른 뮌헨", "도르트문트", "파리 생제르맹", "인테르", "AC 밀란", "유벤투스", "울산 HD", "전북 현대", "FC 서울"]


def bg() -> Image.Image:
    im = Image.new("RGBA", (W, H), S.PITCH_D + (255,))
    top = Image.new("RGBA", (W, H), S.PITCH + (255,))
    im = Image.composite(im, top, Image.linear_gradient("L").rotate(90, expand=True).resize((W, H)))
    d = ImageDraw.Draw(im)
    line = (255, 255, 255, 18)
    lay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    ld = ImageDraw.Draw(lay)
    ld.rectangle((40, 40, W - 40, H - 40), outline=line, width=3)
    ld.line((W // 2, 40, W // 2, H - 40), fill=line, width=3)
    ld.ellipse((W // 2 - 150, H // 2 - 150, W // 2 + 150, H // 2 + 150), outline=line, width=3)
    for x in range(0, W, 220):
        ld.rectangle((x, 0, x + 110, H), fill=(255, 255, 255, 6))
    im.alpha_composite(lay)
    del d
    return im


def risk(img) -> None:
    y = H - 92
    S.rrect(img, (40, y, W - 40, y + 62), 18, (0, 0, 0, 150))
    t = f"{S.RISK[0]}   |   {S.RISK[1]}"
    S.text(img, t, "Bold", S.fit_size(t, "Bold", 26, W - 140), S.CHALK, W // 2, y + 14, 1, "c")


def head(img, sub: str) -> None:
    S.put(img, S.logo(64), L, 56)
    S.text(img, "RAISE 분석팀", "Black", 34, S.CHALK, L + 82, 60)
    S.text(img, sub, "Medium", 26, S.MUTED, L + 82, 102)


# ---------- 장면 ----------
def sc_intro(D, league, period):
    img = bg()
    S.put(img, S.logo(200), W // 2, 150, 1, "c")
    S.text(img, f"{league} 승부 예측", "Black", 96, S.CHALK, W // 2, 400, 1, "c")
    S.text(img, period, "Bold", 48, S.GOLD, W // 2, 530, 1, "c")
    S.text(img, f"AI 분석가 4명 · {len(D)}경기 전부", "Medium", 40, S.MUTED, W // 2, 610, 1, "c")
    return img


def sc_overview(D, league, period):
    img = bg()
    head(img, f"{league} · {period}")
    S.text(img, "한눈에 보기", "Black", 60, S.CHALK, L, 160)
    cols = (L, L + 320, L + 1080, L + 1480)
    y = 270
    for c, t in zip(cols, ("킥오프", "경기", "승무패 예측", "골")):
        S.text(img, t, "Bold", 28, S.MUTED, c, y)
    rowh = min(64, int((H - 120 - y - 50) / max(len(D), 1)))
    for i, d in enumerate(D):
        yy = y + 50 + i * rowh
        if i % 2 == 0:
            S.rrect(img, (L - 16, yy - 8, R + 16, yy + rowh - 10), 12, (0, 0, 0, 55))
        sz = max(24, min(34, rowh - 22))
        S.text(img, d["kickoff"], "Medium", sz, S.CHALK, cols[0], yy)
        m = f"{d['home']} vs {d['away']}"
        S.text(img, m, "Bold", S.fit_size(m, "Bold", sz, 720), S.CHALK, cols[1], yy)
        v = d["verdict"]
        S.text(img, v, "Bold", S.fit_size(v, "Bold", sz, 390), S.GOLD, cols[2], yy)
        S.text(img, d["ou_label"], "Bold", sz, S.CHALK, cols[3], yy)
    return img


def sc_probs(d, idx, n):
    img = bg()
    head(img, f"{d['league']} · {d['kickoff']} · {idx}/{n}")
    S.text(img, d["home"], "Black", S.fit_size(d["home"], "Black", 84, 760), S.CHALK, W // 2 - 90, 170, 1, "r")
    S.rrect(img, (W // 2 - 60, 180, W // 2 + 60, 260), 30, S.GOLD)
    S.text(img, "VS", "Black", 48, S.INK, W // 2, 190, 1, "c")
    S.text(img, d["away"], "Black", S.fit_size(d["away"], "Black", 84, 760), S.CHALK, W // 2 + 90, 170)
    y0, maxw = 340, R - L - 360
    top = max(p for _, p, _ in d["probs"])
    for i, (label, p, key) in enumerate(d["probs"]):
        y = y0 + i * 112
        S.text(img, label, "Bold", S.fit_size(label, "Bold", 38, 330), S.CHALK, L, y + 14)
        S.rrect(img, (L + 360, y, R, y + 76), 24, (0, 0, 0, 80))
        col = S.GOLD if key == d["pick"] else (S.CHALK if key != "draw" else S.MUTED)
        w = int(maxw * p / max(top, 0.01) * 0.94)
        S.rrect(img, (L + 360, y, L + 360 + w, y + 76), 24, col)
        S.text(img, f"{p * 100:.0f}%", "Black", 50, S.INK, L + 360 + w - 22, y + 8, 1, "r")
    y = y0 + 3 * 112 + 20
    S.rrect(img, (L, y, W // 2 - 20, y + 150), 24, (0, 0, 0, 90))
    S.text(img, "분석팀 결론", "Medium", 30, S.MUTED, L + 30, y + 20)
    S.text(img, f"{d['verdict']} · {d['sub']}", "Black", S.fit_size(f"{d['verdict']} · {d['sub']}", "Black", 46, W // 2 - L - 80), S.GOLD, L + 30, y + 64)
    S.rrect(img, (W // 2 + 20, y, R, y + 150), 24, (0, 0, 0, 90))
    S.text(img, "골 예측", "Medium", 30, S.MUTED, W // 2 + 50, y + 20)
    g = f"{d['ou_label']} ({d['ou_desc']}) · {d['ou_prob'] * 100:.0f}%"
    S.text(img, g, "Black", S.fit_size(g, "Black", 46, R - W // 2 - 90), S.CHALK, W // 2 + 50, y + 64)
    return img


def sc_analysts(d, idx, n):
    img = bg()
    head(img, f"{d['home']} vs {d['away']} · {idx}/{n}")
    S.text(img, "분석가 4명의 처음 → 최종 의견", "Black", 52, S.CHALK, L, 160)
    y = 260
    for a in d["analysts"][:4]:
        S.rrect(img, (L, y, R, y + 150), 22, (0, 0, 0, 80))
        S.text(img, a["name"], "Black", 44, S.CHALK, L + 30, y + 18)
        S.text(img, a["style"], "Medium", 26, S.MUTED, L + 30, y + 78)
        x = L + 330
        changed = a["first_key"] != a["pick_key"]
        S.text(img, a["first"], "Bold", S.fit_size(a["first"], "Bold", 36, 330), S.MUTED if changed else S.CHALK, x, y + 22)
        S.text(img, "→", "Black", 40, S.MUTED, x + 350, y + 18)
        S.text(img, a["pick"] + (" (바뀜)" if changed else ""), "Black", S.fit_size(a["pick"], "Black", 40, 420),
               S.GOLD if changed else S.CHALK, x + 410, y + 20)
        S.text(img, a["ou"], "Bold", 32, S.CHALK, R - 30, y + 24, 1, "r")
        ln = S.wrap(a["line"], "Medium", 28, R - L - 360, 1)
        if ln:
            S.text(img, ln[0], "Medium", 28, S.MUTED, x, y + 88)
        y += 168
    return img


def sc_reasons(d, idx, n):
    img = bg()
    head(img, f"{d['home']} vs {d['away']} · 빅매치 핵심 근거")
    S.text(img, "왜 이렇게 봤나", "Black", 56, S.CHALK, L, 160)
    y = 270
    for a in d["analysts"][:4]:
        lines = S.wrap(a["line"], "Medium", 34, R - L - 280, 2)
        S.text(img, a["name"], "Black", 38, S.GOLD, L, y)
        for j, ln in enumerate(lines):
            S.text(img, ln, "Medium", 34, S.CHALK, L + 240, y + j * 48)
        y += 70 + 48 * max(1, len(lines) - 1) + 30
    if d.get("goal_reason"):
        g = S.wrap("골: " + d["goal_reason"], "Bold", 32, R - L, 1)
        S.text(img, g[0], "Bold", 32, S.MUTED, L, min(y, H - 170))
    return img


def sc_outro(D, league, period):
    img = bg()
    S.put(img, S.logo(150), W // 2, 160, 1, "c")
    S.text(img, "경기별 자세한 분석은", "Bold", 52, S.CHALK, W // 2, 380, 1, "c")
    S.text(img, S.SITE, "Black", 92, S.GOLD, W // 2, 460, 1, "c")
    S.text(img, "구독하고 다음 라운드 예측도 받아보세요", "Medium", 42, S.MUTED, W // 2, 620, 1, "c")
    return img


# ---------- 만들기 ----------
def still(img: Image.Image, dur: float, out: str) -> None:
    risk(img)
    png = out + ".png"
    img.convert("RGB").save(png)
    fade = f"fade=t=in:st=0:d=0.3,fade=t=out:st={dur - 0.3:.2f}:d=0.3"
    tmp = out + ".part.mp4"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(FPS), "-i", png,
                    "-vf", f"format=yuv420p,loop=-1:1,trim=duration={dur},{fade}",
                    "-c:v", "libx264", "-crf", "20", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-r", str(FPS), tmp], check=True)
    os.replace(tmp, out)


def pick(league: str, d0: str, d1: str) -> list[tuple[str, dict]]:
    out = []
    for f in glob.glob(str(ROOT / "reports" / "*.json")):
        try:
            m = json.load(open(f, encoding="utf-8"))["match"]
        except Exception:
            continue
        if m.get("league", "").startswith(league) and d0 <= m.get("kickoff", "")[:10] <= d1:
            out.append((m["kickoff"], f))
    return [(k, S.load(f)) for k, f in sorted(out)]


def main() -> None:
    league, d0, d1, outdir = sys.argv[1:5]
    rows = pick(league, d0, d1)
    if not rows:
        raise SystemExit("경기가 없어요")
    D = [d for _, d in rows]
    rnd = re.search(r"(\d+)\s*$", json.load(open(glob.glob(str(ROOT / 'reports' / '*.json'))[0]))["match"]["league"] or "")
    period = f"{int(d0[5:7])}/{int(d0[8:])} ~ {int(d1[5:7])}/{int(d1[8:])}"
    Path(outdir).mkdir(parents=True, exist_ok=True)
    big = max(D, key=lambda d: (d["home"] in BIG) + (d["away"] in BIG))
    plan = [("오프닝", sc_intro(D, league, period), 6), ("한눈에 보기", sc_overview(D, league, period), 16)]
    for i, d in enumerate(D, 1):
        plan.append((f"{d['home']} vs {d['away']}", sc_probs(d, i, len(D)), 13))
        plan.append(("", sc_analysts(d, i, len(D)), 15))
        if d is big:
            plan.append(("", sc_reasons(d, i, len(D)), 14))
    plan.append(("마무리", sc_outro(D, league, period), 8))
    name = f"{league} {d0[5:].replace('-', '')}-{d1[5:].replace('-', '')} 예측"
    chapters, t = [], 0.0
    with tempfile.TemporaryDirectory() as td:
        parts = []
        for i, (title, img, dur) in enumerate(plan):
            if title:
                chapters.append(f"{int(t // 60)}:{int(t % 60):02d} {title}")
            f = os.path.join(td, f"{i:03d}.mp4")
            still(img, dur, f)
            parts.append(f)
            t += dur
        lst = os.path.join(td, "list.txt")
        open(lst, "w").write("".join(f"file '{p}'\n" for p in parts))
        joined = os.path.join(td, "joined.mp4")
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", joined], check=True)
        out = os.path.join(outdir, f"{name} - 영상(업로드용).mp4")
        tmp = out + ".part.mp4"
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", joined, "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo",
                        "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-shortest", "-movflags", "+faststart", tmp], check=True)
        os.replace(tmp, out)
    thumb = bg()
    S.put(thumb, S.logo(170), L, 90)
    S.text(thumb, f"{league}", "Black", 120, S.CHALK, L, 330)
    S.text(thumb, f"{len(D)}경기 전부 예측", "Black", 120, S.GOLD, L, 480)
    S.text(thumb, f"{big['home']} vs {big['away']} 포함 · {period}", "Bold", 52, S.CHALK, L, 660)
    S.text(thumb, "AI 분석가 4명", "Bold", 56, S.MUTED, L, 760)
    thumb.convert("RGB").save(os.path.join(outdir, f"{name} - 썸네일 그림.jpg"), quality=90)
    desc = (f"{league} {period} {len(D)}경기 AI 승부 예측 | RAISE\n\n"
            f"AI 분석가 4명이 경기마다 승무패 확률과 골 수를 예측했어요.\n경기별 자세한 분석: https://raise-fulltime.com/yt\n\n"
            + "\n".join(chapters) + "\n\n※ 예측은 참고용이에요. 결과를 보장하지 않으며 베팅을 권하지 않아요. 도박 문제 상담 1336\n\n"
            f"#{league.replace(' ', '')} #승부예측 #축구분석 #해외축구 #AI예측")
    open(os.path.join(outdir, f"{name} - 유튜브 설명.txt"), "w", encoding="utf-8").write(desc)
    print(f"{out}\n길이 {t / 60:.1f}분, 장면 {len(plan)}개\n" + "\n".join(chapters))
    del rnd


if __name__ == "__main__":
    main()
