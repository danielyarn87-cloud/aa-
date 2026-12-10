// 운영자 회원 관리: 회원 사이트 방문 (12/2). GET /api/members/visits
// 오늘 방문자·본 페이지, 어제 같은 시각까지, 최근 7일, 오늘 어디서 왔나.
import { isAdmin, json } from "../../../lib/members.js";
import { kstDay, ensureVisits } from "../visit.js";

export async function onRequestGet({ request, env }) {
  if (!isAdmin(request)) return json({ error: "운영자만 볼 수 있어요" }, 403);
  if (!env.DB) return json({ today: 0 });
  await ensureVisits(env);
  const now = Date.now(), DAY = 86400e3;
  const today = kstDay(now), yday = kstDay(now - DAY), from = kstDay(now - 6 * DAY);
  const q = (sql, ...b) => env.DB.prepare(sql).bind(...b);
  const [t, y, w, s, a] = await env.DB.batch([
    q("SELECT COUNT(*) AS n, COALESCE(SUM(pv), 0) AS pv FROM visits WHERE day = ?", today),
    q("SELECT COUNT(*) AS n, COALESCE(SUM(pv), 0) AS pv FROM visits WHERE day = ? AND first_at <= ?", yday, now - DAY),
    q("SELECT day, COUNT(*) AS n FROM visits WHERE day >= ? GROUP BY day ORDER BY day", from),
    q("SELECT src, COUNT(*) AS n FROM visits WHERE day = ? GROUP BY src ORDER BY n DESC", today),
    // 12/10 누적: 날마다 센 방문자 합(같은 사람이 이틀 오면 2) · 서로 다른 방문자 수 · 본 페이지 합
    q("SELECT COUNT(*) AS n, COUNT(DISTINCT vid) AS u, COALESCE(SUM(pv), 0) AS pv, COUNT(DISTINCT day) AS d FROM visits"),
  ]);
  const A = a.results[0];
  const T = t.results[0], Y = y.results[0];
  const days = w.results;
  return json({
    today: T.n, pv: T.pv, yday_same: Y.n, yday_pv_same: Y.pv,
    week: days.reduce((a, r) => a + r.n, 0), days: days.length, by_day: days,
    sources: s.results, total: A.n, total_uniq: A.u, total_pv: A.pv, total_days: A.d, since: (await q("SELECT MIN(day) AS d FROM visits").first())?.d || today,
  });
}
