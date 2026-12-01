// 회원 사이트 방문 세기 (12/2). 회원 화면이 열릴 때·화면을 옮길 때 POST /api/visit {src, ref}.
// - 같은 사람은 하루 한 번만 방문자로 센다: IP·브라우저 정보·날짜를 섞은 익명값(원래 IP 는 저장 안 함)
// - 운영자 주소·'내 방문 빼기'(?notrack=1) 브라우저·검색로봇은 화면 쪽에서 안 보내고, 여기서도 한 번 더 거른다
// - 보는 곳: 운영자 회원 관리 (GET /api/members/visits)
import { json } from "../../lib/members.js";

const BOT = /bot|crawl|spider|slurp|headless|lighthouse|preview|facebookexternalhit|yeti|daum/i;
const SRCS = new Set(["yt", "ig", "tt", "lt", "fx", "search", "direct", "other"]);
export const kstDay = (t) => new Date(t + 9 * 3600e3).toISOString().slice(0, 10);
export const ensureVisits = (env) => env.DB.prepare(
  "CREATE TABLE IF NOT EXISTS visits (day TEXT NOT NULL, vid TEXT NOT NULL, src TEXT, pv INTEGER NOT NULL DEFAULT 1, first_at INTEGER NOT NULL, PRIMARY KEY (day, vid))").run();

async function sha(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].slice(0, 12).map(x => x.toString(16).padStart(2, "0")).join("");
}

export async function onRequestPost({ request, env }) {
  const ok = new Response(null, { status: 204 });
  if (!env.DB) return ok;
  const ua = request.headers.get("user-agent") || "";
  if (BOT.test(ua) || /(?:^|;\s*)aa_nt=1/.test(request.headers.get("cookie") || "")) return ok;
  let body = {};
  try { body = await request.json(); } catch (e) {}
  const src = SRCS.has(body.src) ? body.src : "direct";
  const now = Date.now(), day = kstDay(now);
  const ip = request.headers.get("cf-connecting-ip") || "";
  const vid = await sha(`${ip}|${ua}|${day}|${env.VISIT_SALT || "raise-visit"}`);
  try {
    await ensureVisits(env);
    await env.DB.prepare("INSERT INTO visits (day, vid, src, pv, first_at) VALUES (?, ?, ?, 1, ?) ON CONFLICT(day, vid) DO UPDATE SET pv = pv + 1")
      .bind(day, vid, src, now).run();
  } catch (e) {}
  return ok;
}

export const onRequestGet = () => json({ error: "POST 만 받아요" }, 405);
