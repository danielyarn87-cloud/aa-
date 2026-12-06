// 주소(도메인)별로 보여 줄 화면을 나눈다. 모든 요청이 여기를 먼저 지난다 (Cloudflare Pages Functions).
//   raise-lucky.com → /fortune/ (오늘의 운세) 만
//   raise-lotto.com → /lotto/   (로또) 만
//   raise-fulltime.com → RAISE 회원 화면 (검색 허용, 관리·분석 요청 API 막음. 화면 차이는 app.js 의 MEMBER)
//   raise-bet.com, aa-2kp.pages.dev → RAISE 운영자 화면 (검색엔진에 안 뜨게 noindex)
// 운세·로또 주소로 들어온 요청은 무엇을 치든 그 폴더 안의 파일만 돌려준다.
// 그래서 RAISE 관리 화면·분석 요청·/api/* 는 두 도메인에서 절대 보이지 않는다.
import { onRequestGet as matchPage } from "./match/[[path]].js";

const SITES = {
  "raise-lucky.com": "/fortune",
  "www.raise-lucky.com": "/fortune",
  "raise-lotto.com": "/lotto",
  "www.raise-lotto.com": "/lotto",
};

const MEMBER_HOSTS = new Set(["raise-fulltime.com", "www.raise-fulltime.com"]);
const MEMBER_ORIGIN = "https://raise-fulltime.com";
// 회원 주소에서 막는 API: 분석 요청·관리·충전 (화면에서도 숨기지만 주소를 직접 쳐도 안 되게)
const MEMBER_BLOCK = /^\/api\/(run|admin|topup|members|shorts|lines)(\/|$)/;   // lines = 기준점 바꾸기   // members = 회원 관리 (운영자 주소에서만)

// 안내 페이지(소개·약관·개인정보)는 진짜 주소로도 열린다: 화면은 index.html 하나, app.js 가 주소를 보고 그린다
const PAGE = /^\/(about|terms|privacy|help|notice(\/\d+)?)\/?$/;   // help = 고객센터, notice = 공지사항
// 유입 표시 주소 (/yt 쇼츠 · /ig 인스타 · /tt 틱톡 · /lt 로또 사이트 배너 · /fx 운세 사이트 배너): 주소는 그대로 두고 첫 화면 또는 경기 화면을 보여 준다
const SRC = /^\/(yt|ig|tt|lt|fx)(?:\/(.+?))?\/?$/;
const page = async (ctx, url) => {
  const res = await ctx.env.ASSETS.fetch(new Request(new URL("/", url).toString(), {headers: ctx.request.headers}));
  // 12/3: 안내 페이지(/about 등)는 HTML 의 canonical 을 그 주소로 바꿔 준다.
  //   index.html 은 canonical 이 '/' 라서, 그대로 두면 구글이 '대체 페이지(표준 태그 있음)'로 보고 색인을 안 한다 (Search Console 12/3 알림)
  const m = url.pathname.match(PAGE);
  if (!m || !res.ok || !MEMBER_HOSTS.has(url.hostname)) return res;
  const canon = MEMBER_ORIGIN + url.pathname.replace(/\/+$/, "");
  const html = (await res.text()).replace(/(<link rel="canonical" href=")[^"]*(">)/, `$1${canon}$2`).replace(/(<meta property="og:url" content=")[^"]*(">)/, `$1${canon}$2`);
  const h = new Headers(res.headers); h.delete("content-length"); h.delete("etag");
  return new Response(html, {status: res.status, headers: h});
};

