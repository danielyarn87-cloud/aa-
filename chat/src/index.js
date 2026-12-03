// RAISE 실시간 채팅방 (Durable Object 하나 = 채팅방 하나).
//
// 누가 말하는지는 Pages 함수(functions/api/chat.js)가 로그인·운영자 잠금을 확인한 뒤 머리글로 넘긴다:
//   X-Chat-Uid   회원 번호 (비회원은 없음 → 읽기만)
//   X-Chat-Nick  닉네임
//   X-Chat-Role  "member" | "admin" | "guest"
// 이 워커는 바깥 주소가 없어서(workers_dev=false) 이 머리글을 남이 꾸며 보낼 수 없다.
//
// 저장 규칙 (사용자 결정 2026-11-26):
//   - 1시간 지난 대화는 자동 삭제 (10분마다 정리)
//   - 단, 최근 100개는 시간이 지나도 남김 (조용한 시간에도 방이 비어 보이지 않게)
//   - 신고된 메시지·차단 기록은 따로 30일 보관, 운영자만 봄
//   - 12/3: 운영자 글은 자동 삭제하지 않음 → 운영자가 '삭제' 버튼으로 직접 지우거나, 삭제 예약(del_at)을 걸어 둔다
// 비용: 대기 모드 WebSocket(Hibernation API) — 말이 없을 때는 사용 시간 요금이 붙지 않는다.

const KEEP_MS = 60 * 60e3;          // 1시간
const KEEP_MIN = 100;               // 처음 들어올 때 보여 주는 최대 개수 (1시간 안 대화 중). 11/27: 1시간 지나면 무조건 삭제로 바뀜
const LOG_MS = 30 * 24 * 3600e3;    // 신고·차단 기록 30일
const SWEEP_MS = 10 * 60e3;         // 10분마다 정리
const GAP_MS = 3000;                // 3초에 1번
const MAX_LEN = 200;

// 링크·전화번호·메신저 아이디는 가린다
const LINK = /(https?:\/\/|www\.)\S+|[a-z0-9-]+\.(com|net|org|kr|co|io|me|xyz|top|site|shop|club|vip|bet|cc|tv|link|ly)(\/\S*)?/gi;
const PHONE = /(\+?82[-\s]?)?0?1[016789][-\s.]?\d{3,4}[-\s.]?\d{4}|\b0\d{1,2}[-\s.]\d{3,4}[-\s.]\d{4}\b/g;
// 불법 도박 홍보로 보이면 아예 올리지 않는다
const PROMO = /(토토사이트|사설토토|먹튀|바카라|카지노|슬롯|홀덤|파워볼|충전\s*\d|가입\s*코드|추천\s*코드|텔레그램|텔레\s*@|카톡\s*@|오픈\s*채팅|꽁머니|입플|첫충|매충|환전)/i;

// 한국 날짜 (YYYY-MM-DD)
const kday = (ms) => new Date(ms + 9 * 3600e3).toISOString().slice(0, 10);

export default {
  async fetch() { return new Response("Not Found", { status: 404 }); },
};

