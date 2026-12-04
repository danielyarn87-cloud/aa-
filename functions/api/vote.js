// 방문자 승부 투표 (12/4). 경기마다 홈 승·무·원정 승 중 하나, 로그인 없이 한 번만, 고칠 수 없음.
// - GET  /api/vote?ids=AF-1,AF-2  → {counts: {id: {home, draw, away}}, mine: {id: pick}}
// - POST /api/vote {mid, pick}    → 회원 주소에서만, 킥오프 전까지만. 이미 투표했으면 그대로 두고 지금 결과만 돌려줌
// - 같은 사람 = IP·브라우저 정보를 섞은 익명값(원래 IP 는 저장 안 함). 화면에서도 브라우저에 기억해서 버튼을 숨김
// - 운영자 주소는 투표 없이 결과만 봄 (POST 막음)
import { json, isAdmin } from "../../lib/members.js";

const PICKS = new Set(["home", "draw", "away"]);
const MEMBER_HOSTS = new Set(["raise-fulltime.com", "www.raise-fulltime.com"]);
const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|yeti|daum/i;
const MID = /^AF-\d{1,10}$/;

const ensure = (env) => env.DB.prepare(
  "CREATE TABLE IF NOT EXISTS votes (mid TEXT NOT NULL, vid TEXT NOT NULL, pick TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (mid, vid))").run();

async function sha(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].slice(0, 12).map(x => x.toString(16).padStart(2, "0")).join("");
}
const voter = (request, env) => sha(`${request.headers.get("cf-connecting-ip") || ""}|${request.headers.get("user-agent") || ""}|${env.VISIT_SALT || "raise-visit"}|vote`);

async function counts(env, ids) {
  const out = {};
  ids.forEach(id => { out[id] = {home: 0, draw: 0, away: 0}; });
  if (!ids.length) return out;
  const q = ids.map(() => "?").join(",");
  const r = await env.DB.prepare(`SELECT mid, pick, COUNT(*) AS n FROM votes WHERE mid IN (${q}) GROUP BY mid, pick`).bind(...ids).all();
  (r.results || []).forEach(x => { if (out[x.mid] && PICKS.has(x.pick)) out[x.mid][x.pick] = x.n; });
  return out;
}
async function mine(env, vid, ids) {
  if (!ids.length) return {};
  const q = ids.map(() => "?").join(",");
  const r = await env.DB.prepare(`SELECT mid, pick FROM votes WHERE vid = ? AND mid IN (${q})`).bind(vid, ...ids).all();
  return Object.fromEntries((r.results || []).map(x => [x.mid, x.pick]));
}

export async function onRequestGet({ request, env }) {
  if (!env.DB) return json({counts: {}, mine: {}});
  const url = new URL(request.url);
  // 운영자 '투표 현황': 경기별 집계 전체 + 오늘·어제·누적 (Cloudflare Access 로 들어온 운영자만)
  if (url.searchParams.get("all") === "1") {
    if (!isAdmin(request)) return json({error: "운영자만 볼 수 있어요"}, 403);
    try {
      await ensure(env);
      const since = Date.now() - 120 * 864e5;
      const r = await env.DB.prepare("SELECT mid, pick, COUNT(*) AS n FROM votes WHERE ts > ? GROUP BY mid, pick").bind(since).all();
      const by = {};
      (r.results || []).forEach(x => { if (!PICKS.has(x.pick)) return; (by[x.mid] = by[x.mid] || {home: 0, draw: 0, away: 0})[x.pick] = x.n; });
      const kst = 9 * 3600e3, day0 = Math.floor((Date.now() + kst) / 864e5) * 864e5 - kst;
      const t = await env.DB.prepare("SELECT SUM(ts >= ?) AS today, SUM(ts >= ? AND ts < ?) AS yday, COUNT(*) AS total, COUNT(DISTINCT mid) AS games FROM votes")
        .bind(day0, day0 - 864e5, day0).first();
      return json({counts: by, today: t.today || 0, yday: t.yday || 0, total: t.total || 0, games: t.games || 0});
    } catch (e) {
      return json({counts: {}, today: 0, yday: 0, total: 0, games: 0});
    }
  }
  const ids = [...new Set((url.searchParams.get("ids") || "").split(",").map(s => s.trim()).filter(s => MID.test(s)))].slice(0, 100);
  try {
    await ensure(env);
    const c = await counts(env, ids);
    const m = MEMBER_HOSTS.has(url.hostname) ? await mine(env, await voter(request, env), ids) : {};
    return json({counts: c, mine: m});
  } catch (e) {
    return json({counts: {}, mine: {}});
  }
}

export async function onRequestPost({ request, env }) {
  const url = new URL(request.url);
  if (!MEMBER_HOSTS.has(url.hostname)) return json({error: "운영자 화면에서는 투표하지 않아요"}, 403);
  if (!env.DB) return json({error: "잠시 뒤 다시 해 주세요"}, 503);
  if (BOT.test(request.headers.get("user-agent") || "")) return json({error: "투표할 수 없어요"}, 403);
  let body = {};
  try { body = await request.json(); } catch (e) {}
  const mid = String(body.mid || ""), pick = String(body.pick || "");
  if (!MID.test(mid) || !PICKS.has(pick)) return json({error: "잘못된 요청이에요"}, 400);
  // 킥오프 전인지 서버에서 확인 (경기 파일의 kickoff_iso)
  try {
    const r = await env.ASSETS.fetch(new Request(new URL(`/api/matches/${mid}.json`, url).toString()));
    if (!r.ok) return json({error: "경기를 찾지 못했어요"}, 404);
    const d = await r.json();
    const s = d.summary || d.match || {};
    const ko = Date.parse(s.kickoff_iso || "");
    if (!ko || ko <= Date.now() || s.result) return json({error: "경기가 시작돼서 투표가 끝났어요"}, 409);
  } catch (e) {
    return json({error: "경기를 확인하지 못했어요"}, 503);
  }
  const vid = await voter(request, env);
  try {
    await ensure(env);
    await env.DB.prepare("INSERT OR IGNORE INTO votes (mid, vid, pick, ts) VALUES (?, ?, ?, ?)").bind(mid, vid, pick, Date.now()).run();
    const c = await counts(env, [mid]);
    const m = await mine(env, vid, [mid]);
    return json({counts: c, mine: m});
  } catch (e) {
    return json({error: "저장하지 못했어요"}, 500);
  }
}
