"""축구: xG 기반 포아송 득점 모델."""
from __future__ import annotations

import math
import re

from ..models import Match
from .base import SportModule, score_matrix, summarize_matrix


class Soccer(SportModule):
    name = "soccer"
    label = "축구"

    def expected_goals(self, match: Match) -> tuple[float, float]:
        """기대득점 계산. stats.basis 로 두 방식을 고른다.

        - "venue" (기본): 홈팀의 홈 경기 xG, 원정팀의 원정 경기 xG 를 쓴다.
          홈 기대득점 = 홈팀 홈 xG 득점 x 원정팀 원정 xG 실점 / 리그 평균 홈 득점
        - "overall": 시즌 전체 경기당 xG 를 쓰고, 홈 이점은 리그 평균 홈/원정 득점 비율로 넣는다.
          홈 기대득점 = (홈팀 xG 득점 / 리그 평균) x (원정팀 xG 실점 / 리그 평균) x 리그 평균 홈 득점
        """
        stats = match.data["stats"]
        avg = match.data.get("league_avg", {})
        lh = float(avg.get("home_goals", 1.5))
        la = float(avg.get("away_goals", 1.2))
        h, a = stats["home"], stats["away"]
        if stats.get("basis") == "overall":
            lall = float(avg.get("all_goals", (lh + la) / 2))
            lam_home = float(h["xg_for"]) / lall * float(a["xg_against"]) / lall * lh
            lam_away = float(a["xg_for"]) / lall * float(h["xg_against"]) / lall * la
        else:
            lam_home = float(h["xg_for"]) * float(a["xg_against"]) / lh
            lam_away = float(a["xg_for"]) * float(h["xg_against"]) / la
        return lam_home, lam_away

    def base_model(self, match: Match, line: float) -> dict:
        lam_h, lam_a = self.expected_goals(match)
        probs, over = summarize_matrix(score_matrix(lam_h, lam_a), line)
        detail = (
            f"예상 득점 {match.home} {lam_h:.2f} : {lam_a:.2f} {match.away}\n"
            f"승 {probs['home']:.1%} / 무 {probs['draw']:.1%} / 패 {probs['away']:.1%}\n"
            f"총 득점 {line} 오버 {over:.1%} / 언더 {1 - over:.1%}\n"
            "주의: 이 모델은 라인업, 동기, 일정, 전술 상성을 반영하지 않습니다. 무승부를 약간 과소평가하는 경향이 있습니다."
        )
        return {"probs": probs, "over_prob": over, "lambdas": (lam_h, lam_a), "detail": detail}

    # ---------- 새 기초 계산 (12/31, 운영자 화면에만 나란히 보여 줌 · 분석가에게는 아직 안 줌) ----------
    # 홈·원정 경기 득실(표본 적음)에 순위표의 시즌 전체 득실차를 70% 섞고, 0-0·1-1 을 조금 더 자주 나오게 고친다.
    # 지난 687경기 시험(로그 손실, 낮을수록 정확): 앞 절반 1.040→1.024, 뒤 절반 1.096→1.064
    SEASON_W, SHRINK, SEASON_K, LOW_RHO = 0.7, 6, 14, -0.05
    _TABLE = re.compile(r"(\d+)승\s*(\d+)무\s*(\d+)패, 득실 ([+-]?\d+)")

    def season_model(self, match: Match, line: float) -> dict | None:
        d = match.data or {}
        stats, avg = d.get("stats") or {}, d.get("league_avg") or {}
        rows = self._TABLE.findall(d.get("table") or "")
        if len(rows) != 2 or stats.get("basis", "venue") != "venue" or not stats.get("home") or not stats.get("away"):
            return None
        lh, la = float(avg.get("home_goals") or 1.5), float(avg.get("away_goals") or 1.2)

        def adj(t: dict, raw: str, fallback: str, mean: float) -> float:
            n = float(t.get("played") or 0)
            return (float(t[raw]) * n + mean * self.SHRINK) / (n + self.SHRINK) if t.get(raw) is not None else float(t[fallback])

        h, a = stats["home"], stats["away"]
        v_h = adj(h, "raw_goals_for", "xg_for", lh) * adj(a, "raw_goals_against", "xg_against", lh) / lh
        v_a = adj(a, "raw_goals_for", "xg_for", la) * adj(h, "raw_goals_against", "xg_against", la) / la
        sup = [int(gd) / (int(w) + int(dr) + int(lo) + self.SEASON_K) for w, dr, lo, gd in rows]
        diff = sup[0] - sup[1] + lh - la
        s_h, s_a = max(.25, (lh + la + diff) / 2), max(.25, (lh + la - diff) / 2)
        lam_h = max(.15, math.exp((1 - self.SEASON_W) * math.log(max(v_h, .01)) + self.SEASON_W * math.log(s_h)))
        lam_a = max(.15, math.exp((1 - self.SEASON_W) * math.log(max(v_a, .01)) + self.SEASON_W * math.log(s_a)))
        m, r = score_matrix(lam_h, lam_a), self.LOW_RHO
        m[0][0] *= 1 - lam_h * lam_a * r
        m[0][1] *= 1 + lam_h * r
        m[1][0] *= 1 + lam_a * r
        m[1][1] *= 1 - r
        total = sum(map(sum, m))
        probs, over = summarize_matrix([[x / total for x in row] for row in m], line)
        return {"probs": probs, "over_prob": over, "lambdas": (lam_h, lam_a)}
