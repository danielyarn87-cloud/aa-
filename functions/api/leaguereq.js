// 보고 싶은 리그 신청 (11/30) — 회원이 리그마다 한 번 신청, 100명 모이면 운영자가 추가 검토
// GET  /api/leaguereq               → {counts: {tur1: 37, ...}, mine: ["tur1"], goal: 100}
// POST /api/leaguereq {league, on}  → 신청/취소 (로그인 회원만)
import { currentUser, json } from "../../lib/members.js";

export const LEAGUES = ["tur1", "sco1", "sau1", "bra1", "chn1", "den1", "por1", "bel1"];   // app.js LEAGUE_REQ 와 같게
export const GOAL = 100;

let ready = false;
async function ensure(env) {
  if (ready) return;
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS league_req (uid INTEGER NOT NULL, league TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (uid, league))").run();
  ready = true;
}

export async function onRequest({ request, env }) {
  if (!env.DB) return json({ error: "준비 중" }, 503);
  await ensure(env);
  const me = await currentUser(env, request);
  if (request.method === "GET") {
    const { results } = await env.DB.prepare("SELECT league, COUNT(*) AS n FROM league_req GROUP BY league").all();
    const counts = Object.fromEntries(LEAGUES.map((k) => [k, 0]));
    for (const r of results) if (r.league in counts) counts[r.league] = r.n;
    let mine = [];
    if (me) mine = (await env.DB.prepare("SELECT league FROM league_req WHERE uid = ?").bind(me.id).all()).results.map((r) => r.league);
    return json({ counts, mine, goal: GOAL }, 200);
  }
  if (request.method !== "POST") return json({ error: "method" }, 405);
  if (!me) return json({ error: "리그 신청은 회원 전용이에요.", login: true }, 401);
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "forbidden" }, 403);
  let d = {};
  try { d = await request.json(); } catch (e) {}
  const lg = String(d.league || "");
  if (!LEAGUES.includes(lg)) return json({ error: "신청할 수 없는 리그예요." }, 400);
  if (d.on) await env.DB.prepare("INSERT OR IGNORE INTO league_req (uid, league, created) VALUES (?, ?, ?)").bind(me.id, lg, Date.now()).run();
  else await env.DB.prepare("DELETE FROM league_req WHERE uid = ? AND league = ?").bind(me.id, lg).run();
  const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM league_req WHERE league = ?").bind(lg).first()).n;
  return json({ ok: true, n });
}
