"""분석 흐름: 자료 준비 → 독립 분석 → 토론 → 가중 투표 → (팀장 코멘트)."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from string import Template

from .config import Company, Member
from .ledger import Ledger
from .models import OU, OUTCOMES, Decision, Match, Opinion, extract_json
from .odds import implied_probs
from .sports import get_sport
from .voting import decide, hold_without_majority


_PROBS = {"type": "object", "properties": {k: {"type": "number"} for k in ("home", "draw", "away")},
          "required": ["home", "draw", "away"], "additionalProperties": False}
_TEXTS = {"type": "array", "items": {"type": "string"}}
_OPINION = {
    "probs": _PROBS,
    "pick_1x2": {"type": "string", "enum": ["home", "draw", "away"]},
    "over_prob": {"type": "number"},
    "over_probs": {"type": "object", "properties": {k: {"type": "number"} for k in ("2.5", "3.5", "4.5")},
                   "required": ["2.5", "3.5", "4.5"], "additionalProperties": False},
    "pick_ou": {"type": "string", "enum": ["over", "under"]},
    "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
    "key_reasons": _TEXTS,
    "risks": _TEXTS,
    "summary": {"type": "string"},
}
_REQ = ["probs", "pick_1x2", "over_prob", "over_probs", "pick_ou", "confidence", "key_reasons", "risks", "summary"]
SCHEMAS = {
    "initial": {"type": "object", "properties": _OPINION, "required": _REQ, "additionalProperties": False},
    "debate": {"type": "object",
               "properties": {"rebuttal": {"type": "string"}, "concession": {"type": "string"},
                              "changed": {"type": "string"}, **_OPINION},
               "required": ["rebuttal", "concession", "changed", *_REQ], "additionalProperties": False},
    "lead": {"type": "object", "properties": {"headline": {"type": "string"}, "comment": {"type": "string"}},
             "required": ["headline", "comment"], "additionalProperties": False},
    # 예전 분석의 기준점을 바꿀 때: 세 기준점 오버 확률만 보충 (aa/lines.py supplement)
    "supplement": {"type": "object", "properties": {st: {"type": "object", "properties": {k: {"type": "number"} for k in ("2.5", "3.5", "4.5")},
                                                          "required": ["2.5", "3.5", "4.5"], "additionalProperties": False}
                                                     for st in ("initial", "final")},
                   "required": ["initial", "final"], "additionalProperties": False},
}


@dataclass
class AnalysisRun:
    match: Match
    decision: Decision
    initial: list[Opinion]
    final: list[Opinion]
    base: dict
    market_1x2: dict
    market_ou: dict
    margin_1x2: float
    engine: str


def _template(company: Company, name: str) -> Template:
    return Template((company.base_dir / "prompts" / f"{name}.md").read_text(encoding="utf-8"))


def _system(company: Company, member: Member) -> str:
    return (
        f"{member.persona()}\n\n---\n당신은 {company.name} 의 직원입니다. 모든 답은 한국어로 씁니다. "
        "주어진 자료 밖의 사실을 지어내지 않습니다."
    )


def _market_text(match: Match, m1: dict, margin: float, mou: dict, line: float) -> str:
    o = match.odds
    parts = []
    if m1:
        parts.append(
            f"승 {m1['home']:.1%} / 무 {m1['draw']:.1%} / 패 {m1['away']:.1%} "
            f"(배당 {o['home']} / {o['draw']} / {o['away']}, 마진 {margin:.1%})"
        )
    else:
        parts.append("승무패 배당 자료 없음")
    if mou:
        parts.append(f"총 득점 {line} 오버 {mou['over']:.1%} / 언더 {mou['under']:.1%} (배당 {o['over']} / {o['under']})")
    else:
        parts.append("언더/오버 배당 자료 없음")
    if o.get("movement"):
        parts.append(f"배당 흐름: {o['movement']}")
    return "\n".join(parts)


# 1차 분석 때 분석가마다 다른 눈으로 보게 하는 지시 (11/29: 4명이 90% 같은 선택 → 보는 자료와 초점을 나눔).
# model 만 기초 모델 숫자를 보고, field·common 은 숫자 없이 자기 근거로 먼저 판단한다. 토론 때는 모두 같은 자료를 본다.
VIEWS = {
    "model": "당신은 기초 득점 모델과 시즌 기록(득실점·홈원정 성적)을 중심으로 판단하는 역할입니다.",
    "field": ("당신은 숫자 모델 대신 현장 정보로 판단하는 역할입니다. 결장자·예상 라인업·관련 뉴스·최근 경기 내용과 흐름을 "
              "가장 무겁게 보세요. 기초 모델 숫자는 일부러 보여 주지 않습니다. 모델이 놓치는 변수를 찾아 당신만의 가능성을 내세요."),
    "contra": ("당신은 반대 시나리오 담당입니다. 시장과 모델이 가장 유력하게 보는 결과가 60% 미만이면, 그 결과가 안 나올 경로"
               "(무승부·이변)를 구체적 근거(맞대결, 이변 기록, 일정, 동기)로 반드시 따져 key_reasons 에 쓰세요. "
               "근거가 약하면 다수와 같은 쪽을 골라도 되지만, 그 경우에도 반대 결과의 가능성을 얼마로 봤는지 밝히세요."),
    "common": ("당신은 일반 팬의 상식으로 판단하는 역할입니다. 순위표와 최근 5경기 흐름, 홈·원정 정도만 보고 판단하세요. "
               "기초 모델 숫자는 일부러 보여 주지 않습니다."),
}


def view_text(view: str, base_probs: dict, market_probs: dict) -> str:
    """분석가별 1차 지시. 12/6: 아귀(contra)는 '박빙' 경기면 무승부만 적극 검토하라는 지시를 덧붙인다(역배는 따지지 않음, 사장님 결정).
    박빙 = 모델 1순위 팀과 시장 1순위 팀이 엇갈리거나, 모델의 1·2위 확률 차가 10%p 미만.
    (12/6 기준 엇갈림 경기 무승부 32~38%, 전체 평균 24%)"""
    txt = VIEWS.get(view, VIEWS["model"])
    if view != "contra":
        return txt
    try:
        bp = {k: float(base_probs.get(k) or 0) for k in ("home", "draw", "away")}
        mp = {k: float((market_probs or {}).get(k) or 0) for k in ("home", "draw", "away")}
        top = sorted(bp, key=bp.get, reverse=True)
        b_fav = max(("home", "away"), key=bp.get)
        m_fav = max(("home", "away"), key=mp.get) if any(mp.values()) else b_fav
        close = bp[top[0]] - bp[top[1]] < 0.10
        split = b_fav != m_fav
    except Exception:
        return txt
    if not (close or split):
        return txt
    why = "모델 1순위 팀과 시장 1순위 팀이 서로 다릅니다" if split else "모델이 본 1·2위 결과 확률 차가 10%p 미만입니다"
    return txt + (f" 【박빙 경기】 {why}. 우리 기록에서 이런 경기는 무승부가 32~38%(전체 평균 24%)였습니다. "
                  "이 경기에서는 역배는 따지지 말고 무승부만 정배보다 먼저, 적극적으로 검토하세요. "
                  "무승부 근거가 서면 망설이지 말고 무를 고르세요. 근거가 약하면 정배를 골라도 됩니다.")


NO_MODEL = "(이 분석가에게는 기초 모델 숫자를 보여 주지 않습니다. 경기 자료만으로 당신의 관점에서 가능성을 내세요. 숫자는 토론 때 동료 의견으로 보게 됩니다.)"

BLIND_MARKET = ("(1차 분석에서는 배당을 일부러 보여 주지 않습니다. 시장이 누구를 밀고 있는지 짐작해 맞추지 말고, "
                "자료와 당신의 관점만으로 가능성을 내세요. 배당은 토론 때 공개됩니다.)")


def _ask(client, company: Company, member: Member, stage: str, prompt: str, ctx: dict) -> dict:
    ctx = {**ctx, "member_id": member.id, "stage": stage, "model": member.model, "schema": SCHEMAS.get(stage)}
    system = _system(company, member)
    last_err: Exception | None = None
    for attempt in range(2):
        text = client.complete(system, prompt if attempt == 0 else prompt + "\n\n반드시 JSON 객체 하나만 출력하세요.", ctx)
        try:
            return extract_json(text)
        except Exception as e:  # 형식이 깨지면 한 번 더 요청
            last_err = e
            print(f"[{member.name} {stage}] 답변 형식 오류: {e} / 답변 앞부분: {text[:300]!r}")
    raise RuntimeError(f"{member.name} 의 답변을 읽지 못했습니다: {last_err}")


def analyze(company: Company, match: Match, client, ledger: Ledger, dept_id: str | None = None) -> AnalysisRun:
    dept = company.department(dept_id) if dept_id else company.department_for_sport(match.sport)
    if not dept.active:
        raise RuntimeError(f"{dept.name} 은 아직 비활성 부서입니다.")
    sport = get_sport(match.sport)
    # 기준점: 운영자가 고른 값 → 시장이 반반에 가까운 값 → 기초 모델 (aa/lines.py)
    from . import lines as LN

    pre = sport.base_model(match, float(match.odds.get("line") or dept.over_under_line))
    line = LN.start_line(match.odds, LN.load(company.base_dir).get(match.id), pre.get("lambdas"))
    match.odds = LN.odds_for(match.odds, line)
    voters = company.analysts(dept.id) or company.voters(dept.id)   # 분석·토론 참여자 (투표 안 하는 사람 포함)
    voting = {m.id for m in company.voters(dept.id)}
    if not voting:
        raise RuntimeError(f"{dept.name} 에 투표할 분석가가 없습니다.")

    # 경기에 영향 줄 최근 뉴스(감독·부상·이적·징계)가 있으면 분석가 자료에 넣는다 (aa/news.py 가 3시간마다 모음)
    try:
        from .news import brief_lines, for_match

        nws = for_match(company.base_dir, match.id, match.data.get("home_en", ""), match.data.get("away_en", ""),
                        match.home, match.away)
        if nws:
            match.data["관련 뉴스 (자동 수집 · 제목 기준 요약, 사실 확인 필요)"] = brief_lines(nws)
    except Exception:  # 뉴스가 없거나 깨져도 분석은 그대로
        pass
    # 12/8: 분석하는 시점에 빠진 자료를 다시 적는다 (수집 뒤에 배당이 들어왔을 수 있음). 분석가가 그대로 읽는다.
    try:
        from .collect import missing_data

        match.data["빠진 자료"] = missing_data({**match.data, "odds": match.odds, "home": match.home, "away": match.away}) or "없음"
    except Exception:
        pass
    base = sport.base_model(match, line)
    m1, margin = implied_probs(match.odds, OUTCOMES)
    mou, _ = implied_probs(match.odds, OU)
    brief = sport.brief(match)
    market = _market_text(match, m1, margin, mou, line)
    ctx = {
        "base_probs": base["probs"],
        "base_over": base["over_prob"],
        "market_probs": m1,
        "odds": match.odds,
        "data": match.data,
    }

    # 1) 독립 분석: 서로의 의견을 모른 채 동시에
    t_init = _template(company, "analysis")

    def initial(member: Member) -> Opinion:
        view = member.view if member.view in VIEWS else "model"
        prompt = t_init.safe_substitute(
            member_name=member.name, member_title=member.title, match_brief=brief,
            base_model=base["detail"] if view in ("model", "contra") else NO_MODEL,
            market=market if member.sees_market else BLIND_MARKET, line=line, view=view_text(view, base["probs"], m1),
        )
        return Opinion.from_dict(member.id, member.name, "initial",
                                 {**_ask(client, company, member, "initial", prompt, ctx), "_line": line})

    with ThreadPoolExecutor(max_workers=min(8, len(voters))) as ex:
        first = list(ex.map(initial, voters))

    # 2) 토론: 다른 사람의 첫 분석을 읽고 반박·수정
    t_deb = _template(company, "debate")

    def debate(pair: tuple[Member, Opinion]) -> Opinion:
        member, own = pair
        others = [o for o in first if o.member_id != member.id]
        prompt = t_deb.safe_substitute(
            member_name=member.name, member_title=member.title, match_brief=brief, market=market,
            own_opinion=own.short(), others="\n\n".join(o.short() for o in others) or "(동료 없음)", line=line,
        )
        d = _ask(client, company, member, "debate", prompt,
                 {**ctx, "own": own.to_dict(), "others": [o.to_dict() for o in others]})
        return Opinion.from_dict(member.id, member.name, "debate", {**d, "_line": line})

    with ThreadPoolExecutor(max_workers=min(8, len(voters))) as ex:
        final = list(ex.map(debate, zip(voters, first)))

    # 3) 가중 투표
    weights = ledger.weights(company, dept.id)
    one, ou = decide([o for o in final if o.member_id in voting], weights, company.policy, match.odds, m1, mou)
    one = hold_without_majority(one, [o.pick_1x2 for o in final])   # 12/11: 4명 중 3명 이상 일치해야 확정
    ou = hold_without_majority(ou, [o.pick_ou for o in final])
    decision = Decision(match_id=match.id, department=dept.id, one_x_two=one, over_under=ou, line=line, weights=weights)

    # 4) 팀장이 있으면 최종 코멘트
    lead = company.lead(dept.id)
    if lead:
        from .report import decision_text

        prompt = _template(company, "lead_summary").safe_substitute(
            member_name=lead.name, member_title=lead.title, match_title=match.title,
            decision=decision_text(decision), opinions="\n\n".join(o.short() for o in final),
        )
        d = _ask(client, company, lead, "lead", prompt, ctx)
        decision.headline = str(d.get("headline", ""))
        decision.comment = str(d.get("comment", ""))

    return AnalysisRun(match, decision, first, final, base, m1, mou, margin, getattr(client, "label", "unknown"))


def join_member(company: Company, run: dict, member: Member, client) -> tuple[Opinion, Opinion]:
    """이미 분석된 경기에 새 분석가 한 명의 1차 분석과 토론 의견을 더한다.
    팀 결론(투표 결과)은 바꾸지 않는다. 동료들의 1차 분석을 읽고 토론하는 것은 다른 사람과 같다."""
    mm = run["match"]
    match = Match(id=mm["id"], sport=mm["sport"], league=mm["league"], kickoff=mm["kickoff"],
                  home=mm["home"], away=mm["away"], odds=mm.get("odds") or {}, data=mm.get("data") or {})
    sport = get_sport(match.sport)
    line = float(run["decision"].get("line") or match.odds.get("line", 2.5))
    base = sport.base_model(match, line)
    m1, margin = implied_probs(match.odds, OUTCOMES)
    mou, _ = implied_probs(match.odds, OU)
    brief = sport.brief(match)
    market = _market_text(match, m1, margin, mou, line)
    ctx = {"base_probs": base["probs"], "base_over": base["over_prob"], "market_probs": m1, "odds": match.odds,
           "data": match.data}
    view = member.view if member.view in VIEWS else "model"
    prompt = _template(company, "analysis").safe_substitute(
        member_name=member.name, member_title=member.title, match_brief=brief, view=view_text(view, base["probs"], m1),
        base_model=base["detail"] if view in ("model", "contra") else NO_MODEL,
        market=market if member.sees_market else BLIND_MARKET, line=line,
    )
    own = Opinion.from_dict(member.id, member.name, "initial",
                            {**_ask(client, company, member, "initial", prompt, ctx), "_line": line})
    others = [Opinion.from_dict(o["member_id"], o["member_name"], "initial", o)
              for o in run.get("initial", []) if o["member_id"] != member.id]
    prompt = _template(company, "debate").safe_substitute(
        member_name=member.name, member_title=member.title, match_brief=brief, market=market,
        own_opinion=own.short(), others="\n\n".join(o.short() for o in others) or "(동료 없음)", line=line,
    )
    d = _ask(client, company, member, "debate", prompt,
             {**ctx, "own": own.to_dict(), "others": [o.to_dict() for o in others]})
    return own, Opinion.from_dict(member.id, member.name, "debate", {**d, "_line": line})
