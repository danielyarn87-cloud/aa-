"""12/8 임시 조사 (사장님 허락): The Odds API 에 없는 4개 리그의 배당이 API-Football /odds 에 있는지 읽기만 해서 확인.
결과는 probe 브랜치 probe/af_odds.json. 키는 출력하지 않는다."""
import json, os, urllib.request, urllib.parse

KEY = os.environ["API_FOOTBALL_KEY"]


def get(path, **p):
    req = urllib.request.Request("https://v3.football.api-sports.io" + path + "?" + urllib.parse.urlencode(p),
                                 headers={"x-apisports-key": KEY})
    return json.load(urllib.request.urlopen(req, timeout=30))


out = {}
for lg, name in [(17, "AFC챔피언스리그 엘리트"), (18, "AFC챔피언스리그 2"), (293, "K리그2"), (99, "J2리그"), (39, "프리미어리그(비교용)")]:
    r = get("/odds", league=lg, season=2026)
    fx = []
    for x in r.get("response", [])[:6]:
        bms = x.get("bookmakers", [])
        has = lambda nm: [b for b in bms if any(bt.get("name") == nm for bt in b.get("bets", []))]
        ex = next((bt["values"] for b in has("Match Winner") for bt in b["bets"] if bt["name"] == "Match Winner"), None)
        fx.append({"fixture": x["fixture"]["id"], "date": x["fixture"]["date"], "bookmakers": len(bms),
                   "match_winner": len(has("Match Winner")), "over_under": len(has("Goals Over/Under")), "example": ex})
    out[name] = {"results": r.get("results"), "paging": r.get("paging"), "errors": r.get("errors"), "fixtures": fx}
r = get("/odds", fixture=1630001)
out["알와슬-알이티하드(1630001)"] = {"results": r.get("results"),
                                "bookmakers": [b["name"] for x in r.get("response", []) for b in x.get("bookmakers", [])]}
os.makedirs("probe", exist_ok=True)
json.dump(out, open("probe/af_odds.json", "w"), ensure_ascii=False, indent=1)
print(json.dumps(out, ensure_ascii=False)[:3000])
