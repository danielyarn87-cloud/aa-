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
  const [t, y, w, s, a, ad, hr, s7, sa, dp] = await env.DB.batch([
    q("SELECT COUNT(*) AS n, COALESCE(SUM(pv), 0) AS pv FROM visits WHERE day = ?", today),
    q("SELECT COUNT(*) AS n, COALESCE(SUM(pv), 0) AS pv FROM visits WHERE day = ? AND first_at <= ?", yday, now - DAY),
    q("SELECT day, COUNT(*) AS n FROM visits WHERE day >= ? GROUP BY day ORDER BY day", from),
    q("SELECT src, COUNT(*) AS n FROM visits WHERE day = ? GROUP BY src ORDER BY n DESC", today),
    // 12/10 누적: 날마다 센 방문자 합(같은 사람이 이틀 오면 2) · 서로 다른 방문자 수 · 본 페이지 합
    q("SELECT COUNT(*) AS n, COUNT(DISTINCT vid) AS u, COALESCE(SUM(pv), 0) AS pv, COUNT(DISTINCT day) AS d FROM visits"),
    // 12/25 자세히 보기: 날짜별(전체) · 처음 들어온 시각(7일, 한국 시각) · 어디서 왔나(7일·누적) · 몇 쪽 보고 갔나(7일)
    q("SELECT day, COUNT(*) AS n, COALESCE(SUM(pv), 0) AS pv FROM visits GROUP BY day ORDER BY day"),
    q("SELECT CAST(((first_at / 1000 + 32400) % 86400) / 3600 AS INTEGER) AS h, COUNT(*) AS n FROM visits WHERE day >= ? GROUP BY h", from),
    q("SELECT src, COUNT(*) AS n FROM visits WHERE day >= ? GROUP BY src ORDER BY n DESC", from),
    q("SELECT src, COUNT(*) AS n FROM visits GROUP BY src ORDER BY n DESC"),
    q("SELECT CASE WHEN pv <= 1 THEN 1 WHEN pv <= 3 THEN 2 ELSE 3 END AS b, COUNT(*) AS n, COALESCE(SUM(pv), 0) AS pv FROM visits WHERE day >= ? GROUP BY b", from),
  ]);
  const A = a.results[0];
  const T = t.results[0], Y = y.results[0];
  const days = w.results;
  return json({
    today: T.n, pv: T.pv, yday_same: Y.n, yday_pv_same: Y.pv,
    week: days.reduce((a, r) => a + r.n, 0), days: days.length, by_day: days,
    sources: s.results, total: A.n, total_uniq: A.u, total_pv: A.pv, total_days: A.d, all_days: ad.results, hours: hr.results, src7: s7.results, src_all: sa.results, depth: dp.results,
    since: (await q("SELECT MIN(day) AS d FROM visits").first())?.d || today,
  });
}
