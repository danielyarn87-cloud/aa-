// 12/12 야구 1단계 무료 시범: 겨울 리그 실제 경기 (API-Baseball 무료 요금제, 하루 100회 한도)
// GET /api/bb/winter  — 운영자만. 어제·오늘·내일(UTC) 경기 목록을 KV(ODDS)에 담아 두고 나눠 준다.
// 무료 한도를 절대 넘지 않게: 하루 호출 90회에서 멈춘다. 오늘 경기는 축구 결과 확인과 같은 시각(매시 17분·47분)이 지나면 새로 묻고
// (하루 48회), 다른 날은 3시간마다(하루 16회) → 하루 약 64회.
// Claude 분석은 하지 않는다 (비용 0원).
import { isAdmin, json } from "../../../lib/members.js";

const BASE = "https://v1.baseball.api-sports.io";
const DAY_CAP = 90;

export async function onRequestGet({ request, env }) {
  if (!isAdmin(request)) return json({ error: "forbidden" }, 403);
  if (!env.ODDS) return json({ error: "no_kv", games: [] }, 503);
  const now = Date.now();
  const day = (o) => new Date(now + o * 864e5).toISOString().slice(0, 10);
  const today = day(0), dates = [day(-1), today, day(1)];
  const cntKey = "bbw:count:" + today;
  let used = +(await env.ODDS.get(cntKey)) || 0;
  const out = [], notes = [];
  for (const d of dates) {
    const key = "bbw:games:" + d;
    let box = null;
    try { box = JSON.parse((await env.ODDS.get(key)) || "null"); } catch (e) { box = null; }
    // 12/12 오늘: 가장 최근 17분·47분 시각보다 오래된 자료면 새로 (축구 결과 확인과 같은 시각)
    const m = new Date(now).getUTCMinutes(), slot = now - (((m - 17 + 60) % 30) * 60e3) - new Date(now).getUTCSeconds() * 1e3;
    const stale = !box || (d === today ? box.at < slot : now - box.at > 3 * 3600e3);
    if (stale && env.API_FOOTBALL_KEY && used < DAY_CAP) {
      try {
        const r = await fetch(`${BASE}/games?date=${d}`, { headers: { "x-apisports-key": env.API_FOOTBALL_KEY } });
        used++;
        await env.ODDS.put(cntKey, String(used), { expirationTtl: 2 * 86400 });
        if (r.ok) {
          const j = await r.json();
          const errs = j.errors && Object.keys(j.errors).length ? j.errors : null;
          if (!errs) { box = { at: now, games: j.response || [] }; await env.ODDS.put(key, JSON.stringify(box), { expirationTtl: 3 * 86400 }); }
          else notes.push(d + " " + JSON.stringify(errs));
        } else notes.push(d + " HTTP " + r.status);
      } catch (e) { notes.push(d + " " + String(e)); }
    }
    for (const g of (box && box.games) || []) out.push({
      id: g.id, ts: g.timestamp, st: g.status && g.status.short, stl: g.status && g.status.long,
      lg: g.league && g.league.name, lgid: g.league && g.league.id, country: g.country && g.country.name,
      home: g.teams && g.teams.home && g.teams.home.name, away: g.teams && g.teams.away && g.teams.away.name,
      hs: g.scores && g.scores.home, as: g.scores && g.scores.away, at: box.at,
    });
  }
  const seen = new Set(), games = out.filter((g) => !seen.has(g.id) && seen.add(g.id)).sort((a, b) => a.ts - b.ts);
  return new Response(JSON.stringify({ games, used, cap: DAY_CAP, notes }), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}