async function raise(ctx, url) {
  const host = url.hostname;
  const isPage = PAGE.test(url.pathname) && ["GET", "HEAD"].includes(ctx.request.method);
  if (MEMBER_HOSTS.has(host)) {
    if (host.startsWith("www.")) return Response.redirect(MEMBER_ORIGIN + url.pathname + url.search, 301);
    if (url.pathname === "/robots.txt")
      return new Response(`User-agent: *\nAllow: /\nDisallow: /api/\nSitemap: ${MEMBER_ORIGIN}/sitemap.xml\n`, {headers: {"content-type": "text/plain; charset=utf-8"}});
    if (url.pathname === "/sitemap.xml") {
      // 분석이 끝난 경기마다 진짜 주소 (/match/…). 목록은 tools/export_static.py 가 만든 /api/slugs.json
      let matches = "";
      try {
        const r = await ctx.env.ASSETS.fetch(new Request(new URL("/api/slugs.json", url).toString()));
        if (r.ok) matches = Object.entries(await r.json())
          .map(([slug, v]) => `<url><loc>${MEMBER_ORIGIN}/match/${encodeURIComponent(slug)}</loc><lastmod>${String(v.kickoff).slice(0, 10)}</lastmod></url>`).join("");
      } catch (e) {}
      return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${MEMBER_ORIGIN}/</loc><changefreq>hourly</changefreq></url><url><loc>${MEMBER_ORIGIN}/about</loc></url><url><loc>${MEMBER_ORIGIN}/notice</loc></url><url><loc>${MEMBER_ORIGIN}/help</loc></url><url><loc>${MEMBER_ORIGIN}/terms</loc></url><url><loc>${MEMBER_ORIGIN}/privacy</loc></url>${matches}</urlset>\n`, {headers: {"content-type": "application/xml; charset=utf-8"}});
    }
    // 배당 갱신(POST /api/odds/refresh)은 예외: 시계(raise-clock)가 여기로 부른다. 운영자 주소는 잠겨 있어서.
    //   갱신은 몇 번 불러도 정해진 간격을 넘는 호출을 하지 않게 만들어져 있다.
    const oddsRefresh = url.pathname === "/api/odds/refresh" && ctx.request.method === "POST";
    // 회원 기능(로그인·가입·탈퇴·관심 경기)은 POST 허용
    const memberPost = /^\/api\/(auth\/(join|logout|delete|extend)|fav|leaguereq|visit|vote|inquiry(\/seen)?)$/.test(url.pathname) && ctx.request.method === "POST";
    if (MEMBER_BLOCK.test(url.pathname) || (!oddsRefresh && !memberPost && url.pathname.startsWith("/api/") && !["GET", "HEAD"].includes(ctx.request.method)))
      return new Response("Not Found", {status: 404});
    if (isPage) return page(ctx, url);
    const src = ["GET", "HEAD"].includes(ctx.request.method) && url.pathname.match(SRC);
    if (src && !src[2]) return page(ctx, url);
    if (src) {   // /yt/<경기주소> → 경기 화면 (검색엔진에는 canonical 로 /match/ 주소만 알림)
      let slug = src[2];
      if (/^\d{4,12}$/.test(slug)) {   // 짧은 주소 /ig/<경기 번호> (12/2): 번호 → 경기주소 (/api/slugs.json)
        try {
          const r = await ctx.env.ASSETS.fetch(new Request(new URL("/api/slugs.json", url).toString()));
          const hit = r.ok && Object.entries(await r.json()).find(([, v]) => v.id === "AF-" + slug);
          if (hit) slug = encodeURIComponent(hit[0]); else return page(ctx, url);   // 모르는 번호면 첫 화면
        } catch (e) { return page(ctx, url); }
      }
      const to = new URL("/match/" + slug, url);
      return matchPage({...ctx, request: new Request(to.toString(), ctx.request)});
    }
    return ctx.next();
  }
  // 운영자 주소: 검색엔진에 올리지 않는다
  if (url.pathname === "/robots.txt") return new Response("User-agent: *\nDisallow: /\n", {headers: {"content-type": "text/plain; charset=utf-8"}});
  const res = isPage ? await page(ctx, url) : await ctx.next();
  const out = new Response(res.body, res);
  out.headers.set("X-Robots-Tag", "noindex, nofollow");
  return out;
}

// 구글 애드센스 (12/4 가입, 게시자 ID). 회원 주소에만 연결 코드·ads.txt. 운영자 주소와 '내 방문 빼기' 브라우저는 CSP 로 광고 스크립트가 막힘
const ADSENSE_PUB = "pub-2997993518881431";
const ADSENSE_TAG = `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-${ADSENSE_PUB}" crossorigin="anonymous"></script>`;

export async function onRequest(ctx) {
  const url = new URL(ctx.request.url);
  if (url.pathname === "/ads.txt" && MEMBER_HOSTS.has(url.hostname))
    return new Response(`google.com, ${ADSENSE_PUB}, DIRECT, f08c47fec0942fa0\n`, {headers: {"content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600"}});
  const base = SITES[url.hostname];
  if (!base) return noStats(ctx, url, await raise(ctx, url));   // RAISE: 회원·운영자 주소별로
  if (!["GET", "HEAD"].includes(ctx.request.method)) return new Response("Method Not Allowed", { status: 405 });
  let p = url.pathname;                                // URL 이 이미 ../ 를 정리해 둠
  if (p !== base && !p.startsWith(base + "/")) p = base + (p === "/" ? "/" : p);
  else if (p === base) p = base + "/";
  url.pathname = p;
  const res = await ctx.env.ASSETS.fetch(new Request(url.toString(), { method: ctx.request.method, headers: ctx.request.headers }));
  // 이 폴더 밖으로 넘기는 주소 이동(리다이렉트)은 막는다
  const loc = res.headers.get("location");
  if (loc) {
    const to = new URL(loc, url);
    if (to.hostname === url.hostname && !to.pathname.startsWith(base + "/")) return new Response("Not Found", { status: 404 });
  }
  return res;
}

// 방문 통계(Cloudflare Web Analytics)에서 운영자·내 방문 빼기 (12/1).
// Pages 가 모든 주소에 통계 스크립트(static.cloudflareinsights.com)를 자동으로 넣으므로,
// 운영자 주소와 '내 방문 빼기'를 켠 브라우저에는 그 스크립트만 못 돌게 막는다 (CSP: 우리 파일·쿠팡 광고만 허용).
//   회원 주소에서 내 방문 빼기: raise-fulltime.com/?notrack=1 (끄기: ?notrack=0) → 1년 쿠키
const NO_STATS_CSP = "script-src 'self' 'unsafe-inline' https://*.coupang.com https://*.coupangcdn.com";
function noStats(ctx, url, res) {
  if (!res || !(res.headers.get("content-type") || "").includes("text/html")) return res;
  const member = MEMBER_HOSTS.has(url.hostname);
  const q = url.searchParams.get("notrack");
  const cookie = ctx.request.headers.get("cookie") || "";
  const mine = q === "1" || (q !== "0" && /(?:^|;\s*)aa_nt=1/.test(cookie));
  if (member) res = new HTMLRewriter().on("head", {element(e) { e.append(ADSENSE_TAG, {html: true}); }}).transform(res);   // 애드센스 연결 코드 (12/4)
  if (member && !mine && q !== "0") return res;
  const out = new Response(res.body, res);
  if (!member || mine) out.headers.set("Content-Security-Policy", NO_STATS_CSP);
  if (member && q === "1") out.headers.append("Set-Cookie", "aa_nt=1; Path=/; Max-Age=31536000; Secure; SameSite=Lax");
  if (member && q === "0") out.headers.append("Set-Cookie", "aa_nt=; Path=/; Max-Age=0; Secure; SameSite=Lax");
  return out;
}
