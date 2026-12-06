// 회원 로그인·세션 공통 도우미 (functions/api 의 Pages 함수들이 가져다 씀. functions 폴더 밖이라 주소로는 열리지 않는다).
//
// Cloudflare Pages → 설정에 필요한 것 (코드에 쓰지 않음):
//   D1 바인딩  DB    (raise-members, 스키마는 db/members.sql) — 2026-11-26 연결함
//   Durable Object 바인딩 CHAT → raise-chat 워커의 ChatRoom (chat/ 폴더, 저장소 연결로 자동 배포) — 2026-11-26 연결함
//   비밀 KAKAO_REST_KEY, KAKAO_SECRET          카카오 로그인 (앱 ID 1667535 "RAISE") — 2026-11-26 입력됨
//   비밀 GOOGLE_CLIENT_ID, GOOGLE_SECRET       구글 로그인 (프로젝트 RAISE, 클라이언트 "RAISE 회원 사이트") — 2026-11-26 입력됨

export const SESSION_COOKIE = "rs";
export const PENDING_COOKIE = "rp";
export const STATE_COOKIE = "ro";
export const SESSION_DAYS = 30;

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const sha = async (s) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

export function cookie(request, name) {
  const m = (request.headers.get("Cookie") || "").match(new RegExp("(?:^|;\\s*)" + name + "=([^;]+)"));
  return m ? decodeURIComponent(m[1]) : null;
}
export const setCookie = (name, value, maxAge) =>
  `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });

// 운영자 주소: Cloudflare Access 로 잠겨 있어서, 여기까지 온 요청은 운영자 본인이다
export const isOperatorHost = (host) => host === "raise-bet.com" || host === "www.raise-bet.com" || host === "aa-2kp.pages.dev" || host.endsWith(".aa-2kp.pages.dev");
export const isAdmin = (request) => isOperatorHost(new URL(request.url).hostname) && !!request.headers.get("Cf-Access-Jwt-Assertion");

// 12/6: 사장님 계정 말고는 로그인 5시간 뒤 끝남 — 끝나기 1분 전에 화면이 '로그인 연장'을 물어봄 (POST /api/auth/extend)
export const SHORT_MS = 5 * 3600e3;
export const LONG_NICKS = ["다니엘얀"];
export const isLong = (nick) => LONG_NICKS.includes(String(nick || ""));

export async function currentUser(env, request) {
  const tok = cookie(request, SESSION_COOKIE);
  if (!tok || !env.DB) return null;
  const h = await sha(tok), now = Date.now();
  const row = await env.DB.prepare(
    "SELECT u.id, u.nick, s.exp FROM sessions s JOIN users u ON u.id = s.uid WHERE s.hash = ? AND s.exp > ?"
  ).bind(h, now).first();
  if (!row) return null;
  // 5시간 규칙 전에 만든 30일 세션은 지금부터 5시간으로 줄인다 (한 번만)
  if (!isLong(row.nick) && row.exp > now + SHORT_MS + 120e3) {
    row.exp = now + SHORT_MS;
    await env.DB.prepare("UPDATE sessions SET exp = ? WHERE hash = ?").bind(row.exp, h).run();
  }
  return row;
}

export async function extendSession(env, request) {
  const tok = cookie(request, SESSION_COOKIE);
  const me = await currentUser(env, request);
  if (!tok || !me) return null;
  if (isLong(me.nick)) return me;
  me.exp = Date.now() + SHORT_MS;
  await env.DB.prepare("UPDATE sessions SET exp = ? WHERE hash = ?").bind(me.exp, await sha(tok)).run();
  return me;
}

export async function startSession(env, uid) {
  const tok = randomToken();
  const u = await env.DB.prepare("SELECT nick FROM users WHERE id = ?").bind(uid).first();
  const exp = Date.now() + (u && isLong(u.nick) ? SESSION_DAYS * 86400e3 : SHORT_MS);
  await env.DB.prepare("INSERT INTO sessions (hash, uid, exp) VALUES (?, ?, ?)").bind(await sha(tok), uid, exp).run();
  await env.DB.prepare("UPDATE users SET last_login = ? WHERE id = ?").bind(Date.now(), uid).run();
  return setCookie(SESSION_COOKIE, tok, SESSION_DAYS * 86400);
}

// 공지사항 · 1:1 문의 표 (처음 부를 때 한 번 만든다. D1 콘솔에서 따로 실행할 필요 없음)
let boardReady = false;
export async function ensureBoard(env) {
  if (boardReady || !env.DB) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS notices (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, body TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0, banner INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS inquiries (id INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER NOT NULL, nick TEXT, kind TEXT NOT NULL,
      title TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL, answer TEXT, answered_at INTEGER, seen INTEGER NOT NULL DEFAULT 1)`),
    env.DB.prepare(`CREATE INDEX IF NOT EXISTS inq_uid ON inquiries (uid, created)`),
  ]);
  boardReady = true;
}