export class ChatRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, uid TEXT, nick TEXT, role TEXT, text TEXT, hidden INTEGER DEFAULT 0)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS reports (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, msg_id INTEGER, reporter TEXT, uid TEXT, nick TEXT, text TEXT)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS bans (uid TEXT PRIMARY KEY, nick TEXT, ts INTEGER, until INTEGER, reason TEXT)`);
    // 하루 채팅 수 (회원 관리 화면 요약용, 글 내용 없이 숫자만. 60일 보관)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS daily (day TEXT PRIMARY KEY, n INTEGER)`);
    // 신고 처리 표시 (회원 관리 → 신고함)
    try { this.sql.exec(`ALTER TABLE reports ADD COLUMN done INTEGER DEFAULT 0`); } catch (e) {}
    // 운영자 글 삭제 예약 시각 (12/3, 없으면 운영자가 지울 때까지 남음)
    try { this.sql.exec(`ALTER TABLE msgs ADD COLUMN del_at INTEGER`); } catch (e) {}
    this.last = new Map();            // uid → 마지막으로 보낸 시각 (3초 제한)
  }

  who(ws) { return ws.deserializeAttachment() || { role: "guest" }; }

  rows(sql, ...args) { return this.sql.exec(sql, ...args).toArray(); }

  view(m, admin) {
    const v = { id: m.id, ts: m.ts, nick: m.nick, role: m.role, text: m.hidden && !admin ? "" : m.text, hidden: !!m.hidden };
    if (admin) { v.uid = m.uid; if (m.del_at) v.del_at = m.del_at; }
    return v;
  }

  history(admin) {
    // 최근 1시간 대화(최대 100개) + 운영자 글은 시간과 상관없이 전부 (12/3)
    const recent = this.rows(`SELECT * FROM msgs WHERE ts >= ? ORDER BY id DESC LIMIT ${KEEP_MIN}`, Date.now() - KEEP_MS);
    const seen = new Set(recent.map((m) => m.id));
    const ops = this.rows(`SELECT * FROM msgs WHERE role = 'admin' ORDER BY id`).filter((m) => !seen.has(m.id));
    return [...ops, ...recent.reverse()].sort((a, b) => a.id - b.id).map((m) => this.view(m, admin));
  }

  send(ws, obj) { try { ws.send(JSON.stringify(obj)); } catch (e) {} }

  broadcast(make) {
    for (const ws of this.ctx.getWebSockets()) {
      const w = this.who(ws);
      this.send(ws, make(w.role === "admin"));
    }
  }

  // 접속 인원: 운영자 화면 연결은 빼고, 같은 회원(또는 같은 비회원 브라우저)의 여러 탭은 1명으로 센다 (11/29)
  people() {
    const seen = new Set();
    for (const ws of this.ctx.getWebSockets()) {
      const w = this.who(ws);
      if (w.role === "admin") continue;
      seen.add(w.uid ? "u:" + w.uid : w.gid ? "g:" + w.gid : "s:" + Math.random());
    }
    return seen.size;
  }

  online() { const n = this.people(); this.broadcast(() => ({ t: "online", n })); }

  async ensureAlarm() {
    const cur = await this.ctx.storage.getAlarm();
    const next = this.nextAlarm(Date.now());
    if (next != null && (cur == null || next < cur)) await this.ctx.storage.setAlarm(next);
  }

  // 다음 정리 시각: 회원 글이 있으면 10분 뒤, 운영자 글 삭제 예약이 그보다 빠르면 그 시각 (12/3)
  nextAlarm(now) {
    const cand = [];
    if (this.rows(`SELECT COUNT(*) AS n FROM msgs WHERE role != 'admin'`)[0].n > 0 || this.ctx.getWebSockets().length) cand.push(now + SWEEP_MS);
    const d = this.rows(`SELECT MIN(del_at) AS t FROM msgs WHERE role = 'admin' AND del_at IS NOT NULL`)[0].t;
    if (d) cand.push(Math.max(d, now + 1000));
    return cand.length ? Math.min(...cand) : null;
  }

  // 예약 시각이 지난 운영자 글 지우고 모두에게 알림
  dropDue(now) {
    const due = this.rows(`SELECT id FROM msgs WHERE role = 'admin' AND del_at IS NOT NULL AND del_at <= ?`, now).map((r) => r.id);
    if (!due.length) return;
    this.sql.exec(`DELETE FROM msgs WHERE role = 'admin' AND del_at IS NOT NULL AND del_at <= ?`, now);
    for (const id of due) this.broadcast(() => ({ t: "del", id }));
  }

  // 삭제 예약 시간(시간 단위) → 시각. 0·빈 값이면 예약 없음. 최대 30일
  delAt(hours, now) { const h = Number(hours); return h > 0 ? now + Math.min(h, 720) * 3600e3 : null; }

  async fetch(request) {
    const url = new URL(request.url);
    const role = request.headers.get("X-Chat-Role") || "guest";
    const me = { role, uid: request.headers.get("X-Chat-Uid") || null, nick: request.headers.get("X-Chat-Nick") || null,
                 gid: request.headers.get("X-Chat-Gid") || null };

    // 운영자 전용: 신고·차단 기록 (30일)
    if (url.pathname.endsWith("/reports")) {
      if (role !== "admin") return new Response("Forbidden", { status: 403 });
      return Response.json({
        reports: this.rows(`SELECT * FROM reports ORDER BY id DESC LIMIT 200`),
        bans: this.rows(`SELECT * FROM bans ORDER BY ts DESC LIMIT 200`),
      });
    }
    // 운영자 전용: 회원 관리 화면에서 부르는 것들
    if (url.pathname.startsWith("/admin/")) {
      if (role !== "admin") return new Response("Forbidden", { status: 403 });
      return this.admin(url.pathname.slice(7), request.method === "POST" ? await request.json().catch(() => ({})) : {});
    }
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected websocket", { status: 426 });

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(me);
    const ban = me.uid && this.rows(`SELECT until FROM bans WHERE uid = ?`, me.uid)[0];
    this.send(server, { t: "hello", me: { nick: me.nick, role: me.role, banned: !!(ban && ban.until > Date.now()) }, msgs: this.history(role === "admin") });
    this.online();
    await this.ensureAlarm();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, raw) {
    let d;
    try { d = JSON.parse(raw); } catch (e) { return; }
    const me = this.who(ws);
    const now = Date.now();

    if (d.t === "say") {
      if (me.role === "guest" || !me.uid) return this.send(ws, { t: "err", msg: "채팅은 회원만 쓸 수 있어요." });
      const ban = this.rows(`SELECT until FROM bans WHERE uid = ?`, me.uid)[0];
      if (ban && ban.until > now) return this.send(ws, { t: "err", msg: "운영 정책 위반으로 채팅이 제한된 상태예요." });
      if (me.role !== "admin" && now - (this.last.get(me.uid) || 0) < GAP_MS) return this.send(ws, { t: "err", msg: "3초에 한 번만 보낼 수 있어요." });
      let text = String(d.text || "").replace(/\s+/g, " ").trim().slice(0, MAX_LEN);
      if (!text) return;
      if (me.role !== "admin" && PROMO.test(text)) return this.send(ws, { t: "err", msg: "홍보로 보이는 글은 올릴 수 없어요." });
      if (me.role !== "admin") text = text.replace(LINK, "[링크 가림]").replace(PHONE, "[번호 가림]");
      this.last.set(me.uid, now);
      this.sql.exec(`INSERT INTO daily (day, n) VALUES (?, 1) ON CONFLICT(day) DO UPDATE SET n = n + 1`, kday(now));
      const row = this.rows(`INSERT INTO msgs (ts, uid, nick, role, text, del_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *`, now, me.uid, me.nick, me.role, text, me.role === "admin" ? this.delAt(d.delH, now) : null)[0];
      this.broadcast((admin) => ({ t: "msg", m: this.view(row, admin) }));
      await this.ensureAlarm();
      return;
    }

    if (d.t === "report") {
      if (me.role === "guest") return this.send(ws, { t: "err", msg: "신고는 회원만 할 수 있어요." });
      const m = this.rows(`SELECT * FROM msgs WHERE id = ?`, Number(d.id))[0];
      if (!m) return;
      const dup = this.rows(`SELECT id FROM reports WHERE msg_id = ? AND reporter = ?`, m.id, me.uid || "admin")[0];
      if (!dup) this.sql.exec(`INSERT INTO reports (ts, msg_id, reporter, uid, nick, text) VALUES (?, ?, ?, ?, ?, ?)`, now, m.id, me.uid || "admin", m.uid, m.nick, m.text);
      return this.send(ws, { t: "ok", msg: "신고했어요. 운영자가 확인할게요." });
    }

    // 운영자 전용: 가리기 / 차단
    if (me.role !== "admin") return;
    if (d.t === "hide") {
      const m = this.rows(`SELECT * FROM msgs WHERE id = ?`, Number(d.id))[0];
      if (!m) return;
      // 가린 글도 증거로 신고 기록에 남긴다 (30일)
      this.sql.exec(`INSERT INTO reports (ts, msg_id, reporter, uid, nick, text) VALUES (?, ?, 'admin-hide', ?, ?, ?)`, now, m.id, m.uid, m.nick, m.text);
      this.sql.exec(`UPDATE msgs SET hidden = 1 WHERE id = ?`, m.id);
      this.broadcast((admin) => ({ t: "hide", id: m.id }));
      return;
    }
    if (d.t === "del") {   // 12/3: 운영자 글은 운영자가 직접 지운다 (완전 삭제)
      const m = this.rows(`SELECT * FROM msgs WHERE id = ? AND role = 'admin'`, Number(d.id))[0];
      if (!m) return;
      this.sql.exec(`DELETE FROM msgs WHERE id = ?`, m.id);
      this.broadcast(() => ({ t: "del", id: m.id }));
      return;
    }
    if (d.t === "sched") {   // 12/3: 운영자 글 삭제 예약 바꾸기 (hours 0 = 예약 해제)
      const m = this.rows(`SELECT * FROM msgs WHERE id = ? AND role = 'admin'`, Number(d.id))[0];
      if (!m) return;
      const at = this.delAt(d.hours, now);
      this.sql.exec(`UPDATE msgs SET del_at = ? WHERE id = ?`, at, m.id);
      this.broadcast((admin) => admin ? { t: "sched", id: m.id, del_at: at } : { t: "noop" });
      await this.ensureAlarm();
      return;
    }
    if (d.t === "ban") {
      const m = this.rows(`SELECT * FROM msgs WHERE id = ?`, Number(d.id))[0];
      if (!m || !m.uid || m.role === "admin") return;
      const days = Math.min(Math.max(Number(d.days) || 7, 1), 365);
      this.sql.exec(`INSERT OR REPLACE INTO bans (uid, nick, ts, until, reason) VALUES (?, ?, ?, ?, ?)`, m.uid, m.nick, now, now + days * 86400e3, String(d.reason || "운영 정책 위반").slice(0, 100));
      this.sql.exec(`INSERT INTO reports (ts, msg_id, reporter, uid, nick, text) VALUES (?, ?, 'admin-ban', ?, ?, ?)`, now, m.id, m.uid, m.nick, m.text);
      this.sql.exec(`UPDATE msgs SET hidden = 1 WHERE uid = ?`, m.uid);
      const gone = this.rows(`SELECT id FROM msgs WHERE uid = ?`, m.uid).map((r) => r.id);
      this.broadcast(() => ({ t: "hideMany", ids: gone }));
      return this.send(ws, { t: "ok", msg: `${m.nick} 님을 ${days}일 동안 채팅 제한했어요.` });
    }
  }

  // 회원 관리: 상태 조회, 채팅 제한·해제, 신고 처리, 탈퇴한 회원 연결 끊기
  async admin(op, d) {
    const now = Date.now();
    if (op === "status") {
      const ids = (Array.isArray(d.uids) ? d.uids : []).map(String).slice(0, 500);
      const bans = {};
      for (const b of this.rows(`SELECT * FROM bans WHERE until > ?`, now)) if (!ids.length || ids.includes(b.uid)) bans[b.uid] = { until: b.until, reason: b.reason };
      const today = this.rows(`SELECT n FROM daily WHERE day = ?`, kday(now))[0];
      const open = this.rows(`SELECT COUNT(*) AS n FROM reports WHERE done = 0 AND reporter NOT LIKE 'admin-%'`)[0].n;
      return Response.json({ bans, chatsToday: today ? today.n : 0, openReports: open, online: this.people() });
    }
    if (op === "ban") {
      const uid = String(d.uid || ""); if (!uid) return Response.json({ error: "uid" }, { status: 400 });
      const days = Number(d.days) > 0 ? Math.min(Number(d.days), 365) : 36500;   // 0 = 영구
      this.sql.exec(`INSERT OR REPLACE INTO bans (uid, nick, ts, until, reason) VALUES (?, ?, ?, ?, ?)`, uid, String(d.nick || ""), now, now + days * 86400e3, String(d.reason || "운영 정책 위반").slice(0, 100));
      this.sql.exec(`INSERT INTO reports (ts, msg_id, reporter, uid, nick, text, done) VALUES (?, 0, 'admin-ban', ?, ?, ?, 1)`, now, uid, String(d.nick || ""), `회원 관리에서 ${days >= 36500 ? "영구" : days + "일"} 제한`);
      this.tellUser(uid, { t: "err", msg: "운영 정책 위반으로 채팅이 제한됐어요." });
      return Response.json({ ok: true, until: now + days * 86400e3 });
    }
    if (op === "unban") {
      this.sql.exec(`DELETE FROM bans WHERE uid = ?`, String(d.uid || ""));
      return Response.json({ ok: true });
    }
    if (op === "done") {
      this.sql.exec(`UPDATE reports SET done = ? WHERE id = ?`, d.undo ? 0 : 1, Number(d.id));
      return Response.json({ ok: true });
    }
    if (op === "hide") {   // 신고함에서 글 가리기 (아직 지워지지 않은 글만)
      const m = this.rows(`SELECT * FROM msgs WHERE id = ?`, Number(d.id))[0];
      if (m) { this.sql.exec(`UPDATE msgs SET hidden = 1 WHERE id = ?`, m.id); this.broadcast(() => ({ t: "hide", id: m.id })); }
      return Response.json({ ok: true, found: !!m });
    }
    if (op === "gone") {   // 탈퇴(강제 포함): 연결을 끊고 그 회원 글은 가린다
      const uid = String(d.uid || "");
      this.sql.exec(`UPDATE msgs SET hidden = 1 WHERE uid = ?`, uid);
      const ids = this.rows(`SELECT id FROM msgs WHERE uid = ?`, uid).map((r) => r.id);
      if (ids.length) this.broadcast(() => ({ t: "hideMany", ids }));
      for (const ws of this.ctx.getWebSockets()) if (this.who(ws).uid === uid) { try { ws.close(4001, "gone"); } catch (e) {} }
      this.online();
      return Response.json({ ok: true });
    }
    return Response.json({ error: "unknown" }, { status: 404 });
  }

  tellUser(uid, obj) { for (const ws of this.ctx.getWebSockets()) if (this.who(ws).uid === uid) this.send(ws, obj); }

  async webSocketClose(ws, code) {
    try { ws.close(code, "bye"); } catch (e) {}
    this.online();
  }

  async webSocketError() { this.online(); }

  // 10분마다: 1시간 지난 대화 삭제(운영자 글은 남김), 30일 지난 신고·차단 기록 삭제
  async alarm() {
    const now = Date.now();
    this.dropDue(now);   // 삭제 예약 시각이 된 운영자 글
    this.sql.exec(`DELETE FROM msgs WHERE ts < ? AND role != 'admin'`, now - KEEP_MS);   // 1시간 지난 대화 삭제. 운영자 글은 운영자가 직접 지움 (12/3)
    this.sql.exec(`DELETE FROM reports WHERE ts < ?`, now - LOG_MS);
    this.sql.exec(`DELETE FROM bans WHERE ts < ? AND until < ?`, now - LOG_MS, now);
    this.sql.exec(`DELETE FROM daily WHERE day < ?`, kday(now - 60 * 86400e3));
    const next = this.nextAlarm(now);
    if (next != null) await this.ctx.storage.setAlarm(next);
  }
}
