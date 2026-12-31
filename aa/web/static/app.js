{
/* AA 스포츠 분석 화면. 서버 API(/api/...)를 읽는다. window.AA_SNAPSHOT 이 있으면 서버 없이 그 자료로 그린다(미리보기).
   화면 용어는 처음 보는 사람 기준으로 쓴다: 확률→가능성, 기대값→5,000원당 평균 손익, 가치 알림→이득 신호, 관망→판단 보류. */
const SNAP = window.AA_SNAPSHOT || null;
const STATIC = window.AA_STATIC === true;   /* Cloudflare Pages 등 정적 호스팅: api/*.json 파일을 읽는다 */
const READONLY = !!SNAP || STATIC;
const view = document.getElementById('view');
const CONF = {high: '확신 높음', medium: '확신 보통', low: '확신 낮음'};
const PAL = ['#2563eb', '#15803d', '#ea580c', '#7c3aed', '#0891b2', '#be123c'];
const TH = 0.05;
/* 이득(숨은 기회) 조건: 기대값 5%~40% 이고 배당 3.5 이하 (company.yaml policy 와 같게, 11/27 성적 분석) */
const MAX_EDGE = 0.40, MAX_ODDS = 3.5;
const isGood = (e, o) => e != null && e >= TH && e <= MAX_EDGE && o != null && +o <= MAX_ODDS;

/* 회원 주소에서는 분석 글의 배당 표현을 '시장 예상'으로 바꿔 보여 준다 (저장된 글은 그대로, 화면에서만) */
const SOFTEN = /(^|\.)raise-fulltime\.com$/.test(location.hostname);
const soften = t => t.replace(/배당이 후한지 비싼지/g, '시장 예상이 높은지 낮은지').replace(/시장 배당/g, '시장 예상').replace(/배당 흐름/g, '시장 예상 흐름')
  .replace(/배당/g, '시장 예상').replace(/정배/g, '인기 팀').replace(/[배베]팅/g, '선택').replace(/시장 예상 시장/g, '시장');
const escRaw = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));   // 공지·문의처럼 사람이 쓴 글은 그대로
const textHtml = v => escRaw(v).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>').replace(/\n/g, '<br>');
const esc = v => (SOFTEN ? soften(String(v ?? '')) : String(v ?? '')).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const pct = (x, d = 0) => x == null ? '-' : (x * 100).toFixed(d) + '%';
/* 기대값을 5,000원당 평균 손익으로: 0.097 → +485원 */
const OX = h => h === true ? '<span class="ox o">○</span>' : h === false ? '<span class="ox x">✕</span>' : '';
const rate = (h, n) => n ? `${h}/${n} <b>${(h / n * 100).toFixed(1)}%</b>` : '-';
const UNIT = 5000;  /* 우리 배팅 최소 금액: 손익은 5,000원 걸었을 때 기준으로 보여 준다 */
const won = x => x == null ? '-' : (x >= 0 ? '+' : '−') + Math.abs(Math.round(x * UNIT)).toLocaleString('ko-KR') + '원';
/* 결과 이름: 팀 이름을 쓴다 */
const names = (home, away, line) => {
  const l = Number(line ?? 2.5);
  return {home: `${home} 승`, draw: '무승부', away: `${away} 승`,
          over: `오버 (${Math.ceil(l)}골 이상)`, under: `언더 (${Math.floor(l)}골 이하)`,
          overS: '오버', underS: '언더'};
};
const votes = tally => { const n = (tally || '').split(':').map(Number); const t = n.reduce((a, b) => a + b, 0); return {t, max: Math.max(...n)}; };
const voteText = tally => { const v = votes(tally); return v.t ? `${v.t}명 중 ${v.max}명` : ''; };
const store = {
  get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
};

/* 화면 크기: 폰마다 보기 편하게 (자동 + 직접 고르기: 작게·보통·크게) */
const ZOOMS = [{k: 's', t: '작게', z: 0.88}, {k: 'm', t: '보통', z: 1}, {k: 'l', t: '크게', z: 1.12}];
function applyZoom() {
  const k = store.get('aa_zoom') || 'm';
  const z = (ZOOMS.find(x => x.k === k) || ZOOMS[1]).z;
  document.documentElement.style.zoom = z === 1 ? '' : String(z);
  const b = document.getElementById('zoomBtn');
  if (b) b.textContent = '글자 ' + (ZOOMS.find(x => x.k === k) || ZOOMS[1]).t;
}
(function zoomButton() {
  const top = document.querySelector('.top');
  if (!top || document.getElementById('zoomBtn')) return;
  const b = document.createElement('button');
  b.id = 'zoomBtn'; b.type = 'button'; b.className = 'zoombtn'; b.setAttribute('aria-label', '글자 크기 바꾸기');
  b.onclick = () => { const i = ZOOMS.findIndex(x => x.k === (store.get('aa_zoom') || 'm')); store.set('aa_zoom', ZOOMS[(i + 1) % ZOOMS.length].k); applyZoom(); };
  top.querySelector('.brand').after(b);
  applyZoom();
})();

async function api(path, opts) {
  if (SNAP) {
    if (path === '/api/matches') return SNAP.matches;
    if (path.startsWith('/api/matches/')) {
      const d = SNAP.details[decodeURIComponent(path.split('/').pop())];
      if (!d) throw new Error('아직 분석하지 않은 경기입니다.');
      return d;
    }
    if (path === '/api/company') return SNAP.company;
    if (path === '/api/record') return SNAP.record;
    throw new Error('미리보기에서는 쓸 수 없는 기능입니다.');
  }
  if (STATIC && path === '/api/odds') {   /* 배당 변화 기록: Cloudflare 함수가 바로 답한다 */
    const r = await fetch('/api/odds', {cache: 'no-cache'});
    return r.ok ? r.json() : null;
  }
  if (STATIC) {
    const file = path === '/api/matches' ? 'api/matches.json'
      : path.startsWith('/api/matches/') ? 'api/matches/' + path.split('/').pop() + '.json'
      : path === '/api/company' ? 'api/company.json' : path === '/api/record' ? 'api/record.json'
      : path === '/api/leagues' ? 'api/leagues.json' : path === '/api/bets' ? 'api/bets.json'
      : path === '/api/picks' ? 'api/picks.json' : path === '/api/credit' ? 'api/credit.json' : path === '/api/news' ? 'api/news.json' : null;
    if (!file) throw new Error('이 사이트에서는 쓸 수 없는 기능입니다.');
    const r = await fetch('/' + file, {cache: 'no-cache'});   // 절대 주소: /match/… 에서도 같은 파일
    if (!r.ok) throw new Error(r.status === 404 ? '아직 분석하지 않은 경기입니다.' : '불러오기 실패 ' + r.status);
    return r.json();
  }
  const r = await fetch(path, opts);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || ('요청 실패 ' + r.status));
  return j;
}
function adminPost(path, body) {
  return api(path, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Admin-Token': store.get('aa_admin')}, body: JSON.stringify(body || {})});
}

/* 목록 승무패 막대: 칸 안에 비중(%) (12% 미만 좁은 칸은 생략), 아래에 칸 이름, 우리 예측은 굵게 */
const tri = (p, pk) => {
  const seg = (k, c) => { const v = Math.round((p[k] || 0) * 100); return `<i class="${c}" style="width:${(p[k] || 0) * 100}%">${v >= 12 ? v + '%' : ''}</i>`; };
  const nm = (k, c, t) => `<span><i class="${c}"></i>${pk === k ? `<b>${t}</b>` : t}</span>`;
  return `<div class="tri-w"><div class="tri" aria-label="홈 ${pct(p.home)}, 무 ${pct(p.draw)}, 원정 ${pct(p.away)}">${seg('home', 'h')}${seg('draw', 'd')}${seg('away', 'a')}</div>`
    + `<div class="tri-n">${nm('home', 'h', '홈 승')}${nm('draw', 'd', '무')}${nm('away', 'a', '원정 승')}</div></div>`;
};
const dayOf = k => (k || '').slice(0, 10);
const timeOf = k => { const m = (k || '').match(/(\d{2}:\d{2})/); return m ? m[1] : ''; };
function dayLabel(d) {
  const dt = new Date(d + 'T00:00:00');
  if (isNaN(dt)) return d;
  return `${dt.getMonth() + 1}월 ${dt.getDate()}일 ${'일월화수목금토'[dt.getDay()]}요일`;
}

// 날짜 머리줄 (12/5): 요일 크게·굵게, 토요일 파랑, 일요일·공휴일 빨강 + 공휴일 이름. 임시공휴일이 생기면 여기에 추가
const KR_HOL = {
  '2026-01-01': '신정', '2026-02-16': '설날 연휴', '2026-02-17': '설날', '2026-02-18': '설날 연휴', '2026-03-01': '삼일절', '2026-03-02': '대체공휴일',
  '2026-05-05': '어린이날', '2026-05-24': '부처님오신날', '2026-05-25': '대체공휴일', '2026-06-03': '지방선거', '2026-06-06': '현충일',
  '2026-08-15': '광복절', '2026-08-17': '대체공휴일', '2026-09-24': '추석 연휴', '2026-09-25': '추석', '2026-09-26': '추석 연휴',
  '2026-10-03': '개천절', '2026-10-05': '대체공휴일', '2026-10-09': '한글날', '2026-12-25': '성탄절',
  '2027-01-01': '신정', '2027-02-06': '설날 연휴', '2027-02-07': '설날', '2027-02-08': '설날 연휴', '2027-02-09': '대체공휴일', '2027-03-01': '삼일절',
  '2027-05-05': '어린이날', '2027-05-13': '부처님오신날', '2027-06-06': '현충일', '2027-08-15': '광복절', '2027-08-16': '대체공휴일',
  '2027-09-14': '추석 연휴', '2027-09-15': '추석', '2027-09-16': '추석 연휴', '2027-10-03': '개천절', '2027-10-04': '대체공휴일',
  '2027-10-09': '한글날', '2027-10-11': '대체공휴일', '2027-12-25': '성탄절', '2027-12-27': '대체공휴일',
};
function dayHead(d, tag = 'h2', base = 'day') {
  const dt = new Date(d + 'T00:00:00');
  if (isNaN(dt)) return `<${tag} class="${base}">${esc(d)}</${tag}>`;
  const w = dt.getDay(), hol = KR_HOL[d];
  const cls = hol || w === 0 ? ' dsun' : w === 6 ? ' dsat' : '';
  return `<${tag} class="${base} dhd${cls}">${dt.getMonth() + 1}월 ${dt.getDate()}일 <span class="dw">${'일월화수목금토'[w]}요일</span>${hol ? `<span class="dhn">${esc(hol)}</span>` : ''}</${tag}>`;
}

// 하루치 경기를 박스 하나로 묶음 (12/5 C안): 날짜 줄에 색 띠(평일 회색·토 파랑·일/공휴일 빨강), 검은 굵은 테두리
function dayGroup(d, inner) {
  const dt = new Date(d + 'T00:00:00'), w = isNaN(dt) ? -1 : dt.getDay();
  const c = KR_HOL[d] || w === 0 ? ' gsun' : w === 6 ? ' gsat' : '';
  return `<section class="dayg${c} gw${w}">${dayHead(d)}${inner}</section>`;
}

// 폰: '무승부 가능' 도장을 시간 아래 왼쪽 빈칸, 승무패 막대 높이에 맞춤 (12/6)
function dpPlace() {
  const mob = matchMedia('(max-width:600px)').matches;
  document.querySelectorAll('a.row .dp-stamp').forEach(s => {
    const row = s.closest('a.row'), tm = row.querySelector('.time'), pk = row.querySelector('.tags .pl, .tags .tag:not(.yt)');
    if (!mob || !tm || !pk) { s.style.cssText = ''; return; }
    // 위: 시간 바로 아래 · 아래: 첫 예측 칸 아래 끝 · 가로: 시간 칸 가운데 (12/6 사장님이 노란 선으로 정해 줌)
    const r = row.getBoundingClientRect(), t = tm.getBoundingClientRect(), p = pk.getBoundingClientRect();
    const top = t.bottom - r.top + 10, size = Math.max(70, Math.min(p.bottom - r.top - top, t.width + 6, 120));
    s.style.cssText = `top:${top}px;width:${size}px;height:${size}px;left:${t.left - r.left + (t.width - size) / 2}px;font-size:${Math.round(size / 5.3)}px`;
  });
}
addEventListener('resize', () => { clearTimeout(dpPlace.t); dpPlace.t = setTimeout(dpPlace, 150); });

// '무승부 가능' 도장 (12/6): 팀 결론은 그대로, 예측·이득 엇갈림 경기에만 표시. 12/13 점검에서 적중을 따로 셈
function drawPossible(m) {
  // 12/6 사장님: 도장은 '예측·이득 엇갈림' 경기만 — 이득(숨은 기회)이 우리 예측의 반대팀에 뜬 경기
  const o = {home: 'away', away: 'home'}[m.pick_1x2];
  return o && (m.value_alerts || []).includes(o) ? '우리 예측과 이득(숨은 기회)이 서로 다른 팀' : '';
}

/* ---------- 경기 목록 ---------- */
let listFilter = 'all';
/* 신뢰 높음 (12/31, 운영자 화면만): 4명 일치 + 분석 때 시장 확률 55% 이상. 골 수는 기준점 3.5 에서 4명 일치.
   골 수 80/129 62%. 숫자는 끝난 경기로 매번 다시 셈.
   1/1 사장님: 구간을 나눔. 시장 70% 이상 45/58 78% · 홈 승 55~70% 61/90 68%. 원정 승 55~70% 는 17/38 45% 라 뺌 → 합계 106/148 72% (앞 68% · 뒤 76%) */
const trustKey = m => {   // 'top' 시장 70% 이상 · 'home' 홈 승 55~70% · '' 신뢰 높음 아님
  if (MEMBER || m.status !== 'analyzed' || !m.pick_1x2 || (m.agree || {}).n !== 4 || m.agree['1x2'] !== 4) return '';
  const q = (m.market_probs || {})[m.pick_1x2] || 0;
  return q >= .7 ? 'top' : q >= .55 && m.pick_1x2 === 'home' ? 'home' : '';
};
const trust1 = m => !!trustKey(m);
/* 원정 주의 (1/1 사장님, 운영자 화면만): 원정팀이 정배이고 분석 때 해외 배당 1.40~1.69.
   지난 기록 43경기: 원정 승 44%(배당 예상 60%) · 무 35%(예상 22%) · 홈 승 21%. 같은 배당 홈 정배는 90경기 68% 로 정상. 숫자는 매번 다시 셈 */
const awayRisk = m => { const o = m.odds || {}; return !MEMBER && m.status === 'analyzed' && +o.away >= 1.4 && +o.away < 1.7 && +o.away < +o.home; };
const trustOU = m => !MEMBER && m.status === 'analyzed' && !!m.pick_ou && (m.agree || {}).n === 4 && m.agree.ou === 4 && +m.line === 3.5;
let TRUST = {h: 0, n: 0, oh: 0, on: 0, top: [0, 0], home: [0, 0], ar: [0, 0, 0]};
function trustCount(all) {
  const a = all.filter(m => m.result && !m.mock), x = a.filter(m => trust1(m) && m.result.hit_1x2 != null), o = a.filter(m => trustOU(m) && m.result.hit_ou != null);
  TRUST = {h: x.filter(m => m.result.hit_1x2).length, n: x.length, oh: o.filter(m => m.result.hit_ou).length, on: o.length};
  ['top', 'home'].forEach(k => { const g = x.filter(m => trustKey(m) === k); TRUST[k] = [g.filter(m => m.result.hit_1x2).length, g.length]; });
  const r = a.filter(awayRisk); TRUST.ar = [r.filter(m => m.result.outcome === 'draw').length, r.filter(m => m.result.outcome === 'away').length, r.length];
}
const trustPct = (h, n) => n >= 30 ? ` <span class="num">${Math.round(h / n * 100)}%</span>` : '';
/* 보정 확률 (12/31, 운영자 화면만): 시장 70% + 분석가 30%. 예측(승·무·패)은 그대로, 화면 %만 실제 적중률에 가깝게 */
const MIX_W = .7;
const mixProbs = (p, q) => !MEMBER && p && q && q.home != null ? Object.fromEntries(['home', 'draw', 'away'].map(k => [k, MIX_W * q[k] + (1 - MIX_W) * p[k]])) : p;
let leagueFilter = store.get('aa_league') || 'all';
let resQuery = '', resDate = '', resHit = 'all';
let lgOpen = !!store.get('aa_lg_open');
const lgName = m => m.league_name || (m.league || '').split(' ')[0] || '기타';
/* ---------- 스포츠 뉴스 ----------
   aa/news.py 가 3시간마다 모은 '경기에 영향 줄 소식'(감독·부상/결장·이적·징계). 제목은 Haiku 가 다시 쓴 한 줄 요약. */
const NCAT = {manager: ['감독', 'n-mgr'], injury: ['부상·결장', 'n-inj'], transfer: ['이적', 'n-tr'], suspension: ['징계', 'n-sus']};
const NIMP = {high: ['영향 큼', 'i-hi'], mid: ['영향 보통', 'i-mid'], low: ['영향 작음', 'i-lo']};
let NEWS = null, NEWS_BY = {};
async function loadNews(force) {
  if (NEWS && !force) return NEWS;
  NEWS = await api('/api/news').catch(() => null) || {items: []};
  NEWS_BY = {};
  (NEWS.items || []).forEach(x => (x.match_ids || []).forEach(id => (NEWS_BY[id] = NEWS_BY[id] || []).push(x)));
  return NEWS;
}
const ago = iso => {
  const t = Date.parse(iso); if (!t) return '';
  const mi = Math.round((Date.now() - t) / 60e3);
  return mi < 60 ? `${Math.max(mi, 1)}분 전` : mi < 1440 ? `${Math.round(mi / 60)}시간 전` : `${Math.round(mi / 1440)}일 전`;
};
/* 경기 목록의 작은 표시: 가장 영향 큰 분류 + 건수 */
function newsBadge(m) {
  const xs = NEWS_BY[m.id] || [];
  if (!xs.length) return '';
  const rank = {high: 0, mid: 1, low: 2};
  const top = [...xs].sort((a, b) => rank[a.impact] - rank[b.impact])[0];
  const same = xs.filter(x => x.category === top.category).length;
  const lab = xs.length === same ? `${NCAT[top.category][0]} ${same}` : `뉴스 ${xs.length}`;
  return `<span class="nbadge ${NCAT[top.category][1]}" title="${esc(xs.map(x => x.summary).join(' / '))}">📰 ${esc(lab)}</span>`;
}
function newsItem(x, matchLabel) {
  const [cl, cc] = NCAT[x.category] || [x.category, ''];
  const [il, ic] = NIMP[x.impact] || ['', ''];
  return `<div class="nitem"><span class="ncat ${cc}">${esc(cl)}</span><div><div class="nt">${esc(x.summary || x.title)}</div>
    <div class="small mute">${esc(x.team || '')} · ${esc(x.source || '')} · ${esc(ago(x.published))}${/^https?:\/\//.test(x.link || '') ? ` · <a href="${esc(x.link)}" target="_blank" rel="noopener nofollow">원문 보기 ↗</a>` : ''}</div>
    ${matchLabel ? `<div class="nm">${matchLabel}</div>` : ''}</div><span class="nimp ${ic}">${esc(il)}</span></div>`;
}
let newsCat = 'all', newsOnlyMatch = false;
async function renderNews() {
  const [n, data] = await Promise.all([loadNews(true), api('/api/matches').catch(() => ({matches: []}))]);
  const byId = Object.fromEntries((data.matches || []).map(m => [m.id, m]));
  const items = n.items || [];
  const cnt = c => items.filter(x => c === 'all' || x.category === c).length;
  const shown = items.filter(x => (newsCat === 'all' || x.category === newsCat)
    && (!newsOnlyMatch || (x.match_ids || []).some(id => byId[id] && byId[id].status === 'analyzed')));
  const label = x => {
    const ms = (x.match_ids || []).map(id => byId[id]).filter(m => m && !m.result).sort((a, b) => (a.kickoff > b.kickoff ? 1 : -1));
    return ms.length ? '관련 경기: ' + ms.slice(0, 2).map(m => `<a href="${matchHref(m.id, m.slug)}">${esc(m.kickoff.slice(5, 16).replace('-', '/'))} ${esc(m.home)} vs ${esc(m.away)} →</a>`).join(' · ') : '';
  };
  view.innerHTML = `<section class="band"><div class="wrap">
    <h1>경기에 영향 줄 소식</h1>
    <p class="lead small">다가오는 경기 팀의 감독·부상/결장·이적·징계 소식만 3시간마다 모읍니다. 요약은 AI가 제목을 보고 다시 쓴 것이라, 자세한 내용은 원문을 확인하세요.${n.updated ? ` · 마지막 갱신 ${esc(ago(n.updated))}` : ''}</p>
    <div class="nchips">${[['all', '전체'], ...Object.entries(NCAT).map(([k, v]) => [k, v[0]])].map(([k, l]) => `<button class="chip${newsCat === k ? ' on' : ''}" data-ncat="${k}">${esc(l)} ${cnt(k)}</button>`).join('')}
      <label class="small"><input type="checkbox" id="nOnly" ${newsOnlyMatch ? 'checked' : ''}> 분석한 경기 관련만</label></div>
    ${shown.length ? shown.map(x => newsItem(x, label(x))).join('') : '<p class="mute">아직 모인 소식이 없습니다. 3시간마다 자동으로 모입니다.</p>'}
  </div></section>`;
  view.querySelectorAll('[data-ncat]').forEach(b => b.onclick = () => { newsCat = b.dataset.ncat; renderNews(); });
  const o = document.getElementById('nOnly'); if (o) o.onchange = () => { newsOnlyMatch = o.checked; renderNews(); };
}

/* 관리자 화면: 이 기기에 분석 요청 비밀번호를 기억시켰거나 한 번이라도 요청에 성공했으면 관리자로 본다.
   회원(그 밖의 방문자)에게는 누적 적중률·크레딧·API 사용량 칸을 숨기고 리그 고르기부터 보여 준다 (화면만 숨김). */
/* 운영자: 운영자 주소(raise-bet.com·pages.dev — Cloudflare Access 로 잠김)면 항상, 그 밖엔 이 브라우저에 관리자 표시가 있을 때 */
const isBoss = () => !MEMBER || !!store.get('aa_run_pw') || store.get('aa_boss') === '1';
/* 회원 모드: 회원용 주소(raise-fulltime.com)로 들어오면 돈·배당 숫자·배팅 표현을 빼고 관리 메뉴를 숨긴다.
   운영자 주소(raise-bet.com, aa-2kp.pages.dev)는 지금 그대로. */
const MEMBER = /(^|\.)raise-fulltime\.com$/.test(location.hostname);
const GAIN = MEMBER ? '숨은 기회' : '이득';
/* 회원 상태: /api/me 로 받는다. 관심 경기(☆)는 회원 계정에 저장 */
const OPERATOR = !MEMBER && /(^|\.)raise-bet\.com$|(^|\.)aa-2kp\.pages\.dev$/.test(location.hostname);
let ME = {user: null, admin: false, ready: {}};
let FAVS = new Set();
let favOnly = false;
/* 시장 예상: 배당을 가능성으로 바꾸고(1÷배당) 북메이커 몫을 빼서 합이 100%가 되게 맞춘다 */
const mkt = (o, keys) => { const s = keys.reduce((a, k) => a + (o[k] ? 1 / o[k] : 0), 0); return Object.fromEntries(keys.map(k => [k, o[k] && s ? 1 / o[k] / s : null])); };
async function renderList() {
  const data = await api('/api/matches');
  await loadNews();
  const credit = await api('/api/credit').catch(() => null);
  ODDS_H = await api('/api/odds').catch(() => null);
  const lgInfo = await api('/api/leagues').catch(() => null);
  const all = data.matches;
  const lgCount = {};
  all.forEach(m => { lgCount[lgName(m)] = (lgCount[lgName(m)] || 0) + 1; });
  if (leagueFilter !== 'all' && !lgCount[leagueFilter]) leagueFilter = 'all';
  if (!MEMBER) trustCount(all); else whyCount(all);
  const inLg = all.filter(m => leagueFilter === 'all' || lgName(m) === leagueFilter);
  const finished = inLg.filter(m => m.result);                // 결과가 나온 경기는 '경기 결과' 탭으로
  /* 분석 안 한 경기는 시작하면 보류: 목록에서 뺀다 (실시간 점수도 붙이지 않음) */
  const ms = inLg.filter(m => !m.result && (m.status === 'analyzed' || !(kickMs(m) <= Date.now())) && !(kickMs(m) + 4 * 3600e3 < Date.now()));   /* 킥오프 4시간 지난 경기는 끝난 것으로 보고 뺀다 */
  const done = ms.filter(m => m.status === 'analyzed');
  const vals = done.filter(m => m.value_alerts && m.value_alerts.length).length;
  const isRes = listFilter === 'results', isReq = listFilter === 'lgreq';   // lgreq = 리그 신청 (11/30)
  /* 끝난 경기는 회원·운영자 모두 바로 목록에서 뺀다 (11/28). 결과는 '경기 결과' 탭에서 */
  const recent = [];
  const shown = isRes || isReq ? [] : [...ms, ...recent].sort((a, b) => kickMs(a) - kickMs(b)).filter(m => !favOnly || FAVS.has(m.id)).filter(m => listFilter === 'all' || (listFilter === 'analyzed' ? m.status === 'analyzed' : listFilter === 'pending' ? m.status === 'pending' : listFilter === 'trust' ? trust1(m) : (m.value_alerts || []).length));
  const days = [...new Set(shown.map(m => dayOf(m.kickoff)))];
  /* 끝난 관심 경기: 회원이 별을 풀 때까지 관심 경기 아래 칸에 남긴다 (11/29) */
  const favEnded = favOnly && !isRes ? inLg.filter(m => FAVS.has(m.id) && !ms.includes(m)).sort((x, y) => (x.kickoff < y.kickoff ? 1 : -1)) : [];
  const favEndedHtml = favEnded.length ? `<div class="fav-ended"><div class="fe-head"><h2 class="day">끝난 관심 경기 <span class="num">${favEnded.length}</span></h2>
      <button type="button" class="btn ghost sm" id="favclear">끝난 경기 별 모두 풀기</button></div>
      ${[...new Set(favEnded.map(m => dayOf(m.kickoff)))].map(d => dayHead(d, 'h3', 'fe-day') + `${favEnded.filter(m => dayOf(m.kickoff) === d).map(rowHtml).join('')}`).join('')}</div>` : '';
  const chip = (k, t, cls = '') => `<button class="seg ${cls}" data-f="${k}" aria-pressed="${listFilter === k}">${t}</button>`;
  parkAd();
  view.innerHTML = `<section class="band"><div class="wrap">
    ${MEMBER ? `<div class="hero-r"><img src="/static/logo.svg" alt="" width="151" height="151" aria-hidden="true"><div class="hi"><h2>레이즈풀타임<small>RAISE 축구 경기 분석</small></h2>
      <p>분석가 4명이 각자 다른 시각으로 분석하고, 서로 토론해서 결론을 내요.</p>
      <ul><li>승무패</li><li>언더·오버</li><li>결장자</li><li>시장 예상 비교</li><li>실시간 스코어</li></ul>
      <div class="hn">EPL · 챔스 · 라리가 · 세리에A · K리그 · 코리안리거 경기 매일 · 예측은 참고용이에요</div></div></div>` : ''}
    ${MEMBER ? `<div class="listhead mres"><div class="segbar" role="group" aria-label="예정·결과">${chip('all', '예정 경기')}${chip('results', `경기 결과 <span class="num">${finished.length}</span>`, 'res')}${chip('lgreq', '＋ 리그 신청', 'lgreq')}</div></div><div id="myrec"></div>` : ''}
    ${isBoss() ? `<div class="listhead"><div class="lh-row"><h1>누적 적중률 · 전체</h1><a class="cand-tab${CW_NEW.length ? ' cw-on' : ''}" href="#cand"><svg viewBox="0 0 100 100" aria-hidden="true"><rect x="4" y="4" width="92" height="92" rx="22" fill="#0d5c35" stroke="#f5c518" stroke-width="5"/><path d="M31 40l-3-16 10 8 12-13 12 13 10-8-3 16z" fill="#f5c518"/><path fill-rule="evenodd" fill="#f4f1e8" d="M35 80V44h18a12.5 12.5 0 0 1 4.6 24.1L67 80H57l-8.4-11H43v11zM43 51v11h10a5.5 5.5 0 0 0 0-11z"/></svg>오늘의 후보 <b class="num">${candLegs(all).length}</b>${CW_NEW.length ? `<span class="cw-new">NEW ${CW_NEW.length}</span>` : ''}</a></div>
      <div class="segbar" role="group" aria-label="경기 거르기">${chip('all', '전체')}${chip('analyzed', '분석 완료')}${chip('value', '이득 신호')}${chip('pending', '분석 대기')}${chip('results', `경기 결과 <span class="num">${finished.length}</span>`, 'res')}</div></div>
    ${kpiCards(all, ms.length - done.length, done.length, vals, credit, lgInfo)}` : ''}
    ${isReq ? '<div id="lgreqBox" class="lgreq-box"><p class="empty">불러오는 중…</p></div>' : `${isBoss() ? '<div id="lgreqOp"></div>' : ''}
    ${Object.keys(lgCount).length > 1 ? `<button type="button" class="lgtoggle" id="lgtoggle" aria-expanded="${lgOpen}"><span><b>리그</b> · ${leagueFilter === 'all' ? `모든 리그 (${all.length})` : `${esc(leagueFilter)} (${lgCount[leagueFilter]})`}</span><span>${lgOpen ? '접기 ▴' : '펼치기 ▾'}</span></button>
    <div class="chips lgchips" role="group" aria-label="리그 거르기" ${lgOpen ? '' : 'hidden'}>
      <button class="chip" data-lg="all" aria-pressed="${leagueFilter === 'all'}">모든 리그 <span class="num">${all.length}</span></button>
      ${Object.entries(lgCount).sort((a, b) => b[1] - a[1]).map(([n, c]) => `<button class="chip" data-lg="${esc(n)}" aria-pressed="${leagueFilter === n}">${esc(n)} <span class="num">${c}</span></button>`).join('')}</div>` : ''}
    ${MEMBER ? favBarHtml() : ''}
    ${riskLine()}${legendHtml()}
    ${isRes ? '' : '<div id="ytStrip" class="ytstrip" hidden></div>'}
    ${!isRes ? bandHtml(all.filter(m => m.result), MEMBER) : ''}
    ${!MEMBER && !isRes && !isReq ? `<div class="trustbar"><b>🎯 신뢰 높은 경기 <span class="num">${ms.filter(trust1).length}</span></b><span class="tb-s">지난 기록 ${TRUST.n ? Math.round(TRUST.h / TRUST.n * 100) : '-'}% 적중 (${TRUST.h}/${TRUST.n})</span><button type="button" data-f="${listFilter === 'trust' ? 'all' : 'trust'}">${listFilter === 'trust' ? '전체 보기' : '이것만 보기'}</button></div>` : ''}
    ${isRes ? `<div class="ressearch">
        <input type="search" id="rq" placeholder="팀 이름·리그로 검색 (예: 대전, 챔피언스리그)" value="${esc(resQuery)}">
        <input type="date" id="rd" value="${esc(resDate)}" title="날짜">
        <select id="rh"><option value="all">적중 여부 전체</option><option value="hit">승무패 맞힌 경기</option><option value="miss">승무패 틀린 경기</option></select>
        <button type="button" class="btn ghost sm" id="rclear">초기화</button></div><div id="reslist"></div>`
      : shown.length ? days.map(d => dayGroup(d, shown.filter(m => dayOf(m.kickoff) === d).map(rowHtml).join(''))).join('') + favEndedHtml
      : favEnded.length ? `<p class="empty">다가올 관심 경기는 없어요. 경기 시간 앞 <b style="color:#dc2626">☆</b>을 누르면 여기에 모여요.</p>${favEndedHtml}`
      : favOnly ? `<p class="empty">아직 관심 경기가 없어요. 경기 시간 앞 <b style="color:#dc2626">☆</b>을 누르면 여기에 모여요.</p>`
      : `<p class="empty">조건에 맞는 경기가 없습니다.${STATIC ? ' <a href="#run">분석 요청</a>에서 리그를 골라 경기를 가져오세요.' : ''}</p>`}`}
  </div></section>`;
  if (isReq) leagueReqPanel(); else if (isBoss()) leagueReqOp();
  { const rs = view.querySelectorAll('.row'); placeAd(rs[5] || rs[rs.length - 1]); }
  if (isRes) {
    const rq = document.getElementById('rq'), rd = document.getElementById('rd'), rh = document.getElementById('rh');
    rh.value = resHit;
    const draw = () => {
      resQuery = rq.value.trim(); resDate = rd.value; resHit = rh.value;
      const q = resQuery.toLowerCase();
      const list = finished.filter(m => (!q || `${m.home} ${m.away} ${m.league} ${lgName(m)}`.toLowerCase().includes(q))
        && (!resDate || dayOf(m.kickoff) === resDate)
        && (resHit === 'all' || (resHit === 'hit' ? m.result.hit_1x2 === true : m.result.hit_1x2 === false)))
        .sort((x, y) => (x.kickoff < y.kickoff ? 1 : -1));            // 최근 경기부터
      const ds = [...new Set(list.map(m => dayOf(m.kickoff)))];
      const h1 = list.filter(m => m.result.hit_1x2 != null), ho = list.filter(m => m.result.hit_ou != null);
      document.getElementById('reslist').innerHTML = list.length
        ? (MEMBER ? '' : `<p class="small" style="margin:6px 0 0"><b>${list.length}</b>경기 · 승무패 ${rate(h1.filter(m => m.result.hit_1x2).length, h1.length)} · 언더/오버 ${rate(ho.filter(m => m.result.hit_ou).length, ho.length)}</p>`)
          + ds.map(d => dayGroup(d, list.filter(m => dayOf(m.kickoff) === d).map(rowHtml).join(''))).join('')
        : '<p class="empty">조건에 맞는 경기 결과가 없습니다.</p>';
    };
    rq.oninput = draw; rd.onchange = draw; rh.onchange = draw;
    document.getElementById('rclear').onclick = () => { rq.value = ''; rd.value = ''; rh.value = 'all'; draw(); };
    draw();
  }
  noticeBar();   // 목록을 다시 그려도 공지 띠 유지
  if (STATIC && !isRes && !isReq) mountShortsList(shown);
  view.querySelectorAll('[data-f]').forEach(b => b.onclick = () => { listFilter = b.dataset.f; renderList(); });
  view.querySelectorAll('[data-lg]').forEach(b => b.onclick = () => { leagueFilter = b.dataset.lg; store.set('aa_league', leagueFilter); renderList(); });
  const lt = document.getElementById('lgtoggle');
  if (lt) lt.onclick = () => { lgOpen = !lgOpen; store.set('aa_lg_open', lgOpen ? '1' : ''); renderList(); };
  const fo = document.getElementById('favonly');
  const fc = document.getElementById('favclear');
  if (fc) fc.onclick = async () => {
    if (fc.dataset.sure !== '1') { fc.dataset.sure = '1'; fc.textContent = `${favEnded.length}경기 별 풀기 · 한 번 더 누르기`; return; }
    const ids = favEnded.map(m => m.id);
    fc.disabled = true;
    try {
      const r = await fetch('/api/fav', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({ids, on: false})});
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || '저장하지 못했어요');
      ids.forEach(id => FAVS.delete(id));
      toast(`끝난 관심 경기 ${ids.length}개를 정리했어요`, 1600);
    } catch (err) { toast(err.message); }
    renderList();
  };
  if (fo) fo.onclick = () => { if (!ME.user) return openLogin('관심 경기는 회원 전용 기능이에요'); favOnly = !favOnly; renderList(); };
  view.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => {
    const s = pickSet(); const id = b.dataset.pick;
    s.has(id) ? s.delete(id) : s.add(id);
    store.set('aa_pick_ids', [...s].join(','));
    b.setAttribute('aria-pressed', s.has(id)); b.textContent = s.has(id) ? '✓ 분석에 담음' : '＋ 분석하기';
    pickBar();
  });
  pickBar();
  myRec(all);
  dpPlace();
  voteMount(all.map(m => ({id: m.id, home: m.home, away: m.away, ko: m.kickoff_iso, res: m.result, ai: m.pick_1x2, el: view.querySelector(`a.row[data-mid="${CSS.escape(m.id)}"]`)})).filter(x => x.el));
  liveTick();
  wireCredit();
  wireApiCard();
  wireKpi();
}

/* ---------- 오늘의 후보 (운영자 전용, 11/30) ----------
   4명이 토론 뒤 모두 같은 선택 + 이득 규칙(배당 3.5 이하 · 이득 5~40%)인 선택만. 조합은 2~4경기, 한 경기에서 1개만.
   11/30 지난 기록 시험: 한 경기씩 44/79 적중 +17%(해외 배당). 5경기 이상 조합은 쓰지 않기로. 프로토 배당·기준점은 직접 넣는다(브라우저에만 저장). */
const CAND = {minEdge: .05, maxEdge: .4, maxOdds: 3.5, t2Odds: 2.0, t2Edge: -.05};
/* 차선(11/30): 1등급이 모자랄 때만 조합을 채움. 4명 일치 + 배당 2.0 이하 + 이득 −5% 이상 (지난 기록 104/168 62%, +1.0%) */
/* 등급(12/1): 1등급 = 이득 규칙 + 우리 확률 50% 이상(더 자주 맞음), 2등급 = 이득 규칙 + 확률 50% 미만(덜 맞지만 배당 큼), 3등급 = 차선
   지난 기록(11/30, 해외 배당): 확률 50%+ 37/65 57% +11.1% · 50% 미만 8/16 50% +38.5% (표본 적음) */
const candGrade = l => l.tier === 1 ? (l.p >= .5 ? 1 : 2) : l.tier === 2 ? 3 : 0;
const gradeTag = g => g ? `<span class="cd-gr g${g}">${g}등급${g === 3 ? ' · 차선' : ''}</span>` : '';
/* 12/11: 3등급(차선) 삭제 — 지난 기록 40/74 54% −51,300원(한 경기당 −7%), 조합도 숨겨서 쓸 데가 없음. 되살리려면 SHOW_T3 = true */
const SHOW_T3 = false;
const candTier = l => l.odds <= CAND.maxOdds && l.edge >= CAND.minEdge && l.edge <= CAND.maxEdge ? 1 : SHOW_T3 && l.odds <= CAND.t2Odds && l.edge >= CAND.t2Edge ? 2 : 0;
const pc1 = x => (x * 100).toFixed(1) + '%';
const candOdds = m => ({...(m.odds || {}), ...Object.fromEntries(Object.entries(m.odds_now || {}).filter(([, v]) => v))});
function candLegsOf(m, oddsSrc) {
  const a = m.agree || {}, out = [];
  if (m.status !== 'analyzed' || !a.n) return out;
  const o = oddsSrc(m), line = Number(m.line || 2.5);
  if (m.pick_1x2 && a['1x2'] === a.n && o[m.pick_1x2]) {
    const p = m.probs[m.pick_1x2], od = +o[m.pick_1x2];
    out.push({key: m.id + ':1x2', m, kind: '1x2', side: m.pick_1x2, p, odds: od, edge: p * od - 1});
  }
  const tot = (o.totals || {})[String(line)] || (Number(o.line || 2.5) === line ? o : null);
  if (m.pick_ou && a.ou === a.n && tot && tot[m.pick_ou]) {
    const p = m.pick_ou === 'over' ? m.over_prob : 1 - m.over_prob, od = +tot[m.pick_ou];
    out.push({key: m.id + ':ou', m, kind: 'ou', side: m.pick_ou, line, p, odds: od, edge: p * od - 1});
  }
  out.forEach(l => { l.tier = candTier(l); l.grade = candGrade(l); });
  return out.filter(l => l.tier);
}
function candLegs(all, withT2 = false) {
  return all.filter(m => !m.result && kickMs(m) > Date.now()).flatMap(m => candLegsOf(m, candOdds)).filter(l => withT2 || l.tier === 1)
    .sort((x, y) => x.grade - y.grade || y.edge - x.edge);
}
/* 프로토 화면에서 어느 줄·어느 칸 배당을 넣는지 (11/30) */
const candHow = l => l.kind === 'ou'
  ? `프로토 <b>'축구 언더오버 U/O ${l.line}'</b> 줄의 <b>${l.side === 'over' ? '오버' : '언더'}</b> 배당을 넣으세요. 기준점(U/O 숫자)이 다르면 왼쪽에서 바꿔 주세요.`
  : `프로토 <b>'축구 승무패'</b> 줄의 <b>${l.side === 'home' ? '승' : l.side === 'away' ? '패' : '무'}</b> 배당을 넣으세요${l.side === 'home' ? ` (승 = 홈팀 ${esc(l.m.home)} 승)` : l.side === 'away' ? ` (패 = 원정팀 ${esc(l.m.away)} 승)` : ''}.`;
const candPick = l => l.kind === 'ou' ? `${l.side === 'over' ? '오버' : '언더'} ${l.line}` : (l.side === 'home' ? `${l.m.home} 승` : l.side === 'away' ? `${l.m.away} 승` : '무승부');
function candCombos(legs, sizes = [2, 3, 4]) {      // 1등급 먼저 이득 큰 순, 모자라면 차선. 한 경기에서 1개만
  const one = [], seen = new Set();
  [...legs].sort((x, y) => (x.grade || 1) - (y.grade || 1) || y.edge - x.edge).forEach(l => { if (!seen.has(l.m.id)) { seen.add(l.m.id); one.push(l); } });
  return sizes.map(n => ({n, legs: one.length >= n ? one.slice(0, n) : null, have: one.length}));
}
/* 새 1등급 알림 (12/2, 운영자 화면 전용): 5분마다 경기 파일(정적 파일 · 무료)을 다시 읽어 1등급을 다시 계산.
   처음 보는 1등급 = NEW → '오늘의 후보' 탭 빨간 점·숫자, 브라우저 알림(허용한 경우), 후보 화면 NEW 표시.
   '확인함'을 누르면 사라짐. 1등급에서 빠졌다가 다시 들어오면 또 알림. 기록은 이 브라우저에만. */
const CW = {ack: 'aa_cw_ack', prev: 'aa_cw_prev', note: 'aa_cw_note', chg: 'aa_cw_chg', down: 'aa_cw_down'};
const cwGet = (k, d) => { try { return JSON.parse(store.get(k) || '') ?? d; } catch (e) { return d; } };
const cwSet = (k, v) => { try { store.set(k, JSON.stringify(v)); } catch (e) {} };
let CW_NEW = [], CW_DOWN = [];   // 12/4: CW_DOWN = 1등급에서 내려가거나 후보에서 빠진 경기
function cwScan(all) {
  const legs = candLegs(all, true), g1 = legs.filter(l => l.grade === 1);
  const first = !store.get(CW.ack);   // 이 브라우저에서 처음 (빈 기록 '[]' 은 처음이 아님)
  let ack = new Set(cwGet(CW.ack, [])), noted = new Set(cwGet(CW.note, []));
  const prev = cwGet(CW.prev, {}), chg = cwGet(CW.chg, {});
  const now1 = new Set(g1.map(l => l.key));
  if (first) ack = new Set(now1);   // 처음 켰을 때 이미 있던 1등급은 알리지 않음
  [...ack].forEach(k => { if (!now1.has(k)) ack.delete(k); });
  [...noted].forEach(k => { if (!now1.has(k)) noted.delete(k); });
  Object.keys(chg).forEach(k => { if (!now1.has(k)) delete chg[k]; });
  const at = new Date(Date.now() + 9 * 3600e3).toISOString().slice(11, 16);
  const fresh = g1.filter(l => !ack.has(l.key));
  fresh.forEach(l => { if (!chg[l.key]) { const pv = prev[l.key]; chg[l.key] = {g: pv ? pv.g : 0, o: pv ? pv.o : null, to: l.odds, at}; } });
  const nb = {}; legs.forEach(l => { nb[l.key] = {g: l.grade, o: l.odds, h: l.m.home, a: l.m.away, k: l.m.kickoff, p: candPick(l)}; });
  /* 12/4: 등급 하락 — 직전에 1등급이던 경기가 2·3등급이 되거나 후보에서 빠짐 (킥오프가 지나서 빠진 건 제외) */
  const down = cwGet(CW.down, {}), nowMs = Date.now(), newDown = [];
  if (!first) Object.entries(prev).forEach(([k, pv]) => {
    if (pv.g !== 1 || now1.has(k) || down[k]) return;
    const ko = Date.parse(String(pv.k || '').replace(' KST', '+09:00').replace(' ', 'T'));
    if (!nb[k] && (!ko || ko <= nowMs)) return;
    down[k] = {to: nb[k] ? nb[k].g : 0, o: pv.o, oo: nb[k] ? nb[k].o : null, h: pv.h, a: pv.a, kt: pv.k, p: pv.p, at};
    newDown.push(down[k]);
  });
  Object.keys(down).forEach(k => { if (now1.has(k)) delete down[k]; const ko = Date.parse(String(down[k]?.kt || '').replace(' KST', '+09:00').replace(' ', 'T')); if (down[k] && ko && ko <= nowMs) delete down[k]; });
  cwSet(CW.down, down);
  CW_DOWN = Object.entries(down).map(([key, v]) => ({key, ...v}));
  if (newDown.length && window.Notification && Notification.permission === 'granted') {
    try { new Notification(newDown.length > 1 ? `등급 하락 ${newDown.length}경기` : `등급 하락 · ${newDown[0].h} vs ${newDown[0].a}`,
      {body: newDown.slice(0, 3).map(d => `${d.p || ''} · 1등급 → ${d.to ? d.to + '등급' : '후보에서 빠짐'}`).join('\n'), tag: 'raise-cand-down', icon: '/static/icon-192.png'}); } catch (e) {}
  }
  const toNote = fresh.filter(l => !noted.has(l.key));
  toNote.forEach(l => noted.add(l.key));
  cwSet(CW.ack, [...ack]); cwSet(CW.note, [...noted]); cwSet(CW.prev, nb); cwSet(CW.chg, chg);
  CW_NEW = fresh;
  if (toNote.length && window.Notification && Notification.permission === 'granted') {
    try {
      const l = toNote[0];
      new Notification(toNote.length > 1 ? `새 1등급 ${toNote.length}경기` : `새 1등급 · ${l.m.home} vs ${l.m.away}`, {
        body: toNote.slice(0, 3).map(x => `${candPick(x)} · 배당 ${x.odds.toFixed(2)} · 이득 +${pc1(x.edge)} · ${dayLabel(dayOf(x.m.kickoff))} ${timeOf(x.m.kickoff)}`).join('\n'),
        tag: 'raise-cand', icon: '/static/icon-192.png'});
    } catch (e) {}
  }
  cwBadge();
  return fresh;
}
function cwBadge() {
  const n = CW_NEW.length + CW_DOWN.length;
  document.title = document.title.replace(/^\(\d+\) /, '');
  if (n) document.title = `(${n}) ` + document.title;
  document.querySelectorAll('.cand-tab').forEach(a => {
    a.querySelector('.cw-new')?.remove(); a.classList.toggle('cw-on', !!n);
    if (n) a.insertAdjacentHTML('beforeend', `<span class="cw-new">NEW ${n}</span>`);
  });
}
function cwAck() {
  const ack = new Set(cwGet(CW.ack, [])); CW_NEW.forEach(l => ack.add(l.key));
  cwSet(CW.ack, [...ack]); cwSet(CW.chg, {}); cwSet(CW.down, {}); CW_NEW = []; CW_DOWN = []; cwBadge();
}
let CW_TIMER = 0;
async function cwTick() {
  try { const d = await api('/api/matches'); cwScan(d.matches || []); } catch (e) {}
  if (location.hash === '#cand' && (CW_NEW.length || CW_DOWN.length) && !document.querySelector('.cd-new-ban')) renderCand().catch(() => {});
}
function candWatch() {
  if (MEMBER || CW_TIMER) return;
  cwTick();
  CW_TIMER = setInterval(cwTick, 5 * 60e3);   // 5분마다
  document.addEventListener('visibilitychange', () => { if (!document.hidden) cwTick(); });
}
/* 12/9: 추천 조합 칸 숨김 (지난 기록: 2경기 조합 1/9일, 3·4경기는 하루 큰 배당으로만 플러스). 다시 보려면 true */
const SHOW_COMBOS = false;
async function renderCand() {
  const data = await api('/api/matches');
  const all = data.matches;
  let saved = {}; try { saved = JSON.parse(store.get('aa_proto') || '{}') || {}; } catch (e) { saved = {}; }
  const save = () => { try { store.set('aa_proto', JSON.stringify(saved)); } catch (e) {} };
  const allLegs = candLegs(all, true);
  cwScan(all);
  const newKeys = new Set(CW_NEW.map(l => l.key)), chg = cwGet(CW.chg, {});
  const off = new Set();
  /* 기간 (11/30): 시작일~끝일. 프로토는 보통 2일 앞까지만 발매, 3일 앞은 주말(금·토·일) 경기 정도라
     기본은 오늘~2일 뒤, 목·금요일엔 일요일까지 */
  const kst = d => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10);
  let from = store.get('aa_cand_from') || '', to = store.get('aa_cand_to') || '', protoOnly = store.get('aa_cand_proto') === '1';
  const today = kst(new Date());
  if (!from || from < today) from = today;
  const dow = new Date(Date.now() + 9 * 3600e3).getUTCDay();          // 0=일 … 4=목 5=금
  const defDays = dow === 4 ? 3 : dow === 5 ? 2 : 2;                   // 목→일, 금→일, 그 밖엔 2일 뒤
  if (!to || to < from) to = kst(new Date(Date.now() + defDays * 864e5));
  /* 지난 후보 성적: 끝난 경기에 같은 규칙(분석 때 배당) 적용 */
  const pastAll = all.filter(m => m.result).flatMap(m => candLegsOf(m, x => x.odds || {}).map(l => ({...l, win: l.kind === 'ou' ? m.result.hit_ou : m.result.hit_1x2})))
    .filter(l => l.win != null);
  const pastLegs = pastAll.filter(l => l.tier === 1), past2 = pastAll.filter(l => l.tier === 2);
  const pg = g => { const x = pastAll.filter(l => l.grade === g); return [x.filter(l => l.win).length, x.length, x.reduce((a, l) => a + (l.win ? (l.odds - 1) * 10000 : -10000), 0)]; };
  /* 12/11 전일 대비: 최근 24시간 안에 시작한(=어제부터 결과가 들어온) 경기만의 손익 */
  const pgDay = g => { const t = Date.now() - 864e5, x = pastAll.filter(l => l.grade === g && kickMs(l.m) >= t); return [x.length, x.reduce((a, l) => a + (l.win ? (l.odds - 1) * 10000 : -10000), 0)]; };
  const p2w = past2.filter(l => l.win).length, p2pl = past2.reduce((a, l) => a + (l.win ? (l.odds - 1) * 10000 : -10000), 0);
  const pw = pastLegs.filter(l => l.win).length, ppl = pastLegs.reduce((a, l) => a + (l.win ? (l.odds - 1) * 10000 : -10000), 0);
  const byDay = {}; pastLegs.forEach(l => (byDay[dayOf(l.m.kickoff)] ||= []).push(l));
  const pastCombo = [2, 3, 4].map(n => { let days = 0, won = 0, pl = 0;
    Object.values(byDay).forEach(ls => { const c = candCombos(ls, [n])[0]; if (!c.legs) return; days++;
      const odds = c.legs.reduce((a, l) => a * l.odds, 1); if (c.legs.every(l => l.win)) { won++; pl += (odds - 1) * 10000; } else pl -= 10000; });
    return {n, days, won, pl}; });
  const won = x => (x >= 0 ? '+' : '−') + Math.abs(Math.round(x)).toLocaleString('ko-KR') + '원';
  const cur = l => {   // 프로토 값 반영
    const sv = saved[l.key] || {}, r = {...l};
    if (l.kind === 'ou' && sv.line && Number(sv.line) !== l.line) {
      const op = (l.m.over_probs || {})[sv.line];
      if (op != null) { r.line = Number(sv.line); r.p = l.side === 'over' ? op : 1 - op; const t = (candOdds(l.m).totals || {})[sv.line]; r.odds = t && t[l.side] ? +t[l.side] : l.odds; }
    }
    if (+sv.odds > 1) { r.odds = +sv.odds; r.proto = true; }
    r.edge = r.p * r.odds - 1;
    r.tier = candTier(r); r.grade = candGrade(r);
    r.ok = !!r.tier && !off.has(l.key);
    return r;
  };
  const draw = () => {
    const base = allLegs.filter(l => { const d = dayOf(l.m.kickoff); return d >= from && d <= to && kickMs(l.m) > Date.now(); });   // 시작한 경기는 바로 뺌
    const legs = base.map(cur);
    const t1 = legs.filter(l => l.ok && l.tier === 1 && (!protoOnly || l.proto));
    const t1n = new Set(t1.map(l => l.m.id)).size;
    const combos = candCombos(legs.filter(l => l.ok && (!protoOnly || l.proto)));
    view.innerHTML = `<section class="band"><div class="wrap cand">
      <div class="lh-row"><h1>오늘의 후보</h1><a class="cand-back" href="#">← 누적 적중률</a></div>
      <p class="lead">4명이 토론 뒤 모두 같은 선택을 했고, 이득 규칙(배당 3.5 이하 · 이득 5~40%)에 맞는 선택만 모았어요. <b>프로토 배당</b>과 기준점을 넣으면 그 값으로 다시 계산해요.</p>
      <div class="cd-rule"><span>4명 일치</span><span>이득 5~40%</span><span>배당 3.5 이하</span><span>조합은 2~4경기</span><span>한 경기에서 1개만</span></div>
      ${newKeys.size ? (() => {   // 12/4: 배너를 누르면 새로 생긴 경기 목록이 펼쳐짐 → 경기를 누르면 그 카드로 이동
        const nl = allLegs.filter(l => newKeys.has(l.key)).map(cur);
        return `<details class="cd-new-ban"><summary><span><b class="nw">🔔 새 1등급 ${newKeys.size}경기</b> · <span class="nw">${esc(Object.values(chg).map(c => c.at).sort().pop() || '')} 확인 때 새로 생겼어요</span> <span class="cw-more nw">어떤 경기? ▾</span></span><button type="button" id="cwAck">확인함 ✓</button></summary>
          <ul class="cw-list">${nl.map(l => { const cg = chg[l.key] || {};
            return `<li><a href="#" data-go="${esc(l.key)}"><b>${esc(l.m.home)} vs ${esc(l.m.away)}</b> <span class="nw">${esc(dayLabel(dayOf(l.m.kickoff)))} ${esc(timeOf(l.m.kickoff))}</span> · <span class="nw">${esc(lgName(l.m))}</span></a>
              <span class="cw-li-pick"><span class="cd-pick ${l.kind}">${esc(candPick(l))}</span> <span class="nw">배당 ${l.odds.toFixed(2)}</span> <span class="nw">이득 ${(l.edge >= 0 ? '+' : '') + pc1(l.edge)}</span> <span class="nw mute">${cg.g ? cg.g + '등급 → 1등급' : '새로 후보에 들어옴'}</span></span></li>`; }).join('') || '<li class="mute">지금 기간 밖이거나 이미 시작한 경기예요.</li>'}</ul></details>`; })() : ''}
      ${CW_DOWN.length ? `<details class="cd-new-ban cd-down-ban"><summary><span><b class="nw">⬇ 등급 하락 ${CW_DOWN.length}경기</b> · <span class="nw">1등급에서 내려갔어요</span> <span class="cw-more nw">어떤 경기? ▾</span></span>${newKeys.size ? '' : '<button type="button" id="cwAck">확인함 ✓</button>'}</summary>
        <ul class="cw-list">${CW_DOWN.map(d => `<li><a href="#" data-go="${esc(d.key)}"><b>${esc(d.h || '')} vs ${esc(d.a || '')}</b> <span class="nw">${esc(dayLabel(dayOf(d.kt || '')))} ${esc(timeOf(d.kt || ''))}</span></a>
          <span class="cw-li-pick"><span class="cd-pick">${esc(d.p || '')}</span> <span class="nw cw-dn-g">1등급 → ${d.to ? d.to + '등급' : '후보에서 빠짐'}</span>${d.o && d.oo ? ` <span class="nw">배당 ${(+d.o).toFixed(2)} → ${(+d.oo).toFixed(2)}</span>` : ''} <span class="nw mute">${esc(d.at || '')} 확인</span></span></li>`).join('')}</ul></details>` : ''}
      ${window.Notification && Notification.permission === 'default' ? '<div class="cd-noti"><span>새 1등급이 생기면 화면 밖에서도 알림을 받을 수 있어요.</span><button type="button" id="cwPerm">🔔 알림 켜기</button></div>' : ''}
      <div class="cd-range"><label>시작일 <input type="date" id="cdFrom" value="${esc(from)}" min="${esc(today)}"></label><span>~</span>
        <label>끝일 <input type="date" id="cdTo" value="${esc(to)}" min="${esc(from)}"></label>
        <span class="cd-q">${[['오늘', 0], ['내일까지', 1], ['2일', 2], ['3일(주말)', 3]].map(([t, n]) => `<button type="button" data-rg="${n}">${t}</button>`).join('')}</span>
        <label class="cd-po"><input type="checkbox" id="cdProto" ${protoOnly ? 'checked' : ''}> 프로토 배당 넣은 것만 조합</label>
        <span class="cd-cnt">후보 <b class="num">${legs.length}</b>개 (전체 ${allLegs.length}개)</span></div>
      <div class="cd-acc"><b class="cd-acc-h">등급별 적중률 <small>지금까지 후보로 뜬 선택 · 한 경기씩</small></b>
        ${(SHOW_T3 ? [1, 2, 3] : [1, 2]).map(g => { const [w, n, pl] = pg(g); return `<div class="cd-acc-i">${gradeTag(g)}<b class="num cd-acc-p">${n ? (w / n * 100).toFixed(1) + '%' : '–'}</b><small class="num">${w}/${n} · <span class="${pl >= 0 ? 'plus' : 'minus'}">${won(pl)}</span>${(() => { const [dn, dpl] = pgDay(g); return ` <span class="cd-dd ${dn ? (dpl >= 0 ? 'plus' : 'minus') : ''}">전일 대비 ${dn ? won(dpl) : '0원'}</span>`; })()}</small></div>`; }).join('')}</div>
      ${SHOW_COMBOS && t1n < 4 && legs.some(l => l.tier === 2) ? `<p class="cd-short">1·2등급 후보가 ${t1n}경기뿐인 날이에요. 아래 <b>3등급(차선)</b>(4명 일치 + 배당 2.0 이하, 이득 거의 없음)으로 조합을 채웠어요. 안 거는 것도 좋은 선택이에요.</p>` : ''}
      ${legs.length ? legs.sort((x, y) => (x.grade || 4) - (y.grade || 4) || String(x.m.kickoff_iso || '').localeCompare(String(y.m.kickoff_iso || '')) || y.edge - x.edge).map(l => { const sv = saved[l.key] || {}, ops = l.kind === 'ou' ? Object.keys(l.m.over_probs || {[l.line]: 1}) : [];
        const isNew = newKeys.has(l.key), cg = chg[l.key];
        return `<div class="cd-card${l.ok ? '' : ' out'}${isNew ? ' cw-card' : ''}" data-ck="${esc(l.key)}"><div class="cd-top"><a href="#m-${encodeURIComponent(l.m.id)}">${isNew ? '<span class="cw-badge">NEW</span>' : ''}<b>${esc(l.m.home)} vs ${esc(l.m.away)}</b></a><span class="cd-k">${esc(dayLabel(dayOf(l.m.kickoff)))} ${esc(timeOf(l.m.kickoff))} · ${esc(lgName(l.m))}</span>
          <label class="cd-chk"><input type="checkbox" data-in="${esc(l.key)}" ${off.has(l.key) ? '' : 'checked'}> 조합에 넣기</label></div>
          <div class="cd-gline">${gradeTag(l.grade)}<span class="cd-pick ${l.kind}">${esc(candPick(l))}</span></div>
          ${isNew && cg ? `<div class="cw-chg">${cg.g ? `${cg.g}등급 → 1등급` : '새로 후보에 들어와 1등급'}${cg.o && Math.abs(cg.o - cg.to) >= .005 ? ` · 배당 ${(+cg.o).toFixed(2)} → ${(+cg.to).toFixed(2)}` : ''} <span class="mute">(${esc(cg.at)} 확인)</span></div>` : ''}
          <div class="cd-grid"><div class="cd-cell"><small>우리 확률</small><b class="num">${pc1(l.p)}</b></div>
            <div class="cd-cell"><small>해외 배당</small><b class="num">${base.find(b => b.key === l.key).odds.toFixed(2)}</b></div>
            ${l.kind === 'ou' ? `<label class="cd-cell in"><small>프로토 기준점</small><select data-ln="${esc(l.key)}">${ops.map(x => `<option ${Number(x) === l.line ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select></label>` : '<div class="cd-cell"><small>기준점</small><b>–</b></div>'}
            <label class="cd-cell in"><small>프로토 배당 입력</small><input inputmode="decimal" data-od="${esc(l.key)}" value="${esc(sv.odds || '')}" placeholder="예: 1.95"></label></div>
          <div class="cd-how">✍️ ${candHow(l)}</div>
          <div class="cd-note ${l.ok ? (l.tier === 2 ? 'mid' : 'good') : 'bad'}">${l.proto ? '프로토' : '해외'} 배당 ${l.odds.toFixed(2)} 기준 이득 <b>${(l.edge >= 0 ? '+' : '') + pc1(l.edge)}</b> · ${off.has(l.key) ? '직접 뺌' : l.ok ? (l.grade === 3 ? '3등급 · 차선 (1·2등급이 모자랄 때만 조합에)' : l.grade + '등급 후보') : l.odds > CAND.maxOdds ? '배당 3.5 초과 → 조합에서 빠짐' : l.edge > CAND.maxEdge ? '이득 40% 초과(값 확인 필요) → 조합에서 빠짐' : '이득 부족 → 조합에서 빠짐'}</div></div>`; }).join('')
        : `<p class="empty">${allLegs.length ? '이 기간에는 조건에 맞는 후보가 없어요. 기간을 넓혀 보세요.' : '지금은 조건에 맞는 후보가 없어요. 분석된 경기가 늘면 생겨요.'}</p>`}
      ${SHOW_COMBOS ? `      <h2 class="cd-h2">추천 조합 <small>이득 큰 순 · 1만 원 기준</small></h2>
      <div class="cd-combos">${combos.map(c => { if (!c.legs) return `<div class="cd-cb off"><h3>${c.n}경기 조합</h3><p>조건에 맞는 후보가 ${c.have}개라 ${c.n}경기 조합을 만들 수 없어요.${protoOnly ? ' (프로토 배당 넣은 것만)' : ''}</p></div>`;
        const P = c.legs.reduce((a, l) => a * l.p, 1), O = c.legs.reduce((a, l) => a * l.odds, 1);
        const mix = c.legs.some(l => l.tier === 2);
        return `<div class="cd-cb${mix ? ' mix' : ''}"><h3>${c.n}경기 조합${mix ? ' <span class="cd-t2">차선 포함 · 이득 거의 없음</span>' : ''}</h3><ul>${c.legs.map(l => `<li>${esc(l.m.home)} vs ${esc(l.m.away)} · <b>${esc(candPick(l))}</b> · ${l.odds.toFixed(2)}${l.grade ? ' ' + gradeTag(l.grade) : ''}</li>`).join('')}</ul>
          <div class="cd-nums"><div><small>모두 맞을 확률</small><b class="num">${pc1(P)}</b></div><div><small>합친 배당</small><b class="num">${O.toFixed(2)}</b></div><div><small>기대 손익</small><b class="num">${won((P * O - 1) * 10000)}</b></div></div></div>`; }).join('')}</div>` : ''}
      <h2 class="cd-h2">지난 후보 성적 <small>끝난 경기에 같은 규칙 · 분석 때 해외 배당 · 1만 원씩</small></h2>
      <div class="cd-past">${[1, 2].map(g => { const [w, n, pl] = pg(g); return `<div><small>${g}등급 한 경기씩</small><b class="num">${w} / ${n}</b> <span class="${pl >= 0 ? 'plus' : 'minus'}">${won(pl)}</span></div>`; }).join('')}
        ${SHOW_T3 ? `<div><small>3등급(차선) 한 경기씩</small><b class="num">${p2w} / ${past2.length}</b> <span class="${p2pl >= 0 ? 'plus' : 'minus'}">${won(p2pl)}</span></div>` : ''}
        ${pastCombo.map(c => `<div><small>1·2등급 ${c.n}경기 조합 (하루 1장)</small><b class="num">${c.won} / ${c.days}일</b> <span class="${c.pl >= 0 ? 'plus' : 'minus'}">${won(c.pl)}</span></div>`).join('')}</div>
      <div class="cd-warn">해외 배당·우리 확률로 계산한 참고값이에요. 프로토는 배당과 기준점이 다를 수 있으니 꼭 직접 넣어 확인하세요. 합법 구매처는 베트맨(프로토)뿐이에요. 잃어도 괜찮은 금액만. 도박 문제 상담 1336.</div>
    </div></section>`;
    view.querySelectorAll('[data-od]').forEach(i => i.onchange = () => { (saved[i.dataset.od] ||= {}).odds = i.value.trim(); save(); setTimeout(draw); });
    view.querySelectorAll('[data-ln]').forEach(i => i.onchange = () => { (saved[i.dataset.ln] ||= {}).line = i.value; save(); setTimeout(draw); });
    const setRange = (f, t) => { from = f; to = t < f ? f : t; store.set('aa_cand_from', from); store.set('aa_cand_to', to); setTimeout(draw); };
    const ak = document.getElementById('cwAck'); if (ak) ak.onclick = e => { e.preventDefault(); e.stopPropagation(); cwAck(); newKeys.clear(); draw(); };
    view.querySelectorAll('[data-go]').forEach(a => a.onclick = e => {   // 새 경기 목록 → 그 카드로
      e.preventDefault();
      const c = [...view.querySelectorAll('[data-ck]')].find(x => x.dataset.ck === a.dataset.go);
      if (!c) return toast('지금 고른 기간 밖의 경기예요. 기간을 넓혀 보세요.');
      c.scrollIntoView({behavior: 'smooth', block: 'center'}); c.classList.remove('cw-flash'); void c.offsetWidth; c.classList.add('cw-flash');
    });
    const pm = document.getElementById('cwPerm');
    if (pm) pm.onclick = async () => { try { const r = await Notification.requestPermission(); toast(r === 'granted' ? '알림을 켰어요. 새 1등급이 생기면 알려 드릴게요.' : '알림이 꺼져 있어요. 브라우저 설정에서 바꿀 수 있어요.'); } catch (e) {} draw(); };
    document.getElementById('cdFrom').onchange = e => setRange(e.target.value || today, to);
    document.getElementById('cdTo').onchange = e => setRange(from, e.target.value || from);
    view.querySelectorAll('[data-rg]').forEach(b => b.onclick = () => setRange(today, kst(new Date(Date.now() + +b.dataset.rg * 864e5))));
    document.getElementById('cdProto').onchange = e => { protoOnly = e.target.checked; store.set('aa_cand_proto', protoOnly ? '1' : ''); setTimeout(draw); };
    view.querySelectorAll('[data-in]').forEach(i => i.onchange = () => { i.checked ? off.delete(i.dataset.in) : off.add(i.dataset.in); setTimeout(draw); });
  };
  draw();
  /* 화면을 켜 둔 채로 킥오프가 지나면 바로 빼고 다시 그린다 (30초마다 확인, 쓰는 중인 칸이 있으면 다음 번에) */
  clearInterval(window._candTick);
  let shownKeys = allLegs.filter(l => kickMs(l.m) > Date.now()).map(l => l.key).join();
  window._candTick = setInterval(() => {
    if (location.hash !== '#cand') return clearInterval(window._candTick);
    const now = allLegs.filter(l => kickMs(l.m) > Date.now()).map(l => l.key).join();
    if (now !== shownKeys && !(document.activeElement && document.activeElement.closest && document.activeElement.closest('.cand input'))) { shownKeys = now; draw(); }
  }, 30e3);
}

/* ---------- 보고 싶은 리그 신청 (11/30) ----------
   회원이 리그마다 한 번 신청. 100명이 모이면 운영자 화면에 알림 → 비용 보고 사장님이 추가 여부를 정한다(자동 추가 없음).
   목록은 functions/api/leaguereq.js 의 LEAGUES 와 같게 (배당 데이터가 있는 리그만) */
const LEAGUE_REQ = [
  {id: 'tur1', flag: '🇹🇷', name: '쉬페르리그', sub: '튀르키예 1부'},
  {id: 'sco1', flag: '🏴󠁧󠁢󠁳󠁣󠁴󠁿', name: '스코틀랜드 프리미어십', sub: '스코틀랜드 1부'},
  {id: 'sau1', flag: '🇸🇦', name: '사우디 프로리그', sub: '사우디아라비아 1부'},
  {id: 'bra1', flag: '🇧🇷', name: '브라질 세리에 A', sub: '브라질 1부'},
  {id: 'chn1', flag: '🇨🇳', name: '중국 슈퍼리그', sub: '중국 1부'},
  {id: 'den1', flag: '🇩🇰', name: '덴마크 수페르리가', sub: '덴마크 1부'},
  {id: 'por1', flag: '🇵🇹', name: '프리메이라리가', sub: '포르투갈 1부'},   // 12/10 분석 요청에서 빼고 신청 리그로
  {id: 'bel1', flag: '🇧🇪', name: '벨기에 프로리그', sub: '벨기에 1부'},
];
async function leagueReqData() {
  const r = await fetch('/api/leaguereq', {cache: 'no-store'});
  if (!r.ok) throw new Error('신청 현황을 불러오지 못했어요');
  return r.json();
}
async function leagueReqPanel() {
  const box = document.getElementById('lgreqBox'); if (!box) return;
  let d;
  try { d = await leagueReqData(); } catch (e) { box.innerHTML = `<p class="empty">${esc(e.message)}</p>`; return; }
  const goal = d.goal || 100, mine = new Set(d.mine || []);
  const draw = () => {
    box.innerHTML = `<h2 class="lr-h">보고 싶은 리그 신청</h2>
      <p class="lr-lead">신청이 <b>${goal}명</b> 모인 리그는 추가를 검토해요. 추가 여부와 시기는 운영 상황에 따라 정해져요.</p>
      <div class="lr-rule"><span>로그인 회원만</span><span>리그마다 1번</span><span>여러 리그 신청 가능</span><span>언제든 취소 가능</span></div>
      <div class="lr-grid">${LEAGUE_REQ.map(l => { const n = d.counts[l.id] || 0, on = mine.has(l.id); return `<div class="lr-card">
        <div class="lr-top"><span class="lr-fl" aria-hidden="true">${l.flag}</span><div class="lr-nm">${esc(l.name)}<small>${esc(l.sub)}</small></div>
          <button type="button" class="lr-btn" data-lr="${l.id}" aria-pressed="${on}">${on ? '✓ 신청함' : '＋ 신청'}</button></div>
        <div class="lr-pg"><span class="lr-tr"><i style="width:${Math.min(100, n / goal * 100)}%"></i></span><span class="lr-cnt num">${n} <small>/ ${goal}명</small></span></div>
        ${on ? '<div class="lr-me">내가 신청한 리그예요 · 다시 누르면 취소</div>' : ''}</div>`; }).join('')}</div>
      <p class="lr-note">${goal}명이 모여도 바로 추가되지 않을 수 있어요.</p>`;
    box.querySelectorAll('[data-lr]').forEach(b => b.onclick = async () => {
      if (!ME.user) return openLogin('리그 신청은 회원 전용이에요');
      const id = b.dataset.lr, on = !mine.has(id);
      b.disabled = true;
      try {
        const r = await fetch('/api/leaguereq', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({league: id, on})});
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || '저장하지 못했어요');
        on ? mine.add(id) : mine.delete(id);
        d.counts[id] = j.n;
        toast(on ? '신청했어요' : '신청을 취소했어요', 1400);
      } catch (e) { toast(e.message); }
      draw();
    });
  };
  draw();
}
/* 운영자: 신청 현황 한 줄 + 100명 넘은 리그는 빨간 알림 */
async function leagueReqOp() {
  const box = document.getElementById('lgreqOp'); if (!box) return;
  let d; try { d = await leagueReqData(); } catch (e) { return; }
  const goal = d.goal || 100;
  const rows = LEAGUE_REQ.map(l => ({...l, n: d.counts[l.id] || 0})).sort((a, b) => b.n - a.n);
  const hit = rows.filter(r => r.n >= goal);
  box.innerHTML = `<div class="lr-op${hit.length ? ' hot' : ''}"><b>리그 신청</b>
    ${hit.map(r => `<span class="lr-alert">${goal}명 달성 · ${esc(r.name)} ${r.n}명 — 추가하려면 말씀해 주세요</span>`).join('')}
    <span class="lr-list">${rows.map(r => `<span class="nw">${esc(r.name)} <b class="num">${r.n}</b></span>`).join(' · ')}</span></div>`;
}

/* ---------- 누적 적중률 카드 → 자세히 보기 (운영자 화면) ---------- */
/* 확률 구간별 실제 결과 (11/28): 가장 유력한 팀(홈 또는 원정)의 확률 구간마다 실제 홈 승·무·원정 승 비율을 막대 하나로.
   막대 밑에 '예상'(그 구간 경기들의 평균 확률). 지켜보는 구간은 노란 칸 + 진행도, 10경기 미만은 흐리게. */
const BAND_WATCH = {key: '', goal: 40, what: '무승부'};   /* 12/3 사장님: '관찰 중' 표시 끔 (key 를 'fav60' 으로 되돌리면 다시 켜짐) */   /* 11/28부터 관찰: (12/1 묶음 변경) 유력 팀 60%대에서 무승부가 예상보다 많은지 */
/* 가장 유력한 팀이 실제로 이겼나 (12/1 A안): 홈·원정을 합쳐 '유력 팀' 확률 10% 단위 4칸, 예상 % 와 등락을 셋 다 표시 */
function bandHtml(list, member = false) {
  const outcome = m => { const g = goalsOf(m); return g ? (g[0] > g[1] ? 'home' : g[0] < g[1] ? 'away' : 'draw') : null; };
  const rows = list.filter(m => m.probs && outcome(m));
  const fav = m => (m.probs.home >= m.probs.away ? 'home' : 'away'), opp = m => (fav(m) === 'home' ? 'away' : 'home');
  const res = m => { const o = outcome(m); return o === 'draw' ? 'draw' : o === fav(m) ? 'fav' : 'opp'; };
  const pf = (m, k) => k === 'fav' ? m.probs[fav(m)] : k === 'opp' ? m.probs[opp(m)] : (m.probs.draw || 0);
  const bands = [[0, 0.4, '유력 팀 30%대', 'fav30'], [0.4, 0.5, '유력 팀 40%대', 'fav40'], [0.5, 0.6, '유력 팀 50%대', 'fav50'], [0.6, 0.7, '유력 팀 60%대', 'fav60'], [0.7, 1.01, '유력 팀 70% 이상', 'fav70']];
  const pc0 = x => Math.round(x * 100);
  const LB = {fav: '유력 승', draw: '무', opp: '상대 승'};
  const one = ([lo, hi, name, key]) => {
    const g = rows.filter(m => m.probs[fav(m)] >= lo && m.probs[fav(m)] < hi), n = g.length;
    const watch = !member && BAND_WATCH.key === key;   /* 회원 화면에는 '관찰 중' 같은 내부 표시 없음 */
    if (!n) return watch ? `<div class="bd-r bd-hot"><div class="bd-l">${name}<small>0경기</small></div><div class="bd-e">아직 결과 없음</div></div>` : '';
    const real = k => g.filter(m => res(m) === k).length / n, exp = k => g.reduce((a, m) => a + pf(m, k), 0) / n;
    const seg = (k, cls) => { const v = pc0(real(k)); return v ? `<span class="${cls}${v < 12 ? ' sm' : ''}" style="width:${v}%">${v >= 8 ? `<i>${v}%</i>` : ''}</span>` : ''; };
    const dd = k => { const d = pc0(real(k)) - pc0(exp(k)); return `<span class="nw">${LB[k]} <b class="${d > 0 ? 'up' : d < 0 ? 'dn' : 'eq'}">${d > 0 ? '▲' : d < 0 ? '▼' : '―'}${Math.abs(d)}%p</b></span>`; };
    const note = `<span class="nw">예상 ${pc0(exp('fav'))}% · ${pc0(exp('draw'))}% · ${pc0(exp('opp'))}%</span><span class="bd-dd">${dd('fav')}${dd('draw')}${dd('opp')}</span>`;
    let tag = '', sub = `${n}경기`;
    if (watch) {
      const d0 = pc0(real('draw')) - pc0(exp('draw'));
      tag = n >= BAND_WATCH.goal ? `<span class="bd-tag">${d0 >= 10 ? '패턴 확인됨' : '우연이었음'}</span>` : '<span class="bd-tag">관찰 중</span>';
      sub = `${n} / ${BAND_WATCH.goal}경기`;
    }
    return `<div class="bd-r${watch ? ' bd-hot' : ''}${n < 10 ? ' bd-few' : ''}"><div class="bd-l">${name}${tag}<small>${sub}${n < 10 ? ' · 적음' : ''}</small></div>
      <div class="bd-bar" role="img" aria-label="${name} 실제 유력 팀 승 ${pc0(real('fav'))}%, 무 ${pc0(real('draw'))}%, 상대 팀 승 ${pc0(real('opp'))}%">${seg('fav', 'h')}${seg('draw', 'd')}${seg('opp', 'a')}</div>
      <div class="bd-e">${note}</div></div>`;
  };
  if (!rows.length) return '';
  return `<div class="bd-box bd-v2${member ? ' bd-mem' : ''}"><div class="bd-head"><b>가장 유력한 팀이 실제로 이겼나</b><span class="bd-sub">결과 나온 ${rows.length}경기 · 우리 확률이 실제와 얼마나 맞았는지</span><span class="bd-key"><i class="h"></i>유력 팀 승<i class="d"></i>무<i class="a"></i>상대 팀 승</span></div>
    ${bands.map(one).join('')}</div>`;
}
let KPI_DONE = [], kpiOpen = null, kpiAll = false, kdSort = 'n';   // kdSort: 리그별 정렬 n=경기 많은 순, rate=적중률 높은 순 (11/30)
const PK = {home: '홈 승', draw: '무', away: '원정 승', over: '오버', under: '언더'};
const goalsOf = m => { const g = String((m.result || {}).score || '').match(/(\d+)\s*[-:]\s*(\d+)/); return g ? [+g[1], +g[2]] : null; };
const wonTxt = v => (v >= 0 ? '+' : '−') + Math.abs(Math.round(v)).toLocaleString('ko-KR') + '원';
/* 이득 장(5,000원씩) 목록: 경기 결과로 맞았는지·손익
   12/3: 기본은 '예측+이득'(팀 예측과 같은 선택)만. 예측과 다른 쪽 이득은 off=true 로 따로 센다 (오늘의 후보와 같은 기준) */
const onPick = (m, k) => k === (k === 'over' || k === 'under' ? m.pick_ou : m.pick_1x2);
function valueTickets(arr, off = false) {
  const V = [];
  arr.forEach(m => { const g = goalsOf(m); if (!g) return; const line = parseFloat(m.line) || 2.5;
    (m.value_alerts || []).filter(k => onPick(m, k) !== off).forEach(k => { const w = {home: g[0] > g[1], draw: g[0] === g[1], away: g[0] < g[1], over: g[0] + g[1] > line, under: g[0] + g[1] < line}[k];
      if (w === undefined) return; const o = parseFloat((m.odds || {})[k]) || 0; V.push({m, k, o, w, pl: w ? (o - 1) * UNIT : -UNIT}); }); });
  return V;
}
/* 매일 아침 9시 기준 추이: 9시까지 끝난 경기(킥오프 2시간 뒤)만 센다. 선 = 누적, 막대 = 그날(전날 9시~그날 9시) */
const NINE = 9 * 3600e3, DAYMS = 864e5, KST = 9 * 3600e3;
function nineSeries(kind) {
  const end = m => kickMs(m) + 2 * 3600e3;
  const ms = KPI_DONE.filter(m => isFinite(end(m)));
  if (!ms.length) return [];
  const at9 = t => Math.floor((t + KST - NINE) / DAYMS) * DAYMS - KST + NINE;   // t 직전(같거나 이전) 아침 9시
  const last = at9(Date.now());
  let c = at9(Math.min(...ms.map(end))) + DAYMS;
  const out = [];
  for (; c <= last; c += DAYMS) {
    const upto = ms.filter(m => end(m) <= c), day = upto.filter(m => end(m) > c - DAYMS);
    const lab = new Date(c + KST).toISOString().slice(5, 10).replace('-', '/');
    if (kind === 'value') {
      const a = valueTickets(upto), b = valueTickets(day), sum = v => Math.round(v.reduce((x, y) => x + y.pl, 0));
      out.push({lab, cum: sum(a), day: sum(b), ch: [a.filter(v => v.w).length, a.length], dh: [b.filter(v => v.w).length, b.length]});
    } else {
      const key = kind === 'ou' ? 'hit_ou' : 'hit_1x2', f = arr => { const x = arr.filter(m => m.result[key] != null); return [x.filter(m => m.result[key]).length, x.length]; };
      out.push({lab, ch: f(upto), dh: f(day)});
    }
  }
  return out.slice(-14);   // 최근 2주
}
function nineChart(kind) {
  const S = nineSeries(kind).slice(-7);   // 12/3: 그래프는 최근 1주일(7일)만. 누적 값은 처음부터 센 그대로
  if (!S.length) return '<p class="kd-note">아침 9시 기록이 아직 없어요. 내일 아침 9시에 첫 점이 생겨요.</p>';
  const narrow = innerWidth < 600;   // 폰: 글자가 작아지지 않게 좁은 그림판
  const W = narrow ? 330 : 600, H = narrow ? 200 : 190, L = narrow ? 44 : 56, R = 8, T = 18, B = 26, cw = (W - L - R) / S.length;
  const isV = kind === 'value', pc = a => a[1] ? a[0] / a[1] * 100 : null;
  const cum = S.map(r => isV ? r.cum : pc(r.ch)), day = S.map(r => isV ? r.day : pc(r.dh));
  let lo, hi, ticks;
  if (isV) {   // 보기 좋은 돈 단위 눈금 3줄
    const m = Math.max(1, ...cum.map(Math.abs), ...day.map(Math.abs)), step = [10000, 20000, 50000, 100000, 200000, 500000, 1000000].find(x => x * 1.05 >= m) || 1000000;
    const neg = Math.min(0, ...cum, ...day) < 0, pos = Math.max(0, ...cum, ...day) > 0;
    lo = neg ? -step : 0; hi = pos ? step : 0; if (!neg && !pos) hi = step;
    ticks = [...new Set([lo, 0, hi])];
    if (ticks.length < 3) ticks = lo < 0 ? [lo, lo / 2, 0] : [0, hi / 2, hi];
    lo = ticks[0]; hi = ticks[ticks.length - 1];
  } else {     // 적중률: 30~80% (벗어나면 넓힘)
    const v = [...cum, ...day].filter(x => x != null);
    lo = Math.min(30, Math.floor(Math.min(...v) / 10) * 10); hi = Math.max(80, Math.ceil(Math.max(...v) / 10) * 10);
    ticks = [lo, Math.round((lo + hi) / 2), hi];
  }
  const y = v => T + (H - T - B) * (1 - (v - lo) / ((hi - lo) || 1));
  const lab = v => isV ? (v === 0 ? '0' : (v > 0 ? '+' : '−') + (Math.abs(v) / 10000) + '만') : v + '%';
  const color = {'1x2': '#0F6E56', ou: '#534AB7', value: '#A32D2D'}[kind];
  const base = isV ? 0 : lo;
  let g = ticks.map(t => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" class="${t === 0 && isV ? 'z0' : 'gl'}"/><text x="${L - 8}" y="${y(t) + 4}" class="ax" text-anchor="end">${lab(t)}</text>`).join('');
  S.forEach((r, i) => {
    const x = L + cw * i + cw * .3, w = Math.max(4, cw * .4), v = day[i];
    if (v != null) { const top = Math.min(y(v), y(base)), h = Math.abs(y(v) - y(base)); g += `<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" rx="3" fill="${isV ? (v >= 0 ? '#c8102e' : '#1d4ed8') : color}" opacity=".28"/>`; }
    g += `<text x="${(x + w / 2).toFixed(1)}" y="${H - 8}" class="ax" text-anchor="middle">${r.lab}</text>`;
  });
  const pts = cum.map((v, i) => v == null ? null : [L + cw * i + cw * .5, y(v)]).filter(Boolean);
  g += `<polyline points="${pts.map(p => p.map(n => n.toFixed(1)).join(',')).join(' ')}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round"/>`;
  pts.forEach((p, i) => { g += `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="4" fill="${color}"/>`; g += `<text x="${p[0].toFixed(1)}" y="${(p[1] - 9).toFixed(1)}" class="${i === pts.length - 1 ? 'pv' : 'pv pv-old'}" text-anchor="middle">${isV ? lab(Math.round(cum[i] / 1000) * 1000).replace(/(\.\d)\d+/, '$1') : Math.round(cum[i]) + '%'}</text>`; });
  /* 칸이 좁으면 "12/55" 와 "−126,700원"(또는 "61%")이 두 줄로 나뉘되, 각각은 한 줄 */
  const fmt = (a, extra) => `<span>${a[0]}/${a[1]}</span> ${extra != null ? `<b class="${extra >= 0 ? 'kd-ok' : 'kd-no'}">${wonTxt(extra)}</b>` : `<b>${a[1] ? Math.round(a[0] / a[1] * 100) + '%' : '-'}</b>`}`;
  const table = `<table class="kd-tt"><thead><tr><th>날짜 (아침 9시)</th><th>누적 <small>처음부터</small></th><th>하루 <small>전날 9시부터</small></th></tr></thead><tbody>${[...S].reverse().slice(0, 7).map(r => `<tr><td>${r.lab}</td><td class="num">${fmt(r.ch, isV ? r.cum : null)}</td><td class="num">${fmt(r.dh, isV ? r.day : null)}</td></tr>`).join('')}</tbody></table>`;
  return `<div class="kd-trend"><p class="kd-note">매일 아침 9시 갱신 · 최근 7일 · 선은 처음부터 누적${isV ? ' 손익' : ' 적중률'}, 막대는 하루(전날 9시~그날 9시)${isV ? ' 손익 (5,000원씩)' : ' 적중률'}</p>
    <svg class="kd-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="아침 9시 기준 추이">${g}</svg>${table}</div>`;
}
/* 12/24 이득 종류별 세분화: 종류·기준점 / 배당 구간 / 리그 (적중·손익·수익률) */
function valueSplit(V) {
  const sum = (arr, key) => { const g = {}; arr.forEach(v => { const k = key(v); if (k == null) return; const a = (g[k] = g[k] || {h: 0, n: 0, pl: 0}); a.n++; if (v.w) a.h++; a.pl += v.pl; }); return Object.entries(g); };
  const roi = a => a.n ? Math.round(a.pl / (a.n * UNIT) * 100) : 0;
  const bar = ([k, a]) => `<div class="kd-bar${a.pl > 0 ? ' good' : ''}"><span class="kd-k">${esc(k)}</span><span class="kd-t"><i style="width:${a.n ? a.h / a.n * 100 : 0}%"></i></span><span class="kd-v num">${a.h}/${a.n} · <b class="${a.pl >= 0 ? 'kd-ok' : 'kd-no'}">${wonTxt(Math.round(a.pl))}</b> <small class="${roi(a) >= 0 ? 'kd-ok' : 'kd-no'}">${roi(a) > 0 ? '+' : roi(a) < 0 ? '−' : ''}${Math.abs(roi(a))}%</small></span></div>`;
  const ORD = ['home', 'away', 'under', 'over'], kk = v => v.k === 'over' || v.k === 'under' ? `${v.k}|${(parseFloat(v.m.line) || 2.5).toFixed(1)}` : v.k;
  const kind = sum(V, kk).sort((a, b) => { const [x, lx = ''] = a[0].split('|'), [y, ly = ''] = b[0].split('|'); return (ORD.indexOf(x) - ORD.indexOf(y)) || (lx > ly ? 1 : -1); })
    .map(([k, a]) => { const [t, l] = k.split('|'); return [(PK[t] || t) + (l ? ' ' + l : ''), a]; });
  const BAND = [[0, 1.8, '1.79 이하'], [1.8, 2.2, '1.80~2.19'], [2.2, 2.8, '2.20~2.79'], [2.8, 99, '2.80 이상']];
  const odds = sum(V, v => (BAND.find(b => v.o >= b[0] && v.o < b[1]) || [])[2]).sort((a, b) => BAND.findIndex(x => x[2] === a[0]) - BAND.findIndex(x => x[2] === b[0]));
  const lg = sum(V, v => lgName(v.m)).sort((a, b) => b[1].n - a[1].n).slice(0, 10);
  return `<h3>종류 · 기준점별 <small class="mute">적중 · 손익 · 수익률</small></h3><div class="kd-bars">${kind.map(bar).join('')}</div>
    <h3>배당 구간별</h3><div class="kd-bars">${odds.map(bar).join('')}</div>
    <h3>리그별 <small class="mute">많은 순 10개</small></h3><div class="kd-bars">${lg.map(bar).join('')}</div>`;
}
function kpiDetail() {
  if (!kpiOpen) return '';
  const byNew = [...KPI_DONE].sort((a, b) => kickMs(b) - kickMs(a));
  const pct = (h, n) => n ? (h / n * 100).toFixed(1) + '%' : '-';
  const group = (arr, key, hit) => { const g = {}; arr.forEach(x => { const k = key(x); (g[k] = g[k] || [0, 0])[1]++; if (hit(x)) g[k][0]++; }); return Object.entries(g).sort((a, b) => b[1][1] - a[1][1]); };
  const bars = (rows, lab = k => k) => `<div class="kd-bars">${rows.map(([k, [h, n]]) => `<div class="kd-bar${n && h / n >= .5 ? ' good' : ''}"><span class="kd-k">${esc(lab(k))}</span><span class="kd-t"><i style="width:${n ? h / n * 100 : 0}%"></i></span><span class="kd-v num">${h}/${n} · ${pct(h, n)}</span></div>`).join('')}</div>`;
  /* 리그별 정렬 바꾸기 (적중률 같으면 경기 많은 쪽 먼저) */
  const KD_HIDE = new Set(['프리메이라리가']);   // 12/6: 리그별 적중률에서 뺌 (사장님 요청)
  const lgSort = rows => (rows = rows.filter(([k]) => !KD_HIDE.has(k)), kdSort === 'rate' ? [...rows].sort((a, b) => (b[1][0] / b[1][1] - a[1][0] / a[1][1]) || (b[1][1] - a[1][1])) : rows);
  const lgHead = t => `<div class="kd-hd"><h3>${t}</h3><div class="kd-sort" role="group" aria-label="리그별 정렬"><button type="button" data-kds="n" aria-pressed="${kdSort === 'n'}">경기 많은 순</button><button type="button" data-kds="rate" aria-pressed="${kdSort === 'rate'}">적중률 높은 순</button></div></div>`;
  const N = 8;
  const rows = (items, f) => `<div class="kd-rows">${(kpiAll ? items : items.slice(0, N)).map(f).join('')}</div>${items.length > N ? `<button type="button" class="btn ghost sm kd-more">${kpiAll ? '접기' : `전부 보기 (${items.length})`}</button>` : ''}`;
  const head = m => `<a class="kd-m" href="${matchHref(m.id, m.slug)}"><b>${esc(m.home)} <span class="mute">vs</span> ${esc(m.away)}</b><small>${esc(m.kickoff.slice(5, 16).replace('-', '/'))} · ${esc(lgName(m))}`;
  const ok = b => `<span class="${b ? 'kd-ok' : 'kd-no'}">${b ? '✓' : '✗'}</span>`;
  let body = '';
  if (kpiOpen === '1x2') {
    const p = byNew.filter(m => m.result.hit_1x2 != null);
    body = `${nineChart('1x2')}${lgHead('리그별')}${bars(lgSort(group(p, lgName, m => m.result.hit_1x2)))}
      <h3>예측별</h3>${bars(group(p, m => m.pick_1x2 || '-', m => m.result.hit_1x2), k => PK[k] || k)}
      <h3>경기 (최근 순)</h3>${rows(p, m => `<div class="kd-row">${head(m)} · 예측 ${esc(PK[m.pick_1x2] || '-')}</small></a><span class="kd-r num">${esc(m.result.score)} ${ok(m.result.hit_1x2)}</span></div>`)}`;
  } else if (kpiOpen === 'ou') {
    const p = byNew.filter(m => m.result.hit_ou != null);
    const L = m => (+(m.line ?? 2.5)).toFixed(1), byL = (a, b) => (a[0] > b[0] ? 1 : -1);
    body = `${nineChart('ou')}${lgHead('리그별')}${bars(lgSort(group(p, lgName, m => m.result.hit_ou)))}
      <h3>기준점별</h3>${bars(group(p, L, m => m.result.hit_ou).sort(byL), k => `기준 ${k}`)}
      <h3>기준점 · 예측별</h3>${bars(group(p, m => `${L(m)} ${PK[m.pick_ou] || '-'}`, m => m.result.hit_ou).sort(byL))}
      <h3>예측별</h3>${bars(group(p, m => m.pick_ou || '-', m => m.result.hit_ou), k => PK[k] || k)}
      <h3>경기 (최근 순)</h3>${rows(p, m => { const g = goalsOf(m); return `<div class="kd-row">${head(m)} · ${esc(PK[m.pick_ou] || '-')} ${esc(m.line ?? 2.5)} · 실제 ${g ? g[0] + g[1] : '-'}골</small></a><span class="kd-r">${ok(m.result.hit_ou)}</span></div>`; })}`;
  } else if (kpiOpen === 'value') {
    const V = valueTickets(byNew), chart = nineChart('value');
    const byK = group(V, v => v.k, v => v.w).map(([k, hn]) => [k, hn, V.filter(v => v.k === k).reduce((a, v) => a + v.pl, 0)]);
    body = `${chart}<h3>종류별</h3><div class="kd-bars">${byK.map(([k, [h, n], pl]) => `<div class="kd-bar"><span class="kd-k">${esc(PK[k] || k)}</span><span class="kd-t"><i style="width:${n ? h / n * 100 : 0}%"></i></span><span class="kd-v num">${h}/${n} · <b class="${pl >= 0 ? 'kd-ok' : 'kd-no'}">${wonTxt(pl)}</b></span></div>`).join('')}</div>
      ${valueSplit(V)}
      <h3>한 장씩 (최근 순)</h3>${rows(V, v => `<div class="kd-row">${head(v.m)} · ${esc(PK[v.k])} @ ${esc(v.o)} · 결과 ${esc(v.m.result.score)}</small></a><span class="kd-r num ${v.w ? 'kd-ok' : 'kd-no'}">${wonTxt(v.pl)}</span></div>`)}`;
  } else {
    body = `${lgHead('리그별 경기 수 · 승무패 적중')}${bars(lgSort(group(byNew, lgName, m => m.result.hit_1x2)))}
      <h3>경기 (최근 순 · 누르면 분석 페이지)</h3>${rows(byNew, m => `<div class="kd-row">${head(m)} · ${esc(m.result.score)}</small></a><span class="kd-r">승무패 ${ok(m.result.hit_1x2)} · U/O ${ok(m.result.hit_ou)}</span></div>`)}`;
  }
  return `<section class="kd${kpiOpen === 'value' ? ' kd-money' : ''}" aria-label="자세한 기록">${body}</section>`;
}
function wireKpi() {
  const box = document.getElementById('kpiDetail'); if (!box) return;
  view.querySelectorAll('.kpi-btn').forEach(b => b.onclick = () => {
    kpiOpen = kpiOpen === b.dataset.kd ? null : b.dataset.kd; kpiAll = false;
    view.querySelectorAll('.kpi-btn').forEach(x => { const on = x.dataset.kd === kpiOpen; x.setAttribute('aria-expanded', on); x.querySelector('.kl i').textContent = on ? '▴' : '▾'; });
    box.innerHTML = kpiDetail();
  });
  box.onclick = e => {
    if (e.target.closest('.kd-more')) { kpiAll = !kpiAll; box.innerHTML = kpiDetail(); return; }
    const so = e.target.closest('[data-kds]');
    if (so && so.dataset.kds !== kdSort) { kdSort = so.dataset.kds; box.innerHTML = kpiDetail(); }
  };
}

function kpiCards(all, waiting, analyzed, vals, credit, lgInfo) {
  const done = all.filter(m => m.result);
  const p1 = done.filter(m => m.result.hit_1x2 != null), po = done.filter(m => m.result.hit_ou != null);
  const h1 = p1.filter(m => m.result.hit_1x2).length, ho = po.filter(m => m.result.hit_ou).length;
  const pc = (h, n) => n ? `${(h / n * 100).toFixed(1)}%` : '-';   /* 적중률은 소수점 첫째 자리까지 */
  /* 이득 적중: 결과가 나온 경기에서 이득 표시(하늘색·★)가 붙었던 선택 하나하나가 맞았는지, 5,000원씩 걸었다면 손익 */
  const VT = valueTickets(done), VO = valueTickets(done, true);   // 12/3: 예측+이득만 / 예측과 다른 이득(따로)
  const vn = VT.length, vh = VT.filter(v => v.w).length, vpl = VT.reduce((a, v) => a + v.pl, 0);
  const on_ = VO.length, oh = VO.filter(v => v.w).length, opl = VO.reduce((a, v) => a + v.pl, 0);
  KPI_DONE = done;   // 카드를 눌렀을 때 자세히 보기용
  /* 전날 대비 (12/1): 오늘(한국 시간) 킥오프한 경기를 빼면 '어제 마감' 누적 적중률. 등락은 % 옆, 아래에 어제 값과 오늘 성적 */
  const todayK = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  const isToday = m => String(m.kickoff || '').slice(0, 10) === todayK;
  const delta = (key, list, hits) => {
    const prev = list.filter(m => !isToday(m)), tod = list.filter(isToday);
    const ph = prev.filter(m => m.result[key]).length, th = tod.filter(m => m.result[key]).length;
    if (!prev.length || !list.length) return {badge: '', sub: ''};
    const now = hits / list.length * 100, was = ph / prev.length * 100, d = Math.round((now - was) * 10) / 10;
    const cls = d > 0 ? 'up' : d < 0 ? 'dn' : 'eq', mark = d > 0 ? '▲' : d < 0 ? '▼' : '―';
    return {badge: `<span class="kdelta ${cls}">${mark} ${Math.abs(d).toFixed(1)}%p</span>`,
      sub: `<span class="kday"><span class="nw">어제 ${was.toFixed(1)}%</span><span class="nw">${tod.length ? `오늘 ${th}/${tod.length} 적중 <b class="ktod">${(th / tod.length * 100).toFixed(1)}%</b>` : '오늘 경기 없음'}</span></span>`};
  };
  const d1 = delta('hit_1x2', p1, h1), d2 = delta('hit_ou', po, ho);
  /* 이득 적중 전날 대비: 오늘 경기를 빼고 다시 센 값과 비교 (% 등락 + 손익 변화) */
  let yn = 0, yh = 0, ypl = 0, tn = 0, th5 = 0;
  done.forEach(m => {
    const sc = String(m.result.score || '').match(/(\d+)\s*[-:]\s*(\d+)/);
    if (!sc) return;
    const a = +sc[1], b = +sc[2], line = parseFloat(m.line) || 2.5, tod = isToday(m);
    (m.value_alerts || []).filter(k => onPick(m, k)).forEach(k => {
      const win = {home: a > b, draw: a === b, away: a < b, over: a + b > line, under: a + b < line}[k];
      if (win === undefined) return;
      const o = parseFloat((m.odds || {})[k]) || 0;
      if (tod) { tn++; if (win) th5++; return; }
      yn++; if (win) yh++; ypl += win ? (o - 1) * UNIT : -UNIT;
    });
  });
  let d5 = {badge: '', sub: ''};
  if (yn && vn) {
    const dd = Math.round((vh / vn - yh / yn) * 1000) / 10, cls = dd > 0 ? 'up' : dd < 0 ? 'dn' : 'eq';
    const dpl = Math.round(vpl - ypl), pcls = dpl > 0 ? 'up' : dpl < 0 ? 'dn' : 'eq';
    d5 = {badge: `<span class="kdelta ${cls}">${dd > 0 ? '▲' : dd < 0 ? '▼' : '―'} ${Math.abs(dd).toFixed(1)}%p</span>`,
      sub: `<span class="kday"><span class="nw">어제 ${(yh / yn * 100).toFixed(1)}%</span><span class="nw">${tn ? `오늘 ${th5}/${tn} 적중 <b class="ktod">${(th5 / tn * 100).toFixed(1)}%</b>` : '오늘 경기 없음'}</span><span class="nw">손익 어제보다 <b class="kdpl ${pcls}">${dpl > 0 ? '+' : dpl < 0 ? '−' : '±'}${Math.abs(dpl).toLocaleString('ko-KR')}원</b></span></span>`};
  }
  const card = (cls, label, num, sub) => {
    const k = {k1: '1x2', k5: 'value', k2: 'ou', k3: 'all'}[cls];   // 누르면 아래에 자세한 기록
    return k ? `<button type="button" class="kpi ${cls} kpi-btn" data-kd="${k}" aria-expanded="${kpiOpen === k}"><span class="kl">${label}<i aria-hidden="true">${kpiOpen === k ? '▴' : '▾'}</i></span><span class="kn">${num}</span><span class="ks">${sub}</span></button>`
      : `<div class="kpi ${cls}"><span class="kl">${label}</span><span class="kn">${num}</span><span class="ks">${sub}</span></div>`;
  };
  return `<div class="kpis">
    ${card('k1', '승무패 적중', `<span class="nw">${pc(h1, p1.length)}${d1.badge}</span>`, p1.length ? `${h1} / ${p1.length}경기${d1.sub}` : '결과 대기')}
    ${card('k5', '<span class="nw">이득 적중</span><small class="k5-tag nw">예측+이득</small>', `<span class="nw">${pc(vh, vn)}${d5.badge}</span>`, vn ? `<span class="nw">${vh} / ${vn}개</span> · <span class="nw">5,000원씩</span> <span class="k5-pl"><b class="${vpl >= 0 ? 'plus' : ''}">${(vpl >= 0 ? '+' : '−') + Math.abs(Math.round(vpl)).toLocaleString('ko-KR')}원</b> <span class="roi ${vpl >= 0 ? 'plus' : 'minus'}">수익률 ${(vpl >= 0 ? '+' : '−') + Math.abs(vpl / (vn * UNIT) * 100).toFixed(1)}%</span></span>${d5.sub}${on_ ? `<span class="k5-off"><span class="nw">예측과 다른 이득 ${oh} / ${on_}개</span> · <span class="nw">${wonTxt(opl)}</span> <span class="nw">(따로 셈)</span></span>` : ''}` : '결과 대기')}
    ${card('k2', '언더/오버 적중', `<span class="nw">${pc(ho, po.length)}${d2.badge}</span>`, po.length ? `${ho} / ${po.length}경기${d2.sub}<span class="kd-lines">${[2.5, 3.5, 4.5].map(L => { const x = po.filter(m => +(m.line ?? 2.5) === L); return x.length ? `<span><i>U/O ${L}</i><b>${pc(x.filter(m => m.result.hit_ou).length, x.length)}</b></span>` : ''; }).join('')}</span>` : '결과 대기')}
    ${drawCard(done)}
    ${card('k3', '채점', done.length, '누적')}
    ${card('k4', '분석 대기', waiting, `완료 ${analyzed} · 이득 ${vals}`)}
    ${creditCard(credit)}
    ${apiCard(lgInfo)}
    <div id="kpiDetail">${kpiDetail()}</div>
  </div>`;
}
/* 박빙 무승부 카드 (12/6): '무승부 가능' 도장이 찍힐 경기(drawPossible)의 실제 무승부 비율 — 팀 결론 적중·전체 무 비율과 비교 */
function drawCard(done) {
  const ok = m => ['home', 'draw', 'away'].includes((m.result || {}).outcome);
  const all = done.filter(ok), dp = all.filter(m => drawPossible(m));
  const opp = {home: 'away', away: 'home'};
  const sp = all.filter(m => { const p = m.probs || {}, q = m.market_probs || {}; if (!opp[m.pick_1x2] || p.home == null) return false;
    const v = ['home', 'draw', 'away'].map(k => +p[k] || 0).sort((a, b) => b - a); const bf = +p.home >= +p.away ? 'home' : 'away';
    return (q.home != null && (+q.home >= +q.away ? 'home' : 'away') !== bf) || v[0] - v[1] < 0.10; });   // 넓은 박빙(참고)
  const r = (a, f) => a.length ? (a.filter(f).length / a.length * 100).toFixed(1) + '%' : '-';
  const isD = m => m.result.outcome === 'draw';
  return `<div class="kpi k8"><span class="kl">엇갈림 무승부 <small class="k8-tag nw">무승부 가능 도장</small></span>
    <span class="kn"><span class="nw">${r(dp, isD)}</span></span>
    <span class="ks"><span class="nw">무 ${dp.filter(isD).length} / ${dp.length}경기</span> · <span class="nw">팀 결론 적중 ${r(dp, m => m.result.outcome === m.pick_1x2)}</span>
    <span class="k8-sub"><span class="nw">전체 무 ${r(all, isD)}</span> · <span class="nw">넓은 박빙 무 ${sp.filter(isD).length}/${sp.length} ${r(sp, isD)}</span></span></span></div>`;
}
/* Claude 크레딧: Console 잔액은 밖에서 못 읽어서, 입력한 잔액에서 분석할 때 쓴 만큼(실제 토큰 수 × 가격)을 뺀 추정값 */
const usd = v => '$' + (+v).toFixed(2);
const kst = iso => new Date(iso).toLocaleString('ko-KR', {timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false});
function creditCard(c) {
  const has = c && c.balance != null;
  const sub = has
    ? `${esc(kst(c.set_at))} 입력 ${usd(c.set_usd)}${c.added ? ` · 충전 +${usd(c.added)}` : ''} · 이후 사용 −${usd(c.spent)}`
    : 'Console 잔액을 넣으면 분석할 때마다 자동으로 빠집니다';
  return `<div class="kpi k6"><span class="kl">Claude 크레딧 (추정)</span>
    <span class="kn">${has ? '<small>약 </small>' + usd(c.balance) : '-'}</span><span class="ks">${sub}</span>
    ${STATIC ? `<button type="button" class="cr-open">갱신</button>
    <div class="cr-form" hidden>
      <input type="text" inputmode="decimal" class="cr-val" placeholder="예: 48.75 또는 +20">
      <input type="password" class="cr-pw" placeholder="분석 요청 비밀번호" value="${esc(store.get('aa_run_pw'))}" autocomplete="current-password">
      <button type="button" class="btn sm cr-go">저장</button>
      <p class="small cr-msg" role="status">Console 에 보이는 잔액을 그대로 넣으세요. 충전한 금액만 더하려면 앞에 + 를 붙이세요.</p>
    </div>` : ''}</div>`;
}
function wireCredit() {
  const box = view.querySelector('.k6');
  if (!box || !box.querySelector('.cr-open')) return;
  const f = box.querySelector('.cr-form'), msg = box.querySelector('.cr-msg');
  box.querySelector('.cr-open').onclick = () => { f.hidden = !f.hidden; box.classList.toggle('open', !f.hidden); if (!f.hidden) box.querySelector('.cr-val').focus(); };
  box.querySelector('.cr-go').onclick = async e => {
    const v = box.querySelector('.cr-val').value.trim(), pw = box.querySelector('.cr-pw').value;
    if (!/^\+?\$?\d+(\.\d{1,2})?$/.test(v.replace(/,/g, ''))) { msg.textContent = '달러 금액으로 넣으세요. 예: 48.75 또는 +20'; return; }
    if (!pw) { msg.textContent = '비밀번호를 넣으세요.'; return; }
    e.target.disabled = true; msg.textContent = '저장 중…';
    try {
      const r = await fetch('/api/credit', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({password: pw, value: v})});
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || ('실패 ' + r.status));
      msg.textContent = (j.type === 'add' ? `충전 +${usd(j.usd)} 저장` : `잔액 ${usd(j.usd)} 저장`) + '했습니다. 2~3분 뒤 사이트가 새로 만들어지면 카드에 보입니다.';
    } catch (err) { msg.textContent = err.message; }
    e.target.disabled = false;
  };
}
const pickSet = () => new Set((store.get('aa_pick_ids') || '').split(',').filter(Boolean));
function pickBar() {
  let bar = document.getElementById('pickbar');
  const n = pickSet().size;
  if (MEMBER || !STATIC || !n || location.hash === '#run') { if (bar) bar.remove(); return; }
  if (!bar) { bar = document.createElement('div'); bar.id = 'pickbar'; document.body.appendChild(bar); }
  bar.innerHTML = `<span class="pb-n"><b class="num">${n}</b>경기 담음</span><a class="btn pb-go" href="#run">분석 요청하러 가기 →</a><button type="button" class="btn ghost" id="pickClear">비우기</button>`;
  document.getElementById('pickClear').onclick = () => { store.set('aa_pick_ids', ''); renderList(); };
}
/* ---------- 배당 표시 · 변화 ----------
   목록: 경기명 아래 지금 배당. 화살표는 '분석했을 때 배당'(분석 전 경기는 처음 등록 때 배당) 대비.
   ▲ 배당이 올라감(시장이 덜 유력하게 봄) 빨강, ▼ 내려감(더 유력하게 봄) 파랑. */
let ODDS_H = null;
const histOf = id => ((ODDS_H && ODDS_H.hist) || {})[id] || [];
function oddsNow(m) {
  const h = histOf(m.id);
  return h.length ? h[h.length - 1] : (m.odds_now || m.odds || {});
}
const oddsBase = m => (m.status === 'analyzed' ? m.odds : m.odds_first) || {};
function arrow(now, base) {
  if (now == null || base == null || Math.abs(now - base) < 0.005) return '';
  return now > base ? `<i class="oa up" title="${esc(base)} → ${esc(now)}">▲</i>` : `<i class="oa dn" title="${esc(base)} → ${esc(now)}">▼</i>`;
}
function oddsTable(r) {
  const rows = [];
  const lab = {hour: '1시간 갱신', final: '마감 30분 전'};
  const t = iso => { const d = new Date(iso); return isNaN(d) ? esc(iso || '') : esc(kst(iso)); };
  if (r.odds_first && r.odds_first.home) rows.push({w: '처음 등록', at: r.odds_first.at || '', o: r.odds_first});
  if (r.match.odds && r.match.odds.home) rows.push({w: '분석할 때', at: r.analyzed_at ? t(r.analyzed_at) : '', o: r.match.odds, base: 1});
  const h = histOf(r.match.id);
  h.forEach(x => rows.push({w: lab[x.k] || '갱신', at: t(x.t), o: x}));
  if (!h.length && r.odds_now && r.odds_now.home) rows.push({w: '최근 수집', at: r.odds_now_at || '', o: r.odds_now});
  if (!rows.length) return '';
  /* 폰에서도 칸이 무너지지 않는 작은 표: 시점(시각은 아랫줄) | 승 | 무 | 패 | 언더 | 오버.
     회원 화면은 배당 숫자 대신 '시장 예상' %(승·무·패, 오버)로 */
  const line = rows[0].o.line ?? 2.5;
  const shortT = v => { const x = String(v || '').replace(/<[^>]+>/g, ''), a = x.match(/\d{4}-(\d{2})-(\d{2})\D+(\d{1,2}:\d{2})/), b = x.match(/(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{1,2}:\d{2})/);
    const m = a || b; return m ? `${+m[1]}/${+m[2]} ${m[3]}` : x; };   // 시각은 모두 '11/26 23:18' 모양으로
  const when = row => `<td class="oc-w"><b>${esc(row.w)}</b><small>${esc(shortT(row.at))}</small></td>`;
  let head, body, note, title;
  if (MEMBER) {
    const P = o => ({...mkt(o, ['home', 'draw', 'away']), ...mkt(o, ['over', 'under'])});
    const ps = rows.map(row => P(row.o));
    const c = (i, k) => { const v = ps[i][k]; if (v == null) return '<td>-</td>';
      const pv = i ? ps[i - 1][k] : null, d = pv != null ? Math.round((v - pv) * 100) : 0;
      return `<td><span class="oc-v">${Math.round(v * 100)}%</span>${i && d ? `<span class="oc-d ${d > 0 ? 'up' : 'dn'}">${d > 0 ? '▲' : '▼'}${Math.abs(d)}</span>` : ''}</td>`; };
    title = '시장 예상 변화';
    head = `<th>시점</th><th>홈 승</th><th>무</th><th>원정 승</th><th>오버 ${esc(line)}</th>`;
    body = rows.map((row, i) => `<tr${row.base ? ' class="obase"' : ''}>${when(row)}${c(i, 'home')}${c(i, 'draw')}${c(i, 'away')}${c(i, 'over')}</tr>`).join('');
    note = '시장이 각 결과를 얼마나 유력하게 보는지예요. ▲ 더 유력하게 봄 · ▼ 덜 유력하게 봄. 1시간마다, 시작 30분 전쯤 마지막으로 다시 받아요.';
  } else {
    const c = (row, i, k) => { const v = row.o[k], pv = i ? rows[i - 1].o[k] : null;
      const d = v != null && pv != null ? +(v - pv).toFixed(2) : 0;
      return `<td><span class="oc-v">${v != null ? esc(v) : '-'}</span>${i && d ? `<span class="oc-d ${d > 0 ? 'dn' : 'up'}">${d > 0 ? '▲' : '▼'}${Math.abs(d).toFixed(2).replace(/^0/, '')}</span>` : ''}</td>`; };
    title = '배당 변화';
    head = `<th>시점</th><th>승</th><th>무</th><th>패</th><th>언더</th><th>오버</th>`;
    body = rows.map((row, i) => `<tr${row.base ? ' class="obase"' : ''}>${when(row)}${c(row, i, 'home')}${c(row, i, 'draw')}${c(row, i, 'away')}${c(row, i, 'under')}${c(row, i, 'over')}</tr>`).join('');
    note = `기준점 ${esc(line)}골 · 여러 북메이커 평균 · ▲ 배당 오름(시장이 덜 유력하게 봄) · ▼ 내림(더 유력하게 봄). 1시간마다, 시작 30분 전쯤 마지막으로 다시 받아요.`;
  }
  return `<div class="sec"><h2>${title} <span class="small mute">바로 위 줄 대비</span></h2><div class="oc-wrap"><table class="oddsc"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div><p class="small mute">${note}</p></div>`;
}
/* 배당 API 사용량 카드 (정확한 값: 배당 API 가 알려 주는 이번 달 사용량) */
function apiCard(lg) {
  const u = ODDS_H && ODDS_H.usage;
  const used = u ? u.used : lg && lg.usage ? lg.usage.odds_month : null;
  const total = u ? u.used + u.remaining : lg && lg.usage ? lg.usage.odds_limit : null;
  const ratio = used != null && total ? used / total : 0;
  const lv = ratio >= 0.95 ? ' danger' : ratio >= 0.8 ? ' warn' : '';
  return `<div class="kpi k7${lv}"><span class="kl">배당 API 이번 달</span>
    <span class="kn"><span class="ap-used">${used != null ? Number(used).toLocaleString('ko-KR') : '-'}</span><small> / ${total ? Number(total).toLocaleString('ko-KR') : '-'}</small></span>
    <span class="ks ap-sub">${total ? `남은 ${Number(total - used).toLocaleString('ko-KR')} · ${Math.round(ratio * 100)}% · 매월 1일 초기화` : '아직 사용량을 읽지 않았습니다'}</span>
    ${STATIC ? '<button type="button" class="cr-open ap-go">갱신</button>' : ''}</div>`;
}
function wireApiCard() {
  const b = view.querySelector('.ap-go');
  if (!b) return;
  b.onclick = async () => {
    b.disabled = true; b.textContent = '읽는 중…';
    try {
      const r = await fetch('/api/odds/usage', {method: 'POST'});
      const j = await r.json().catch(() => ({}));
      if (!j.usage) throw new Error(j.error === 'no_key' || j.error === 'no_kv' ? '설정 전' : '실패');
      const tot = j.usage.used + j.usage.remaining;
      view.querySelector('.ap-used').textContent = j.usage.used.toLocaleString('ko-KR');
      view.querySelector('.k7 .kn small').textContent = ' / ' + tot.toLocaleString('ko-KR');
      view.querySelector('.ap-sub').textContent = `남은 ${j.usage.remaining.toLocaleString('ko-KR')} · ${Math.round(j.usage.used / tot * 100)}% · 방금 갱신`;
      b.textContent = '갱신';
    } catch (e) { b.textContent = e.message; }
    b.disabled = false;
  };
}
/* ---------- 예측 변경 ----------
   다시 분석해서 예측이 바뀌었으면 '예측 변경 홈승→원정승' 처럼 보여 준다. 같은 예측이 이어지면 한 번만 적는다. */
const SHORT = {home: '홈승', draw: '무', away: '원정승', over: '오버', under: '언더'};
function pickChain(hist, cur, key) {
  const seq = [...hist.map(h => h[key]), cur].map(k => k || null);
  const out = seq.filter((k, i) => i === 0 || k !== seq[i - 1]);
  return out.length > 1 ? out.map(k => k ? SHORT[k] : '보류').join('→') : '';
}
function pickChange(m) {
  const h = m.pick_history || [];
  if (!h.length) return '';
  const a = pickChain(h, m.pick_1x2, 'pick_1x2');
  const b = pickChain(h.filter(x => +x.line === +m.line), m.pick_ou, 'pick_ou');
  return [a && `예측 변경 ${a}`, b && `골 수 변경 ${b}`].filter(Boolean).map(esc).join(' · ');
}
function pickHist(s) {
  const h = s.pick_history || [];
  const chg = pickChange(s);
  if (!chg) return '';
  const rows = [...h, {at: '지금', pick_1x2: s.pick_1x2, pick_ou: s.pick_ou, line: s.line}];
  return `<p class="pickhist"><b>${chg}</b><br><span class="small">${rows.map(x => `${esc(x.at || '-')} ${x.pick_1x2 ? SHORT[x.pick_1x2] : '보류'} · ${x.pick_ou ? SHORT[x.pick_ou] + ' ' + esc(x.line) : '보류'}`).join('  →  ')}</span></p>`;
}
/* 한국 선수 팀: 시작 시각 아래 태극기 + 선수 이름 (회원·운영자 목록, 분석 요청 목록) */
const KR_STARS = {'아틀레티코 마드리드': '이강인', '바이에른 뮌헨': '김민재', 'LAFC': '손흥민'};
const KR_TEAM_TAG = {'아틀레티코 마드리드': '아틀레티코', '바이에른 뮌헨': '바이에른뮌헨', 'LAFC': 'LAFC'};
const krOf = m => [m.home, m.away].filter(t => KR_STARS[t]).map(t => ({team: t, name: KR_STARS[t]}));
const TAEGUK = '<svg class="tg" viewBox="0 0 36 24" aria-hidden="true"><rect x=".5" y=".5" width="35" height="23" rx="2" fill="#fff" stroke="#c9c9c9"/><g transform="translate(18 12) rotate(-33.7)"><path d="M-6 0a6 6 0 0 1 12 0a3 3 0 0 1-6 0a3 3 0 0 0-6 0z" fill="#cd2e3a"/><path d="M-6 0a6 6 0 0 0 12 0a3 3 0 0 0-6 0a3 3 0 0 1-6 0z" fill="#0047a0"/></g><g fill="#000"><g transform="translate(6.2 5.2) rotate(56.3)"><rect x="-3" y="-2.4" width="6" height="1.1"/><rect x="-3" y="-.55" width="6" height="1.1"/><rect x="-3" y="1.3" width="6" height="1.1"/></g><g transform="translate(29.8 18.8) rotate(56.3)"><rect x="-3" y="-2.4" width="2.6" height="1.1"/><rect x=".4" y="-2.4" width="2.6" height="1.1"/><rect x="-3" y="-.55" width="2.6" height="1.1"/><rect x=".4" y="-.55" width="2.6" height="1.1"/><rect x="-3" y="1.3" width="2.6" height="1.1"/><rect x=".4" y="1.3" width="2.6" height="1.1"/></g><g transform="translate(29.8 5.2) rotate(-56.3)"><rect x="-3" y="-2.4" width="6" height="1.1"/><rect x="-3" y="-.55" width="2.6" height="1.1"/><rect x=".4" y="-.55" width="2.6" height="1.1"/><rect x="-3" y="1.3" width="6" height="1.1"/></g><g transform="translate(6.2 18.8) rotate(-56.3)"><rect x="-3" y="-2.4" width="2.6" height="1.1"/><rect x=".4" y="-2.4" width="2.6" height="1.1"/><rect x="-3" y="-.55" width="6" height="1.1"/><rect x="-3" y="1.3" width="2.6" height="1.1"/><rect x=".4" y="1.3" width="2.6" height="1.1"/></g></g></svg>';
const krBadge = m => krOf(m).map(k => `<span class="krb" title="${esc(k.team)} · 한국 선수 ${esc(k.name)}">${TAEGUK}<b>${esc(k.name)}</b></span>`).join('');
/* 12/8: '자료 부족' 태그에 쓰는 짧은 이름 (옛 문구 '이번 대회 기록…'도 같은 이름으로) */
const missLabel = x => x.startsWith('배당') ? '배당' : x.startsWith('결장자') ? '결장자'
  : /^(이번 대회 기록|홈·원정 기록)/.test(x) ? '홈·원정 기록 적음' : x.startsWith('자국 리그') ? '자국 리그 기록' : x.startsWith('순위표') ? '순위표' : x.split(/[ (:]/)[0];
/* 신뢰 높음 자리 (12/31 사장님 지정): PC 는 팀 이름 바로 옆, 폰은 부상·결장 아래 줄 */
const trustBadge = (m, where) => trust1(m) ? `<span class="tag trust ${where}" title="4명 일치 + ${trustKey(m) === 'top' ? '시장 70% 이상' : '홈 승 · 시장 55~70%'} · 지난 기록 ${TRUST[trustKey(m)].join('/')}">🎯 신뢰 높음${trustPct(...TRUST[trustKey(m)])}</span>`
  : awayRisk(m) ? `<span class="tag trust warn ${where}" title="원정 정배 1.40~1.69배 · 지난 ${TRUST.ar[2]}경기 원정 승 ${TRUST.ar[1]} · 무 ${TRUST.ar[0]}">⚠️ 원정 주의${TRUST.ar[2] >= 20 ? ` · 무 <span class="num">${Math.round(TRUST.ar[0] / TRUST.ar[2] * 100)}%</span>` : ''}</span>` : '';
/* ---------- 경기 줄 정리 (1/1 사장님 B안, 회원·운영자 공통 모양) ----------
   막대 바로 밑 한 줄: 운영자는 지금 배당, 회원은 시장 예상 %. 화살표는 분석 때보다 3% 이상 움직였을 때만(운영자).
   고른 것은 승무패·언오버·이득(회원은 숨은 기회) 줄로 나눠 세우고, 나머지 알림은 맨 아래 작은 글씨 한 줄 */
const mvArrow = (v, b) => v && b && Math.abs(v - b) / b >= .03 ? arrow(v, b) : '';
const od2 = v => v ? (+v).toFixed(2) : '-';
const lgText = m => esc(m.league).replace(/ Regular Season - (\d+)/, ' $1라운드');
function rowUnder(m) {   // 막대 밑 한 줄
  /* 끝난 경기는 경기 중에 크게 뛴 마지막 배당 대신 분석할 때 배당 */
  const o = m.result && (m.odds || {}).home ? m.odds : oddsNow(m), b = oddsBase(m) || {}, K = [['home', '승'], ['draw', '무'], ['away', '패']];
  if (!o || !o.home) return `<div class="tb-o none">${MEMBER ? '시장 예상 없음' : '배당 없음'}</div>`;
  const q = MEMBER ? mkt(o, ['home', 'draw', 'away']) : null;
  return `<div class="tb-o${MEMBER ? ' mk' : ''}">${MEMBER ? '<span class="tb-k">시장 예상</span>' : ''}${K.map(([k, t]) => `<span class="${m.pick_1x2 === k ? 'on' : ''}"><em>${t}</em> <span class="t-od num">${MEMBER ? pct(q[k]) : od2(o[k]) + (m.result ? '' : mvArrow(o[k], b[k]))}</span></span>`).join('')}</div>`;
}
/* 회원 화면 초록 줄 (1/1 사장님: 근거 없이 '높게 봤다'만 쓰지 말 것):
   승무패 예측을 시장보다 높게 본 경기만. 두 팀 홈·원정 성적과 우리 지난 적중률(리그·같은 경우)을 같이 보여 준다.
   지난 기록: 승무패 21/45 47%(시장 예상 37%). 언오버·예측 밖 결과는 시장과 차이가 없어 회원 화면에서 뺌 */
let WHY = {lg: {}, s: [0, 0]};
const isWhy = m => MEMBER && !!m.pick_1x2 && (m.value_alerts || []).includes(m.pick_1x2);
function whyCount(all) {
  WHY = {lg: {}, s: [0, 0]};
  all.filter(m => m.result && !m.mock && m.result.hit_1x2 != null).forEach(m => {
    const h = m.result.hit_1x2 ? 1 : 0, g = WHY.lg[lgName(m)] ||= [0, 0]; g[0] += h; g[1]++;
    if (isWhy(m)) { WHY.s[0] += h; WHY.s[1]++; } });
}
function whyBox(m, nm) {
  const o = oddsNow(m), k = m.pick_1x2, w = m.why; if (!w || !o || !o.home) return '';
  const u = Math.round(m.probs[k] * 100), now = Math.round(mkt(o, ['home', 'draw', 'away'])[k] * 100), was = Math.round(((m.market_probs || {})[k] || 0) * 100);
  const f = (t, side, x) => `<li><b>${esc(t)} ${side} ${esc(x[0])}경기 ${esc(x[1])}</b> <span>평균 ${esc(x[2])}골 넣고 ${esc(x[3])}골 내줌</span></li>`;
  const rec = (t, a) => a && a[1] >= 10 ? `<span>${t} <b class="num">${Math.round(a[0] / a[1] * 100)}%</b> 적중 (${a[0]}/${a[1]})</span>` : a && a[1] ? `<span>${t} 아직 ${a[1]}경기뿐</span>` : '';
  const recs = [rec(esc(lgName(m)) + ' 승무패', WHY.lg[lgName(m)]), rec('이렇게 더 높게 본 경기', WHY.s)].filter(Boolean);
  return `<span class="why"><span class="wt">★ ${nm}${k === 'draw' ? '를' : '을'} 더 높게 본 이유<span>우리 <b class="num">${u}%</b> · 시장 <b class="num">${now}%</b></span></span>
    ${u - now < 3 ? `<span class="wn">분석할 땐 시장이 ${was}%였고, 그 뒤 비슷해졌어요</span>` : ''}<ul>${f(m.home, '홈', w[0])}${f(m.away, '원정', w[1])}</ul>${recs.length ? `<span class="rec"><em>지난 기록</em>${recs.join('')}</span>` : ''}</span>`;
}
function rowHtml(m) {
  const time = `<span class="time">${favStar(m.id)}${esc(timeOf(m.kickoff))}${krBadge(m)}</span>`;
  const teams = `<span class="teams">${esc(m.home)} <span class="mute">vs</span> ${esc(m.away)}${trustBadge(m, 't-pc')}${newsBadge(m)}${trustBadge(m, 't-ph')}<span class="lg">${lgText(m)}</span></span>`;
  if (m.status !== 'analyzed') {
    return `<div class="row tidy">${time}${teams}<span class="mid"><div class="tb">${rowUnder(m)}</div></span><span class="tags">${m.picked && !MEMBER ? '<span class="tag value">분석 요청함</span>' : STATIC && !MEMBER ? `<button type="button" class="pk-toggle" data-pick="${esc(m.id)}" aria-pressed="${pickSet().has(m.id)}">${pickSet().has(m.id) ? '✓ 분석에 담음' : '＋ 분석하기'}</button>` : '<span class="tag wait">분석 대기</span>'}</span></div>`;
  }
  const N = names(m.home, m.away, m.line), o = (m.result ? m.odds : oddsNow(m)) || {}, od = m.odds || {}, va = m.value_alerts || [];
  const P = mixProbs(m.probs, m.market_probs) || {}, R = m.result;   // 운영자는 보정 확률, 회원은 그대로
  const bar = `<div class="tb tri-w"><div class="tri" aria-label="홈 승 ${pct(P.home)}, 무 ${pct(P.draw)}, 원정 승 ${pct(P.away)}">${[['home', 'h'], ['draw', 'd'], ['away', 'a']].map(([k, c]) => `<i class="${c}" style="width:${(P[k] || 0) * 100}%">${(P[k] || 0) >= .12 ? Math.round(P[k] * 100) + '%' : ''}</i>`).join('')}</div>${rowUnder(m)}</div>`;
  const isOu = k => k === 'over' || k === 'under';
  const cur = k => { if (MEMBER) return ''; const same = !isOu(k) || +o.line === +m.line, v = same && o[k] ? o[k] : od[k]; return v ? `<span class="t-od num">${od2(v)}${same ? mvArrow(v, od[k]) : ''}</span>` : ''; };
  const nm = k => esc(isOu(k) ? (k === 'over' ? '오버 ' : '언더 ') + m.line : N[k]);
  const res = h => h == null ? '' : `<span class="t-r ${h ? 'ok' : 'no'}">${h ? '적중' : '빗나감'}</span>`;
  const line = (lab, body, cls = '') => `<span class="pl ${cls}"><em>${lab}</em><span class="pb">${body}</span></span>`;
  const star = k => !MEMBER && va.includes(k) ? `<span class="t-star">★${GAIN}</span>` : '';
  const L = [line('승무패', m.pick_1x2 ? `<b>${nm(m.pick_1x2)}</b>${star(m.pick_1x2)}${res((R || {}).hit_1x2)}` : '<span class="t-hold">판단 보류</span>'),
    line('언오버', m.pick_ou ? `<b>${nm(m.pick_ou)}</b>${cur(m.pick_ou)}${star(m.pick_ou)}${trustOU(m) ? `<span class="t-ok" title="기준점 3.5 · 4명 일치 · 지난 기록 ${TRUST.oh}/${TRUST.on}">🎯${trustPct(TRUST.oh, TRUST.on)}</span>` : ''}${res((R || {}).hit_ou)}` : '<span class="t-hold">판단 보류</span>')];
  if (!MEMBER) va.filter(k => k !== m.pick_1x2 && k !== m.pick_ou).forEach(k => L.push(line(GAIN, `<b>${nm(k)}</b>${cur(k)}`, 'gain')));
  const dp = drawPossible(m), nt = [];
  if (isWhy(m) && R) nt.push('★ 시장보다 높게 본 예측');
  if (dp) nt.push(MEMBER ? '⚖️ 박빙' : `예측·${GAIN} 엇갈림 · 박빙`); else if (m.pick_1x2 && P[m.pick_1x2] < .45) nt.push('⚖️ 박빙');
  const chg = pickChange(m); if (chg) nt.push(chg);
  if (!MEMBER) {
    if (m.missing && m.missing.length) nt.push(`<span title="${esc(m.missing.join(' / '))}"${m.missing.some(x => x.startsWith('배당')) ? ' class="hard"' : ''}>자료 부족(${esc([...new Set(m.missing.map(missLabel))].join('·'))})</span>`);
    const ck = ((ODDS_H && ODDS_H.check) || {})[m.id];
    if (ck && ck.diff >= .05) nt.push(`<span class="hard" title="API-Football 승 ${esc(ck.af.home)} · 무 ${esc(ck.af.draw)} · 패 ${esc(ck.af.away)}">⚠️ 배당 확인 필요 · 두 곳 ${Math.round(ck.diff * 100)}%p 차이</span>`);
  }
  if (m.mock) nt.push('모의');
  const hot = !MEMBER && (va.includes(m.pick_1x2) || va.includes(m.pick_ou)), val = !MEMBER && !hot && va.length > 0;   // 운영자만: 예측+이득은 초록, 이득만은 분홍
  const why = isWhy(m) && !R ? whyBox(m, nm(m.pick_1x2)) : '';
  return `<a class="row tidy${hot ? ' hot' : val ? ' val' : why ? ' whyr' : ''}" data-mid="${esc(m.id)}" data-home="${esc(m.home)}" data-away="${esc(m.away)}" href="${matchHref(m.id, m.slug)}">${time}${teams}<span class="mid">${R ? finalSlot(m) : liveSlot(m)}${bar}</span><span class="tags picks${dp ? ' dp-host' : ''}">${dp ? `<span class="dp-stamp" title="${esc(dp)}" aria-label="무승부 가능: ${esc(dp)}"><small>RAISE</small>무승부<br>가능</span>` : ''}${L.join('')}${nt.length ? `<span class="t-nt">${nt.join(' · ')}</span>` : ''}</span>${why}</a>`;
}

/* ---------- 실시간 스코어 ----------
   진행 중일 수 있는 경기(시작 15분 전 ~ 시작 4시간 뒤: 킥오프가 늦어지는 경기 대비)가 화면에 있을 때만 30초마다 /api/live 를 묻는다.
   서버는 30초에 한 번만 API-Football 에 묻고 모두에게 같은 값을 준다. */
const kickMs = m => { const d = dayOf(m.kickoff), t = timeOf(m.kickoff); return d && t ? Date.parse(`${d}T${t}:00+09:00`) : NaN; };
const mayBeLive = m => { const k = kickMs(m), n = Date.now(); return !m.result && k - 15 * 60e3 <= n && n <= k + 4 * 3600e3; };
/* 시작 후 2시간이 지났는데 결과(매시 17분 수집)가 아직 없으면 '경기 종료 · 결과 반영 대기'. 실시간 목록에 아직 진행 중으로 있으면 점수를 먼저 보여 준다 */
const WAIT_MS = 2 * 3600e3;
const WAIT_HTML = '<span class="lv-w">경기 종료 · 결과 반영 대기</span>';
const awaitingResult = m => { const k = kickMs(m), n = Date.now(); return !m.result && k + WAIT_MS <= n && n <= k + 24 * 3600e3; };
/* 끝난 경기 최종 점수: 서버가 경기 번호로 따로 받아 준다 (/api/live?ended=…). 이 브라우저에도 이틀 기억 */
let FINALS = {};
try { FINALS = JSON.parse(localStorage.getItem('aa_final') || '{}') || {}; } catch (e) { FINALS = {}; }
const waitHtml = id => FINALS[id] ? liveText(FINALS[id], true, true) : WAIT_HTML;
const liveSlot = m => {
  const w = awaitingResult(m), id = esc(m.id);
  if (mayBeLive(m)) return `<span class="lv" data-live="${id}" data-mid="${id}" data-kick="${kickMs(m)}"${w ? '' : ' hidden'}>${w ? waitHtml(m.id) : ''}</span>`;
  return w ? `<span class="lv" data-mid="${id}">${waitHtml(m.id)}</span>` : '';
};
/* 결과가 반영된 경기: 최종 점수 (카드 수는 서버에서 받아 둔 게 있으면 함께) */
const finalSlot = m => {
  const sc = String((m.result || {}).score || '').match(/(\d+)\D+(\d+)/);
  if (!sc) return '';
  return `<span class="lv">${liveText({...(FINALS[m.id] || {}), h: +sc[1], a: +sc[2]}, true)}</span>`;
};
let finalAt = 0, finalTimer = null;
async function finalTick() {
  if (!STATIC) return;
  const need = [...new Set([...document.querySelectorAll('.lv[data-mid]')]
    .filter(e => !e.hidden && e.querySelector('.lv-w, .lv-t.wait') && !FINALS[e.dataset.mid]).map(e => e.dataset.mid))]
    .filter(id => /^AF-\d+$/.test(id)).slice(0, 20);
  if (!need.length || Date.now() - finalAt < 50e3) return;   /* 못 받은 경기가 남아 있으면 1분마다 다시 (받은 점수는 기억) */
  finalAt = Date.now();
  let d = null;
  try { d = await (await fetch('/api/live?ended=' + need.join(','), {cache: 'no-cache'})).json(); } catch (e) { d = null; }
  const got = Object.entries((d && d.final) || {});
  if (got.length) {
    const old = Date.now() - 2 * 86400e3;
    for (const [id, x] of got) FINALS[id] = {...x, t: Date.now()};
    for (const id of Object.keys(FINALS)) if (!(FINALS[id].t > old)) delete FINALS[id];
    try { localStorage.setItem('aa_final', JSON.stringify(FINALS)); } catch (e) {}
    document.querySelectorAll('.lv[data-mid]').forEach(e => {
      if (FINALS[e.dataset.mid] && e.querySelector('.lv-w, .lv-t.wait')) { e.className = 'lv'; e.innerHTML = waitHtml(e.dataset.mid); e.hidden = false; }
    });
  }
  clearTimeout(finalTimer);
  finalTimer = setTimeout(finalTick, 61e3);
}
const liveSeen = {};   /* 진행 중으로 본 적 있는 경기의 마지막 값: 목록에서 빠지면 '종료'로 보여 준다 */
let liveTimer = null;
let liveAt = 0;   /* 화면에 보여 준 실시간 점수의 받은 시각 */
const LIVE_ON = ['1H', 'HT', '2H', 'ET', 'BT', 'P', 'LIVE', 'INT', 'SUSP'];
function liveText(x, ended, wait) {
  /* 시간 알약은 막대 왼쪽 옆, 점수는 막대 위 가운데: 홈 카드 · 홈 점수(빨강) · 원정 점수(파랑) · 원정 카드 */
  const cd = (y, r, side) => `<span class="lv-cd ${side}">${y ? `<span title="옐로카드"><i class="y"></i>${esc(y)}</span>` : ''}${r ? `<span title="레드카드"><i class="r"></i>${esc(r)}</span>` : ''}</span>`;
  const sc = `<span class="lv-sc">${cd(x.yh, x.rh, 'l')}<span class="lv-ss"><b class="lv-h num" title="홈">${esc(x.h)}</b><b class="lv-a num" title="원정">${esc(x.a)}</b></span>${cd(x.ya, x.ra, 'r')}</span>`;
  const t = (txt, dot, cls = '') => `<span class="lv-t${cls}">${dot ? '<i class="dot"></i>' : ''}${txt}</span>`;
  if (ended || ['FT', 'AET', 'PEN'].includes(x.s)) return (wait ? t('종료<small>결과 대기</small>', false, ' end wait') : t('종료', false)) + sc;
  if (x.s === 'HT') return t('HT', false) + sc;
  if (x.s === 'P') return t('승부차기', true) + sc;
  return t(x.m != null ? esc(x.m) + "'" : 'LIVE', true, ' num') + sc;
}
/* ---------- 경기 목록 위 표시 설명 (한 항목씩 끊어서, 좁은 폰·폴드 커버에선 한 줄에 하나) ---------- */
/* 위험성 안내 (회원 주소) */
const RISK_MATCH = `<aside class="risk" role="note"><b>⚠ 예측일 뿐이에요</b> 이 분석은 AI가 데이터로 낸 <b>예측</b>이며 결과를 보장하지 않아요. 축구는 변수가 많아 가능성이 높아도 틀릴 수 있어요. 분석을 근거로 돈을 거는 일은 권하지 않아요.</aside>`;
function riskLine() {   // 경기 목록 맨 위 한 줄 (닫으면 다시 안 보임)
  if (!MEMBER || store.get('aa_risk') === '1') return '';
  return `<div class="risk-line" id="riskLine"><span>RAISE의 예측은 참고용이에요. 맹신하지 말고 경기 자체를 즐겨 주세요.</span><button type="button" aria-label="안내 닫기" onclick="this.parentNode.remove();try{localStorage.setItem('aa_risk','1')}catch(e){}">×</button></div>`;
}
function legendHtml() {
  const G = MEMBER ? '숨은 기회' : '이득';
  const it = (k, t) => `<span class="lgd-i">${k}<span>${t}</span></span>`;
  return `<div class="lgd small mute" role="note">
    ${it('<span class="lgd-k">승무패 · 언오버</span>', '가장 유력한 결과')}
    ${MEMBER ? '' : it('<span class="tag trust">🎯 신뢰 높음</span>', '4명 일치 + 시장 55% 이상 (원정 승은 70% 이상)')}
    ${MEMBER ? '' : it('<span class="tag trust warn">⚠️ 원정 주의</span>', '원정 정배 1.4~1.6배대 · 무승부가 잦음')}
    ${it('<span class="lgd-k">⚖️ 박빙</span>', '예측 확률 45% 미만 · 확신 낮음')}
    ${MEMBER ? it('<span class="lgnd whyg">초록</span>', '우리가 시장보다 높게 본 예측 · 이유는 경기 아래에') : `${it(`<span class="lgd-k">${G}</span>`, '우리 가능성에 비해 배당이 후한 선택')}
    ${it(`<span class="lgd-k t-star">★${G}</span>`, `예측이면서 ${G}`)}
    ${it(`<span class="lgd-k">줄 색</span>`, `<span class="lgnd hot">초록</span> ★${G} · <span class="lgnd val">분홍</span> ${G}`)}`}
    ${it(`<span class="lgd-k">막대</span>`, '<span class="trilegend"><span><i class="h"></i>홈 승</span><span><i class="d"></i>무</span><span><i class="a"></i>원정 승</span></span>' + (MEMBER ? ' · 밑은 시장 예상' : ' · 시장 70% + 분석가 30% · 밑은 지금 배당(3% 넘게 움직이면 ▲▼)'))}
  </div>`;
}
/* ---------- 쿠팡 파트너스 배너 (회원 주소만) ----------
   배너 상자(#cp-ad)는 index.html 에 한 번만 있다. 화면을 새로 그리기 전에 몸통으로 빼 두고(parkAd),
   그린 뒤 알맞은 자리(경기 목록 6번째 줄 뒤, 분석가 픽 카드 아래)로 옮긴다(placeAd). */
function parkAd() {
  const ad = document.getElementById('cp-ad');
  if (ad && view.contains(ad)) { ad.hidden = true; document.body.appendChild(ad); }
}
function placeAd(after) {
  const ad = document.getElementById('cp-ad');
  if (!ad || !MEMBER || !after) return;
  after.after(ad); ad.hidden = false;
}
/* 회원 화면: 끝난 경기는 줄째 숨기고, 그날 경기가 다 숨겨지면 날짜 제목도 숨긴다 */
function hideEnded(el) {
  const row = el.closest('.row');
  if (!row || row.hidden) return;
  row.hidden = true;
  const g = row.closest('.dayg');
  if (g) { g.hidden = ![...g.querySelectorAll('.row')].some(r => !r.hidden); return; }
  let h = row.previousElementSibling;
  while (h && !h.matches('h2.day')) h = h.previousElementSibling;
  if (!h) return;
  let n = h.nextElementSibling, any = false;
  while (n && !n.matches('h2.day')) { if (n.matches('.row') && !n.hidden) any = true; n = n.nextElementSibling; }
  h.hidden = !any;
}
/* 골 반짝임 (12/2): 점수가 오른 경기 줄을 노랗게 + 골 넣은 쪽 점수 칸 튀기 + '⚽ GOAL 팀' → 30초 뒤 서서히 사라짐 (회원·운영자) */
function goalFlash(el, side) {
  const row = el.closest('.row') || el;
  const team = row.dataset ? row.dataset[side === 'h' ? 'home' : 'away'] : '';
  row.classList.remove('goal-on'); void row.offsetWidth; row.classList.add('goal-on');
  const b = el.querySelector(side === 'h' ? '.lv-h' : '.lv-a'); if (b) b.classList.add('goal-pop');
  const old = row.querySelector('.goal-tag'); if (old) old.remove();
  const tg = document.createElement('span'); tg.className = 'goal-tag'; tg.textContent = '⚽ GOAL' + (team ? ' ' + team : '');
  (row.querySelector('.teams') || el).appendChild(tg);
  clearTimeout(row._gt); row._gt = setTimeout(() => { row.classList.remove('goal-on'); tg.remove(); }, 30e3);
}
const LIVE_MS = 30e3;   /* 12/10: 1분 → 30초마다 */
async function liveTick() {
  clearTimeout(liveTimer);
  const els = [...document.querySelectorAll('[data-live]')];
  finalTick();
  if (!STATIC || !els.length) return;
  let d;
  try { const r = await fetch('/api/live', {cache: 'no-cache'}); d = await r.json(); } catch (e) { d = null; }
  if (d && d.error === 'no_key') return;   /* 키가 아직 없으면 조용히 멈춘다 */
  /* 서버가 오류면(공용 IP 때문에 API-Football 이 가끔 분당 한도 오류를 줌) 이 브라우저가 기억한 마지막 점수(15분 안)를 보여 준다 */
  if (d && !d.error && d.at) { try { localStorage.setItem('aa_live', JSON.stringify({at: d.at, live: d.live || {}})); } catch (e) {} }
  else {
    let c = null;
    try { c = JSON.parse(localStorage.getItem('aa_live') || 'null'); } catch (e) {}
    if (c && Date.now() - Date.parse(c.at) < 15 * 60e3) d = c;
    else { liveTimer = setTimeout(liveTick, LIVE_MS); return; }   /* 기억도 없으면 화면의 점수를 그대로 두고 1분 뒤 다시 */
  }
  /* 받은 점수가 이미 보여 준 것보다 옛날 것이면(서버 대체값·다른 서버 캐시) 화면을 되돌리지 않는다: 2:0 → 1:0 → 2:0 깜빡임 방지 */
  const at = Date.parse(d && d.at) || 0;
  if (at && at < liveAt) { liveTimer = setTimeout(liveTick, LIVE_MS); return; }
  if (at) liveAt = at;
  const live = (d && d.live) || {};
  document.querySelectorAll('[data-live]').forEach(el => {
    const id = el.dataset.live, x = live[id], prev = liveSeen[id];
    const goal = x && prev ? (x.h > prev.h ? 'h' : x.a > prev.a ? 'a' : '') : '';   /* 보고 있는 동안 새로 난 골만 (12/2) */
    if (x) liveSeen[id] = x;
    const show = x || (d && liveSeen[id] ? {...liveSeen[id]} : null);
    if (!show) {
      const past = Date.now() >= Number(el.dataset.kick) + WAIT_MS;
      el.className = 'lv'; el.innerHTML = past ? waitHtml(id) : ''; el.hidden = !past;
      if (past) hideEnded(el);
      return;
    }
    el.className = 'lv' + (x && LIVE_ON.includes(x.s) && x.s !== 'HT' ? ' on' : '');
    el.innerHTML = x ? liveText(show, false) : FINALS[id] ? waitHtml(id) : liveText(show, true, true);
    el.hidden = false;
    if (goal) goalFlash(el, goal);
    if (!x) hideEnded(el);
  });
  finalTick();   /* 방금 '결과 반영 대기'로 바뀐 경기의 최종 점수도 바로 묻는다 */
  liveTimer = setTimeout(liveTick, LIVE_MS);
}

/* ---------- 경기 상세 ---------- */
/* 이 경기 쇼츠: RAISE Fulltime 채널 영상 중 제목에 '홈 vs 원정'이 들어간 것 (functions/api/yt.js)
   처음엔 썸네일만, 누르면 그 자리에서 재생 (유튜브 쿠키는 누르기 전에는 안 생기게 youtube-nocookie) */
const ytNorm = t => String(t || '').replace(/[\s·.\-_|]/g, '').toLowerCase();
let YT_P = null, YT_T = 0;
const ytItems = () => {   /* 채널 최근 영상 목록 (5분 동안 다시 받지 않음) */
  if (!YT_P || Date.now() - YT_T > 300e3) { YT_T = Date.now(); YT_P = fetch('/api/yt').then(r => r.ok ? r.json() : {items: []}).then(j => j.items || []).catch(() => []); }
  return YT_P;
};
const ytFor = (items, m) => { const k = ytNorm(m.home + 'vs' + m.away); return items.find(x => ytNorm(x.title).includes(k)); };
const ytThumb = id => `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg`;
const ytAuto = id => { try { sessionStorage.setItem('aa_autoplay', id); } catch (e) {} };
/* 경기 목록: 맨 위 '오늘의 쇼츠' 줄 + 쇼츠 있는 경기 줄에 '▶ 쇼츠' 꼬리표 (누르면 경기 화면에서 바로 재생) */
async function mountShortsList(matches) {
  const items = await ytItems(); if (!items.length) return;
  const found = [];
  matches.forEach(m => { const v = ytFor(items, m); if (v) found.push({m, v}); });
  if (!found.length) return;
  found.forEach(({m}) => {
    const row = view.querySelector(`a.row[data-mid="${CSS.escape(m.id)}"] .tags`);
    if (row && !row.querySelector('.tag.yt')) row.insertAdjacentHTML('afterbegin', `<span class="tag yt" data-auto="${esc(m.id)}">▶ 쇼츠</span>`);
  });
  const strip = document.getElementById('ytStrip');
  if (strip) {
    const list = found.sort((a, b) => (a.v.published < b.v.published ? 1 : -1)).slice(0, 8);
    strip.innerHTML = `<div class="ytshead"><h2>📺 오늘의 쇼츠</h2><a class="ytch-btn" href="https://www.youtube.com/@raise-fulltime/shorts" target="_blank" rel="noopener" aria-label="RAISE 유튜브 채널 열기 (새 창)"><svg viewBox="0 0 28 20" width="26" height="18" aria-hidden="true"><rect width="28" height="20" rx="5" fill="#fff"/><path d="M11 5.5v9l8-4.5z" fill="#ff0033"/></svg><span>유튜브 채널 <b>구독하기</b></span></a></div>
      <div class="ytsrow">${list.map(({m, v}) => `<a class="ytsc" href="${matchHref(m.id, m.slug)}" data-auto="${esc(m.id)}">
        <span class="ytthumb"><img src="${ytThumb(v.id)}" alt="" loading="lazy" onerror="this.remove()"><b class="ytplay" aria-hidden="true">▶</b></span>
        <span class="ytst"><span>${esc(m.home)}</span> <span class="mute">vs</span> <span>${esc(m.away)}</span></span>
        <small class="mute">${esc(lgName(m))} · ${esc(timeOf(m.kickoff))}</small></a>`).join('')}</div>`;
    strip.hidden = false;
  }
  view.querySelectorAll('[data-auto]').forEach(el => el.addEventListener('click', () => ytAuto(el.dataset.auto)));
}
async function mountShort(m) {
  const box = document.getElementById('ytShort'); if (!box) return;
  const v = ytFor(await ytItems(), m);
  if (!v || !document.body.contains(box)) return;
  box.innerHTML = `<button type="button" class="ytcard" aria-label="이 경기 쇼츠 재생">
      <span class="ytthumb"><img src="https://i.ytimg.com/vi/${esc(v.id)}/hqdefault.jpg" alt="" loading="lazy" onerror="this.remove()"><b class="ytplay" aria-hidden="true">▶</b></span>
      <span class="yttext"><b>이 경기 쇼츠로 보기</b><small>약 20초 · 분석 요약</small><small class="ytch">▶ RAISE Fulltime 유튜브</small></span>
    </button>`;
  const card = box.querySelector('.ytcard');
  card.onclick = () => {
    box.innerHTML = `<div class="ytplayer"><iframe src="https://www.youtube-nocookie.com/embed/${esc(v.id)}?autoplay=1&playsinline=1&rel=0" title="${esc(v.title)}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe></div>
      <a class="ytlink" href="https://www.youtube.com/shorts/${esc(v.id)}" target="_blank" rel="noopener">유튜브에서 보기 · 구독하기 ↗</a>`;
  };
  let auto = ''; try { auto = sessionStorage.getItem('aa_autoplay') || ''; sessionStorage.removeItem('aa_autoplay'); } catch (e) {}
  if (auto === m.id) { box.scrollIntoView({block: 'center'}); card.click(); }
}
/* ===== 방문자 승부 투표 (12/4) =====
   회원: 킥오프 전 경기마다 [홈 승][무승부][원정 승] 한 번 누르면 지금 결과 막대. 고칠 수 없음.
   운영자: 버튼 없이 결과만. 경기가 끝나면 '방문자 n% 맞힘' */
const VOTE_KEY = 'aa_votes';
const voteMineLocal = () => { try { return JSON.parse(store.get(VOTE_KEY) || '{}'); } catch (e) { return {}; } };
const VREC_KEY = 'aa_vrec';   // 내 예측 기록: {경기id: {p 내 선택, ai 분석가 예측, ko 킥오프, o 결과}} — 이 브라우저에만 저장
const vrecGet = () => { try { return JSON.parse(store.get(VREC_KEY) || '{}'); } catch (e) { return {}; } };
const vrecSet = r => { try { store.set(VREC_KEY, JSON.stringify(r)); } catch (e) {} };
let VREC_ALL = [], MYREC_OPEN = false, VOTE_MOUNTS = [];
const VOTE_OFF_KEY = 'aa_vote_off';   // 회원이 끈 투표: 이 브라우저에 기억 (12/4)
const voteOff = () => { try { return MEMBER && localStorage.getItem(VOTE_OFF_KEY) === '1'; } catch (e) { return false; } };
function voteSetOff(off) {
  try { off ? localStorage.setItem(VOTE_OFF_KEY, '1') : localStorage.removeItem(VOTE_OFF_KEY); } catch (e) {}
  if (off) document.querySelectorAll('.vt').forEach(e => e.remove());
  else { const m = VOTE_MOUNTS; VOTE_MOUNTS = []; m.forEach(items => voteMount(items.filter(x => x.el && x.el.isConnected))); }
  myRec();
}
const vsw = (on, txt) => `<button type="button" class="vsw${on ? '' : ' off'}" data-vsw aria-pressed="${on}"><i></i>${txt}</button>`;
function myRec(all) {
  if (!MEMBER) return;
  if (all) VREC_ALL = all;
  const el = document.getElementById('myrec'); if (!el) return;
  const hook = () => { const b = el.querySelector('[data-vsw]'); if (b) b.onclick = () => voteSetOff(!voteOff()); };
  if (voteOff()) { el.innerHTML = `<div class="mroff"><span>🗳️ 투표 꺼짐 · 경기만 보는 중</span>${vsw(false, '꺼짐')}</div>`; hook(); return; }
  const r = vrecGet(), mine = voteMineLocal(), byId = Object.fromEntries(VREC_ALL.map(m => [m.id, m]));
  Object.keys(mine).forEach(id => { const m = byId[id]; if (m && (!r[id] || !r[id].h)) r[id] = Object.assign(r[id] || {p: mine[id], ai: m.pick_1x2 || null, ko: m.kickoff_iso || ''}, {h: m.home, a: m.away, s: m.slug || ''}); });
  Object.entries(r).forEach(([id, v]) => { if (!v.o && byId[id] && byId[id].result) { const o = voteOutcome(byId[id].result); if (o) { v.o = o; v.sc = String(byId[id].result.score || ''); } } });
  vrecSet(r);
  const list = Object.entries(r).map(([id, v]) => Object.assign({id}, v)).sort((a, b) => String(a.ko).localeCompare(String(b.ko)));
  if (!list.length) { el.innerHTML = `<div class="mr0 mr0s"><span>🗳️ 경기 아래 투표 버튼을 눌러 보세요<small>결과가 나오면 내 적중률이 여기 쌓여요 · 분석가와 겨뤄 보세요</small></span>${vsw(true, '켜짐')}</div>`; hook(); return; }
  const done = list.filter(v => v.o), wait = list.length - done.length;
  let live = {}; try { live = (JSON.parse(localStorage.getItem('aa_live') || 'null') || {}).live || {}; } catch (e) {}
  const now = Date.now(), isLive = v => !v.o && v.ko && Date.parse(v.ko) <= now;
  const nLive = list.filter(isLive).length, nPre = list.length - done.length - nLive;
  const stat = `<div class="mr-st"><span>투표 ${list.length}경기</span><span>끝남 ${done.length}</span>${nLive ? `<span class="live">진행 중 ${nLive}</span>` : ''}${nPre ? `<span>예정 ${nPre}</span>` : ''}</div>`;
  const md = k => { const d = new Date(k); return isNaN(d) ? '' : `${d.getMonth() + 1}/${d.getDate()}<br>${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const rows = list.slice().reverse().map((v, i) => {
    const nm = {home: `${v.h || '홈'} 승`, draw: '무승부', away: `${v.a || '원정'} 승`}[v.p] || '';
    const lv = live[v.id], sc = v.o ? v.sc : isLive(v) && lv && lv.h != null ? `지금 ${lv.h}-${lv.a}` : '';
    const st = v.o ? (v.p === v.o ? '<span class="mr-s ok">✓ 맞힘</span>' : '<span class="mr-s no">✗ 빗나감</span>') : isLive(v) ? '<span class="mr-s lv">진행 중</span>' : '<span class="mr-s wt">예정</span>';
    return `<a class="mr-row${i >= 20 ? ' mr-hide' : ''}" href="${matchHref(v.id, v.s)}"><span class="mr-d">${md(v.ko)}</span><span class="mr-m"><b>${esc(v.h || '경기')} vs ${esc(v.a || '')}</b><small>내 선택 ${esc(nm)}${sc ? ' · ' + esc(sc) : ''}</small></span>${st}</a>`;
  }).join('');
  const more = list.length > 20 ? `<button type="button" class="mr-more">더 보기 (${list.length - 20}경기)</button>` : '';
  const ls = `<details class="mr-ls"${MYREC_OPEN ? ' open' : ''}><summary>내 투표 내역 펼치기</summary>${rows}${more}</details>`;
  const wire = () => { hook(); const dt = el.querySelector('details.mr-ls'); if (dt) dt.ontoggle = () => { MYREC_OPEN = dt.open; }; const b = el.querySelector('.mr-more'); if (b) b.onclick = () => { el.querySelectorAll('.mr-hide').forEach(z => z.classList.remove('mr-hide')); b.remove(); }; };
  if (!done.length) { el.innerHTML = `<div class="mr mr-w"><div class="mr-t">🗳️ 내 예측 기록 <small>결과 기다리는 중</small>${vsw(true, '투표 켜짐')}</div>${stat}${ls}</div>`; wire(); return; }
  const hit = done.filter(v => v.p === v.o).length, pct = Math.round(hit / done.length * 100);
  const aiD = done.filter(v => v.ai), aiPct = aiD.length ? Math.round(aiD.filter(v => v.ai === v.o).length / aiD.length * 100) : null;
  let st = 0; for (let i = done.length - 1; i >= 0 && done[i].p === done[i].o; i--) st++;
  const df = aiPct == null ? null : pct - aiPct;
  const last = done.slice(-10).map(v => `<i class="${v.p === v.o ? '' : 'x'}" title="${v.p === v.o ? '맞힘' : '빗나감'}"></i>`).join('');
  el.innerHTML = `<div class="mr"><div class="mr-t">🗳️ 내 예측 기록 ${vsw(true, '투표 켜짐')}</div>
    <div class="mr-big">${pct}%<small>${done.length}경기 중 ${hit}적중</small></div>
    <div class="mr-r">${aiPct != null ? `<div class="mr-vs">분석가 같은 경기 <b>${aiPct}%</b> ${df > 0 ? `<span class="mr-up">내가 앞섬 +${df}%p</span>` : df < 0 ? `<span class="mr-dn">분석가가 앞섬 −${-df}%p</span>` : '<span class="mr-eq">동점</span>'}</div>` : ''}
    ${st >= 2 ? `<div class="mr-vs"><span class="mr-fire">🔥 ${st}연속 적중</span></div>` : ''}
    <div class="mr-dots">최근 ${Math.min(10, done.length)} ${last}</div></div>${stat}${ls}</div>`;
  wire();
}
const VLAB = (x, k) => ({home: `${x.home} 승`, draw: '무승부', away: `${x.away} 승`})[k];
const VCOL = {home: '#e5484d', draw: '#f5c518', away: '#3b82f6'};
function voteOutcome(res) {
  const sc = String((res && res.score) || '').match(/(\d+)\s*[-:]\s*(\d+)/);
  if (!sc) return null; const a = +sc[1], b = +sc[2]; return a > b ? 'home' : a < b ? 'away' : 'draw';
}
function voteBox(x, c, my) {
  const n = (c.home || 0) + (c.draw || 0) + (c.away || 0);
  const started = !!x.res || (x.ko && Date.parse(x.ko) <= Date.now());
  const out = voteOutcome(x.res);
  if (MEMBER && !my && !started) return `<div class="vt" data-vt="${esc(x.id)}"><div class="vt-q">누가 이길까? 한 번 눌러 보세요 <small>${n ? `방문자 ${n}명 참여` : '첫 투표를 해 보세요'}</small></div>
    <div class="vt-b">${['home', 'draw', 'away'].map(k => `<button type="button" data-v="${k}">${esc(VLAB(x, k))}</button>`).join('')}</div></div>`;
  if (!n) return MEMBER ? '' : `<div class="vt vt-op vt-0" data-vt="${esc(x.id)}"><div class="vt-q">🗳️ 방문자 투표 <small>0명 · 아직 투표 없음</small></div></div>`;
  const pc = k => Math.round((c[k] || 0) / n * 100);
  const bars = ['home', 'draw', 'away'].map(k => `<div><span class="${my === k ? 'me' : ''}${out === k ? ' ok' : ''}">${esc(VLAB(x, k))}</span><i><b style="width:${pc(k)}%;background:${VCOL[k]}"></b></i><span>${pc(k)}%</span></div>`).join('');
  const foot = out ? `결과 <b>${esc(VLAB(x, out))}</b> · 방문자 <b>${pc(out)}%</b>가 맞혔어요${my ? (my === out ? ' · 나도 맞힘 🎉' : ' · 나는 아쉽게 빗나감') : ''}`
    : x.ai ? `분석가 4명 최종 예측: <b>${esc(VLAB(x, x.ai))}</b>${my ? (my === x.ai ? ' · 내 선택과 같아요' : ' · 내 선택과 달라요 👀') : ''}` : '';
  return `<div class="vt${MEMBER ? '' : ' vt-op'}" data-vt="${esc(x.id)}"><div class="vt-q">방문자 예측 <small>${n}명 참여${my ? ' · 내 선택 반영됨' : ''}${started && !out ? ' · 투표 마감' : ''}</small></div><div class="vt-r">${bars}</div>${foot ? `<div class="vt-ai">${foot}</div>` : ''}</div>`;
}
async function voteMount(items) {
  items = items.filter(x => x.el && x.ai);   // 분석한 경기만
  if (!items.length) return;
  VOTE_MOUNTS.push(items); if (VOTE_MOUNTS.length > 4) VOTE_MOUNTS.shift();
  if (voteOff()) return;
  let d = {counts: {}, mine: {}};
  try { const r = await fetch('/api/vote?ids=' + items.slice(0, 100).map(x => x.id).join(','), {cache: 'no-store'}); if (r.ok) d = await r.json(); } catch (e) {}   // Cloudflare 함수가 바로 답함 (정적 파일 아님)
  const loc = voteMineLocal();
  const put = x => {
    const my = (d.mine || {})[x.id] || loc[x.id];
    const html = voteBox(x, (d.counts || {})[x.id] || {}, my);
    const old = x.el.nextElementSibling && x.el.nextElementSibling.classList.contains('vt') ? x.el.nextElementSibling : null;
    if (old) old.remove();
    if (!html) return;
    x.el.insertAdjacentHTML('afterend', html);
    const box = x.el.nextElementSibling;
    box.querySelectorAll('[data-v]').forEach(b => b.onclick = e => {
      e.preventDefault(); e.stopPropagation();
      const k = b.dataset.v, row = box.querySelector('.vt-b');
      row.outerHTML = `<div class="vt-cf vt-cf-${k}"><p><b>${esc(VLAB(x, k))}</b>으로 투표할까요?</p><small>한 번 투표하면 바꿀 수 없어요</small><div><button type="button" class="go">투표하기</button><button type="button" class="no">다시 고르기</button></div></div>`;
      box.querySelector('.vt-cf .no').onclick = ev => { ev.preventDefault(); ev.stopPropagation(); put(x); };
      box.querySelector('.vt-cf .go').onclick = ev => { ev.preventDefault(); ev.stopPropagation(); send(b); };
    });
    const send = async b => {
      box.querySelectorAll('button').forEach(z => z.disabled = true);
      try {
        const r = await fetch('/api/vote', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({mid: x.id, pick: b.dataset.v})});
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || '투표하지 못했어요');
        Object.assign(d.counts, j.counts || {}); Object.assign(d.mine, j.mine || {});
        const l = voteMineLocal(); l[x.id] = (j.mine || {})[x.id] || b.dataset.v; store.set(VOTE_KEY, JSON.stringify(l));
        const rr = vrecGet(); if (!rr[x.id]) { rr[x.id] = {p: l[x.id], ai: x.ai || null, ko: x.ko || ''}; vrecSet(rr); } myRec();
        put(x);
      } catch (err) { toast(err.message); put(x); }
    };
  };
  items.forEach(put);
}

async function renderMatch(id) {
  const r = await api('/api/matches/' + encodeURIComponent(id));
  await loadNews();
  ODDS_H = await api('/api/odds').catch(() => null);
  const m = r.match, d = r.decision, one = d.one_x_two, ou = d.over_under, s = r.summary;
  if (MEMBER && s.slug) {   // 회원 주소: #m- 로 들어와도 주소창은 진짜 경기 주소로
    const want = '/match/' + encodeURIComponent(s.slug);
    if (!SRC_PATH.test(location.pathname) && location.pathname !== want && decodeURIComponent(location.pathname) !== '/match/' + s.slug) history.replaceState(null, '', want);
    document.title = `${m.home} vs ${m.away} 분석 · RAISE 레이즈풀타임`;
    const c = document.querySelector('link[rel=canonical]'); if (c) c.href = location.origin + want;
  }
  const N = names(m.home, m.away, d.line);
  const color = (mid, i) => (r.members[mid] && r.members[mid].color) || PAL[i % PAL.length];
  const first = Object.fromEntries(r.initial.map(o => [o.member_id, o]));
  const md = m.data || {};
  const mock = /모의/.test(r.engine);
  const odds = m.odds || {};
  const hasMarket = one.market_probs && one.market_probs.home != null;

  const rows = [
    {who: '기본 계산', sub: '득점 통계로 계산', p: r.base.probs, over: r.base.over_prob, c: 'var(--mute)'},
    ...(!MEMBER && r.base_new ? [{who: '새 기본 계산', sub: '시즌 성적까지 섞음', p: r.base_new.probs, over: r.base_new.over_prob, c: '#0f7a3d'}] : []),
    ...r.final.map((o, i) => ({who: o.member_name, sub: `${N[o.pick_1x2]} · ${CONF[o.confidence]}`, p: o.probs, pick: o.pick_1x2, over: o.over_prob, c: color(o.member_id, i)})),
    {sep: true},
    {who: '회사 종합', sub: one.pick ? `${N[one.pick]} · ${voteText(one.tally)}` : '판단 보류', p: one.probs, pick: one.pick, over: ou.probs.over, c: 'var(--ink)', cls: 'co'},
  ];
  if (hasMarket) rows.push({who: '시장', sub: MEMBER ? '시장 예상' : '배당에 담긴 가능성', p: one.market_probs, over: ou.market_probs && ou.market_probs.over, c: 'var(--mute)', cls: 'mk'});

  if (hasMarket && !MEMBER) rows.push({who: '보정 확률', sub: '시장 70% + 회사 30%', p: mixProbs(one.probs, one.market_probs), pick: one.pick, c: '#0f7a3d', cls: 'mk'});
  const seg = (p, k, pk) => `<i class="${k[0]}${pk === k ? ' pk' : ''}" style="flex:0 0 calc(${p[k] * 100}% - 2px)" title="${esc(N[k])} ${pct(p[k], 1)}">${p[k] >= .09 ? pct(p[k]) : ''}</i>`;
  const ladder = rows.map(x => x.sep ? '<div class="sep"></div>' :
    `<div class="who ${x.cls || ''}"><span class="dot" style="--c:${x.c}"></span><span>${esc(x.who)}<small>${esc(x.sub)}</small></span></div>
     <div class="${x.cls || ''}"><div class="bar">${seg(x.p, 'home', x.pick)}${seg(x.p, 'draw', x.pick)}${seg(x.p, 'away', x.pick)}</div></div>`).join('');
  const ouRows = rows.filter(x => !x.sep && x.over != null).map(x =>
    `<div class="who"><span class="dot" style="--c:${x.c}"></span><span>${esc(x.who)}</span></div>
     <div class="track"><b class="${x.cls === 'mk' ? 'mk' : ''}" style="left:${x.over * 100}%;--c:${x.c}"></b><em style="${x.over > .5 ? 'right:' + (102 - x.over * 100) + '%' : 'left:' + (x.over * 100 + 3) + '%'}">${pct(x.over)}</em></div>`).join('');

  /* 이득 계산 표: 우리가 본 가능성 vs 본전 가능성(1 ÷ 배당) */
  const choices = [
    ...['home', 'draw', 'away'].map(k => ({k, label: N[k], p: one.probs[k], e: one.edges[k], pick: one.pick === k})),
    ...['over', 'under'].map(k => ({k, label: N[k], p: ou.probs[k], e: ou.edges[k], pick: ou.pick === k})),
  ].map(c => ({...c, o: odds[c.k], be: odds[c.k] ? 1 / odds[c.k] : null}));
  const good = choices.filter(c => isGood(c.e, c.o));
  const vRow = c => `<tr class="${c.pick ? 'pk' : ''}"><td data-l="선택">${esc(c.label)}${c.pick ? ' <span class="small mute" style="white-space:nowrap">예측</span>' : ''}</td>
    <td data-l="우리가 본 가능성" class="r num">${pct(c.p)}</td><td data-l="본전 가능성" class="r num">${pct(c.be)}</td>
    <td data-l="배당" class="r num">${esc(c.o ?? '-')}</td><td data-l="5,000원당 평균 손익" class="r"><span class="ev ${isGood(c.e, c.o) ? 'plus' : ''}">${won(c.e)}</span></td></tr>`;
  const pickName = one.pick ? N[one.pick] : null;
  let lead;
  if (pickName && good.length && !good.some(c => c.k === one.pick)) lead = `가장 일어날 것 같은 결과는 ${pickName}이지만, 배당이 후하게 나온 쪽은 ${good.map(c => c.label).join(', ')}입니다.`;
  else if (pickName && good.some(c => c.k === one.pick)) lead = `${pickName}은 가장 일어날 것 같고, 배당도 후하게 나와 있습니다.`;
  else if (!pickName) lead = '분석가 의견이 갈려 승패는 판단을 보류합니다.' + (good.length ? ` 배당이 후한 쪽: ${good.map(c => c.label).join(', ')}.` : '');
  else lead = '이번 경기는 배당이 후하게 나온 선택이 없습니다.';
  const why = good.map(c => `<li><b>${esc(c.label)}</b>: 우리는 ${pct(c.p)}로 보는데, 이 배당은 ${pct(c.be)}만 돼도 본전입니다. 5,000원을 걸면 평균 <b>${won(c.e)}</b>.</li>`).join('');
  /* 회원 화면용: 돈·배당 숫자 없이 우리 예상 vs 시장 예상 */
  const mq = {...mkt(odds, ['home', 'draw', 'away']), ...mkt(odds, ['over', 'under'])};
  const mRow = c => { const q = mq[c.k], g = isGood(c.e, c.o), df = q != null && c.p != null ? Math.round((c.p - q) * 100) : null;
    return `<tr class="${c.pick ? 'pk' : ''}"><td data-l="선택">${esc(c.label)}${c.pick ? ' <span class="small mute" style="white-space:nowrap">예측</span>' : ''}${g ? ' <span class="tag value">숨은 기회</span>' : ''}</td>
    <td data-l="우리 예상" class="r num">${pct(c.p)}</td><td data-l="시장 예상" class="r num">${pct(q)}</td><td data-l="차이" class="r num">${df == null ? '-' : (df > 0 ? '+' : df < 0 ? '−' : '±') + Math.abs(df) + '%p'}</td></tr>`; };
  const gl = good.map(c => c.label).join(', ');
  const mLead = pickName && good.length && !good.some(c => c.k === one.pick) ? `가장 일어날 것 같은 결과는 ${pickName}이지만, 시장이 낮게 본 쪽은 ${gl}입니다.`
    : pickName && good.some(c => c.k === one.pick) ? `${pickName}은 가장 일어날 것 같고, 시장보다 우리가 더 높게 봤습니다.`
    : !pickName ? '분석가 의견이 갈려 승패는 판단을 보류합니다.' + (good.length ? ` 시장이 낮게 본 쪽: ${gl}.` : '')
    : '이번 경기는 시장과 우리 예상이 크게 다르지 않습니다.';

  const res = s.result ? `<span class="result">${esc(s.result.score)}</span>` : '<span class="vs">VS</span>';
  const lu = md.lineup || {};
  const list = a => (a && a.length) ? `<ul>${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="mute small">자료 없음</p>';
  /* 결장자 칸: 비어 있을 때 '자료가 없는 리그'인지 '보고된 결장자가 없음'인지 구분해서 보여 준다 */
  const LU_EMPTY = {unsupported: '이 리그는 결장자 자료가 제공되지 않아요 (결장자가 없다는 뜻은 아님)', none: '보고된 결장자 없음', skipped: '목록 수집 단계라 아직 받지 않음'};
  const luList = a => (a && a.length) ? list(a) : `<p class="mute small">${LU_EMPTY[lu.status] || '자료 없음'}</p>`;
  const KEYS = {home_days_rest: `${m.home} 휴식일`, away_days_rest: `${m.away} 휴식일`, home_prev: `${m.home} 직전 경기`, away_prev: `${m.away} 직전 경기`, home_next: `${m.home} 다음 경기`, away_next: `${m.away} 다음 경기`};
  const kv = o => (o && typeof o === 'object' && !Array.isArray(o)) ? `<ul>${Object.entries(o).filter(([k]) => k !== '설명').sort(([a], [b]) => (a.startsWith('home') ? 0 : 1) - (b.startsWith('home') ? 0 : 1)).map(([k, v]) => `<li>${esc(KEYS[k] || k)}: ${esc(typeof v === 'object' ? JSON.stringify(v) : v)}${/days_rest/.test(k) ? '일' : ''}</li>`).join('')}</ul>` : Array.isArray(o) ? list(o) : `<p>${esc(o ?? '자료 없음')}</p>`;

  view.innerHTML = `
  <section class="board band"><div class="wrap">
    <p class="meta">${esc(m.league)} · ${esc(m.kickoff)}</p>
    <div class="fixture"><span class="team home">${esc(m.home)}</span>${res}<span class="team">${esc(m.away)}</span></div>
    <div class="verdicts">
      <div class="verdict"><div class="vh"><span>누가 이기나</span><span class="small">${esc(voteText(one.tally))}</span></div><b class="vb">${pickName ? esc(pickName) : '판단 보류'}</b></div>
      <div class="verdict"><div class="vh"><span>골 수</span><span class="small">${esc(voteText(ou.tally))}</span></div><b class="vb">${ou.pick ? esc(N[ou.pick]) : '판단 보류'}</b></div>
    </div>
    ${pickHist(s)}
    <div id="ytShort"></div>
  </div></section>
  <section class="band"><div class="wrap">
    ${mock ? '<p class="notice">모의 실행 결과입니다. 실제 AI 분석이 아니라 화면 확인용입니다.</p>' : ''}
    <div class="sheet">
      <div>
        <h2>${hasMarket ? `우리는 시장보다 ${esc(N.home)} 가능성을 ${one.probs.home < one.market_probs.home ? '낮게' : '높게'} 봅니다` : '분석가별 가능성'}</h2>
        <div class="legend"><span style="--c:var(--home)">${esc(N.home)}</span><span style="--c:var(--draw)">무승부</span><span style="--c:var(--away)">${esc(N.away)}</span><span style="--c:var(--card)">노란 테두리 = 고른 결과</span></div>
        <div class="ladder">${ladder}</div>
        <h3 style="margin-top:28px">${Math.ceil(Number(d.line))}골 이상 나올 가능성 (오버)</h3>
        <div class="ou">${ouRows}<span></span><div class="axis"><span>골 적게</span><span>50%</span><span>골 많이</span></div></div>
        ${!MEMBER && STATIC ? lineBox(m, d, s) : ''}
      </div>
      <div>
${MEMBER ? `        <div class="panel"><h2>숨은 기회</h2><p class="lead">${esc(mLead)}</p>
          <div class="scroll"><table class="stack vt"><thead><tr><th>선택</th><th class="r">우리 예상</th><th class="r">시장 예상</th><th class="r">차이</th></tr></thead><tbody>
          ${choices.map(mRow).join('')}
          </tbody></table></div>
          <details><summary>이 표 읽는 법</summary><div class="small">
            <p><b>시장 예상</b>은 여러 해외 업체가 매긴 숫자를 가능성으로 바꾼 값입니다. 세 결과(또는 언더·오버)의 합이 100%가 되게 맞췄습니다.</p>
            <p><b>우리 예상</b>이 시장 예상보다 충분히 높으면 <b>숨은 기회</b>로 표시합니다. 시장이 놓친 부분을 우리가 봤을 수 있다는 뜻입니다.</p>
            <p><b>숨은 기회가 이번 경기에서 맞는다는 뜻은 아닙니다.</b> 가능성 31%라면 10번 중 7번은 빗나갑니다.</p>
          </div></details></div>` : `        <div class="panel"><h2>배당 이득 계산</h2><p class="lead">${esc(lead)}</p>
          <div class="scroll"><table class="stack vt"><thead><tr><th>선택</th><th class="r">우리 예상</th><th class="r">본전</th><th class="r">배당</th><th class="r">5,000원당</th></tr></thead><tbody>
          ${choices.map(vRow).join('')}
          </tbody></table></div>
          ${why ? `<ul class="small why">${why}</ul>` : ''}
          <details><summary>이 표 읽는 법</summary><div class="small">
            <p><b>우리 예상</b>은 우리가 본 가능성, <b>본전</b>은 본전 가능성, <b>5,000원당</b>은 5,000원당 평균 손익입니다.</p>
            <p><b>본전 가능성</b> = 1 ÷ 배당. 배당 2.00이면 50%입니다. 그 결과가 이보다 자주 일어나야 길게 봤을 때 손해가 아닙니다.</p>
            <p><b>우리가 본 가능성</b>이 본전 가능성보다 높으면 배당이 후하게 나온 것이고, 낮으면 비싸게 나온 것입니다.</p>
            <p><b>5,000원당 평균 손익</b>은 같은 판단을 아주 여러 번 했을 때 5,000원마다 평균으로 남거나 잃는 돈입니다. <span class="ev plus">+250원</span> 이상일 때만 노란 <b>이득 신호</b>를 켭니다. 우리 계산에도 오차가 있어서, 작은 차이는 믿지 않습니다.</p>
            <p><b>이득 신호가 이번 경기에서 맞는다는 뜻은 아닙니다.</b> 가능성 31%라면 10번 중 7번은 빗나갑니다. 또 배당이 바뀌면 이득도 바뀝니다.</p>
          </div></details></div>`}
        ${MEMBER ? RISK_MATCH : ''}
        <div class="panel small">${MEMBER ? '' : `<b>분석 방식</b><br><span class="mute">${esc(r.engine)}</span><br>`}<b>분석 시각</b> <span class="mute">${esc(r.analyzed_at || '-')}</span><br><b>투표 비중</b> <span class="mute">${r.final.map(o => esc(o.member_name) + ' ' + (d.weights[o.member_id] != null ? d.weights[o.member_id].toFixed(2) : '투표 안 함')).join(', ')}</span></div>
      </div>
    </div>

    <div class="sec"><h2>분석가 최종 의견</h2><div class="crew">
      ${r.final.map((o, i) => `<article class="analyst" style="--c:${color(o.member_id, i)}">
        <div class="ahead"><span class="avatar">${esc(o.member_name.slice(0, 1))}</span><div><h3>${esc(o.member_name)}</h3><small>${esc((r.members[o.member_id] || {}).title || '')}</small></div></div>
        <div class="tags" style="justify-content:flex-start"><span class="tag pick">${esc(N[o.pick_1x2])}</span><span class="tag">${esc(N[o.pick_ou + 'S'])}</span><span class="tag">${esc(CONF[o.confidence])}</span>${first[o.member_id] && first[o.member_id].pick_1x2 !== o.pick_1x2 ? `<span class="tag value">토론 후 ${esc(N[first[o.member_id].pick_1x2])} → ${esc(N[o.pick_1x2])}</span>` : ''}</div>
        <p class="quote">${esc(o.summary)}</p>
        <ul>${o.key_reasons.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
        ${o.risks.length ? `<p class="small mute" style="margin:0">틀릴 수 있는 이유: ${o.risks.map(esc).join(' / ')}</p>` : ''}
        ${o.rebuttal || o.changed ? `<details><summary>토론에서 한 말</summary><div class="debate">
          ${o.rebuttal ? `<p><b>반박</b> ${esc(o.rebuttal)}</p>` : ''}${o.concession ? `<p><b>인정</b> ${esc(o.concession)}</p>` : ''}${o.changed ? `<p><b>바꾼 점</b> ${esc(o.changed)}</p>` : ''}</div></details>` : ''}
        ${first[o.member_id] ? `<details><summary>첫 분석 보기</summary><p class="small">${esc(first[o.member_id].summary)}</p><ul class="small">${first[o.member_id].key_reasons.map(x => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}
      </article>`).join('')}
    </div></div>

    ${oddsTable(r)}
    <div class="sec"><h2>토론 전후 변화${s.result ? ` <span class="small mute">결과 ${esc(s.result.score)} · ○ 적중 ✕ 미적중</span>` : ''}</h2><div class="scroll"><table class="stack">
      <thead><tr><th>분석가</th><th>처음 고른 결과</th><th>최종</th><th>골 수 (처음→최종)</th><th class="r">처음 가능성 (승/무/패)</th><th class="r">최종 가능성 (승/무/패)</th><th class="r">오버 가능성</th></tr></thead><tbody>
      ${r.final.map(o => { const f = first[o.member_id] || o; return `<tr><td data-l="분석가"><b>${esc(o.member_name)}</b></td><td data-l="처음 고른 결과">${esc(N[f.pick_1x2])} ${OX(f.hit_1x2)}</td><td data-l="최종"><b>${esc(N[o.pick_1x2])}</b> ${OX(o.hit_1x2)}</td><td data-l="골 수">${esc(N[f.pick_ou + 'S'])} ${OX(f.hit_ou)} → ${esc(N[o.pick_ou + 'S'])} ${OX(o.hit_ou)}</td><td data-l="처음 가능성" class="r num">${pct(f.probs.home)}/${pct(f.probs.draw)}/${pct(f.probs.away)}</td><td data-l="최종 가능성" class="r num">${pct(o.probs.home)}/${pct(o.probs.draw)}/${pct(o.probs.away)}</td><td data-l="오버 가능성" class="r num">${pct(f.over_prob)}→${pct(o.over_prob)}</td></tr>`; }).join('')}
      </tbody></table></div></div>

    ${(NEWS_BY[m.id] || []).length ? `<div class="sec"><h2>관련 뉴스 <span class="small mute">분석가에게도 전달됨 · 3시간마다 갱신</span></h2>${NEWS_BY[m.id].map(x => newsItem(x)).join('')}</div>` : ''}
    <div class="sec"><h2>분석에 쓴 자료</h2><div class="facts">
      <div><h3>${esc(m.home)} 결장·불투명</h3>${luList([...(lu.home_absent || []), ...(lu.home_doubtful || []).map(x => '불투명: ' + x)])}</div>
      <div><h3>${esc(m.away)} 결장·불투명</h3>${luList([...(lu.away_absent || []), ...(lu.away_doubtful || []).map(x => '불투명: ' + x)])}</div>
      <div><h3>일정</h3>${kv(md.schedule)}</div>
      <div><h3>순위·동기</h3><p>${esc(md.table || '자료 없음')}</p>${md.motivation ? `<p>${esc(md.motivation)}</p>` : ''}</div>
    </div>
    <details><summary>기본 계산 (득점 통계)</summary><pre>${esc(r.base.detail)}</pre></details>
    ${md.sources ? `<details><summary>자료 출처</summary>${list(md.sources)}</details>` : ''}
    ${md.notes ? `<details open><summary>주의</summary>${list(md.notes)}</details>` : ''}
    </div>
    ${!READONLY && store.get('aa_admin') && !s.result ? `<div class="sec panel"><h3>경기 결과 입력</h3><div class="inline" style="margin-top:8px"><input id="score" placeholder="2-1" inputmode="numeric" aria-label="점수"><button class="btn" id="settle">채점</button><span id="settle-msg" class="small mute"></span></div></div>` : ''}
  </div></section>`;
  voteMount([{id: s.id || id, home: m.home, away: m.away, ko: s.kickoff_iso, res: s.result, ai: s.pick_1x2, page: true, el: view.querySelector('.board .verdicts')}]);   // 방문자 투표 (12/4)
  const b = document.getElementById('settle');
  if (b) b.onclick = async () => {
    const msg = document.getElementById('settle-msg');
    try { await adminPost('/api/admin/settle/' + encodeURIComponent(id), {score: document.getElementById('score').value.trim()}); route(); }
    catch (e) { msg.textContent = e.message; }
  };
  if (STATIC) mountShort(m);
}

/* 경기 상세 위쪽 예측 칸: 한 줄에 안 들어가면 글자를 조금씩 줄여 한 줄로 맞춘다 */
function fitVerdicts() {
  document.querySelectorAll('.verdict .vb').forEach(b => {
    b.style.fontSize = '';
    let fs = parseFloat(getComputedStyle(b).fontSize);
    while (b.scrollWidth > b.clientWidth + 1 && fs > 14) { fs -= 1; b.style.fontSize = fs + 'px'; }
  });
}
window.addEventListener('resize', () => fitVerdicts());

/* ---------- 분석팀 ---------- */
function personaPoints(md) {
  const sec = (md.split('## 세계관')[1] || '').split('\n## ')[0];
  return sec.split('\n').filter(l => l.trim().startsWith('- ')).map(l => l.trim().slice(2)).slice(0, 3);
}
async function renderTeam() {
  const c = await api('/api/company');
  view.innerHTML = `<section class="band"><div class="wrap">
    <h1>분석팀</h1><p class="lead mute">분야를 나누지 않고 생각하는 방식을 나눴습니다. 모두가 전술, 데이터, 부상, 동기, 시장을 보지만 무게를 두는 곳이 다릅니다.</p>
    <div class="rules sec">
      <div class="stat"><span class="num">과반</span><span>같은 결과를 고른 사람이 절반을 넘으면 예측, 갈리면 판단 보류</span></div>
      ${MEMBER ? '<div class="stat"><span class="num">숨은 기회</span><span>우리가 본 가능성이 시장 예상보다 충분히 높으면 표시</span></div>'
        : `<div class="stat"><span class="num">+${Math.round(c.policy.value_threshold * UNIT).toLocaleString('ko-KR')}원</span><span>5,000원당 평균 손익이 이 이상(단 +2,000원 이하, 배당 3.5 이하)이면 이득 신호</span></div>`}
      <div class="stat"><span class="num">${esc(c.policy.min_samples_for_weight)}경기</span><span>채점이 쌓이면 잘 맞힌 사람의 투표 비중을 올림</span></div>
    </div>
    ${c.departments.map(d => `<div class="dept sec"><h2>${esc(d.name)} <span class="tag ${d.active ? 'pick' : 'wait'}">${d.active ? '운영 중' : '준비 중'}</span></h2>
      ${d.members.length ? `<div class="crew" style="margin-top:12px">${d.members.map((p, i) => `<article class="analyst member" style="--c:${esc(p.color || PAL[i % PAL.length])}">
        <div class="ahead"><span class="avatar">${esc(p.name.slice(0, 1))}</span><div><h3>${esc(p.name)}</h3><small>${esc(p.title)} · ${p.votes ? '투표 참여' : '투표 안 함'}</small></div></div>
        <ul class="persona">${personaPoints(p.persona).filter(x => !(MEMBER && /배당|정배|배팅|베팅|본전/.test(x))).map(x => `<li>${esc(x)}</li>`).join('')}</ul></article>`).join('')}</div>`
        : '<p class="mute">아직 배치된 분석가가 없습니다.</p>'}</div>`).join('')}
  </div></section>`;
}

/* 전날 대비 등락 배지 (12/1): now·was 는 0~1 비율. 오르면 빨간 ▲, 내리면 파란 ▼, 그대로 회색 ― */
function dBadge(now, was, unit = '') {
  if (now == null || was == null || isNaN(now) || isNaN(was)) return '';
  const d = Math.round((now - was) * 1000) / 10, cls = d > 0 ? 'up' : d < 0 ? 'dn' : 'eq';
  return `<wbr><span class="kdelta ${cls}">${d > 0 ? '▲' : d < 0 ? '▼' : '―'} ${Math.abs(d).toFixed(1)}${unit}</span>`;
}
const rankMove = (now, was) => (!was || was === now) ? '' : `<span class="rkmv ${was > now ? 'up' : 'dn'}">${was > now ? '▲' : '▼'}${Math.abs(was - now)}</span>`;
/* ---------- 인사평가 ---------- */
/* 토론 전(1차) 적중률 순위: 누가 처음부터 잘 맞히는지 */
/* 12/11 인사평가 카드 누르면: 날짜별 누적 적중률 그래프(1차) + 최근 날짜 기록 */
/* 12/11 날짜별 순위: 그날까지 누적 1차 성적으로 firstRank 와 같은 규칙(승무패 → 언오버, 같으면 공동) */
function frRanks(all) {
  const ids = Object.keys(all || {}), days = [...new Set(ids.flatMap(id => all[id].map(r => r[0])))].sort(), acc = {}, out = {};
  ids.forEach(id => { acc[id] = [0, 0, 0]; out[id] = {}; });
  for (const day of days) {
    ids.forEach(id => { const r = all[id].find(x => x[0] === day); if (r) { acc[id][0] += r[1]; acc[id][1] += r[2]; acc[id][2] += r[3]; } });
    const key = id => Math.round(acc[id][1] / acc[id][0] * 1000) * 10000 + Math.round(acc[id][2] / acc[id][0] * 1000);
    const live = ids.filter(id => acc[id][0]).sort((a, b) => key(b) - key(a));
    live.forEach(id => { out[id][day] = live.findIndex(x => key(x) === key(id)) + 1; });
  }
  return out;
}
function frHist(days, color, rk = {}) {
  if (!days || !days.length) return '<p class="small mute">아직 채점된 경기가 없어요.</p>';
  let n = 0, h1 = 0, h2 = 0;
  const cum = days.map(([day, c, a, b]) => { n += c; h1 += a; h2 += b; return {day, c, a, b, n, p1: h1 / n, p2: h2 / n}; });
  const pts = cum.filter(x => x.n >= 10);   /* 10경기 전에는 들쭉날쭉해서 그래프에서 뺌 */
  const W = 320, H = 130, L = 30, R = 8, T = 8, B = 20;
  const lo = Math.max(0, Math.floor(Math.min(...pts.map(x => Math.min(x.p1, x.p2))) * 10) / 10 - .05), hi = Math.min(1, Math.ceil(Math.max(...pts.map(x => Math.max(x.p1, x.p2))) * 10) / 10 + .05);
  const X = i => L + (pts.length < 2 ? (W - L - R) / 2 : i * (W - L - R) / (pts.length - 1)), Y = v => T + (hi - v) / (hi - lo || 1) * (H - T - B);
  const path = k => pts.map((x, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(x[k]).toFixed(1)}`).join('');
  const grid = [lo, (lo + hi) / 2, hi].map(v => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="#e5e7eb"/><text x="${L - 4}" y="${Y(v) + 4}" text-anchor="end" font-size="10" fill="#888">${Math.round(v * 100)}%</text>`).join('');
  const md = s => s.slice(5).replace('-', '/');
  const svg = pts.length ? `<svg class="fr-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="날짜별 누적 적중률">${grid}
    <path d="${path('p1')}" fill="none" stroke="${esc(color)}" stroke-width="2.5"/><path d="${path('p2')}" fill="none" stroke="${esc(color)}" stroke-width="2" stroke-dasharray="5 4" opacity=".7"/>
    <text x="${L}" y="${H - 4}" font-size="10" fill="#888">${md(pts[0].day)}</text><text x="${W - R}" y="${H - 4}" font-size="10" fill="#888" text-anchor="end">${md(pts[pts.length - 1].day)}</text></svg>
    <div class="fr-leg small mute"><span><i style="background:${esc(color)}"></i>승무패</span><span><svg width="18" height="6" style="vertical-align:middle;margin-right:4px"><line x1="0" y1="3" x2="18" y2="3" stroke="${esc(color)}" stroke-width="2" stroke-dasharray="4 3"/></svg>언더/오버</span> · 누적 (10경기부터)</div>` : '';
  const rows = cum.slice(-7).reverse().map((x, k, arr) => { const prev = cum[cum.indexOf(x) - 1];
    return `<tr><td>${md(x.day)}</td><td class="r num">${x.c}</td><td class="r num">${x.a}/${x.c}</td><td class="r num">${x.b}/${x.c}</td><td class="r num nw">${pct(x.p1, 1)}${prev ? dBadge(x.p1, prev.p1).replace('<wbr>', '') : ''}</td><td class="r num nw">${rk[x.day] ? rk[x.day] + '위' + (prev && rk[prev.day] ? rankMove(rk[x.day], rk[prev.day]) : '') : '-'}</td></tr>`; }).join('');
  /* 순위 흐름: 순위가 바뀐 날만 이어서 (예: 3위 → 1위 → 2위) */
  const flow = []; cum.forEach(x => { const r = rk[x.day]; if (r && (!flow.length || flow[flow.length - 1].r !== r)) flow.push({r, day: x.day}); });
  const flowH = flow.length ? `<div class="fr-flow small"><b>순위 흐름</b> ${flow.slice(-8).map(f => `<span class="num">${f.r}위<small class="mute"> ${md(f.day)}</small></span>`).join('<span class="mute">→</span>')}</div>` : '';
  return `${svg}${flowH}<table class="fr-tbl"><thead><tr><th>날짜</th><th class="r">경기</th><th class="r">승무패</th><th class="r">언오버</th><th class="r">누적 승무패</th><th class="r">순위</th></tr></thead><tbody>${rows}</tbody></table>`;
}
if (!window.__frClick) { window.__frClick = 1;
  document.addEventListener('click', e => { const c = e.target.closest('.fr-card'); if (!c) return; c.classList.toggle('open'); c.setAttribute('aria-expanded', c.classList.contains('open')); }); }
function firstRank(d, ini, pin = {}) {
  const rows = d.members.map(x => ({x, i: ini[x.member_id]})).filter(o => o.i && o.i.n);
  if (!rows.length) return '';
  rows.sort((a, b) => (b.i.acc_1x2 - a.i.acc_1x2) || (b.i.acc_ou - a.i.acc_ou));
  const RKS = frRanks(d.members_daily);
  const hit = (a, n) => Math.round(a * n);
  const pp = v => { const t = Math.round(v * 100); return (t > 0 ? '+' : t < 0 ? '−' : '±') + Math.abs(t) + '%p'; };
  const few = Math.min(...rows.map(o => o.i.n)) < 50;
  const key = o => Math.round(o.i.acc_1x2 * 1000) + ':' + Math.round(o.i.acc_ou * 1000);
  const rank = rows.map((o, k) => rows.findIndex(p => key(p) === key(o)) + 1);   /* 같은 성적은 공동 순위 */
  const tie = r => rank.filter(v => v === r).length > 1;
  /* 어제 순위: 오늘 경기를 뺀 1차 성적으로 같은 규칙 */
  const prow = rows.filter(o => pin[o.x.member_id]).map(o => ({id: o.x.member_id, i: pin[o.x.member_id]}))
    .sort((a, b) => (b.i.acc_1x2 - a.i.acc_1x2) || (b.i.acc_ou - a.i.acc_ou));
  const pkey = o => Math.round(o.i.acc_1x2 * 1000) + ':' + Math.round(o.i.acc_ou * 1000);
  const prank = id => { const o = prow.find(p => p.id === id); return o ? prow.findIndex(p => pkey(p) === pkey(o)) + 1 : 0; };
  return `<h3 style="margin-top:18px">처음부터 누가 잘 맞히나 <span class="small mute">토론 전 1차 예측 기준</span></h3>
    <p class="small mute" style="margin:-4px 0 8px">카드를 누르면 날짜별로 어떻게 변해 왔는지 보여요.</p>
    <div class="fr-grid">${rows.map((o, k) => `<div class="fr-card" role="button" tabindex="0" aria-expanded="false" style="--mc:${esc(o.x.color || '#333')}">
      <div class="fr-head"><span class="fr-rank num">${tie(rank[k]) ? '공동 ' : ''}${rank[k]}위${rankMove(rank[k], prank(o.x.member_id))}</span><span class="who-badge sm">${esc(o.x.name)}</span></div>
      <div class="fr-nums">
        <div><span class="small mute">승무패</span><b class="num nw">${pct(o.i.acc_1x2, 0)}${dBadge(o.i.acc_1x2, (pin[o.x.member_id] || {}).acc_1x2)}</b><span class="small mute num">${hit(o.i.acc_1x2, o.i.n)} / ${esc(o.i.n)}</span></div>
        <div><span class="small mute">언더/오버</span><b class="num nw">${pct(o.i.acc_ou, 0)}${dBadge(o.i.acc_ou, (pin[o.x.member_id] || {}).acc_ou)}</b><span class="small mute num">${hit(o.i.acc_ou, o.i.n)} / ${esc(o.i.n)}</span></div>
      </div>
      <div class="small mute">토론 후 변화 · 승무패 <b class="num">${pp(o.x.acc_1x2 - o.i.acc_1x2)}</b> · 언오버 <b class="num">${pp(o.x.acc_ou - o.i.acc_ou)}</b> <span class="fr-more">▾</span></div>
      <div class="fr-hist">${frHist((d.members_daily || {})[o.x.member_id], o.x.color || '#333', RKS[o.x.member_id])}</div>
    </div>`).join('')}</div>
    ${few ? '<p class="small mute" style="margin:6px 0 0">표본 적음: 아직 경기 수가 적어 1~2경기로 순위가 바뀝니다. 50경기 이상 쌓이면 실력 차이로 볼 수 있습니다.</p>' : ''}`;
}
async function renderRecord() {
  const r = await api('/api/record');
  const cstat = (c, label) => `<div class="rules" style="margin-top:12px">
        <div class="stat"><span class="num">${esc(c.settled)}</span><span>${label} 채점한 경기</span></div>
        <div class="stat"><span class="num">${pct(c.acc_1x2, 1)}</span><span>팀 결론 승무패 적중률 (예측 ${esc(c.picks_1x2)}, 판단 보류 ${esc(c.passes_1x2)})</span></div>
        <div class="stat"><span class="num">${pct(c.acc_ou, 1)}</span><span>팀 결론 언더/오버 적중률</span></div>
        <div class="stat"><span class="num">${won(c.roi_1x2)}</span><span>승무패 예측에 5,000원씩 걸었다면 경기당 평균 손익</span></div>
      </div>`;
  view.innerHTML = `<section class="band"><div class="wrap"><h1>인사평가</h1>
    <p class="lead mute">경기가 끝나면 모든 예측을 자동으로 채점합니다. <b>1차</b>는 혼자 처음 낸 분석, <b>최종</b>은 토론 뒤 고친 분석입니다. ${esc(r.min_samples)}경기 이상 채점된 분석가는 성적에 따라 투표 비중이 바뀝니다 (호구형은 투표 안 함). 모의 실행은 빠집니다.</p>
    ${r.departments.map(d => {
      const ini = Object.fromEntries((d.members_initial || []).map(x => [x.member_id, x]));
      const pin = Object.fromEntries((d.members_initial_prev || []).map(x => [x.member_id, x]));
      const pfin = Object.fromEntries((d.members_prev || []).map(x => [x.member_id, x]));
      const cell = (x, k) => x ? pct(x[k], 0) : '-';
      return `<div class="sec"><h2>${esc(d.department)}</h2>
      <h3 style="margin-top:14px">전체 경기</h3>${cstat(d.company, '전체')}
      ${firstRank(d, ini, pin)}
      <h3 style="margin-top:18px">분석가별 적중률</h3>
      ${d.members.length ? `<div class="scroll"><table class="stack rec"><thead><tr><th>분석가</th><th class="r">채점 경기</th><th class="r">승무패<br>1차 → 최종</th><th class="r">언더/오버<br>1차 → 최종</th><th class="r">가능성 오차</th><th class="r">5,000원당 손익</th><th class="r">투표 비중</th></tr></thead><tbody>
        ${d.members.map(x => { const i = ini[x.member_id]; return `<tr style="--mc:${esc(x.color || '#333')}"><td data-l="분석가"><span class="who-badge sm">${esc(x.name)}</span></td><td data-l="채점 경기" class="r num">${esc(x.n)}</td>
          <td data-l="승무패 1차→최종" class="r num nw"><span class="nw">${cell(i, 'acc_1x2')} → <b>${pct(x.acc_1x2, 0)}</b>${dBadge(x.acc_1x2, (pfin[x.member_id] || {}).acc_1x2)}</span></td>
          <td data-l="언오버 1차→최종" class="r num nw"><span class="nw">${cell(i, 'acc_ou')} → <b>${pct(x.acc_ou, 0)}</b>${dBadge(x.acc_ou, (pfin[x.member_id] || {}).acc_ou)}</span></td>
          <td data-l="가능성 오차" class="r num">${x.brier_1x2.toFixed(3)}</td><td data-l="5,000원당 손익" class="r num">${won(x.roi_1x2)}</td>
          <td data-l="투표 비중" class="r num">${x.votes === false ? '<span class="mute">투표 안 함</span>' : x.weight.toFixed(2)}</td></tr>`; }).join('')}
      </tbody></table></div><p class="small mute">1차 → 최종: 혼자 판단했을 때와 토론 뒤의 적중률입니다. 토론으로 나아졌는지 볼 수 있습니다. 가능성 오차(브라이어 점수)는 낮을수록 잘 맞힌 것입니다.</p>`
        : '<p class="empty">아직 결과가 들어온 경기가 없습니다. 첫 경기가 끝나면 여기에 성적이 쌓입니다.</p>'}</div>`; }).join('')}
  </div></section>`;
}

/* ---------- 분석가 픽 (회원용): 한 경기씩 채점한 적중률 + 다가오는 경기의 분석가별 선택. 돈·배당·묶음 없음 ---------- */
const PERSONA = {
  kim_data: ['강팀 신뢰형', '시장과 통계가 가리키는 강팀을 믿는 편'],
  park_field: ['라인업 중시형', '선발·결장·전술 상성을 가장 무겁게 보는 편'],
  lee_contra: ['변수 추구형', '날씨·일정·동기 같은 변수를 먼저 찾아보는 편'],
  hogu: ['상식형', '일반 팬의 눈으로 보는 분석가 (투표 안 함)'],
};
async function renderPicks() {
  const [d, co] = await Promise.all([api('/api/picks'), api('/api/company').catch(() => null)]);
  const ppl = Object.fromEntries(((co && co.departments) || []).flatMap(x => x.members).map(p => [p.id || p.member_id, p]));
  const order = Object.keys(PERSONA);
  /* 토론 전 1차 적중률 순서로 (11/29). 같으면 언더·오버, 그다음 원래 순서 */
  const rate = m => m.n ? m.hit / m.n : -1, rate2 = m => m.n ? m.ou / m.n : -1;
  const mem = [...d.members].sort((a, b) => (rate(b) - rate(a)) || (rate2(b) - rate2(a)) || ((order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99)));
  const rkey = m => Math.round(rate(m) * 1000) + ':' + Math.round(rate2(m) * 1000);
  const rankOf = m => mem.findIndex(x => rkey(x) === rkey(m)) + 1, tied = m => mem.filter(x => rkey(x) === rkey(m)).length > 1;
  const col = (m, i) => (ppl[m.id] && ppl[m.id].color) || PAL[i % PAL.length];
  /* 전날 대비 (12/1): d.prev = 오늘 경기를 뺀 분석가별 n·hit·ou. 어제 순위도 같은 규칙으로 */
  const PV = d.prev || {};
  const pr = m => PV[m.id] && PV[m.id].n ? PV[m.id] : null;
  const pmem = mem.filter(pr).sort((a, b) => (pr(b).hit / pr(b).n - pr(a).hit / pr(a).n) || (pr(b).ou / pr(b).n - pr(a).ou / pr(a).n));
  const pkey = m => Math.round(pr(m).hit / pr(m).n * 1000) + ':' + Math.round(pr(m).ou / pr(m).n * 1000);
  const prankOf = m => pr(m) ? pmem.findIndex(x => pkey(x) === pkey(m)) + 1 : 0;
  const pc = (a, b) => b ? (a * 100 / b).toFixed(1) + '%' : '-';
  const LAB = {home: '홈 승', draw: '무', away: '원정 승'};
  /* 12/12 숫자 정리: 전날 대비는 바뀐 때만, 경기 수 줄에 작게. 픽 칸은 '홈 승/무/원정 승' + 적중률 + 맞힘/고름 */
  const apD = (now, was) => { const d = Math.round((now - was) * 1000) / 10; return d ? ` <span class="ap-d ${d > 0 ? 'up' : 'dn'}">${d > 0 ? '▲' : '▼'}${Math.abs(d).toFixed(1)}</span>` : ''; };
  const oc = (m, k) => m.pick[k] ? `<div class="ap-oc"><span>${LAB[k]}</span><b class="num">${pc(m.pick_hit[k], m.pick[k])}</b><small class="num">${m.pick_hit[k]}/${m.pick[k]}</small></div>`
    : `<div class="ap-oc mute"><span>${LAB[k]}</span><b>—</b><small>안 고름</small></div>`;
  const cards = mem.map((m, i) => { const [ty, ds] = PERSONA[m.id] || ['', '']; return `<article class="ap-card" style="--c:${esc(col(m, i))}">
    <div class="ap-h"><span class="avatar">${esc(m.name.slice(0, 1))}</span><div><h3>${esc(m.name)}</h3><span class="ap-ty">${esc(ty)}</span></div>${m.n ? `<span class="ap-rk num">${tied(m) ? '공동 ' : ''}${rankOf(m)}위${rankMove(rankOf(m), prankOf(m))}</span>` : ''}</div>
    <p class="ap-ds">${esc(ds)}</p>
    <div class="ap-big"><div><span>승무패</span><b class="num nw">${pc(m.hit, m.n)}</b><small class="num">${m.hit}/${m.n}${pr(m) && m.n ? apD(m.hit / m.n, pr(m).hit / pr(m).n) : ''}</small></div>
      <div><span>언더·오버</span><b class="num nw">${pc(m.ou, m.n)}</b><small class="num">${m.ou}/${m.n}${pr(m) && m.n ? apD(m.ou / m.n, pr(m).ou / pr(m).n) : ''}</small></div></div>
    <div class="ap-sub">고른 결과별 적중률</div>
    <div class="ap-ocs">${oc(m, 'home')}${oc(m, 'draw')}${oc(m, 'away')}</div>
    <div class="ap-fav"><span>강팀(시장 1순위)을 고른 비율</span><div class="ap-fb"><i style="width:${pc(m.fav, m.fav_n)}"></i></div><b class="num">${pc(m.fav, m.fav_n)}</b></div></article>`; }).join('');
  const now = Date.now();
  const up = d.upcoming.filter(u => !(Date.parse(u.kickoff_iso) <= now)).slice(0, 12);
  /* 처음 선택 → 최종 선택 (토론 전 → 토론 뒤). 바뀐 쪽은 '바뀜' 표시 */
  const ouL = v => v === 'over' ? '오버' : v === 'under' ? '언더' : '-';
  const cell = (u, m) => { const x = u.picks[m.id]; if (!x) return '<span class="mute">-</span>';
    const fp = x.fp || x.p, fou = x.fou || x.ou, c1 = fp !== x.p, c2 = fou !== x.ou;
    return `<span class="ap-flow${c1 ? ' chg' : ''}"><span class="ap-pk first ${esc(fp)}">${LAB[fp] || '-'}</span><i aria-label="에서">→</i><span class="ap-pk ${esc(x.p)}">${LAB[x.p] || '-'}</span></span>`
      + `<span class="ap-flow ou${c2 ? ' chg' : ''}"><span class="ap-ou first">${ouL(fou)}</span><i aria-label="에서">→</i><span class="ap-ou">${ouL(x.ou)} ${esc(u.line)}</span></span>`
; };
  const rows = up.map(u => `<tr><td data-l="경기" class="ap-mt"><a href="${matchHref(u.id, u.slug)}"><b>${esc(u.home)} vs ${esc(u.away)}</b></a><small>${esc(u.league)} · ${esc(String(u.kickoff).slice(5, 16))}</small></td>
    ${mem.map(m => `<td data-l="${esc(m.name)}">${cell(u, m)}</td>`).join('')}</tr>`).join('');
  parkAd();
  view.innerHTML = `<section class="band"><div class="wrap"><h1>분석가 픽</h1>${MEMBER ? '<p class="risk-line static"><span>적중 기록은 지난 결과일 뿐, 앞으로도 맞는다는 뜻이 아니에요.</span></p>' : ''}
    <p class="lead mute">분석가 넷이 경기마다 각자 고른 결과와, 지금까지 얼마나 맞혔는지입니다. 묶음이 아니라 한 경기씩 채점합니다.</p>
    <div class="ap-grid">${cards}</div>
    <h2 class="sec">다가오는 경기 · 분석가별 선택</h2><p class="small mute" style="margin:0 0 8px">처음 선택 → 토론을 마친 최종 선택입니다. 토론에서 바뀐 선택은 <mark class="ap-hl">노란 형광펜</mark>으로 칠해져 있어요.</p>
    ${up.length ? `<div class="scroll"><table class="stack ap-tb"><thead><tr><th>경기</th>${mem.map((m, i) => `<th><span class="dot" style="background:${esc(col(m, i))}"></span>${esc(m.name)}<small>${esc((PERSONA[m.id] || [''])[0])}</small></th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>`
      : '<p class="empty">분석이 끝난 다가오는 경기가 아직 없습니다.</p>'}
    <div id="ap-adslot"></div>
    <p class="small mute" style="margin-top:14px">적중률과 순위는 토론 전 각자 처음 낸 판단 기준이에요. 결과가 나온 경기만 셉니다. 강팀(시장 1순위)은 여러 해외 업체가 가장 유력하게 본 결과입니다. 분석 참고용이며 결과를 보장하지 않습니다.</p>
  </div></section>`;
  placeAd(document.getElementById('ap-adslot'));
}

/* ---------- 배팅 게임: 분석가들이 가상 100만원으로 배팅표 최대 10장(장마다 2~5경기) ---------- */
/* 월간 우승 표시: 클로버 4개 = 하트 1, 하트 4개 = 다이아 1, 다이아 4개 = 스페이드 1 (11/29) */
function suitChip(wins) {
  const n = (wins || []).length;
  if (!n) return '';
  let r = n, out = '';
  [[64, '\u2660', 'b'], [16, '\u2666', 'r'], [4, '\u2665', 'r'], [1, '\u2663', 'b']].forEach(([v, ch, c]) => {
    const k = Math.floor(r / v); r -= k * v;
    if (k) out += `<span class="${c}">${(ch + '\uFE0E').repeat(k)}</span>`;
  });
  const months = wins.map(x => +x.slice(5, 7) + '월').join(', ');
  return `<span class="suit-chip" tabindex="0" title="월간 우승 ${n}번 · ${esc(months)}" aria-label="월간 우승 ${n}번 (${esc(months)})">${out}</span>`;
}

/* 파산 표시 (12/3 → 12/8): 💀 카드 1개 + ×숫자 (아직 안 갚은 것만), 매달 1일에 0으로.
   보유금이 200만 원을 넘으면 100만 원 갚고 하나씩 지움 */
function skullChip(busts) {
  const all = Array.isArray(busts) ? busts : [];
  const n = Array.isArray(busts) ? all.filter(x => !x.repaid).length : (busts || 0);
  if (!n) return '';
  const md = t => String(t || '').slice(5, 10).replace('-', '/');
  const when = all.filter(x => !x.repaid).map(x => md(x.at)).join(', ');
  return `<span class="skull-chip" tabindex="0" title="파산 ${n}번${when ? ' · ' + esc(when) : ''}" aria-label="파산 ${n}번">💀<i>×${n}</i></span>`;
}
function bustMsg(a) {
  const cur = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 7);
  const md = t => String(t || '').slice(5, 10).replace('-', '/');
  const bs = (a.busts || []).filter(x => String(x.at).startsWith(cur));
  const last = bs.map(x => ({t: x.repaid || x.at, x})).sort((p, q) => p.t < q.t ? -1 : 1).at(-1);
  if (!last) return '';
  return last.x.repaid
    ? `<div class="bust-msg">💀 ${esc(md(last.x.repaid))} 보유금이 200만 원을 넘어 100만 원 갚고 해골 하나를 지웠어요.</div>`
    : `<div class="bust-msg">💀 ${esc(md(last.x.at))} 잔액이 5만 원 이하라 100만 원 충전해서 다시 시작했어요. 200만 원을 넘으면 100만 원 갚고 해골이 지워져요.</div>`;
}
async function renderBets() {
  const b = await api('/api/bets');
  /* 각 선택이 팀 결론의 '예측'인지, 배당이 후한 '이득'인지, 둘 다인지 표시하려고 경기 목록도 읽는다 */
  const MM = {};
  try { ((await api('/api/matches')).matches || []).forEach(m => { MM[m.id] = m; }); } catch (e) { /* 없으면 표시만 생략 */ }
  const kindOf = l => {
    const m = MM[l.match_id];
    if (!m || m.status !== 'analyzed') return '';
    const pk = l.market === '1x2' ? m.pick_1x2 : m.pick_ou;
    const isPick = pk === l.pick, isVal = (m.value_alerts || []).includes(l.pick) && (l.market === '1x2' || +l.line === +m.line);
    if (isPick && isVal) return '<span class="tag both tk-kind"><span class="star">★ 예측+이득</span></span>';
    if (isPick) return '<span class="tag pick tk-kind">예측</span>';
    if (isVal) return '<span class="tag value tk-kind">이득</span>';
    return '<span class="tag wait tk-kind" title="팀 결론과 다른, 이 분석가 개인의 선택">개인 선택</span>';
  };
  const W = n => (n < 0 ? '−' : '') + Math.abs(Math.round(n)).toLocaleString('ko-KR') + '원';
  const pctx = p => (p * 100).toFixed(1) + '%';
  const st = s => s.status === 'won' ? '<span class="tag hit">적중</span>' : s.status === 'lost' ? '<span class="tag miss">미적중</span>' : '<span class="tag wait">진행 중</span>';
  const mark = l => l.hit === true ? '<span class="tag hit">적중</span>' : l.hit === false ? '<span class="tag miss">미적중</span>' : '';
  const won100 = v => (v >= 0 ? '+' : '−') + Math.abs(Math.round(v * UNIT / 100)).toLocaleString('ko-KR') + '원';
  const howText = s => {
    const h = s.how || {};
    const q = h.kelly_quarter || 0;
    return `<b>금액 정한 방법</b> · 모두 맞을 가능성 ${pctx(s.prob)} × 배당 ${esc(s.combined_odds)} → 5,000원당 평균 ${won100(h.ev_per_100 ?? 0)}. `
      + (q > 0 ? `켈리 기준(자신감 비율)의 1/4 = 남은 돈의 ${(q * 100).toFixed(1)}% → ${W(s.stake)} (한 장 5천~10만원 안으로 맞춤).`
               : `계산상 이득이 크지 않아 최소 금액 ${W(s.stake)}만 걸었습니다.`);
  };
  const who = {};
  b.accounts.forEach(a => { who[a.member_id] = a; });
  const col = id => (who[id] && who[id].color) || '#0d5c35';
  const DOW = '일월화수목금토';
  const when = k => { const [d, t] = [k.slice(0, 10), k.slice(11, 16)]; const [y, mo, da] = d.split('-').map(Number);
    return `${mo}.${da} (${DOW[new Date(y, mo - 1, da).getDay()]}) <br>${t}`; };
  const OPT = {home: '승', draw: '무', away: '패', under: '언더', over: '오버'};
  const legRows = sz => (l, i) => {
    const opts = l.opts || (l.market === '1x2' ? {home: null, draw: null, away: null} : {under: null, over: null});
    if (opts[l.pick] == null) opts[l.pick] = l.odds;
    const order = l.market === '1x2' ? ['home', 'draw', 'away'] : ['under', 'over'];
    const btns = order.map(k => `<span class="tk-opt${k === l.pick ? ' on' : ''}">${OPT[k]}<b class="num">${opts[k] != null ? esc(opts[k]) : '-'}</b></span>`).join('');
    const game = l.market === '1x2' ? '축구 승무패' : `축구 언더오버 <span class="tk-line">U/O ${esc(l.line)}</span>`;
    return `<tr class="tk-match"><td class="tk-when">${when(l.kickoff)}</td><td class="tk-lg">⚽ ${esc(l.league || '')}</td>
        <td colspan="2"><a href="#m-${encodeURIComponent(l.match_id)}"><b>${esc(l.home || l.title)}</b> <span class="mute small">vs</span> <b>${esc(l.away || '')}</b></a></td></tr>
      <tr class="tk-game"><td class="tk-when">${when(l.kickoff)} 마감</td>
        <td><span class="leg-no">${i + 1}</span> <span class="small mute">${esc(sz)}폴더 조합</span><br><b>${game}</b> ${kindOf(l)}</td>
        <td><div class="tk-opts n${order.length}">${btns}</div></td><td class="tk-res">${mark(l)}</td></tr>`;
  };
  /* 배팅표: 경기 한 줄씩 간단히 (예전 표는 7폴더면 폰에서 2,000px 넘게 길어졌음). 설명은 접어 둔다 */
  const legLine = (l, i) => {
    const mk = l.hit === true ? '<span class="tkc-ox o" title="적중">○</span>' : l.hit === false ? '<span class="tkc-ox x" title="미적중">✕</span>' : '<span class="tkc-ox w" title="결과 대기">·</span>';
    const k = String(l.kickoff || '');
    return `<li class="tkc-row${l.hit === true ? ' hit' : l.hit === false ? ' miss' : ''}">
      <span class="tkc-no">${i + 1}</span>
      <span class="tkc-main"><span class="tkc-meta"><span class="num">${esc(k.slice(5, 10).replace('-', '.'))} ${esc(k.slice(11, 16))}</span>${l.league ? ` · ${esc(l.league)}` : ''}</span>
        <a class="tkc-teams" href="#m-${encodeURIComponent(l.match_id)}"><span>${esc(l.home || l.title)}</span> <span class="mute">vs</span> <span>${esc(l.away || '')}</span></a></span>
      <span class="tkc-pick"><b>${esc(l.label)}</b><span class="num">@${esc(l.odds)}</span></span>
      ${mk}</li>`;
  };
  const slip = (s, brief) => `<div class="panel slip ticket tkc" style="--mc:${esc(col(s.member_id))}">
    <div class="slip-head">
      <span class="who-badge">${esc(s.member_name)}</span>
      ${s.game ? `<span class="slip-game">게임 ${esc(s.game)}</span>` : ''}<span class="slip-size">${esc(s.size)}폴더</span>
      <span class="small mute">${esc(s.placed_at)}</span>
      <span style="margin-left:auto">${st(s)}</span></div>
    <div class="tkc-sum">
      <span><small>배당</small><b class="num">${esc(s.combined_odds)}배</b></span>
      <span><small>건 돈</small><b class="num">${W(s.stake)}</b></span>
      <span><small>${s.status === 'won' ? '받은 돈' : '맞으면'}</small><b class="num">${W(s.status === 'won' ? s.payout : Math.floor(s.stake * s.combined_odds))}</b></span>
      <span><small>맞을 가능성</small><b class="num">${pctx(s.prob ?? s.legs.reduce((a, l) => a * l.prob, 1))}</b></span>
    </div>
    <ol class="tkc-list">${s.legs.map(legLine).join('')}</ol>
    ${brief ? '' : `<details class="tk-explain"><summary>왜 이렇게 골랐나 · 경기별 설명 보기</summary>
      <p class="small">${howText(s)}</p>
      <ol class="small">${s.legs.map(l => `<li><b>${esc(l.title)} → ${esc(l.label)} @${esc(l.odds)}</b><br>
        AI 가능성 <b>${pctx(l.prob)}</b> · 본전 가능성(1÷배당) ${pctx(l.breakeven ?? 1 / l.odds)} · 5,000원당 <b class="${(l.ev ?? 0) >= 0 ? 'plus' : ''}">${won100((l.ev ?? (l.prob * l.odds - 1)) * 100)}</b>
        ${l.reason ? `<br><span class="mute">“${esc(l.reason)}”</span>` : ''}</li>`).join('')}</ol></details>`}</div>`;
  const pick = store.get('aa_bet_who') || 'all';
  const shown = pick === 'all' ? b.accounts : b.accounts.filter(a => a.member_id === pick);
  /* 모두 보기 = 결과가 아직 안 나온 배팅표, 배팅 결과 = 끝난 배팅표 (적중·미적중으로 걸르기) */
  const betView = store.get('aa_bet_view') === 'done' ? 'done' : 'open';
  const resF = ['won', 'lost'].includes(store.get('aa_bet_res')) ? store.get('aa_bet_res') : 'all';
  const mineAll = id => b.slips.filter(s => s.member_id === id && (pick === 'all' || id === pick));
  const inView = s => betView === 'open' ? s.status === 'open' : s.status !== 'open' && (resF === 'all' || s.status === resF);
  const newest = (x, y) => String(y.placed_at).localeCompare(String(x.placed_at));
  const pool = b.slips.filter(s => pick === 'all' || s.member_id === pick);
  const nOpen = pool.filter(s => s.status === 'open').length, nDone = pool.length - nOpen;
  const nWon = pool.filter(s => s.status === 'won').length, nLost = pool.filter(s => s.status === 'lost').length;
  const sea = String(b.season || ''), seaMo = +sea.slice(5, 7);
  const seaEnd = sea ? new Date(+sea.slice(0, 4), seaMo, 0) : null;
  const today = new Date(Date.now() + 9 * 3600e3 + new Date().getTimezoneOffset() * 60e3);
  const dleft = seaEnd ? Math.round((new Date(seaEnd.getFullYear(), seaEnd.getMonth(), seaEnd.getDate()) - new Date(today.getFullYear(), today.getMonth(), today.getDate())) / 864e5) : 0;
  const seaLabel = sea ? `<span class="season-tag">${seaMo}월 시즌 · ${seaEnd.getDate()}일 마감 <b class="num">${dleft > 0 ? 'D-' + dleft : 'D-DAY'}</b></span>` : '';
  const nm = id => (who[id] && who[id].name) || id;
  /* 12/13 폴더 수별 1등: 이번 시즌 끝난 묶음만, 손익(받은 돈 − 건 돈) 순. 아무도 못 맞힌 폴더는 '1등 없음' */
  const foldBest = (() => {
    const se = String(b.season || ''), A = b.by_fold || {};   /* 서버가 이번 시즌 전체로 센 값 (화면 slips 는 120장까지) */
    if (!b.by_fold) b.slips.filter(x => x.status !== 'open' && String(x.placed_at || '').startsWith(se)).forEach(x => {
      const k = x.size, a = ((A[k] = A[k] || {})[x.member_id] = A[k][x.member_id] || {n: 0, w: 0, st: 0, po: 0});
      a.n++; if (x.status === 'won') a.w++; a.st += x.stake; a.po += x.payout || 0; });
    const sizes = Object.keys(A).map(Number).sort((x, y) => x - y);
    if (!sizes.length) return '';
    /* 12/28 폴더 수별 최고 당첨금: 한 장으로 받은 가장 큰 돈 (1등과 다른 사람일 수 있음) */
    const topRow = k => { const t = (b.fold_top || {})[k]; if (!t) return '';
      return `<tr class="fb-top"><td colspan="4"><div><span class="fb-tl">💰 최고 당첨금</span><b class="num">${W(t.payout)}</b><span class="fb-who" style="--mc:${esc(col(t.member_id))}"><span class="dot"></span>${esc((who[t.member_id] || {}).name || t.member_id)}</span><small class="mute num">${(t.payout / t.stake).toFixed(1)}배 · ${+t.placed_at.slice(5, 7)}/${+t.placed_at.slice(8, 10)}</small></div></td></tr>`; };
    const rows = sizes.map(k => {
      const L = Object.entries(A[k]).map(([id, a]) => ({id, ...a, pl: a.po - a.st})).sort((x, y) => y.pl - x.pl);
      const tot = L.reduce((t, a) => t + a.n, 0), anyWin = L.some(a => a.w);
      if (!anyWin) return `<tr class="fb-none"><th>${k}폴더</th><td colspan="3"><span class="mute">1등 없음 · ${tot}장 모두 빗나감</span></td></tr>`;
      const t = L[0], nm = (who[t.id] || {}).name || t.id, rr = t.st ? Math.round(t.pl * 100 / t.st) : 0, cls = t.pl > 0 ? 'pf' : t.pl < 0 ? 'ls' : '';
      return `<tr><th>${k}폴더</th><td><span class="fb-who" style="--mc:${esc(col(t.id))}"><span class="dot"></span>${esc(nm)}</span></td><td class="num">${t.w}/${t.n} <small class="mute">${Math.round(t.w * 100 / t.n)}%</small></td><td class="num ${cls}">${t.pl > 0 ? '+' : ''}${W(t.pl)} <small>${rr > 0 ? '+' : rr < 0 ? '−' : ''}${Math.abs(rr)}%</small></td></tr>${topRow(k)}`;
    }).join('');
    return `<div class="panel fold-best"><h3>🏆 폴더 수별 1등 <small class="mute">이번 시즌 · 끝난 묶음 · 손익 순</small></h3>
      <table><thead><tr><th>폴더</th><th>1등</th><th>적중</th><th>손익 · 수익률</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  })();
  const pastHtml = (b.seasons || []).length ? `<details class="past-seasons"><summary>지난 시즌 우승 기록 <span class="num">(${b.seasons.length})</span></summary>
    ${b.seasons.map(x => `<div class="ps-row"><b>${+x.season.slice(5, 7)}월 시즌</b> <span class="small mute">${esc(x.season.slice(0, 4))}</span>
      ${x.final ? `<span class="ps-win">🏆 ${x.winners.map(w => esc(nm(w))).join(' · ')}${x.winners.length > 1 ? ' (공동)' : ''}</span>` : `<span class="small mute nw">결과 대기 ${x.open}장</span> <span class="small mute nw">끝나면 우승 확정</span>`}
      <ol class="ps-list">${x.standings.map(r => `<li><span>${esc(r.name)}${skullChip(r.busts)}</span><b class="num">${r.profit >= 0 ? '+' : ''}${W(r.profit)}</b></li>`).join('')}</ol></div>`).join('')}</details>` : '';
  view.innerHTML = `<section class="band"><div class="wrap"><h1>배팅 게임</h1>${seaLabel}<span class="suit-legend">월간 우승 <span class="suit-chip"><span class="b">\u2663\uFE0E</span></span>×4 → <span class="suit-chip"><span class="r">\u2665\uFE0E</span></span>×4 → <span class="suit-chip"><span class="r">\u2666\uFE0E</span></span>×4 → <span class="suit-chip"><span class="b">\u2660\uFE0E</span></span></span>
    <p class="lead mute"><b>매달 1일</b> 모두 ${W(b.start_bankroll)}으로 다시 시작해서 그 달 손익 1위가 우승합니다. 분석가들이 각자 가상 자금 <b>${W(b.start_bankroll)}</b>으로 자기 예측만 믿고 배팅표를 <b>최대 10장</b> 들고 갑니다. 한 경기라도 틀리면 그 장은 바로 끝나고 다음 경기로 새로 겁니다. 10장은 <b>2경기 4장 · 3경기 3장 · 4경기 2장 · 5경기 1장</b>으로 나눠 듭니다. 맞을 가능성이 높은 경기부터 2경기 표에 먼저 넣고, 남은 경기로 3·4·5경기 표를 채웁니다. 장끼리는 서로 다른 경기로 채웁니다. 한 장에 ${W(b.min_stake)}~${W(b.max_stake)}, 경기는 이틀 안에서만 고릅니다. 실제 돈이 아닌 실력 비교용입니다.</p>
    <div class="grid4 acc-grid">${b.accounts.map(a => { const bs = a.by_size || {}; return `<div class="panel acc-card" aria-pressed="${pick === a.member_id}" style="--mc:${esc(col(a.member_id))}">
      <span class="acc-head"><span class="who-badge">${esc(a.name)}</span>${suitChip(a.wins)}${skullChip(a.busts)}</span><span class="small mute acc-title">${esc(a.title)}</span>
      <span class="num acc-value">${W(a.bankroll)}</span>
      <span class="small" style="display:block;margin:2px 0 8px">손익 <b class="num">${a.profit >= 0 ? '+' : ''}${W(a.profit)}</b> (${((a.profit / (b.start_bankroll + (a.deposited || 0))) * 100).toFixed(1)}%)</span>
      <span class="acc-dep${a.deposited ? ' on' : ''}">충전 <b class="num">${W(a.deposited || 0)}</b></span>
      <div class="acc-rates">
        <div><span>배팅 적중</span><b class="num">${rate(a.won, a.settled)}</b></div>
        <div><span>경기별 적중</span><b class="num">${rate(a.legs_hit || 0, a.legs_settled || 0)}</b></div>
        ${(ks => ks.length ? `<div class="acc-sizes">${ks.map(k => `<span><i>${k}폴더</i><b class="num">${bs[k].won}/${bs[k].settled}</b></span>`).join('')}</div>` : '<div class="small mute">아직 끝난 배팅 없음</div>')(Object.keys(bs).filter(k => bs[k].settled).sort((x, y) => x - y))}
      </div>
      <span class="small mute" style="display:block"><span class="nw">걸어 둔 돈 ${W(a.at_risk)}</span> · <span class="nw">합치면 ${W(a.value)}</span></span>
      ${bustMsg(a)}
      <div class="acc-actions acc-bottom"><button type="button" class="btn ghost sm" data-who="${esc(a.member_id)}">${pick === a.member_id ? '모두 보기' : '이 사람 배팅만'}</button>
        ${STATIC ? `<button type="button" class="btn ghost sm" data-topup="${esc(a.member_id)}">＋ 금액 넣기</button>` : ''}</div>
      <div class="topup" id="tu-${esc(a.member_id)}" hidden>
        <div class="chips">${[100000, 500000, 1000000].map(v => `<button type="button" class="chip" data-amt="${v}">${W(v)}</button>`).join('')}</div>
        <input type="number" min="10000" max="10000000" step="10000" placeholder="직접 입력 (원)" class="tu-amt">
        <input type="password" placeholder="분석 요청 비밀번호" class="tu-pw" value="${esc(store.get('aa_run_pw'))}" autocomplete="current-password">
        <button type="button" class="btn sm tu-go">넣기</button><p class="small tu-msg" role="status"></p>
      </div></div>`; }).join('')}</div>
    ${foldBest}
    ${pastHtml}
    <div class="bettabs">
      <div class="segbar" role="group" aria-label="배팅 보기">
        <button class="seg" data-bview="open" aria-pressed="${betView === 'open'}">모두 보기 <span class="num">${nOpen}</span></button>
        <button class="seg res" data-bview="done" aria-pressed="${betView === 'done'}">배팅 결과 <span class="num">${nDone}</span></button></div>
      ${pick !== 'all' ? `<button class="chip" data-who="all">${esc((who[pick] || {}).name || '')}만 보는 중 · 모두 보기 ✕</button>` : ''}</div>
    ${betView === 'done' ? `<div class="chips" role="group" aria-label="결과 걸르기" style="margin-top:10px">
        <button class="chip" data-bres="all" aria-pressed="${resF === 'all'}">전체 <span class="num">${nDone}</span></button>
        <button class="chip" data-bres="won" aria-pressed="${resF === 'won'}">적중 <span class="num">${nWon}</span></button>
        <button class="chip" data-bres="lost" aria-pressed="${resF === 'lost'}">미적중 <span class="num">${nLost}</span></button></div>` : ''}
    ${betView === 'done' && resF === 'won' && pick === 'all' ? (() => {
      /* 12/11 적중만 볼 때는 분석가 구분 없이 결과 나온 순서(최신 먼저)로 한 줄에 */
      const wonAll = b.slips.filter(s => s.status === 'won').sort((x, y) => String(y.settled_at || y.placed_at).localeCompare(String(x.settled_at || x.placed_at)));
      return `<h2 class="won-title">적중 최신순</h2><p class="small mute" style="margin:-6px 0 4px">${wonAll.length}장 · 분석가 구분 없이 결과 나온 순서</p>`
        + (wonAll.length ? wonAll.map(s => `<div class="won-who"><span class="small mute num">${esc(String(s.settled_at || '').slice(5, 16).replace('-', '.'))} 적중 · ${esc(s.size)}경기 ·</span> <b class="pf num">+${W(s.payout - s.stake)}</b></div>${slip(s, true)}`).join('') : '<p class="empty">아직 적중한 배팅표가 없습니다.</p>');
    })() : shown.map(a => {
      const mine = mineAll(a.member_id).filter(inView).sort(newest);
      const empty = betView === 'open' ? '진행 중인 배팅이 없습니다. 분석이 끝난 경기가 생기면 자동으로 겁니다.' : '해당하는 배팅 결과가 없습니다.';
      return `<h2 class="who-title" style="--mc:${esc(col(a.member_id))}"><span class="wt-l"><span class="dot"></span><span class="nw">${esc(a.name)}의 ${betView === 'open' ? '배팅' : '배팅 결과'}</span>${suitChip(a.wins)}${skullChip(a.busts)}</span> <span class="small mute wt-s">${mine.length}장 · 배팅 적중 ${rate(a.won, a.settled)}</span></h2>${mine.length ? mine.map(s => slip(s, betView === 'done')).join('') : `<p class="empty">${empty}</p>`}`;
    }).join('')}
    <p class="small mute" style="margin-top:24px">고르는 법: 각 분석가가 경기마다 자기 최종 가능성으로 승무패를 먼저 고르고(배당 1.40 이상 · 가능성 50% 이상), 그런 승무패가 없으면 언더오버 중 맞을 가능성이 높은 쪽을 고릅니다(가능성 45% 미만, 배당 1.40 미만은 제외). 그중 맞을 가능성이 높은 경기부터 2경기 표 4장에 먼저 담고, 남은 경기로 3경기 3장 · 4경기 2장 · 5경기 1장을 채웁니다. 배팅표(최대 10장)는 서로 다른 경기로 채웁니다. 금액은 켈리 기준의 1/4(자신 있을수록 많이)을 한도 안에서 1,000원 단위로. 배당은 북메이커 평균. 배당 자료가 없는 리그·대회(K리그2·J2리그·AFC챔피언스리그)는 빠집니다. 추가로 넣은 돈은 손익에서 빼고 계산합니다.</p>
  </div></section>`;
  view.querySelectorAll('[data-bview]').forEach(el => el.onclick = () => {
    store.set('aa_bet_view', el.dataset.bview);
    if (el.dataset.bview === 'open') store.set('aa_bet_who', 'all');   /* 모두 보기 = 모든 분석가의 진행 중 배팅 */
    renderBets();
  });
  view.querySelectorAll('[data-bres]').forEach(el => el.onclick = () => { store.set('aa_bet_res', el.dataset.bres); renderBets(); });
  view.querySelectorAll('[data-who]').forEach(el => el.onclick = () => {
    const w = el.dataset.who;
    store.set('aa_bet_who', w === pick && w !== 'all' ? 'all' : w);
    renderBets();
  });
  view.querySelectorAll('[data-topup]').forEach(el => el.onclick = () => {
    const box = document.getElementById('tu-' + el.dataset.topup); box.hidden = !box.hidden;
  });
  view.querySelectorAll('.topup').forEach(box => {
    const who = box.id.slice(3), amt = box.querySelector('.tu-amt'), msg = box.querySelector('.tu-msg');
    box.querySelectorAll('[data-amt]').forEach(c => c.onclick = () => { amt.value = c.dataset.amt; });
    box.querySelector('.tu-go').onclick = async e => {
      const v = Math.floor(+amt.value / 1000) * 1000, pw = box.querySelector('.tu-pw').value;
      if (!(v >= 10000 && v <= 10000000)) { msg.textContent = '1만원 ~ 1,000만원 사이로 넣으세요.'; return; }
      if (!pw) { msg.textContent = '비밀번호를 넣으세요.'; return; }
      e.target.disabled = true; msg.textContent = '넣는 중…';
      try {
        const r = await fetch('/api/topup', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({password: pw, member_id: who, amount: v})});
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || ('실패 ' + r.status));
        msg.textContent = `${W(v)} 넣었습니다. 1~2분 뒤 사이트가 새로 만들어지면 잔액에 보입니다.`;
      } catch (err) { msg.textContent = err.message; }
      e.target.disabled = false;
    };
  });
}

/* ---------- 분석 요청 (정적 사이트: Cloudflare 함수 /api/run → GitHub Actions) ---------- */
const runOpen = new Set();   // 진행 상황에서 펼쳐 둔 실행
let runPoll = null;
const LINES = [2.5, 3.5, 4.5];   /* 언더/오버 기준점 (aa/lines.py) */
async function renderRun() {
  const [L, M] = await Promise.all([api('/api/leagues'), api('/api/matches')]);
  const now = Date.now();
  const kickMs = k => { const t = Date.parse((k || '').slice(0, 16).replace(' ', 'T') + ':00+09:00'); return isNaN(t) ? 0 : t; };
  const open = M.matches.filter(m => m.status === 'pending' && kickMs(m.kickoff) > now);
  let chosen = new Set((store.get('aa_pick_ids') || '').split(',').filter(id => open.some(m => m.id === id)));
  /* 언더/오버 기준점: 경기마다 2.5·3.5·4.5 중 고름 (기본은 서버 추천: 시장 반반 → 기초 모델) */
  let pkLines = {}; try { pkLines = JSON.parse(store.get('aa_pick_lines') || '{}') || {}; } catch (e) {}
  const lineOf = m => LINES.includes(+pkLines[m.id]) ? +pkLines[m.id] : (LINES.includes(+m.line) ? +m.line : 2.5);
  let lgF = store.get('aa_pick_lg') || 'all';
  const lgCount = {};
  open.forEach(m => { lgCount[lgName(m)] = (lgCount[lgName(m)] || 0) + 1; });
  if (lgF !== 'all' && !lgCount[lgF]) lgF = 'all';
  const saved = store.get('aa_run_leagues');
  let picked = new Set(saved ? saved.split(',').map(Number) : L.defaults);
  const groups = [...new Set(L.leagues.map(l => l.group))];
  const u = L.usage || {};
  const last = L.last_run;
  view.innerHTML = `<section class="band"><div class="wrap"><h1>분석 요청</h1>
    <p class="lead mute">6시·14시에는 1주일치 경기 <b>목록만</b> 모읍니다 (Claude 비용 없음). 분석할 경기를 아래에서 직접 골라 <b>고른 경기 분석</b>을 누르세요. 보통 5~20분 뒤 경기 목록에 올라옵니다.</p>
    <div class="sheet sec"><div>
      <div class="inline" style="justify-content:space-between"><h2>경기 고르기 <span class="small mute">분석 대기 ${open.length}경기</span></h2>
        <span class="inline"><button class="btn ghost" id="pkNone" type="button">선택 해제</button></span></div>
      <div class="chips lgchips" role="group" aria-label="리그 거르기">
        <button class="chip" data-plg="all" aria-pressed="${lgF === 'all'}">모든 리그 <span class="num">${open.length}</span></button>
        ${Object.entries(lgCount).sort((x, y) => y[1] - x[1]).map(([n, c]) => `<button class="chip" data-plg="${esc(n)}" aria-pressed="${lgF === n}">${esc(n)} <span class="num">${c}</span></button>`).join('')}</div>
      <div id="pkList"></div>
    </div><div>
      <div class="panel pk-panel"><h2>고른 경기 <span class="num" id="pkCount">0</span>개</h2>
        <ul class="small pk-chosen" id="pkChosen"></ul>
        <div class="form" style="margin-top:12px">
          <label for="rpw">분석 요청 비밀번호</label>
          <input id="rpw" type="password" autocomplete="current-password" value="${esc(store.get('aa_run_pw'))}">
          <label><input type="checkbox" id="rkeep" style="width:auto" ${store.get('aa_run_pw') ? 'checked' : ''}> 이 기기에서 비밀번호 기억</label>
          <button class="btn" id="rgo" type="button">고른 경기 분석</button>
        </div>
        <div id="rmsg" class="log" style="margin-top:12px" role="status"></div>
      </div>
      <div class="panel"><h2>진행 상황</h2><div id="rstat" class="small">불러오는 중…</div></div>
      <details class="panel"><summary><b>경기 목록 새로 가져오기</b> <span class="small mute">(분석 없음, Claude 비용 없음)</span></summary>
        <p class="small mute">6시·14시를 기다리지 않고 지금 목록을 새로 모읍니다. 고른 리그가 6시·14시 기본 리그로도 저장할 수 있습니다.</p>
        ${groups.map(g => `<fieldset class="lgroup"><legend>${esc(g)}</legend><div class="chips">
          ${L.leagues.filter(l => l.group === g).map(l => `<button type="button" class="chip pickchip" data-id="${l.id}" aria-pressed="${picked.has(l.id)}">${esc(l.name)}</button>`).join('')}
        </div></fieldset>`).join('')}
        <p class="inline"><button class="btn ghost" id="lgDefault" type="button">기본 리그</button><button class="btn ghost" id="lgNone" type="button">모두 해제</button></p>
        <label class="small"><input type="checkbox" id="rdef" style="width:auto"> 이 리그를 6시·14시 기본 리그로 저장</label>
        <p><button class="btn ghost" id="rcollect" type="button">목록 가져오기</button></p>
      </details>
      <div class="panel"><h2>비용과 한도</h2><ul class="small mute why" style="margin-top:6px">
        <li>경기 1개를 분석할 때 Claude 를 8번 부릅니다 (분석가 4명 × 1차 분석·토론). 3명은 Sonnet(경기당 약 0.09달러), 호구형은 Haiku(약 0.005달러)라 경기당 약 0.1달러. 고른 경기 수만큼만 비용이 듭니다.</li>
        <li>경기 목록·자료 API-Football: 오늘 <b class="num">${esc(u.api_football_today ?? '-')}</b> / ${esc(u.api_football_limit ?? 100)}회 (유료 요금제 안, 추가 비용 없음).</li>
        <li>배당 The Odds API: 이번 달 <b class="num">${esc(u.odds_month ?? '-')}</b> / ${esc(u.odds_limit ?? 500)} 크레딧.</li>
        <li class="small">사용량은 마지막 실행 때 기준입니다${last ? ` (${esc(last.at)})` : ''}.</li></ul></div>
    </div></div></div></section>`;
  const byId = Object.fromEntries(open.map(m => [m.id, m]));
  const drawList = () => {
    const ms = open.filter(m => lgF === 'all' || lgName(m) === lgF);
    const days = [...new Set(ms.map(m => dayOf(m.kickoff)))];
    document.getElementById('pkList').innerHTML = ms.length ? days.map(d => dayHead(d, 'h3') + `${ms.filter(m => dayOf(m.kickoff) === d).map(m => {
      const o = m.odds || {};
      return `<label class="pk-row${chosen.has(m.id) ? ' on' : ''}"><input type="checkbox" data-pk="${esc(m.id)}" ${chosen.has(m.id) ? 'checked' : ''}>
        <span class="time">${esc(timeOf(m.kickoff))}${krBadge(m)}</span>
        <span class="teams">${esc(m.home)} <span class="mute">vs</span> ${esc(m.away)}<br><span class="lg">${esc(lgName(m))}</span></span>
        <span class="small mute num">${o.home ? `${esc(o.home)} / ${esc(o.draw)} / ${esc(o.away)}` : '배당 없음'}</span></label>`;
    }).join('')}`).join('') : '<p class="empty">분석을 기다리는 경기가 없습니다. 오른쪽 아래 "경기 목록 새로 가져오기"를 써 보세요.</p>';
    view.querySelectorAll('[data-pk]').forEach(c => c.onchange = () => { c.checked ? chosen.add(c.dataset.pk) : chosen.delete(c.dataset.pk); c.closest('.pk-row').classList.toggle('on', c.checked); drawChosen(); });
  };
  const drawChosen = () => {
    store.set('aa_pick_ids', [...chosen].join(','));
    document.getElementById('pkCount').textContent = chosen.size;
    const list = [...chosen].map(id => byId[id]).filter(Boolean).sort((x, y) => (x.kickoff > y.kickoff ? 1 : -1));
    document.getElementById('pkChosen').innerHTML = list.length ? list.map(m => `<li><span>${esc(m.kickoff.slice(5, 16))} ${esc(m.home)} vs ${esc(m.away)}${krBadge(m)}</span>
      <span class="ln-pick" role="group" aria-label="언더/오버 기준점"><small class="mute">기준</small>${LINES.map(v => `<button type="button" class="ln-btn" data-pl="${esc(m.id)}" data-v="${v}" aria-pressed="${lineOf(m) === v}">${v}</button>`).join('')}</span></li>`).join('') : '<li class="mute">왼쪽에서 경기를 체크하세요.</li>';
    document.querySelectorAll('[data-pl]').forEach(b => b.onclick = () => {
      pkLines[b.dataset.pl] = +b.dataset.v; store.set('aa_pick_lines', JSON.stringify(pkLines)); drawChosen();
    });
  };
  view.querySelectorAll('[data-plg]').forEach(b => b.onclick = () => {
    lgF = b.dataset.plg; store.set('aa_pick_lg', lgF);
    view.querySelectorAll('[data-plg]').forEach(x => x.setAttribute('aria-pressed', x.dataset.plg === lgF));
    drawList();
  });
  document.getElementById('pkNone').onclick = () => { chosen = new Set(); drawList(); drawChosen(); };
  drawList(); drawChosen();
  const syncLg = () => {
    view.querySelectorAll('.pickchip').forEach(b => b.setAttribute('aria-pressed', picked.has(+b.dataset.id)));
    store.set('aa_run_leagues', [...picked].join(','));
  };
  view.querySelectorAll('.pickchip').forEach(b => b.onclick = () => { const id = +b.dataset.id; picked.has(id) ? picked.delete(id) : picked.add(id); syncLg(); });
  document.getElementById('lgDefault').onclick = () => { picked = new Set(L.defaults); syncLg(); };
  document.getElementById('lgNone').onclick = () => { picked = new Set(); syncLg(); };
  const msg = t => { document.getElementById('rmsg').textContent = t; };
  const send = async (btn, payload, okText) => {
    const pw = document.getElementById('rpw').value;
    if (!pw) { msg('비밀번호를 넣으세요.'); return; }
    store.set('aa_run_pw', document.getElementById('rkeep').checked ? pw : '');
    btn.disabled = true; msg('요청 보내는 중…');
    try {
      const r = await fetch('/api/run', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({password: pw, ...payload})});
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || ('요청 실패 ' + r.status));
      store.set('aa_boss', '1');
      msg(okText(j));
      setTimeout(status, 4000);
    } catch (err) { msg(err.message); }
    btn.disabled = false;
  };
  // 12/6: 스크롤 따라다니는 '바로 분석' 바 — 고른 경기가 있고 원래 버튼이 화면에 안 보일 때만
  document.getElementById('rgoFloat')?.remove();
  const fl = document.createElement('div'); fl.id = 'rgoFloat'; fl.hidden = true;
  fl.innerHTML = '<span>고른 경기 <b class="num" id="rgoN">0</b>개</span><button type="button" class="btn">바로 분석 ▶</button>';
  document.body.appendChild(fl);
  const rgoBtn = document.getElementById('rgo');
  let rgoSeen = false;
  const flSync = () => { const n = +(document.getElementById('pkCount')?.textContent || 0); fl.querySelector('#rgoN').textContent = n; fl.hidden = !n || rgoSeen || location.hash !== '#run'; };
  new IntersectionObserver(es => { rgoSeen = es[0].isIntersecting; flSync(); }).observe(rgoBtn);
  new MutationObserver(flSync).observe(document.getElementById('pkCount'), {childList: true, characterData: true, subtree: true});
  window.addEventListener('hashchange', () => { if (location.hash !== '#run') fl.remove(); }, {once: true});
  fl.querySelector('button').onclick = () => {
    const pw = document.getElementById('rpw');
    if (!pw.value.trim()) { pw.scrollIntoView({block: 'center', behavior: 'smooth'}); setTimeout(() => pw.focus(), 300); return; }
    rgoBtn.click(); document.getElementById('rmsg').scrollIntoView({block: 'center', behavior: 'smooth'});
  };
  flSync();
  document.getElementById('rgo').onclick = e => {
    if (!chosen.size) { msg('분석할 경기를 하나 이상 체크하세요.'); return; }
    if (chosen.size > 40) { msg('한 번에 40경기까지 고를 수 있습니다.'); return; }
    const n = chosen.size;
    const lines = {}; [...chosen].forEach(id => { if (byId[id]) lines[id] = lineOf(byId[id]); });
    send(e.target, {ids: [...chosen], lines}, () => { const t = `${n}경기 분석을 시작했습니다. 끝나면 경기 목록에 올라옵니다.`; chosen = new Set(); drawList(); drawChosen(); return t; });
  };
  document.getElementById('rcollect').onclick = e => {
    if (!picked.size) { msg('리그를 하나 이상 고르세요.'); return; }
    send(e.target, {leagues: [...picked], save_default: document.getElementById('rdef').checked},
      j => `리그 ${picked.size}개 경기 목록을 모으는 중입니다 (분석 없음)${j.saved_default ? ' · 기본 리그로 저장함' : ''}.`);
  };
  const label = x => x.status === 'completed'
    ? (x.conclusion === 'success' ? '<span class="tag hit">끝남</span>' : `<span class="tag miss">${x.conclusion === 'cancelled' ? '취소됨' : '실패'}</span>`)
    : x.status === 'in_progress' ? '<span class="tag value">분석 중</span>' : '<span class="tag wait">대기 중</span>';
  const when = s => { const d = new Date(s); return isNaN(d) ? '' : `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  async function status() {
    const el = document.getElementById('rstat');
    if (!el) { clearInterval(runPoll); return; }
    try {
      const r = await fetch('/api/run', {cache: 'no-store'});
      const j = await r.json();
      if (!j.configured) { el.innerHTML = '분석 요청 기능이 아직 설정되지 않았습니다 (Cloudflare 에 GH_TOKEN, RUN_PASSWORD 필요).'; return; }
      if (!j.runs.length) { el.textContent = '아직 실행 기록이 없습니다.'; return; }
      const busy = j.runs.some(x => x.status !== 'completed');
      const all = Object.fromEntries((M.matches || []).map(m => [m.id, m]));
      const kind = x => x.ids.length ? `분석 ${x.ids.length}경기` : x.named ? '목록 수집' : x.event === 'schedule' ? '자동 (6시·14시)' : '요청';
      const detail = x => !x.ids.length
        ? `<p class="small mute">${x.named ? '경기 목록만 모으는 실행이에요 (분석 없음).' : '이 기능을 넣기 전에 신청한 요청이라 경기 목록을 알 수 없어요.'}</p>`
        : `<ul class="run-ms">${x.ids.map(id => { const m = all[id]; return `<li>${m ? `<span class="num">${esc(m.kickoff.slice(5, 16).replace('-', '/'))}</span> ${esc(m.home)} <span class="mute">vs</span> ${esc(m.away)} <span class="lg">${esc(lgName(m))}</span>${m.status === 'analyzed' ? ' <span class="tag hit">분석 끝</span>' : ''}` : `<span class="mute">${esc(id)}</span>`}</li>`; }).join('')}</ul>`;
      el.innerHTML = `<div class="runs">${j.runs.map(x => `<details class="run" data-run="${esc(x.number)}" ${runOpen.has(String(x.number)) ? 'open' : ''}><summary><span class="num">#${esc(x.number)}</span><span>${kind(x)}</span><span class="num">${esc(when(x.created_at))}</span><span class="r">${label(x)}</span></summary>${detail(x)}</details>`).join('')}</div>
        <p class="small mute" style="margin:8px 0 0">${busy ? '분석이 끝나면 사이트가 1~2분 안에 새로 고쳐집니다. 이 화면은 15초마다 다시 확인합니다.' : '끝난 분석은 경기 목록에서 볼 수 있습니다.'}</p>`;
      el.querySelectorAll('details.run').forEach(d => d.ontoggle = () => { d.open ? runOpen.add(d.dataset.run) : runOpen.delete(d.dataset.run); });   // 15초마다 다시 그려도 펼친 칸 유지
    } catch (err) { el.textContent = '상태를 불러오지 못했습니다.'; }
  }
  clearInterval(runPoll);
  status();
  runPoll = setInterval(status, 15000);
}

/* ---------- 관리 ---------- */
async function renderAdmin() {
  if (READONLY) { view.innerHTML = '<section class="band"><div class="wrap"><h1>관리</h1><p class="lead">이 사이트는 읽기 전용입니다. 경기 수집·분석·채점은 GitHub Actions 가 하루 두 번 자동으로 하고, 바로 돌리려면 GitHub 저장소의 Actions 탭에서 "Run workflow" 를 누르세요.</p></div></section>'; return; }
  const ms = (await api('/api/matches')).matches.filter(m => m.status === 'pending');
  view.innerHTML = `<section class="band"><div class="wrap"><h1>관리</h1>
    <div class="sheet sec"><div>
      <div class="form"><label for="tok">관리자 토큰</label><input id="tok" type="password" autocomplete="off" value="${esc(store.get('aa_admin'))}"><button class="btn ghost" id="save">저장</button></div>
      <div class="form sec"><h2>경기 수집</h2>
        <label for="days">오늘부터 며칠</label><input id="days" type="number" min="1" max="14" value="3">
        <label for="lg">리그 (API-Football 번호, 비우면 전체)</label><input id="lg" placeholder="39">
        <label><input type="checkbox" id="light" style="width:auto"> 호출 절약 (상대 전적·직전 경기 생략)</label>
        <button class="btn" id="collect">수집</button></div>
      <div class="form sec"><h2>결과 자동 채점</h2><button class="btn" id="sync">끝난 경기 채점</button></div>
    </div><div>
      <div class="panel"><h2>분석 대기</h2>${ms.length ? `<table><tbody>${ms.map(m => `<tr><td>${esc(m.kickoff)}<br><b>${esc(m.home)} vs ${esc(m.away)}</b></td><td class="r"><button class="btn" data-run="${esc(m.id)}">분석</button></td></tr>`).join('')}</tbody></table>` : '<p class="mute">대기 중인 경기가 없습니다.</p>'}</div>
      <div class="panel"><h2>API 사용량</h2><div id="usage" class="small mute">토큰을 저장하면 보입니다.</div></div>
      <div class="panel"><h2>기록</h2><div id="log" class="log"></div></div>
    </div></div></div></section>`;
  const log = t => { document.getElementById('log').textContent = t; };
  const busy = async (btn, fn) => { btn.disabled = true; try { await fn(); } catch (e) { log(e.message); } btn.disabled = false; };
  document.getElementById('save').onclick = () => { store.set('aa_admin', document.getElementById('tok').value.trim()); usage(); log('저장했습니다.'); };
  document.getElementById('collect').onclick = e => busy(e.target, async () => {
    const r = await adminPost('/api/admin/collect', {days: +document.getElementById('days').value, league: document.getElementById('lg').value, light: document.getElementById('light').checked});
    log(r.log.join('\n')); renderAdmin();
  });
  document.getElementById('sync').onclick = e => busy(e.target, async () => { const r = await adminPost('/api/admin/sync'); log(`결과 ${r.settled}경기 채점`); });
  view.querySelectorAll('[data-run]').forEach(b => b.onclick = e => busy(e.target, async () => {
    log('분석 중… 분석가들이 따로 분석한 뒤 토론합니다 (1~2분).');
    await adminPost('/api/admin/analyze/' + encodeURIComponent(b.dataset.run), {engine: 'claude'});
    location.hash = '#m-' + encodeURIComponent(b.dataset.run);
  }));
  async function usage() {
    try { const u = await api('/api/admin/usage', {headers: {'X-Admin-Token': store.get('aa_admin')}});
      document.getElementById('usage').innerHTML = `API-Football 오늘 <b class="num">${esc(u.api_football.used_today)}</b> / ${esc(u.api_football.limit)}회<br>The Odds API 이번 달 <b class="num">${esc(u.odds_api.used_month)}</b> / ${esc(u.odds_api.limit)} 크레딧`;
    } catch (e) { document.getElementById('usage').textContent = e.message; }
  }
  if (store.get('aa_admin')) usage();
}

/* ---------- 쇼츠 (운영자 주소만) ----------
   고른 리그의 분석 끝난 경기 쇼츠(세로 영상)를 GitHub Actions 가 만들어 둔다 (tools/make_shorts_batch.py).
   여기서는 리그를 고르고, 영상을 미리 보고 내려받고, 유튜브 제목·설명을 복사한다. */
const krNames = it => krOf(it).map(k => k.name);
/* 제목: '홈 vs 원정'은 그대로 둔다 (회원 사이트가 이 부분으로 경기를 찾음). 한국 선수 팀이면 앞에 이름 */
const shortTitleOld = it => { const k = krNames(it); return `${k.length ? '🇰🇷 ' + k.join('·') + ' 소속팀 | ' : ''}${it.home} vs ${it.away} 승부 예측 | RAISE #shorts`; };
/* 12/1 사장님: 12/3 경기부터 제목·설명을 경기마다 다르게. 한국 선수 팀 경기는 더 강조. 빅매치·일반 경기도 각각 다른 문구 묶음.
   같은 경기는 몇 번 복사해도 같은 문구(경기 id로 고름). 제목의 '홈 vs 원정'은 절대 바꾸지 않는다(회원 사이트가 이걸로 경기를 찾음). */
const COPY_FROM = '2026-12-03';
const newCopy = it => String(it.kickoff || '').slice(0, 10) >= COPY_FROM;
const cHash = (str, salt = '') => { let h = 2166136261; for (const c of String(str) + salt) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
/* 12/3 문구 늘림: 12/4 킥오프부터 늘어난 문구 전체, 12/3 경기는 처음 문구 수(V1)만 → 이미 올린 쇼츠 문구가 바뀌지 않게 */
const COPY_V2 = '2026-12-04';
const V1N = new WeakMap();
const v1 = (arr, n) => (V1N.set(arr, n), arr);
const pickC = (arr, it, salt) => { const n = String(it.kickoff || '').slice(0, 10) < COPY_V2 ? (V1N.get(arr) || arr.length) : arr.length; return arr[cHash(it.id || it.home + it.away, salt) % n]; };
const isBigMatch = it => { const bh = popIs(it.home, POP_BIG) || popIs(it.home, POP_KR), ba = popIs(it.away, POP_BIG) || popIs(it.away, POP_KR); return (bh && ba) || [1, 4].includes(+it.league_id); };
const copyKind = it => krOf(it).length ? 'kr' : isBigMatch(it) ? 'big' : 'normal';
const krWho = it => krOf(it).map(k => k.name).join('·');
const krTeams = it => krOf(it).map(k => `${k.name}(${k.team})`).join(' · ');
const lgShort = it => String(it.league || '').split(' - ')[0].replace(/ (Regular Season|League Phase|Group Stage).*$/, '');
const T_POOL = {
  kr: [
    it => `🇰🇷 ${krWho(it)} 소속팀 경기 | ${it.home} vs ${it.away} 승부 예측 #shorts`,
    it => `🇰🇷 코리안리거 ${krWho(it)}의 팀은? ${it.home} vs ${it.away} 분석가 4명 예측 #shorts`,
    it => `${krWho(it)} 팬이라면 꼭 🇰🇷 ${it.home} vs ${it.away} 누가 이길까? #shorts`,
    it => `🔥 ${krWho(it)} 소속팀 출격 ${it.home} vs ${it.away} 미리 보기 | RAISE #shorts`,
    it => `🇰🇷 ${krWho(it)} 응원하는 날! ${it.home} vs ${it.away} 승부 예측 #shorts`,
    it => `🇰🇷 ${krWho(it)} 뛰는 경기 ${it.home} vs ${it.away} 결과는? #shorts`,
    it => `코리안리거 체크 🇰🇷 ${krWho(it)} | ${it.home} vs ${it.away} 예측 #shorts`,
    it => `🇰🇷 ${krWho(it)} 팀이 웃을까? ${it.home} vs ${it.away} 분석가 4명의 선택 #shorts`,
    it => `오늘 ${krWho(it)} 경기 🇰🇷 ${it.home} vs ${it.away} 18초 미리 보기 #shorts`,
    it => `🇰🇷 ${krWho(it)} 소속팀 승리할까? ${it.home} vs ${it.away} | RAISE #shorts`,
  ],
  big: [
    it => `⚡ 빅매치 ${it.home} vs ${it.away} 승자는? 분석가 4명의 예측 #shorts`,
    it => `🔥 ${it.home} vs ${it.away} 결과 미리 보기 | RAISE #shorts`,
    it => `${lgShort(it)} 빅매치! ${it.home} vs ${it.away} 누가 웃을까? #shorts`,
    it => `놓치면 안 될 경기 ⚽ ${it.home} vs ${it.away} 승부 예측 #shorts`,
    it => `${it.home} vs ${it.away} 빅매치 승자는 누구? 18초 예측 #shorts`,
    it => `⚡ 이번 주 최고의 맞대결 ${it.home} vs ${it.away} 예측 #shorts`,
    it => `${lgShort(it)} 주목 경기 🔥 ${it.home} vs ${it.away} 분석가 예측 #shorts`,
    it => `빅매치 미리 보기 ⚽ ${it.home} vs ${it.away} 누가 웃을까? | RAISE #shorts`,
  ],
  normal: [
    it => `${it.home} vs ${it.away} 승부 예측 | RAISE #shorts`,
    it => `⚽ ${it.home} vs ${it.away} 어디가 이길까? 분석가 4명의 선택 #shorts`,
    it => `${lgShort(it)} ${it.home} vs ${it.away} 미리 보기 | 승무패·언더오버 #shorts`,
    it => `18초 요약 ⚽ ${it.home} vs ${it.away} 승부 예측 #shorts`,
    it => `이번 경기 ${it.home} vs ${it.away} 누가 이길까? | RAISE #shorts`,
    it => `${it.home} vs ${it.away} 분석가 4명의 최종 선택은? #shorts`,
    it => `⚽ ${lgShort(it)} ${it.home} vs ${it.away} 승무패 예측 #shorts`,
    it => `${it.home} vs ${it.away} 골은 몇 골? 언더오버까지 예측 #shorts`,
    it => `경기 전 체크 ⚽ ${it.home} vs ${it.away} | RAISE 예측 #shorts`,
    it => `${it.home} vs ${it.away} 토론 끝에 고른 결과는? #shorts`,
  ],
};
v1(T_POOL.kr, 5); v1(T_POOL.big, 4); v1(T_POOL.normal, 5);
const D_LEAD = {
  kr: [
    it => `🇰🇷 ${krTeams(it)} 소속팀 경기예요!\n코리안리거를 응원하면서 분석가 4명의 예측도 확인해 보세요.`,
    it => `🇰🇷 오늘의 코리안리거: ${krTeams(it)}\n분석가 4명은 이 경기를 어떻게 봤을까요?`,
    it => `🇰🇷 ${krWho(it)} 소속팀 경기 놓치지 마세요!\n처음 판단과 토론 뒤 최종 선택까지 18초에 담았어요.`,
    it => `🇰🇷 ${krTeams(it)}\n코리안리거 소속팀이 이길까요? 분석가 4명의 생각을 확인해 보세요.`,
    it => `🇰🇷 ${krWho(it)} 응원하는 분들 주목!\n이 경기 승무패와 언더·오버 예측을 한눈에 보세요.`,
  ],
  big: [
    it => `⚡ 이번 라운드 빅매치!\n분석가 4명이 따로 분석하고 토론해서 낸 예측이에요.`,
    it => `🔥 모두가 기다린 경기, ${it.home} vs ${it.away}\n승무패와 언더·오버 예측을 한눈에 보세요.`,
    it => `⚽ 결과가 궁금한 그 경기!\n분석가들의 처음 판단이 토론 뒤 어떻게 바뀌었는지도 담았어요.`,
    it => `⚡ ${it.home} vs ${it.away}, 이번 주 가장 뜨거운 맞대결!\n분석가 4명은 누구 손을 들어 줬을까요?`,
    it => `🔥 빅매치 미리 보기\n서로 다른 자료를 본 분석가 4명의 예측을 18초에 담았어요.`,
  ],
  normal: [
    it => `⚽ 분석가 4명이 따로 분석하고 토론해서 낸 예측이에요.`,
    it => `⚽ 승무패와 언더·오버, 18초 만에 확인하세요.`,
    it => `⚽ 이 경기, 분석가들은 처음에 어떻게 봤고 최종엔 뭘 골랐을까요?`,
    it => `⚽ 경기 전에 미리 보는 RAISE 분석가 예측이에요.`,
    it => `⚽ ${it.home} vs ${it.away}, 분석가 4명은 어떻게 봤을까요?`,
    it => `⚽ 따로 분석하고, 토론하고, 다시 고른 예측을 18초에 담았어요.`,
  ],
};
v1(D_LEAD.kr, 3); v1(D_LEAD.big, 3); v1(D_LEAD.normal, 4);
/* 12/9: 유튜브 유입 검색어(축구분석, K리그 분석, 국내축구분석, 미국축구분석)에 맞춘 리그별 검색어. '승무패'는 토토 상품명이라 넣지 않음 */
const SEARCH_KW = it => { const lg = String(it.league || '');
  return /^K리그/.test(lg) ? ['K리그 분석', '국내축구분석'] : /^MLS/.test(lg) ? ['미국축구분석', 'MLS 분석'] : []; };
/* 12/11 주마다 바뀌는 제목 (tools/make_short.py 주간 테마와 같은 주 번호: 2026-12-07(월)부터 센 주 % 4).
   유튜브가 '똑같은 자동 영상'으로 보지 않게 영상 디자인과 제목 말투를 매주 같이 바꾼다. 제목의 '홈 vs 원정'은 그대로 */
const THEME_FROM = '2026-12-11';
const weekNo = it => { const d = String(it.kickoff || '').slice(0, 10); if (d < THEME_FROM) return -1;
  return Math.floor((Date.parse(d + 'T00:00:00Z') - Date.parse('2026-12-07T00:00:00Z')) / (7 * 864e5)) % 4; };
const WEEK_T = [
  {  /* 0 night: 숫자로 묻기 (영상 첫 화면 'OO 42%? 믿어도 될까?') */
    kr: [it => `${krWho(it)} 소속팀 승리 확률은? ${it.home} vs ${it.away} 숫자로 보기 #shorts`,
         it => `🇰🇷 ${krWho(it)} 팀 몇 %? ${it.home} vs ${it.away} 데이터 예측 #shorts`],
    big: [it => `${it.home} vs ${it.away} 승리 확률 공개 📊 빅매치 데이터 분석 #shorts`,
          it => `📊 확률로 보는 빅매치 ${it.home} vs ${it.away} #shorts`],
    normal: [it => `${it.home} vs ${it.away} 확률 믿어도 될까? 📊 #shorts`,
             it => `📊 숫자로 보는 ${it.home} vs ${it.away} 경기 분석 #shorts`,
             it => `${it.home} vs ${it.away} 승리 확률 몇 %? 분석가 4명 데이터 #shorts`]},
  {  /* 1 sunset: 결말 궁금증 */
    kr: [it => `🇰🇷 ${krWho(it)} 출격! ${it.home} vs ${it.away} 결말은? #shorts`,
         it => `${krWho(it)} 소속팀 웃을까 울까 ${it.home} vs ${it.away} #shorts`],
    big: [it => `${it.home} vs ${it.away} 이 경기의 결말은? 🔥 #shorts`,
          it => `🔥 ${it.home} vs ${it.away} 끝나고 웃는 팀은? #shorts`],
    normal: [it => `${it.home} vs ${it.away} 결말 미리 보기 🎬 #shorts`,
             it => `🎬 ${it.home} vs ${it.away} 마지막에 웃는 팀은? #shorts`,
             it => `${it.home} vs ${it.away} 어떻게 끝날까? 분석가 예측 #shorts`]},
  {  /* 2 noir: 골 수 */
    kr: [it => `🇰🇷 ${krWho(it)} 팀 경기 골 터질까? ${it.home} vs ${it.away} #shorts`,
         it => `${krWho(it)} 소속팀 경기 몇 골? ${it.home} vs ${it.away} 언더오버 #shorts`],
    big: [it => `⚽ ${it.home} vs ${it.away} 골 폭죽 터질까? 빅매치 분석 #shorts`,
          it => `${it.home} vs ${it.away} 몇 골 나올까? 빅매치 미리 보기 #shorts`],
    normal: [it => `⚽ ${it.home} vs ${it.away} 골 터질까? 언더오버 예측 #shorts`,
             it => `${it.home} vs ${it.away} 몇 골 나올까? 분석가 4명 예측 #shorts`,
             it => `골 많을까 적을까 ⚽ ${it.home} vs ${it.away} #shorts`]},
  null,  /* 3 pitch: 예전 초록 영상과 예전 문구(T_POOL) */
];
/* 12/26 영상 모양 4가지(tools/short_formats.py)에 맞춘 제목. '언더오버' 말은 안 씀. '홈 vs 원정'은 그대로 */
const FMT_T = {
  talk: [it => `분석가 셋이 붙었다 💬 ${it.home} vs ${it.away} #shorts`, it => `${it.home} vs ${it.away} 누구 말이 맞을까? 💬 #shorts`, it => `💬 ${it.home} vs ${it.away} 분석가 토론 엿보기 #shorts`],
  quiz: [it => `축구 퀴즈 ❓ ${it.home} vs ${it.away} 맞대결, 몇 번 이겼을까? #shorts`, it => `❓ 3초 안에 맞혀 보세요 ${it.home} vs ${it.away} #shorts`, it => `${it.home} vs ${it.away} 퀴즈! 축구 팬이면 안다 #shorts`],
  score: [it => `우리 예측 몇 개나 맞았을까? 다음은 ${it.home} vs ${it.away} #shorts`, it => `${lgShort(it)} 예측 채점 ⭕❌ 그리고 ${it.home} vs ${it.away} #shorts`, it => `틀린 것도 공개 ⭕❌ 이번엔 ${it.home} vs ${it.away} #shorts`],
  korea: [it => `🇰🇷 ${krWho(it)} 팀 이길 수 있을까? ${it.home} vs ${it.away} #shorts`, it => `🇰🇷 ${krWho(it)} 출격! ${it.home} vs ${it.away} #shorts`],
};
const FMT_NAME = {talk: '💬 토론형', quiz: '❓ 퀴즈형', score: '⭕ 채점형', korea: '🇰🇷 한국 선수형'};
const shortTitleBase = it => { if (FMT_T[it.fmt]) return pickC(FMT_T[it.fmt], it, 'f')(it); const w = weekNo(it); if (w >= 0 && WEEK_T[w]) return pickC(WEEK_T[w][copyKind(it)], it, 't' + w)(it);
  return newCopy(it) ? pickC(T_POOL[copyKind(it)], it, 't')(it) : shortTitleOld(it); };
const shortTitle = it => {
  const t = shortTitleBase(it), kw = SEARCH_KW(it)[0];
  if (!kw || t.includes(kw)) return t;
  const add = t.replace(/\s*#shorts\s*$/, '') + ` | ${kw} #shorts`;
  return add.length <= 100 ? add : t;   // 유튜브 제목 100자 제한
};
/* 경기 분석 페이지 주소 (tools/export_static.py match_slug 와 같은 규칙, 한글은 %인코딩 → 설명란에서 끊기지 않게) */
const shortUrl = it => 'https://raise-fulltime.com/yt/' + encodeURIComponent(`${it.home}-vs-${it.away}-${(it.kickoff || '').slice(0, 10)}`.replace(/[^0-9A-Za-z가-힣]+/g, '-').replace(/^-+|-+$/g, ''));
const DOMESTIC = /K리그|J1|J2|일왕배|A리그|AFC/;
const hTag = t => '#' + String(t || '').replace(/[^0-9A-Za-z가-힣]/g, '');
const shortTags = it => {
  const k = krOf(it);
  const lg = String(it.league || '');
  const base = [...k.map(x => hTag(x.name)), ...k.map(x => hTag(KR_TEAM_TAG[x.team])), hTag(lg), DOMESTIC.test(lg) ? '#국내축구' : '#해외축구', '#축구', '#승부예측', '#축구분석'];
  if (k.length) base.push('#코리안리거');
  base.push(...SEARCH_KW(it).map(hTag));   // 12/9: #K리그분석 #국내축구분석 / #미국축구분석 #MLS분석
  base.push('#레이즈풀타임');   /* 유튜브에서 한글 '레이즈풀타임'으로도 찾히게 (11/29) */
  return [...new Set(base)].join(' ');
};
/* 12/8: 인스타·네이버 클립은 해시태그 5개까지 → 한국 선수, 홈팀, 원정팀, 리그, 국내/해외축구 중 앞 4개 + #레이즈풀타임 */
const tags5 = it => {
  const lg = String(it.league || '');
  const pool = [...krOf(it).map(x => hTag(x.name)), hTag(it.home), hTag(it.away), hTag(lg), DOMESTIC.test(lg) ? '#국내축구' : '#해외축구', '#축구']
    .filter(t => t && t !== '#' && t !== '#레이즈풀타임');
  return [...new Set(pool)].slice(0, 4).concat('#레이즈풀타임').join(' ');
};
/* 유튜브 '태그' 칸용 (쉼표로 구분, # 없이) */
const ytTagList = it => {
  const k = krOf(it);
  const lg = String(it.league || '');
  return [...new Set([...k.map(x => x.name), ...k.map(x => x.name + ' 경기'), ...k.map(x => x.team), it.home, it.away, `${it.home} ${it.away}`, lg, DOMESTIC.test(lg) ? '국내축구' : '해외축구', '축구분석', '축구 분석', ...SEARCH_KW(it), '축구 예측', '승부 예측', 'RAISE', '레이즈풀타임', '레이즈 풀타임'].filter(Boolean))].join(', ');
};
const shortDescOld = it => `${krNames(it).length ? '🇰🇷 ' + krOf(it).map(k => `${k.name}(${k.team})`).join(' · ') + '\n' : ''}${it.league} · ${(it.kickoff || '').slice(5, 16).replace('-', '/')} KST\n${shortUrl(it)}\n\n※ 예측은 참고용이에요. 도박 문제 상담 1336\n\n${shortTags(it)} #shorts`;
const instaCapOld = it => `${krNames(it).length ? '🇰🇷 ' + krNames(it).join('·') + ' 소속팀 경기\n' : ''}${it.home} vs ${it.away} 승부 예측\n${it.league} · ${(it.kickoff || '').slice(5, 16).replace('-', '/')} KST\n🔗 분석 전체는 프로필 링크에서\n\n※ 예측은 참고용이에요. 도박 문제 상담 1336\n\n${tags5(it)}`;
const shortDesc = it => newCopy(it)
  ? `${pickC(D_LEAD[copyKind(it)], it, 'd')(it)}\n\n${it.league} · ${(it.kickoff || '').slice(5, 16).replace('-', '/')} KST\n👉 경기 분석 전체 보기 ${shortUrl(it)}\n\n※ 예측은 참고용이에요. 도박 문제 상담 1336\n\n${shortTags(it)} #shorts`
  : shortDescOld(it);
const IG_END = v1(['🔗 분석 전체는 프로필 링크에서', '🔗 자세한 분석은 프로필 링크 확인!', '🔗 분석가 4명의 토론 내용은 프로필 링크에서', '🔗 경기 분석 전체는 프로필 링크 클릭', '🔗 토론 과정이 궁금하면 프로필 링크로'], 3);
const instaCap = it => {
  if (!newCopy(it)) return instaCapOld(it);
  const k = copyKind(it);
  const head = k === 'kr' ? pickC(v1([`🇰🇷 ${krWho(it)} 소속팀 경기!`, `🇰🇷 코리안리거 ${krWho(it)} 응원하는 날`, `🇰🇷 ${krWho(it)} 팬 모여라`, `🇰🇷 ${krWho(it)} 뛰는 경기 체크`, `🇰🇷 오늘의 코리안리거 ${krWho(it)}`, `🇰🇷 ${krWho(it)} 팀 승리할까?`], 3), it, 'ih')
    : k === 'big' ? pickC(v1(['⚡ 이번 라운드 빅매치', '🔥 놓치면 안 될 경기', '⚽ 모두가 기다린 맞대결', '⚡ 이번 주 최고의 맞대결', '🔥 빅매치 승자는?', '⚽ 주목할 경기'], 3), it, 'ih') : pickC(v1(['⚽ 경기 전 미리 보기', '⚽ 이 경기 누가 이길까?', '⚽ 분석가 4명의 선택은?', '⚽ 오늘의 경기 예측', '⚽ 승무패·언더오버 한눈에', '⚽ 토론 끝에 고른 결과는?'], 3), it, 'ih');
  return `${head}\n${it.home} vs ${it.away} 승부 예측\n${it.league} · ${(it.kickoff || '').slice(5, 16).replace('-', '/')} KST\n${k === 'kr' ? krTeams(it) + '\n' : ''}${pickC(IG_END, it, 'ie')}\n\n※ 예측은 참고용이에요. 도박 문제 상담 1336\n\n${tags5(it)}`;
};
/* 네이버 클립 글 (12/7): 프로필 링크가 없어서 '레이즈풀타임' 검색 안내, 해시태그는 5개까지 (12/8 클립 제한) */
const naverCap = it => {
  const head = instaCap(it).split('\n')[0];
  const k = copyKind(it);
  const tags = tags5(it);   // 12/8: 네이버 클립은 해시태그 5개까지
  return `${head}\n${it.home} vs ${it.away} 승부 예측\n${it.league} · ${(it.kickoff || '').slice(5, 16).replace('-', '/')} KST\n${k === 'kr' ? krTeams(it) + '\n' : ''}🔎 전체 분석은 네이버에서 '레이즈풀타임' 검색\n\n※ 예측은 참고용이에요. 도박 문제 상담 1336\n\n${tags}`;
};
/* 쇼츠 추천 순위 (11/28): 유튜브 리서치에서 본 검색 수요 기준. 국가대표 > 한국 선수 팀 > 빅클럽 맞대결·챔스 > K리그 인기 팀.
   점수만 매기고 고르는 건 운영자가 한다. 이미 채널에 올린 경기는 순위에서 뺀다. */
const POP_LEAGUE = {1: 60, 4: 45, 2: 40, 39: 35, 292: 30, 140: 25, 78: 20, 135: 20, 3: 18, 848: 12, 61: 15, 293: 12, 253: 12, 98: 10, 40: 8, 88: 6, 99: 5, 188: 5};
const POP_BIG = ['아스널', '첼시', '리버풀', '맨체스터 시티', '맨체스터 유나이티드', '토트넘', '레알 마드리드', '바르셀로나', '아틀레티코 마드리드',
  '바이에른 뮌헨', '도르트문트', '레버쿠젠', '파리 생제르맹', 'PSG', '인테르', 'AC 밀란', '유벤투스', '나폴리', 'LAFC', '인터 마이애미'];
const POP_KR = ['FC 서울', '울산', '전북', '포항', '수원', '대전', '광주'];   /* K리그 검색 많은 팀 (이름 앞부분으로 비교) */
const popIs = (name, list) => list.some(t => String(name || '').startsWith(t));
let POP_YT = {};   /* 우리 채널 조회수 평균 (shorts index.json 의 yt_stats: 하루 두 번 갱신) */
/* 평균 대비 몇 배인지로 가감점: 2배면 +20, 절반이면 −20 (리그는 영상 3개, 팀은 2개 이상일 때만) */
const ytBonus = (pair, min) => pair && pair[1] >= min && POP_YT.overall ? Math.max(-20, Math.min(30, Math.round(20 * Math.log2(Math.max(pair[0], 0.5) / POP_YT.overall)))) : 0;
function popScore(it) {
  const why = [];
  let s = POP_LEAGUE[+it.league_id] ?? 5;
  const kr = krOf(it); if (kr.length) { s += 50; why.push('🇰🇷 ' + kr.map(k => k.name).join('·')); }
  const bh = popIs(it.home, POP_BIG) || popIs(it.home, POP_KR), ba = popIs(it.away, POP_BIG) || popIs(it.away, POP_KR);
  if (bh && ba) { s += 35; why.push('빅매치'); } else if (bh || ba) { s += 12; why.push('인기 팀'); }
  if ([1, 4, 2].includes(+it.league_id)) why.push(it.league);
  /* 우리 채널 반응: 이 리그·두 팀의 지난 쇼츠 평균 조회수 */
  const yl = ytBonus((POP_YT.leagues || {})[it.league], 3);
  const yteam = Math.max(ytBonus((POP_YT.teams || {})[it.home], 2), ytBonus((POP_YT.teams || {})[it.away], 2));
  if (yl || yteam) { s += yl + yteam; if (yl + yteam >= 10) why.push('📊 우리 채널 반응 좋음'); else if (yl + yteam <= -10) why.push('우리 채널 반응 낮음'); }
  /* 네이버 검색량 (두 팀 합, 기준 '토트넘' = 1.0): 많이 찾는 경기일수록 최대 +40 */
  if (it.search != null) { s += Math.min(40, Math.round(it.search * 25)); if (it.search >= 0.3) why.push(`🔎 검색 ${it.search >= 1 ? '아주 많음' : '많음'}`); }
  const h = (Date.parse(String(it.kickoff || '').slice(0, 16).replace(' ', 'T') + ':00+09:00') - Date.now()) / 3600e3;   /* '2026-11-28 16:30 KST' */
  if (h > 2 && h <= 30) { s += 10; why.push('오늘·내일 경기'); } else if (h <= 2) s -= 30;   /* 너무 임박하면 올려도 볼 시간이 없음 */
  /* 12/9: 박빙 (우리 분석 1·2위 차 10%p 미만) — 점수는 그대로, 표시만 */
  const pr = POP_PROBS[it.id];
  if (pr) { const v = ['home', 'draw', 'away'].map(k => pr[k] || 0).sort((x, y) => y - x); if (v[0] - v[1] < 0.10) why.push('⚖️ 박빙'); }
  return {s, why};
}
let POP_PROBS = {};
/* 12/9: 추천 이유 칩 색 (리그·한국 선수·빅매치·인기 팀·채널 반응·검색·오늘내일·박빙) */
const whyCls = (w, i) => i === 0 ? 'lg' : w.startsWith('🇰🇷') ? 'kr' : w === '빅매치' ? 'big' : w === '인기 팀' ? 'pop'
  : w.includes('채널 반응 좋음') ? 'yt' : w.includes('채널 반응 낮음') ? 'ytl' : w.startsWith('🔎') ? 'sr' : w.startsWith('오늘') ? 'day' : w.includes('박빙') ? 'close' : '';
async function renderShorts() {
  const [L, S, MM] = await Promise.all([api('/api/leagues'), fetch('/api/shorts', {cache: 'no-store'}).then(r => r.ok ? r.json() : Promise.reject(new Error('쇼츠 목록을 불러오지 못했어요 (' + r.status + ')'))),
    api('/api/matches').catch(() => ({matches: []}))]);
  const items = (S.index && S.index.items) || [];
  POP_YT = (S.index && S.index.yt_stats) || {};
  POP_PROBS = Object.fromEntries((MM.matches || []).filter(m => m.probs).map(m => [m.id, m.probs]));
  /* 쇼츠 상태: 사이트 기준점과 영상 기준점이 다르면 '새로 만드는 중', 최근 다시 만들었으면 '다시 만듦' */
  const nowLine = Object.fromEntries((MM.matches || []).map(m => [m.id, m.line]));
  let lw = {}; try { lw = JSON.parse(store.get('aa_line_wait') || '{}') || {}; } catch (e) {}
  const want = it => { const w = lw[it.id]; return w && Date.now() - w.t < 60 * 60e3 ? +w.line : (nowLine[it.id] != null ? +nowLine[it.id] : null); };
  const shState = it => {
    const w = want(it);
    if (w != null && it.line != null && +it.line !== w) return `<span class="sh-st wait">🔄 기준점 ${esc(w)} 쇼츠 만드는 중 · 몇 분 뒤 새로고침</span>`;
    if (it.remade_at && Date.now() - Date.parse(it.remade_at.replace(' KST', '+09:00').replace(' ', 'T')) < 48 * 3600e3)
      return `<span class="sh-st new">✅ 새로 만듦 ${esc(it.remade_at.slice(5, 16))} · ${esc(it.remade_why || '')} · 이미 올렸다면 다시 받아서 올리세요</span>`;
    return `<span class="sh-st ok">✓ 최신${it.line != null ? ` · 기준 ${esc(it.line)}` : ''}</span>`;
  };
  let picked = new Set((S.leagues || []).map(Number));
  const groups = [...new Set(L.leagues.map(l => l.group))];
  const byDay = {};
  items.forEach(it => { const d = (it.kickoff || '').slice(0, 10); (byDay[d] = byDay[d] || []).push(it); });
  const wd = d => '일월화수목금토'[new Date(d + 'T00:00:00+09:00').getDay()];
  const recRank = {};   // 12/4: 추천 TOP 10 경기는 목록에서도 '쇼츠 추천 n위' 표시
  const row = (it, i) => `<li class="sh-row${recRank[i] ? ' sh-rec' : ''}" id="shrow${i}">
      <div class="sh-info"><span class="sh-meta"><span class="num">${esc((it.kickoff || '').slice(11, 16))}</span><span>${esc(it.league)}</span>${krBadge(it)}</span>
        <b class="sh-teams"><span>${esc(it.home)}</span> <span class="mute">vs</span> <span>${esc(it.away)}</span>${recRank[i] ? ` <span class="sh-recb"><i>★</i>쇼츠 추천 ${recRank[i]}위</span>` : ''}</b>${shState(it)}</div>
      <div class="sh-act">
        <button type="button" class="btn ghost" data-play="${i}">미리보기</button>
        <a class="btn" href="/api/shorts/file/${encodeURIComponent(it.file)}" download>🎬 영상 받기 <span class="num small">${(it.bytes / 1048576).toFixed(1)}MB</span></a>
        ${it.thumb ? `<a class="btn ghost" href="/api/shorts/file/${encodeURIComponent(it.thumb)}" download>🖼 썸네일 받기</a>` : ''}
        <button type="button" class="btn ghost" data-copy="${i}">유튜브 글 복사</button>
        <button type="button" class="btn ghost" data-insta="${i}">인스타 글 복사</button>
        <button type="button" class="btn ghost" data-naver="${i}">네이버 글 복사</button>
        <button type="button" class="btn ghost" data-story="${i}" title="인스타 스토리 링크 스티커에 붙여 넣을 주소">🔗 스토리 링크 복사</button>
        <button type="button" class="btn ghost" data-tags="${i}">태그 복사</button>
        <button type="button" class="btn ghost" data-pin="${i}" title="올린 뒤 이 문구로 댓글을 달고 ⋮ → 고정">📌 고정 댓글 복사</button>
      </div>
      <div class="sh-video" id="shv${i}" hidden></div></li>`;
  /* 추천 순위 TOP 10 (이미 올린 경기 제외) */
  const yt = await ytItems().catch(() => []);
  const up = it => !!ytFor(yt, it);
  const ranked = items.map((it, i) => ({it, i, ...popScore(it)})).filter(x => !up(x.it)).sort((a, b) => b.s - a.s).slice(0, 10);
  ranked.forEach((x, k) => { recRank[x.i] = k + 1; });
  const topHtml = ranked.length ? `<div class="panel sh-top"><h2>📈 올릴 경기 추천 TOP 10 <span class="small mute">검색 수요 기준${POP_YT.videos ? ` + 우리 채널 조회수(영상 ${POP_YT.videos}개, 평균 ${Math.round(POP_YT.overall)}회)` : ''} · 이미 올린 경기는 빠져요</span></h2>
      <ol class="sh-rank">${ranked.map(x => `<li><a href="#shrow${x.i}"><span class="sh-rk-t"><span class="num">${esc((x.it.kickoff || '').slice(5, 16).replace('-', '/'))}</span> <b><span class="nw">${esc(x.it.home)}</span> vs <span class="nw">${esc(x.it.away)}</span></b></span>
        <span class="sh-rk-w">${[esc(x.it.league), ...x.why.filter(w => w !== x.it.league).map(esc)].map((w, j) => `<span class="w-${whyCls(w, j)}">${w}</span>`).join('')}</span></a></li>`).join('')}</ol>
      <p class="small mute">누르면 아래 그 경기로 이동해요. 하루 3~4개 고르는 걸 추천해요.</p></div>` : '';
  /* 주간 성적표 (12/1): 매주 월요일 10시 자동. 최신 1개를 맨 위에, 지난 주는 접어서 */
  const WK = S.weekly || [];
  const wkRow = (w, j) => `<li class="sh-row wk-row" id="wkrow${j}">
      <div class="sh-info"><span class="sh-meta"><span class="wk-badge">주간</span><span>${esc(w.range)}</span></span>
        <b class="sh-teams">지난주 ${esc(w.n)}경기 · 승무패 <span class="num">${(w.h1 / Math.max(w.n, 1) * 100).toFixed(1)}%</span>${w.best ? ` · BEST DAY <span class="num">${esc(w.best.date.slice(5).replace('-', '/'))}(${'일월화수목금토'[new Date(w.best.date + 'T00:00:00').getDay()]}) ${w.best.n ? (w.best.h / w.best.n * 100).toFixed(1) + '%' : ''}</span>${w.best.n ? ` <span class="small mute">${esc(w.best.h)}/${esc(w.best.n)}</span>` : ''}` : ''}</b>
        <span class="sh-st ok">만든 시각 ${esc((w.made_at || '').slice(5, 16))}${(w.carry || []).length ? ` · 결과 대기 ${w.carry.length}경기는 다음 주로` : ''}</span></div>
      <div class="sh-act">
        <button type="button" class="btn ghost" data-wplay="${j}">미리보기</button>
        <a class="btn" href="/api/shorts/file/${encodeURIComponent(w.file)}" download>🎬 영상 받기 <span class="num small">${(w.bytes / 1048576).toFixed(1)}MB</span></a>
        <a class="btn ghost" href="/api/shorts/file/${encodeURIComponent(w.thumb)}" download>🖼 썸네일 받기</a>
        <button type="button" class="btn ghost" data-wcopy="${j}">유튜브 글 복사</button>
        <button type="button" class="btn ghost" data-winsta="${j}">인스타 글 복사</button>
        <button type="button" class="btn ghost" data-wstory="${j}" title="인스타 스토리 링크 스티커에 붙여 넣을 주소">🔗 스토리 링크 복사</button>
        <button type="button" class="btn ghost" data-wtags="${j}">태그 복사</button>
      </div>
      <div class="sh-video" id="wkv${j}" hidden></div></li>`;
  const wkHtml = WK.length ? `<div class="panel wk-panel"><h2>📊 주간 성적표 <span class="small mute">매주 월요일 10시 자동 · 지난주 월 09:00 ~ 이번 주 월 08:00 경기</span></h2>
      <ul class="sh-list">${wkRow(WK[0], 0)}</ul>
      ${WK.length > 1 ? `<details><summary class="small">지난 성적표 ${WK.length - 1}개</summary><ul class="sh-list">${WK.slice(1).map((w, j) => wkRow(w, j + 1)).join('')}</ul></details>` : ''}</div>`
    : `<div class="panel wk-panel"><h2>📊 주간 성적표</h2><p class="small mute">매주 월요일 10시에 지난주 성적표 영상이 여기에 올라와요.</p></div>`;
  let idx = 0;
  view.innerHTML = `<section class="band"><div class="wrap"><h1>쇼츠</h1>
    <p class="lead mute">고른 리그의 분석 끝난 경기(킥오프 3일 안)를 세로 영상으로 자동으로 만들어요. 분석이 실행될 때마다 새로 만들어지고, 킥오프가 지나면 목록에서 빠져요.</p>
    ${wkHtml}
    ${topHtml}
    <div class="panel"><h2>영상 <span class="small mute">${items.length}개 · 만든 시각 ${esc((S.index && S.index.made_at) || '-')}</span></h2>
      ${items.length ? Object.keys(byDay).sort().map((d, di) => `<div class="sh-dayblk d${di % 2}">${dayHead(d, 'h3', 'sh-day')}<ul class="sh-list">${byDay[d].map(it => row(it, idx++)).join('')}</ul></div>`).join('')
        : '<p class="mute">아직 만든 영상이 없어요. 다음 분석이 끝나면 여기에 올라와요.</p>'}
    </div>
    <details class="panel"><summary><b>쇼츠 만들 리그</b> <span class="small mute">${picked.size}개 선택</span></summary>
      <p class="small mute">저장하면 다음 분석 실행부터 적용돼요.</p>
      ${groups.map(g => `<fieldset class="lgroup"><legend>${esc(g)}</legend><div class="chips">
        ${L.leagues.filter(l => l.group === g).map(l => `<button type="button" class="chip pickchip" data-sl="${l.id}" aria-pressed="${picked.has(l.id)}">${esc(l.name)}</button>`).join('')}
      </div></fieldset>`).join('')}
      <p class="inline"><button class="btn" id="shSave" type="button">리그 저장</button><span id="shMsg" class="small mute" role="status"></span></p>
    </details>
    <div class="panel small mute"><b>올리는 방법</b><br>1. 영상 받기 (+ 썸네일 받기) → 2. 유튜브 앱에서 쇼츠 올리기 (썸네일은 '썸네일 수정 → 갤러리'에서 받은 그림 고르기) → 3. 음악은 유튜브 안의 무료 음악으로 → 4. '유튜브 글 복사'한 글 붙여넣기 (인스타 릴스는 '인스타 글 복사', 네이버 클립은 '네이버 글 복사')<br>페이스북은 인스타 계정 센터에서 '릴스 자동 공유'를 켜 두면 인스타에 올릴 때 같이 올라가요.<br>같은 모양 영상을 하루에 너무 많이 올리면 유튜브가 자동 생성 영상으로 보고 수익 창출을 막을 수 있어요. 큰 경기 위주로 골라 올리세요.</div>
  </div></section>`;
  view.querySelectorAll('[data-sl]').forEach(b => b.onclick = () => {
    const id = +b.dataset.sl; picked.has(id) ? picked.delete(id) : picked.add(id); b.setAttribute('aria-pressed', picked.has(id));
  });
  document.getElementById('shSave').onclick = async e => {
    const msg = document.getElementById('shMsg'); e.target.disabled = true; msg.textContent = '저장 중…';
    try {
      const r = await fetch('/api/shorts/leagues', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({leagues: [...picked]})});
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || '저장 실패 ' + r.status);
      msg.textContent = `${j.leagues.length}개 리그를 저장했어요. 다음 분석부터 적용돼요.`;
    } catch (err) { msg.textContent = err.message; }
    e.target.disabled = false;
  };
  view.querySelectorAll('[data-play]').forEach(b => b.onclick = () => {
    const i = +b.dataset.play, box = document.getElementById('shv' + i), it = items[i];
    if (box.hidden) { box.innerHTML = `<video controls playsinline preload="metadata" src="/api/shorts/file/${encodeURIComponent(it.file)}"></video>`; box.hidden = false; b.textContent = '닫기'; }
    else { box.innerHTML = ''; box.hidden = true; b.textContent = '미리보기'; }
  });
  /* 12/4: 유튜브 고정 댓글 (참여 유도 → 추천에 유리). 올린 뒤 댓글로 달고 ⋮ → 고정 */
  const pinText = it => `여러분 예측은? 👇\n${it.home} 승 / 무승부 / ${it.away} 승 중 하나만 댓글로!\n경기 끝나면 주간 성적표에서 누가 맞혔는지 공개해요 🔔`;
  view.querySelectorAll('[data-pin]').forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(pinText(items[+b.dataset.pin])); toast('고정 댓글 문구를 복사했어요. 영상 댓글에 붙여넣고 ⋮ → 고정을 누르세요.'); }
    catch (e) { toast('복사하지 못했어요. 브라우저 권한을 확인해 주세요.'); }
  });
  view.querySelectorAll('[data-tags]').forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(ytTagList(items[+b.dataset.tags])); toast('유튜브 태그를 복사했어요. 업로드 화면 "태그" 칸에 붙여넣으세요.'); }
    catch { toast('복사하지 못했어요. 브라우저가 막았을 수 있어요.'); }
  });
  view.querySelectorAll('[data-insta]').forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(instaCap(items[+b.dataset.insta])); toast('인스타 릴스 글을 복사했어요.'); }
    catch { toast('복사하지 못했어요. 브라우저가 막았을 수 있어요.'); }
  });
  /* 12/9: 추천 TOP 10 을 누르면 그 경기로 스크롤 (#shrow 로 주소를 바꾸면 다른 화면으로 넘어가 버려서) */
  view.querySelectorAll('.sh-rank a[href^="#shrow"]').forEach(a => a.onclick = e => {
    e.preventDefault();
    const el = document.getElementById(a.getAttribute('href').slice(1));
    if (!el) return;
    el.scrollIntoView({behavior: 'smooth', block: 'start'});
    el.classList.remove('sh-flash'); void el.offsetWidth; el.classList.add('sh-flash');
  });
  view.querySelectorAll('[data-naver]').forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(naverCap(items[+b.dataset.naver])); toast('네이버 클립 글을 복사했어요.'); }
    catch { toast('복사하지 못했어요. 브라우저가 막았을 수 있어요.'); }
  });
  const wcp = async (txt, msg) => { try { await navigator.clipboard.writeText(txt); toast(msg); } catch { toast('복사하지 못했어요. 브라우저가 막았을 수 있어요.'); } };
  view.querySelectorAll('[data-wcopy]').forEach(b => b.onclick = () => { const w = WK[+b.dataset.wcopy]; wcp(w.title + '\n\n' + w.desc, '유튜브 제목과 설명을 복사했어요. 첫 줄이 제목이에요.'); });
  view.querySelectorAll('[data-winsta]').forEach(b => b.onclick = () => wcp(String(WK[+b.dataset.winsta].insta || '').replace(/ #릴스\b/g, ''), '인스타 글을 복사했어요.'));   // 12/8: 이미 만든 주간 글도 해시태그 5개로
  /* 인스타 스토리 링크 스티커용 (12/2): /ig/<경기주소> → 그 경기 화면, 인스타 유입으로 셈 */
  const storyUrl = it => /^AF-\d+$/.test(it.id || '') ? 'https://raise-fulltime.com/ig/' + it.id.slice(3) : shortUrl(it).replace('raise-fulltime.com/yt/', 'raise-fulltime.com/ig/');   /* 짧은 주소: 경기 번호 (12/2) */
  view.querySelectorAll('[data-story]').forEach(b => b.onclick = () => wcp(storyUrl(items[+b.dataset.story]), '스토리 링크를 복사했어요. 인스타 스토리 → 스티커 → 링크에 붙여 넣으세요.'));
  view.querySelectorAll('[data-wstory]').forEach(b => b.onclick = () => wcp('https://raise-fulltime.com/ig', '스토리 링크를 복사했어요. 인스타 스토리 → 스티커 → 링크에 붙여 넣으세요.'));
  view.querySelectorAll('[data-wtags]').forEach(b => b.onclick = () => wcp(WK[+b.dataset.wtags].tags, '태그를 복사했어요.'));
  view.querySelectorAll('[data-wplay]').forEach(b => b.onclick = () => {
    const j = +b.dataset.wplay, box = document.getElementById('wkv' + j);
    if (box.hidden) { box.innerHTML = `<video controls playsinline preload="metadata" src="/api/shorts/file/${encodeURIComponent(WK[j].file)}"></video>`; box.hidden = false; b.textContent = '닫기'; }
    else { box.innerHTML = ''; box.hidden = true; b.textContent = '미리보기'; }
  });
  view.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => {
    const it = items[+b.dataset.copy];
    try { await navigator.clipboard.writeText(shortTitle(it) + '\n\n' + shortDesc(it)); toast('유튜브 제목과 설명을 복사했어요. 첫 줄이 제목이에요.'); }
    catch { toast('복사하지 못했어요. 브라우저가 막았을 수 있어요.'); }
  });
}

/* ---------- 길찾기 ---------- */
const PAGES = ['about', 'terms', 'privacy'];
const SUBS = /^(about|terms|privacy|help|notice(\/\d+)?)$/;   // 진짜 주소로 열리는 화면 (help 고객센터, notice 공지)
// 유입 표시 주소: /yt·/ig·/tt·/lt·/fx (쇼츠·릴스·틱톡·로또·운세 배너에서 온 방문을 Web Analytics 경로로 구분). /yt/<경기주소> = 그 경기 화면
const SRC_PATH = /^\/(yt|ig|tt|lt|fx)(\/|$)/;
const subPath = () => {
  const p = location.pathname.replace(/^\/+|\/+$/g, '');
  const m = p.match(/^(yt|ig|tt|lt|fx)(?:\/(.+))?$/);
  return m ? (m[2] ? 'match/' + m[2] : '') : p;
};
const onSubPage = () => { const p = subPath(); return SUBS.test(p) || p.startsWith('match/'); };   // 첫 주소(/)가 아닌 화면
/* 회원 주소: 경기 링크는 검색엔진용 진짜 주소(/match/…), 운영자 주소는 지금처럼 #m- */
const matchHref = (id, slug) => MEMBER && slug ? '/match/' + encodeURIComponent(slug) : '#m-' + encodeURIComponent(id);   // 진짜 주소(/about 등)로도 열리는 안내 페이지 (미들웨어가 index.html 을 돌려줌)

/* =====================================================================
   ⚾ 야구 (12/12, 운영자 주소에서만 · 테스트 데이터)
   KBO + MLB. 실제 경기 자료는 3월 시범경기 때 API-Baseball 유료 요금제로 붙인다 (프로젝트 문서 baseball-plan.md).
   지금은 아래 BB_TEST 가짜 경기로 화면만 만든다. 회원 주소에는 축구/야구 탭도, #bb 화면도 없다.
   ===================================================================== */
const BB_TEST = [
  {id: 't1', lg: 'KBO', st: 'live', t: '18:30', park: '잠실', away: 'KT 위즈', home: 'LG 트윈스', asp: '고영표', hsp: '임찬규',
   sc: [5, 9], inn: '7회말', b: 2, s: 1, o: 2, bases: [1, 0, 1], p: {home: .58, away: .42}, line: 8.5, ou: 'under', oup: .54,
   picks: {kim_data: ['home', 'home'], park_field: ['away', 'home'], lee_contra: ['away', 'away'], hogu: ['home', 'home']}},
  {id: 't2', lg: 'MLB', st: 'live', t: '08:10', park: '다저 스타디움', away: '샌디에이고 파드리스', home: 'LA 다저스', asp: '다르빗슈', hsp: '야마모토',
   sc: [3, 2], inn: '4회초', b: 1, s: 2, o: 0, bases: [0, 1, 0], p: {home: .61, away: .39}, line: 8.5, ou: 'over', oup: .52,
   picks: {kim_data: ['home', 'home'], park_field: ['home', 'home'], lee_contra: ['away', 'home'], hogu: ['home', 'home']}},
  {id: 't3', lg: 'KBO', st: 'pre', t: '18:30', park: '고척', away: '한화 이글스', home: '키움 히어로즈', asp: '문동주', hsp: '하영민',
   p: {home: .41, away: .59}, line: 9.5, ou: 'under', oup: .56,
   picks: {kim_data: ['away', 'away'], park_field: ['away', 'away'], lee_contra: ['home', 'away'], hogu: ['away', 'away']}},
  {id: 't4', lg: 'MLB', st: 'pre', t: '09:05', park: '펜웨이 파크', away: '뉴욕 양키스', home: '보스턴 레드삭스', asp: '콜', hsp: '크로셰',
   p: {home: .48, away: .52}, line: 8.5, ou: 'over', oup: .55,
   picks: {kim_data: ['away', 'away'], park_field: ['home', 'away'], lee_contra: ['home', 'home'], hogu: ['away', 'away']}},
  {id: 't5', lg: 'KBO', st: 'fin', t: '14:00', park: '사직', away: '삼성 라이온즈', home: '롯데 자이언츠', sc: [4, 6],
   p: {home: .55, away: .45}, line: 9.5, ou: 'over', oup: .53, hit: true, ouhit: false,
   picks: {kim_data: ['home', 'home'], park_field: ['home', 'home'], lee_contra: ['away', 'away'], hogu: ['home', 'home']}},
  {id: 't6', lg: 'MLB', st: 'fin', t: '05:10', park: '시티 필드', away: '애틀랜타 브레이브스', home: '뉴욕 메츠', sc: [7, 3],
   p: {home: .52, away: .48}, line: 8.5, ou: 'over', oup: .57, hit: false, ouhit: true,
   picks: {kim_data: ['home', 'home'], park_field: ['away', 'home'], lee_contra: ['away', 'away'], hogu: ['home', 'home']}},
  /* 12/12 '오늘' 칸이 빈약해 보여서 끝난 경기 4개 더 (상세 분석 화면은 없음) */
  {id: 't7', lg: 'KBO', st: 'fin', t: '14:00', park: '광주', away: 'SSG 랜더스', home: 'KIA 타이거즈', sc: [2, 5],
   p: {home: .57, away: .43}, line: 8.5, ou: 'under', oup: .55, hit: true, ouhit: true,
   picks: {kim_data: ['home', 'home'], park_field: ['home', 'home'], lee_contra: ['away', 'home'], hogu: ['home', 'home']}},
  {id: 't8', lg: 'KBO', st: 'fin', t: '14:00', park: '창원', away: '두산 베어스', home: 'NC 다이노스', sc: [8, 7],
   p: {home: .54, away: .46}, line: 9.5, ou: 'under', oup: .52, hit: false, ouhit: false,
   picks: {kim_data: ['home', 'home'], park_field: ['away', 'home'], lee_contra: ['away', 'away'], hogu: ['home', 'home']}},
  {id: 't9', lg: 'MLB', st: 'fin', t: '02:20', park: '리글리 필드', away: '밀워키 브루어스', home: '시카고 컵스', sc: [3, 4],
   p: {home: .53, away: .47}, line: 7.5, ou: 'under', oup: .54, hit: true, ouhit: true,
   picks: {kim_data: ['home', 'home'], park_field: ['home', 'home'], lee_contra: ['away', 'away'], hogu: ['home', 'home']}},
  {id: 't11', lg: 'KBO', st: 'fin', wait: true, t: '14:00', park: '문학', away: '두산 베어스', home: 'SSG 랜더스', sc: [3, 1],   /* 12/12 끝났지만 아직 결과 반영 전 (축구처럼 매시 17분·47분에 반영) */
   p: {home: .52, away: .48}, line: 8.5, ou: 'under', oup: .56, hit: false, ouhit: true,
   picks: {kim_data: ['home', 'home'], park_field: ['away', 'home'], lee_contra: ['away', 'away'], hogu: ['home', 'home']}},
  {id: 't10', lg: 'MLB', st: 'fin', t: '03:40', park: '미닛 메이드 파크', away: '시애틀 매리너스', home: '휴스턴 애스트로스', sc: [1, 6],
   p: {home: .56, away: .44}, line: 7.5, ou: 'under', oup: .53, hit: true, ouhit: true,
   picks: {kim_data: ['home', 'home'], park_field: ['home', 'home'], lee_contra: ['home', 'home'], hogu: ['home', 'home']}},
];
const BB_NAMES = {kim_data: '고광렬', park_field: '고니', lee_contra: '아귀', hogu: '호구형'};
/* 12/12 결과 반영: 축구와 같은 시각(매시 17분·47분)에만 적중률에 들어간다. 끝났지만 반영 전이면 '결과 반영 대기' */
const bbSettled = g => g.st === 'fin' && !g.wait;
const bbNextSettle = () => { const k = new Date(Date.now() + 9 * 3600e3), m = k.getUTCMinutes(), h = k.getUTCHours();
  const [hh, mm] = m < 17 ? [h, 17] : m < 47 ? [h, 47] : [(h + 1) % 24, 17]; return `${String(hh).padStart(2, '0')}:${mm}`; };
/* 12/12 야구 분석가 성향 (축구와 같은 4명·같은 색, 성향만 야구에 맞게) */
const BB_PERSONA = {
  kim_data: ['기록 분석형', '시즌 전체 기록(FIP·OPS·득실점 기대 승률)을 믿고, 짧은 연승·연패는 무시해요', '#2563eb'],
  park_field: ['매치업 중시형', '오늘 선발과 상대 타선의 궁합, 좌우 투수별 성적, 라인업·결장·불펜 가용 투수를 봐요', '#15803d'],
  lee_contra: ['변수 추구형', '구장·바람·날씨, 이동일·연전 피로, 불펜 과부하처럼 다들 놓치는 변수를 찾아요', '#ea580c'],
  hogu: ['상식형', '순위·최근 성적·유명 선수만 보는 일반 팬의 눈 (투표 안 함)', '#9333ea'],
};
/* 경기별 상세 (테스트용 가짜 숫자). sp: [평균자책점, WHIP, 9이닝당 삼진, 경기당 이닝, 최근 3경기 평균자책점, 이 상대 상대로, 쉰 날] */
const BB_DETAIL = {
  t1: {dome: false, wx: '맑음 · 바람 약함', rank: ['5위 (70승 70패)', '1위 (85승 55패)'], mk: {home: .60, away: .40},
    sp: [['2.98', '1.15', '7.2', '6.1', '3.40', '3경기 1승 1패 · 3.60', '5일'], ['3.65', '1.24', '7.8', '5.6', '2.70', '2경기 2승 · 2.25', '6일']],
    bat: [['.266', '.735', '4.6', '.258', '121'], ['.282', '.789', '5.7', '.271', '139']], pen: [210, 120],
    chips: ['🌤️ 잠실 야외 · 바람 약함', '📈 LG 최근 10경기 7승 3패', '🩹 KT 주전 포수 결장', '🔁 맞대결 올해 LG 10승 6패'],
    ou3: [['7.5', 'over', .55], ['8.5', 'under', .54], ['9.5', 'under', .62]], ouTxt: '잠실은 넓은 구장이라 홈런이 적어요. 두 선발 모두 6이닝 가까이 버텨서 언더 쪽으로 봤어요.',
    op: {kim_data: [.61, 'under', '시즌 득실점 기대 승률이 LG가 8푼 높아요. 짧은 흐름보다 시즌 기록을 믿고 LG로 봤어요.'],
      park_field: [.57, 'under', 'KT 주전 포수가 빠져 고영표의 볼 배합이 흔들릴 수 있어요. 처음엔 KT를 봤지만 토론 뒤 LG로 바꿨어요.'],
      lee_contra: [.52, 'over', 'KT는 이동일 다음이지만 LG 불펜이 이틀 연속 많이 던졌어요. 박빙이라 KT를 끝까지 지지했어요.'],
      hogu: [.60, 'under', '1위 LG가 홈에서 하니까 LG가 이길 것 같아요.']}},
  t2: {dome: false, wx: '맑음 · 바깥으로 부는 바람 3m/s', rank: ['서부 2위 (90승 72패)', '서부 1위 (98승 64패)'], mk: {home: .59, away: .41},
    sp: [['3.31', '1.08', '8.6', '5.9', '2.95', '2경기 1승 · 3.00', '5일'], ['2.85', '1.02', '9.8', '6.0', '2.10', '3경기 2승 · 2.40', '5일']],
    bat: [['.252', '.718', '4.4', '.241', '178'], ['.259', '.771', '5.3', '.250', '230']], pen: [155, 180],
    chips: ['🌬️ 바깥으로 부는 바람 · 홈런 증가', '🏟️ 다저 스타디움 투수 친화', '📈 다저스 최근 10경기 8승 2패'],
    ou3: [['7.5', 'over', .58], ['8.5', 'over', .52], ['9.5', 'under', .59]], ouTxt: '두 선발이 강하지만 바깥으로 부는 바람 때문에 홈런이 늘 수 있어 8.5 오버를 근소하게 봤어요.',
    op: {kim_data: [.63, 'over', '야마모토의 FIP 2.7은 리그 최상위예요. 다저스 타선 OPS도 높아 다저스로 봤어요.'],
      park_field: [.60, 'over', '샌디에이고 타선이 우완 강속구에 약해요. 다저스 쪽 매치업이 유리해요.'],
      lee_contra: [.55, 'over', '처음엔 바람 때문에 샌디에이고 장타를 봤지만, 다저스 불펜이 더 쉬었다는 점에 동의해 다저스로 바꿨어요.'],
      hogu: [.62, 'over', '오타니가 있는 다저스가 이길 것 같아요.']}},
  t3: {dome: true, wx: '실내 (돔)', rank: ['3위 (78승 62패)', '9위 (58승 82패)'], mk: {home: .44, away: .56},
    sp: [['3.12', '1.11', '9.4', '5.8', '2.45', '2경기 1승 · 3.86', '6일'], ['4.85', '1.42', '6.8', '5.2', '6.10', '3경기 1패 · 5.40', '5일']],
    bat: [['.271', '.762', '5.3', '.255', '148'], ['.258', '.701', '3.9', '.249', '102']], pen: [142, 268],
    chips: ['🏟️ 고척돔 실내 · 날씨 영향 없음', '🩹 키움 주전 유격수 결장', '📈 한화 최근 10경기 7승 3패', '📉 키움 최근 10경기 3승 7패', '🔁 맞대결 올해 한화 9승 5패', '📅 한화 이동일 다음 경기'],
    ou3: [['8.5', 'over', .51], ['9.5', 'under', .56], ['10.5', 'under', .64]], ouTxt: '두 선발 모두 최근 실점이 적고 고척돔은 홈런이 적게 나오는 구장이라 9.5 언더로 봤어요. 다만 키움 불펜이 지쳐 있어 후반 대량 실점 가능성은 남아요.',
    op: {kim_data: [.61, 'under', '선발 FIP 차이가 1.7점이고 타선 OPS도 한화가 앞서요. 시즌 기록 전체가 같은 방향이라 한화로 봤어요.'],
      park_field: [.57, 'under', '키움 주전 유격수가 빠져 수비가 흔들려요. 문동주는 땅볼 유도가 많아 키움 내야 실책 가능성이 커요.'],
      lee_contra: [.53, 'over', '처음엔 한화가 이동일 다음이라 지칠 거라 봤지만, 불펜 피로는 키움이 더 크다는 지적을 받아들였어요. 키움 불펜이 지쳐 점수는 많이 날 것 같아요.'],
      hogu: [.60, 'under', '순위 차이가 크고 한화가 요즘 잘해서 한화가 이길 것 같아요.']}},
  t4: {dome: false, wx: '흐림 · 안쪽으로 부는 바람 4m/s', rank: ['동부 1위 (94승 68패)', '동부 3위 (85승 77패)'], mk: {home: .47, away: .53},
    sp: [['3.05', '1.06', '10.1', '6.2', '3.60', '4경기 2승 1패 · 3.20', '5일'], ['2.95', '1.04', '11.2', '5.7', '2.20', '2경기 1승 · 2.70', '6일']],
    bat: [['.256', '.781', '5.1', '.248', '241'], ['.262', '.744', '4.8', '.244', '190']], pen: [170, 140],
    chips: ['🌬️ 안쪽으로 부는 바람 · 장타 감소', '🧱 펜웨이 그린 몬스터 · 2루타 많음', '🔁 맞대결 올해 양키스 8승 5패'],
    ou3: [['7.5', 'over', .57], ['8.5', 'over', .55], ['9.5', 'under', .56]], ouTxt: '바람은 안쪽이지만 펜웨이는 2루타가 많이 나와 8.5 오버로 봤어요.',
    op: {kim_data: [.54, 'over', '양키스 타선 OPS가 리그 1위권이에요. 선발은 비슷해 타선 차이로 양키스를 봤어요.'],
      park_field: [.52, 'over', '크로셰가 좌투라 양키스 우타자가 유리해요. 처음엔 보스턴을 봤지만 좌우 매치업을 보고 양키스로 바꿨어요.'],
      lee_contra: [.55, 'under', '안쪽 바람에 펜웨이 3연전 마지막 경기라 양 팀 불펜이 지쳤어요. 시장이 양키스로 쏠려 보스턴을 골랐어요.'],
      hogu: [.55, 'over', '양키스가 더 유명하고 순위도 높아서 양키스요.']}},
  t5: {dome: false, wx: '맑음', rank: ['4위 (74승 66패)', '6위 (68승 72패)'], mk: {home: .53, away: .47},
    sp: [['3.90', '1.30', '7.0', '5.5', '4.20', '2경기 1패 · 4.50', '5일'], ['3.70', '1.25', '7.5', '5.8', '3.10', '3경기 2승 · 3.30', '6일']],
    bat: [['.270', '.760', '5.0', '.262', '150'], ['.275', '.748', '5.2', '.268', '118']], pen: [180, 150],
    chips: ['🌤️ 사직 야외', '📈 롯데 홈 최근 5경기 4승'], ou3: [['8.5', 'over', .58], ['9.5', 'over', .53], ['10.5', 'under', .57]], ouTxt: '사직은 타자 친화 구장이라 9.5 오버로 봤어요.',
    op: {kim_data: [.56, 'over', '롯데 선발 FIP가 더 좋아요.'], park_field: [.55, 'over', '삼성 타선이 우투수에 약해요.'], lee_contra: [.52, 'over', '삼성 불펜 과부하로 롯데를 봤어요.'], hogu: [.55, 'over', '롯데 홈 경기라 롯데요.']}},
  t6: {dome: false, wx: '맑음', rank: ['동부 2위 (89승 73패)', '동부 4위 (84승 78패)'], mk: {home: .51, away: .49},
    sp: [['3.40', '1.18', '8.8', '5.9', '3.90', '2경기 1승 · 3.50', '5일'], ['3.20', '1.12', '9.1', '6.0', '2.80', '3경기 2승 · 2.90', '5일']],
    bat: [['.258', '.752', '4.9', '.250', '210'], ['.255', '.735', '4.6', '.247', '186']], pen: [160, 175],
    chips: ['🌤️ 시티 필드 야외', '🔁 맞대결 올해 메츠 7승 6패'], ou3: [['7.5', 'over', .61], ['8.5', 'over', .57], ['9.5', 'over', .51]], ouTxt: '두 타선 모두 홈런이 많아 8.5 오버로 봤어요.',
    op: {kim_data: [.53, 'over', '메츠 선발 FIP가 근소하게 좋아요.'], park_field: [.51, 'over', '처음엔 애틀랜타를 봤지만 메츠 좌타 라인업이 유리해 바꿨어요.'], lee_contra: [.52, 'over', '메츠 3연전 첫 경기라 불펜이 쉬었지만, 애틀랜타 장타력을 믿었어요.'], hogu: [.54, 'over', '홈팀 메츠요.']}},
};
function bbSwitch(on) {
  if (!OPERATOR) return;
  let sw = document.querySelector('.sport-sw');
  if (!sw) {
    sw = document.createElement('div'); sw.className = 'sport-sw'; sw.setAttribute('role', 'tablist'); sw.setAttribute('aria-label', '종목');
    sw.innerHTML = '<a href="#" data-sp="soccer" role="tab">⚽ 축구</a><a href="#bb" data-sp="bb" role="tab">⚾ 야구</a>';
    document.querySelector('.top .brand').after(sw);
  }
  sw.querySelectorAll('a').forEach(a => { const me = a.dataset.sp === (on ? 'bb' : 'soccer'); a.classList.toggle('on', me); a.setAttribute('aria-selected', me); });
  document.body.classList.toggle('sport-bb', on);
}
function bbDia(b) {   /* 주자 다이아몬드 D-2 (12/12): 밝은 잔디 + 흙 내야 + 금색 테두리, 주자 있으면 주황 빛 · [1루, 2루, 3루] */
  const base = (x, y, on) => (on ? `<circle cx="${x}" cy="${y}" r="11" fill="#ffb020" opacity=".5"/>` : '') + `<rect x="${x - 6}" y="${y - 6}" width="12" height="12" transform="rotate(45 ${x} ${y})" fill="${on ? '#ff9f0a' : '#fff'}" stroke="#fff" stroke-width="1.5"/>`;
  return `<svg class="bb-dia" viewBox="0 0 70 70" aria-label="주자 ${['1루', '2루', '3루'].filter((_, i) => b[i]).join('·') || '없음'}"><rect x="1.5" y="1.5" width="67" height="67" rx="12" fill="#2f9a55" stroke="#F5C518" stroke-width="3"/><rect x="18" y="18" width="34" height="34" transform="rotate(45 35 35)" fill="#c08a52" opacity=".7"/><rect x="18" y="18" width="34" height="34" transform="rotate(45 35 35)" fill="none" stroke="#fff" stroke-width="1.5" opacity=".85"/>${base(58, 35, b[0])}${base(35, 13, b[1])}${base(12, 35, b[2])}<path d="M35 53l5 5-5 5-5-5z" fill="#fff"/></svg>`;
}
const bbDots = (n, max, cls) => `<i>${Array.from({length: max}, (_, i) => `<u class="${i < n ? 'on' : ''}"></u>`).join('')}</i>`;

/* 12/12 야구 적중률 (운영자 · 테스트 데이터). 축구보다 간단히: 큰 숫자 2개 · 오늘 · 리그별 · 분석가 순위 */
const BB_ACC = {
  all: {w: [124, 216, .008], o: [115, 216, -.003], today: [4, 6, 3, 6]},
  KBO: {w: [58, 98, .012], o: [51, 98, -.006], today: [2, 3, 1, 3]},
  MLB: {w: [66, 118, .004], o: [64, 118, .001], today: [2, 3, 2, 3]},
  members: {   /* [승패 맞힘, 언오버 맞힘, 경기 수, 어제 순위] 리그별 */
    all: {park_field: [127, 111, 216, 2], kim_data: [125, 118, 216, 1], lee_contra: [117, 119, 216, 3], hogu: [116, 107, 216, 4]},
    KBO: {park_field: [57, 49, 98, 1], kim_data: [60, 54, 98, 2], lee_contra: [52, 53, 98, 3], hogu: [53, 47, 98, 4]},
    MLB: {park_field: [70, 62, 118, 2], kim_data: [65, 64, 118, 1], lee_contra: [65, 66, 118, 3], hogu: [63, 60, 118, 4]},
  },
};
/* 12/12 경기 화면 맨 위 요약: 축구 운영자 첫 화면처럼 적중률부터 */
function bbAccTop(f) {
  const fin = BB_TEST.filter(g => bbSettled(g) && (f === 'all' || g.lg === f));
  const A = {...BB_ACC[f], today: [fin.filter(g => g.hit).length, fin.length, fin.filter(g => g.ouhit).length, fin.length]}, pc = (a, b) => b ? (a * 100 / b).toFixed(1) + '%' : '-';
  const dd = d => { const v = Math.round(d * 1000) / 10; return v ? `<span class="bba-d ${v > 0 ? 'up' : 'dn'}">${v > 0 ? '▲' : '▼'} ${Math.abs(v).toFixed(1)}</span>` : ''; };
  const big = (cls, lab, [h, n, d], t) => `<div class="bba-big ${cls}"><small>${lab}</small><b class="num">${pc(h, n)}</b><div class="n num">${h} / ${n}경기 ${dd(d)}</div><div class="n num bba-t">오늘 ${t}</div></div>`;
  return `<div class="bba-bigs bba-top">${big('w', '승패 적중률', A.w, A.today[0] + ' / ' + A.today[1])}${big('o', '언더·오버 적중률', A.o, A.today[2] + ' / ' + A.today[3])}</div>
    <p class="bba-more"><a href="#bb/acc">리그별 · 분석가 순위 보기 →</a></p>`;
}
/* 12/12 '오늘' 칸: 숫자 두 개만 있으면 빈약해서 → 적중률 % + 끝난 경기별 결과 줄 + 진행·예정 수 */
function bbTodayCard(f, A) {
  const G = BB_TEST.filter(g => f === 'all' || g.lg === f), fin = G.filter(bbSettled), waitN = G.filter(g => g.st === 'fin' && g.wait).length;
  const live = G.filter(g => g.st === 'live').length, pre = G.filter(g => g.st === 'pre').length;
  A = {today: [fin.filter(g => g.hit).length, fin.length, fin.filter(g => g.ouhit).length, fin.length]};   /* 오늘 숫자는 아래 목록과 맞게 */
  const pc = (a, b) => b ? Math.round(a * 100 / b) + '%' : '-';
  const ox = ok => `<span class="bbt-ox ${ok ? 'y' : 'n'}">${ok ? 'O' : 'X'}</span>`;
  const short = n => n.split(' ')[0];
  const rows = fin.map(g => { const top = g.p.home >= g.p.away ? 'home' : 'away', topN = top === 'home' ? g.home : g.away;
    return `<li><span class="bbt-g"><span class="bb-lg ${g.lg.toLowerCase()}">${g.lg}</span> <b>${esc(short(g.away))}</b> <span class="num sc">${g.sc[0]} : ${g.sc[1]}</span> <b>${esc(short(g.home))}</b></span>
      <span class="bbt-p">${ox(g.hit)} 승패 ${esc(short(topN))} 승</span><span class="bbt-p">${ox(g.ouhit)} ${g.line} ${g.ou === 'over' ? '오버' : '언더'}</span></li>`; }).join('');
  return `<div class="bbm-card bbt"><h2>오늘 <small>끝난 경기 기준</small></h2>
    <div class="bbt-sum"><div><small>승패</small><b class="num">${A.today[0]} / ${A.today[1]}</b><span class="num">${pc(A.today[0], A.today[1])}</span></div>
      <div><small>언더·오버</small><b class="num">${A.today[2]} / ${A.today[3]}</b><span class="num">${pc(A.today[2], A.today[3])}</span></div>
      <div class="st"><small>남은 경기</small><b class="num">${live + pre}</b><span>진행 중 ${live} · 예정 ${pre}${waitN ? ` · 반영 대기 ${waitN}` : ''}</span></div></div>
    ${rows ? `<ul class="bbt-list">${rows}</ul>` : '<p class="small mute">아직 끝난 경기가 없어요.</p>'}</div>`;
}
function bbAccHtml(f) {
  const A = BB_ACC[f], pc = (a, b) => b ? (a * 100 / b).toFixed(1) + '%' : '-';
  const dd = d => { const v = Math.round(d * 1000) / 10; return v ? `<span class="bba-d ${v > 0 ? 'up' : 'dn'}">${v > 0 ? '▲' : '▼'} ${Math.abs(v).toFixed(1)}</span>` : ''; };
  const big = (cls, lab, [h, n, d]) => `<div class="bba-big ${cls}"><small>${lab}</small><b class="num">${pc(h, n)}</b><div class="n num">${h} / ${n}경기 ${dd(d)}</div></div>`;
  const lg = ['KBO', 'MLB'].map(k => { const x = BB_ACC[k]; return `<tr><td><span class="bb-lg ${k.toLowerCase()}">${k}</span><small>${x.w[1]}경기</small></td><td class="num"><b>${pc(x.w[0], x.w[1])}</b></td><td class="num">${pc(x.o[0], x.o[1])}</td></tr>`; }).join('');
  const M = BB_ACC.members[f];
  const rows = Object.entries(M).sort((a, b) => (b[1][0] - a[1][0]) || (b[1][1] - a[1][1]));
  const rk = rows.map(([id, [h, o, n, y]], i) => { const r = i + 1, [ty, , c] = BB_PERSONA[id], mv = y - r;
    return `<div class="bba-r" style="--c:${c}"><span class="no num">${r}${mv ? `<span class="mv ${mv > 0 ? 'up' : 'dn'}">${mv > 0 ? '▲' : '▼'}${Math.abs(mv)}</span>` : ''}</span><span class="nm"><b>${esc(BB_NAMES[id])}</b><small>${esc(ty)}${id === 'hogu' ? ' · 투표 안 함' : ''}</small></span><span class="v num"><b>${pc(h, n)}</b><small>${h}/${n}</small></span><span class="v num"><b>${pc(o, n)}</b><small>${o}/${n}</small></span></div>`; }).join('');
  return `<p class="bb-sub small mute">경기가 끝나면 자동으로 채점해요 · 분석가 4명의 토론 후 최종 예측 기준</p>
    <div class="bba-bigs">${big('w', '승패 적중률', A.w)}${big('o', '언더·오버 적중률', A.o)}</div>
    ${bbTodayCard(f, A)}
    ${f === 'all' ? `<div class="bbm-card"><h2>리그별</h2><table class="bba-lg"><tr><th>리그</th><th>승패</th><th>언오버</th></tr>${lg}</table></div>` : ''}
    <div class="bbm-card"><h2>분석가 순위 <small>승패 적중률 순 · 같으면 언오버</small></h2><div class="bba-hd"><span></span><span></span><span>승패</span><span>언오버</span></div><div class="bba-rk">${rk}</div></div>`;
}

/* 12/12 야구 쇼츠 칸 (운영자 · 테스트). 영상은 실제 경기부터 만들어지고, 지금은 첫 화면 미리보기와 글 복사만 */
function bbShortText(g) {
  const d = BB_DETAIL[g.id] || {}, short = n => n.split(' ')[0], tag = n => '#' + n.replace(/\s+/g, '');
  const top = g.p.home >= g.p.away ? 'home' : 'away', topN = top === 'home' ? g.home : g.away;
  const sp = g.asp && g.hsp ? `선발 ${g.asp} vs ${g.hsp}` : '';
  const title = `${g.away} vs ${g.home} ${sp ? sp + ' ' : ''}승부 예측 | ${g.lg === 'KBO' ? 'KBO 분석' : 'MLB 분석'} #shorts`.slice(0, 100);
  const risk = '예측은 참고용 정보이며 결과를 보장하지 않아요. 도박 문제 상담 국번 없이 1336';
  const body = `${g.lg} ${g.away} vs ${g.home}\n${sp ? sp + (d.sp ? ` (방어율 ${d.sp[0][0]} vs ${d.sp[1][0]})` : '') + '\n' : ''}RAISE 분석가 4명의 결론: ${short(topN)} 승 ${Math.round(g.p[top] * 100)}% · 언오버 ${g.line} ${g.ou === 'over' ? '오버' : '언더'}\n\n전체 분석 👉 raise-fulltime.com\n${risk}`;
  const tags5 = ['#야구', '#' + g.lg, tag(g.away), tag(g.home), '#레이즈풀타임'];
  return {title, yt: title + '\n\n' + body + '\n\n#야구 #야구분석 #' + g.lg + ' ' + tag(g.away) + ' ' + tag(g.home),
    insta: body + '\n\n' + tags5.join(' '), naver: `${short(g.away)} vs ${short(g.home)} 누가 이길까? ⚾\n` + body + '\n\n' + tags5.join(' '),
    tags: ['야구', '야구분석', g.lg, g.away, g.home, g.asp, g.hsp, '레이즈풀타임'].filter(Boolean).join(', ')};
}
function bbShortsHtml(f) {
  const list = BB_TEST.filter(g => g.st !== 'fin' && (f === 'all' || f === 'fav' || g.lg === f));
  const card = g => { const t = bbShortText(g), d = BB_DETAIL[g.id] || {};
    return `<li class="bbs-row"><div class="bbs-thumb ${g.lg.toLowerCase()}" aria-label="쇼츠 첫 화면 미리보기">
        <span class="lg">${g.lg} · ${esc(g.t)}</span><b>${esc(g.away)}</b><i>vs</i><b>${esc(g.home)}</b><em>누가 이길까?</em>
        ${g.asp ? `<span class="sp">선발 ${esc(g.asp)} · ${esc(g.hsp)}</span>` : ''}<span class="rs">예측은 참고용 · 1336</span></div>
      <div class="bbs-body"><span class="sh-meta"><span class="num">${esc(g.t)}</span><span class="bb-lg ${g.lg.toLowerCase()}">${g.lg}</span></span>
        <b class="bbs-title">${esc(t.title)}</b>
        <span class="sh-st wait">🧪 테스트 · 영상은 3월 실제 경기부터 자동으로 만들어져요</span>
        <div class="sh-act"><button type="button" class="btn" disabled title="실제 경기부터">🎬 영상 받기</button>
          <button type="button" class="btn ghost" data-bbc="yt" data-id="${g.id}">유튜브 글 복사</button>
          <button type="button" class="btn ghost" data-bbc="insta" data-id="${g.id}">인스타 글 복사</button>
          <button type="button" class="btn ghost" data-bbc="naver" data-id="${g.id}">네이버 글 복사</button>
          <button type="button" class="btn ghost" data-bbc="tags" data-id="${g.id}">태그 복사</button></div></div></li>`; };
  return `<p class="bb-sub small mute">축구 쇼츠와 같은 방식 · 경기마다 영상 받기와 유튜브·인스타·네이버 글 복사 · 인스타·네이버 해시태그는 5개</p>
    ${list.length ? `<ul class="bbs-list">${list.map(card).join('')}</ul>` : '<p class="empty">쇼츠를 만들 경기가 없어요.</p>'}`;
}

/* 12/12 야구 1단계 무료 시범: 겨울 리그 실제 경기 (/api/bb/winter, 운영자만). 분석 없음 · 비용 0원.
   지금 만든 야구 양식(경기 줄·점수·리그 칩) 그대로, 줄을 누르면 이닝별 점수표. 선발·배당·B/S/O 는 무료 자료에 없음 */
const BBW_LG = {LMP: ['멕시코', '#0f766e'], LVBP: ['베네수엘라', '#7c2d12'], LIDOM: ['도미니카', '#1d4ed8'], LPB: ['콜롬비아', '#a16207'], LBPRC: ['푸에르토리코', '#be123c'], ABL: ['호주', '#065f46']};

/* 12/12 이긴 팀 줄 전체 형광펜: 이름부터 점수까지 한 줄로 (줄 안에서 이긴 팀 이름 높이를 재서 띠를 그림) */
/* 12/12 언오버 기준점 수정 (운영자): 분석가가 본 3개 기준(BB_DETAIL.ou3) 안에서만 바꿈 → 표시·채점 모두 바꾼 기준.
   지금은 테스트 데이터라 이 브라우저에 저장(aa_bb_ou). 실제 운영 때는 서버(KV)에 저장해 채점에 씀. */
const BB_OU_KEY = 'aa_bb_ou';
const bbOuSaved = () => { try { return JSON.parse(localStorage.getItem(BB_OU_KEY) || '{}'); } catch (e) { return {}; } };
/* 12/12 언오버 기준 7개: 배당 기준점(가운데) ± 3점. 테스트 데이터는 분석한 기준의 %에서 정규분포(표준편차 3점)로 만듦.
   실제 운영 때는 분석가 4명이 7개 기준마다 직접 % 를 냄. */
const bbPhi = x => { const t = 1 / (1 + .2316419 * Math.abs(x)), d = .3989423 * Math.exp(-x * x / 2), q = d * t * (.3193815 + t * (-.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - q : q; };
function bbOu7() {
  BB_TEST.forEach(g => { const d = BB_DETAIL[g.id]; if (!d || !d.ou3 || d.ou7) return;
    const L0 = g._ou0 ? g._ou0.line : g.line, k0 = g._ou0 ? g._ou0.ou : g.ou, p0 = g._ou0 ? g._ou0.oup : g.oup, sd = 3;
    const pOver0 = k0 === 'over' ? p0 : 1 - p0, inv = q => { let lo = -5, hi = 5; for (let i = 0; i < 50; i++) { const m = (lo + hi) / 2; bbPhi(m) < q ? lo = m : hi = m; } return (lo + hi) / 2; };
    const mu = L0 + sd * inv(pOver0);   /* P(over L0) = 1 - Φ((L0 - μ)/σ) */
    d.ou7 = [-3, -2, -1, 0, 1, 2, 3].map(k => { const L = L0 + k, po = k ? 1 - bbPhi((L - mu) / sd) : pOver0; return [String(L), po >= .5 ? 'over' : 'under', +(po >= .5 ? po : 1 - po).toFixed(2)]; });
    d.ou3 = d.ou7; });
}
function bbOuApply() {
  BB_TEST.forEach(g => { if (!g._ou0) g._ou0 = {line: g.line, ou: g.ou, oup: g.oup, ouhit: g.ouhit}; });
  bbOu7();
  const S = bbOuSaved();
  BB_TEST.forEach(g => {
    if (!g._ou0) g._ou0 = {line: g.line, ou: g.ou, oup: g.oup, ouhit: g.ouhit};
    const o = g._ou0, ou3 = (BB_DETAIL[g.id] || {}).ou3 || [], hit = ou3.find(x => +x[0] === +S[g.id]);
    if (hit && +hit[0] !== +o.line) {
      g.line = +hit[0]; g.ou = hit[1]; g.oup = hit[2]; g.ouEdited = o.line;
      if (g.st === 'fin' && g.sc) { const t = g.sc[0] + g.sc[1]; g.ouhit = g.ou === 'over' ? t > g.line : t < g.line; }
    } else { Object.assign(g, o); delete g.ouEdited; }
  });
}
const bbOuOpen = {};   /* 열려 있는 수정 상자: 경기 id → 고르는 중인 기준 */
function bbOuEditor(g) {
  const ou3 = ((BB_DETAIL[g.id] || {}).ou3 || []).slice().sort((a, b) => a[0] - b[0]);
  if (!ou3.length) return '';
  const cur = bbOuOpen[g.id], i = Math.max(0, ou3.findIndex(x => +x[0] === +cur));
  const ls = ou3.map(([l, k, q]) => `<button type="button" class="${+l === +cur ? 'on' : ''}" data-oul="${g.id}" data-v="${l}">${l} ${k === 'over' ? '오버' : '언더'} ${Math.round(q * 100)}%</button>`).join('');
  return `<div class="ou-ed"><h4>✏️ 언오버 기준점 수정 <small>운영자만 · 처음 ${g._ou0.line}</small></h4>
    <div class="ou-st"><button type="button" data-oum="${g.id}" data-d="-1" ${i <= 0 ? 'disabled' : ''} aria-label="기준 내리기">−</button><b class="num">${cur}</b><button type="button" data-oum="${g.id}" data-d="1" ${i >= ou3.length - 1 ? 'disabled' : ''} aria-label="기준 올리기">+</button></div>
    <div class="ou-ls">${ls}</div>
    <p class="ou-note">배당 기준점 위아래 3점까지 7개 중에 골라요. 저장하면 화면과 적중률 채점 모두 이 기준으로 해요.</p>
    <div class="ou-bt"><button type="button" class="s" data-ous="${g.id}">저장</button><button type="button" class="r" data-our="${g.id}">처음 기준</button><button type="button" class="r" data-ouc="${g.id}">닫기</button></div></div>`;
}
/* 12/12 홈·원정 표시: 잘 보이는 칩, 홈은 집 모양 */
const BB_HOUSE = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M8 1.5 1 7.6h2v6.9h3.8V10h2.4v4.5H13V7.6h2z" fill="currentColor"/></svg>';
const bbHA = r => r === '홈' ? `<span class="bb-ha h">${BB_HOUSE}홈</span>` : `<span class="bb-ha a">원정</span>`;
function bbWinBands(root) {
  if (!window._bbBandRs) { window._bbBandRs = 1; let tm; addEventListener('resize', () => { clearTimeout(tm); tm = setTimeout(() => bbWinBands(document.getElementById('view') || document), 150); }); }
  (root || document).querySelectorAll('.bb-row').forEach(r => {
    r.querySelectorAll('.bb-band').forEach(x => x.remove());
    const w = r.querySelector('.bb-win'); if (!w) return;
    const rb = r.getBoundingClientRect(), wb = w.getBoundingClientRect();
    const sc = r.querySelector('.bb-sc b.lead') || r.querySelector('.bb-sc b'), sb = sc ? sc.getBoundingClientRect() : null;
    const band = document.createElement('i'); band.className = 'bb-band';
    /* 12/12 B안: 축구 골 넣을 때처럼 노란 배경, 줄을 위(원정)·아래(홈) 절반으로 나눠 이긴 팀 절반만 곧게 */
    const tms = r.querySelectorAll('.bb-tm'), A = tms[0].getBoundingClientRect(), H = tms[1].getBoundingClientRect();
    const mid = (A.bottom + H.top) / 2 - rb.top;   /* 원정 줄과 홈 줄 사이 */
    const isAway = w.closest('.bb-tm') === tms[0];   /* (이름만 남음) 위쪽 줄이면 true — 12/12부터 위는 홈 */
    /* 12/12 C안: 위·아래 같은 크기 — 이긴 팀 줄을 가운데 두고 같은 높이(두 줄 간격)의 곧은 띠, 줄 끝에서 끝까지 */
    const wl = isAway ? A : H, bs = r.querySelectorAll('.bb-sc b'), sbx = bs.length === 2 ? bs[isAway ? 0 : 1].getBoundingClientRect() : null;
    const same = sbx && Math.abs((sbx.top + sbx.bottom) / 2 - (wl.top + wl.bottom) / 2) < 14;   /* 점수가 이름과 같은 줄(PC)이면 점수까지 감싸기 */
    const t = wl.top - rb.top - 4, b = wl.bottom - rb.top + 4;   /* 점수는 이름 줄과 같은 높이로 맞춰 둠 → 띠는 이긴 팀 줄 높이 그대로 (위·아래 같은 크기) */
    /* 12/12 D안: 띠는 팀 이름 시작 ~ 점수 끝까지만 (리그·시간 칸, 종료 표시는 칠하지 않음). 폰은 점수가 이름 줄 끝에 붙음 */
    const tsc = w.closest('.bb-tm').querySelector('.bb-tsc'), inl = tsc && tsc.offsetParent ? tsc.getBoundingClientRect() : null;
    const se = inl || sbx, tb = r.querySelector('.bb-teams').getBoundingClientRect();
    const L = tb.left - rb.left - 8, R = (se ? se.right : tb.right) - rb.left + 8;
    band.style.cssText = `left:${L}px;width:${R - L}px;top:${t}px;height:${b - t}px;border-radius:6px`;
    r.prepend(band);
  });
}
async function renderBaseballWinter(head) {
  let d;
  try { const r = await fetch('/api/bb/winter', {cache: 'no-store'}); d = await r.json(); if (!r.ok) throw new Error(d.error || r.status); }
  catch (e) { view.innerHTML = head + `<p class="empty">겨울 리그 경기를 불러오지 못했어요 (${esc(e.message)}).</p></div></section>`; return; }
  let f; try { f = localStorage.getItem('aa_bbw_lg') || 'all'; } catch (e) { f = 'all'; }
  const open = new Set();
  const kst = ts => new Date(ts * 1000 + 9 * 3600e3), hm = ts => kst(ts).toISOString().slice(11, 16), md = ts => { const x = kst(ts); return `${x.getUTCMonth() + 1}/${x.getUTCDate()}`; };
  const todayK = kst(Date.now() / 1000).toISOString().slice(0, 10);
  const stOf = g => /^IN/.test(g.st || '') || g.st === 'LIVE' ? 'live' : /^(FT|AOT)$/.test(g.st || '') ? 'fin' : g.st === 'NS' ? 'pre' : 'etc';
  const innOf = g => { const n = (g.st || '').match(/^IN(\d+)/); return n ? n[1] + '회' : (g.stl || '진행 중'); };
  const draw = () => {
    const lgs = [...new Set(d.games.map(g => g.lg))];
    const G = d.games.filter(g => f === 'all' || g.lg === f);
    const lab = g => { const [k, c] = BBW_LG[g.lg] || [g.country || '', '#444']; return `<span class="bb-lg" style="background:${c}">${esc(g.lg)}</span><small class="bbw-c">${esc(k)}</small>`; };
    const tot = x => x && x.total != null ? x.total : '-';
    const lineTbl = g => { const inn = Object.keys((g.hs && g.hs.innings) || {}).filter(k => k !== 'extra');
      const cell = (x, k) => x && x.innings && x.innings[k] != null ? x.innings[k] : '';
      const ex = (g.hs && g.hs.innings && g.hs.innings.extra != null) || (g.as && g.as.innings && g.as.innings.extra != null);
      const row = (nm, x) => `<tr><th>${esc(nm)}</th>${inn.map(k => `<td>${cell(x, k)}</td>`).join('')}${ex ? `<td>${cell(x, 'extra')}</td>` : ''}<td class="r">${tot(x)}</td><td>${x && x.hits != null ? x.hits : ''}</td><td>${x && x.errors != null ? x.errors : ''}</td></tr>`;
      return `<div class="bbw-ls"><table><tr><th></th>${inn.map(k => `<th>${k}</th>`).join('')}${ex ? '<th>연장</th>' : ''}<th class="r">R</th><th>H</th><th>E</th></tr>${row(g.away, g.as)}${row(g.home, g.hs)}</table></div>`; };
    const row = g => { const st = stOf(g), a = tot(g.as), h = tot(g.hs);
      const meta = `<div class="bb-meta">${lab(g)}<b class="num">${hm(g.ts)}</b>${st === 'live' ? ' <span class="bb-tag lv">● LIVE</span>' : ''}</div>`;
      const wA = st === 'fin' && +a > +h, wH = st === 'fin' && +h > +a;
      const mid = `<div class="bb-mid"><div class="bb-teams"><div class="bb-tm"><span class="${wH ? 'bb-win' : ''}">${esc(g.home)}</span> ${bbHA('홈')}${st === 'pre' ? '' : `<b class="bb-tsc num${+h > +a ? ' lead' : ''}">${h}</b>`}</div><div class="bb-tm"><span class="${wA ? 'bb-win' : ''}">${esc(g.away)}</span> ${bbHA('원정')}${st === 'pre' ? '' : `<b class="bb-tsc num${+a > +h ? ' lead' : ''}">${a}</b>`}</div></div>
        <div class="bb-pk"><span class="bbw-na">분석 없음 · 1단계 무료 시범</span></div></div>`;
      const sc = `<div class="bb-sc num"><b class="${+h > +a ? 'lead' : ''}">${h}</b><b class="${+a > +h ? 'lead' : ''}">${a}</b></div>`;
      const right = st === 'live' ? `<div class="bb-final"><div class="bb-fs">${sc}<span class="bb-tag lv">${esc(innOf(g))}</span></div></div>`
        : st === 'fin' ? `<div class="bb-final"><div class="bb-fs">${sc}<span class="bb-tag end">종료</span></div></div>`
        : st === 'pre' ? `<div class="bb-final"><span class="bb-tag end">경기 전</span></div>` : `<div class="bb-final"><span class="bb-tag end">${esc(g.stl || g.st || '')}</span></div>`;
      return `<div class="bb-row ${st}${st === 'pre' ? '' : ' bbw-click'}" data-w="${g.id}">${meta}${mid}${right}${open.has(g.id) && st !== 'pre' ? `<div class="bbw-lsw">${lineTbl(g)}</div>` : ''}</div>`; };
    const sec = (st, title, list) => list.length ? `<h2 class="bb-h">${title} <small class="mute">${list.length}경기</small></h2>${list.map(row).join('')}` : '';
    const live = G.filter(g => stOf(g) === 'live'), pre = G.filter(g => stOf(g) === 'pre'), fin = G.filter(g => stOf(g) === 'fin').reverse(), etc = G.filter(g => stOf(g) === 'etc');
    const chip = (k, t) => `<button type="button" class="bb-chip${f === k ? ' on' : ''}" data-wl="${esc(k)}">${esc(t)}</button>`;
    const upd = d.games.length ? new Date(Math.max(...d.games.map(g => g.at || 0)) + 9 * 3600e3).toISOString().slice(11, 16) : '-';
    view.innerHTML = head + `<p class="bbw-note">⚾ <b>1단계 무료 시범</b> · 겨울 리그 <b>실제 경기</b>예요. 자료는 API-Baseball 무료 요금제(하루 100회)로만 받아요 · 오늘 ${d.used}/${d.cap}회 사용 · 마지막 갱신 ${upd} (오늘 경기는 축구처럼 매시 17분·47분)<br>
      분석은 하지 않아요(비용 0원). 선발 투수·배당·B/S/O 는 무료 자료에 없어요. 끝났거나 진행 중인 경기를 누르면 이닝별 점수표가 나와요.</p>
      <div class="bb-chips">${chip('all', '전체')}${lgs.map(l => chip(l, `${l} ${(BBW_LG[l] || [''])[0]}`)).join('')}</div>
      ${[...new Set(G.map(g => kst(g.ts).toISOString().slice(0, 10)))].sort().map(day => { const on = g => kst(g.ts).toISOString().slice(0, 10) === day;
        return dayGroup(day, `<div class="bb-dg">${sec('live', '지금 진행 중', live.filter(on))}${sec('pre', '경기 전', pre.filter(on))}${sec('fin', '끝난 경기', fin.filter(on))}${sec('etc', '연기·취소 등', etc.filter(on))}</div>`); }).join('')}
      ${G.length ? '' : '<p class="empty">오늘 앞뒤로 경기가 없어요.</p>'}</div></section>`;
    view.querySelectorAll('[data-wl]').forEach(b => b.onclick = () => { f = b.dataset.wl; try { localStorage.setItem('aa_bbw_lg', f); } catch (e) {} draw(); });
    view.querySelectorAll('.bbw-click').forEach(r => r.onclick = () => { const id = +r.dataset.w; open.has(id) ? open.delete(id) : open.add(id); draw(); });
    requestAnimationFrame(() => bbWinBands(view));
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => bbWinBands(view));   /* 글꼴 늦게 오면 줄 위치가 바뀌니 다시 맞춤 */
  };
  draw();
}

/* 12/12 야구 '결과' 칸: 끝난 경기만 날짜별로, 적중 O/X · 반영 대기 (축구 결과 탭처럼) */
function bbResultsHtml(f) {
  const G = BB_TEST.filter(g => g.st === 'fin' && (f === 'all' || g.lg === f));
  if (!G.length) return '<p class="empty">끝난 경기가 없어요.</p>';
  const S = G.filter(bbSettled), w = G.length - S.length;
  const pc = (a, b) => b ? (a * 100 / b).toFixed(1) + '%' : '-';
  const short = n => n.split(' ')[0];
  const ox = ok => `<span class="bbt-ox ${ok ? 'y' : 'n'}">${ok ? 'O' : 'X'}</span>`;
  const row = g => { const top = g.p.home >= g.p.away ? 'home' : 'away', a = g.sc[0], h = g.sc[1];
    return `<li${BB_DETAIL[g.id] ? ` data-go="${g.id}" class="go"` : ''}><span class="bbt-g"><span class="bb-lg ${g.lg.toLowerCase()}">${g.lg}</span><span class="num">${esc(g.t)}</span> <b class="${a > h ? 'bb-win' : ''}">${esc(short(g.away))}</b> <span class="num sc">${a} : ${h}</span> <b class="${h > a ? 'bb-win' : ''}">${esc(short(g.home))}</b></span>
      ${g.wait ? `<span class="bb-tag wait">⏳ 결과 반영 대기 · ${bbNextSettle()}</span>` : `<span class="bbt-p">${ox(g.hit)} 승패 ${esc(short(top === 'home' ? g.home : g.away))} 승</span><span class="bbt-p">${ox(g.ouhit)} ${g.line} ${g.ou === 'over' ? '오버' : '언더'}</span>`}</li>`; };
  const day = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
  return `<p class="bb-sub small mute">경기가 끝나면 축구와 같은 시각(매시 17분·47분)에 채점해서 적중률에 넣어요 · 반영 전에는 '결과 반영 대기'</p>
    <div class="bbm-card bbr-sum"><span>승패 <b class="num">${S.filter(g => g.hit).length} / ${S.length}</b> <small class="num">${pc(S.filter(g => g.hit).length, S.length)}</small></span><span>언오버 <b class="num">${S.filter(g => g.ouhit).length} / ${S.length}</b> <small class="num">${pc(S.filter(g => g.ouhit).length, S.length)}</small></span>${w ? `<span class="wait">⏳ 반영 대기 <b class="num">${w}</b></span>` : ''}</div>
    ${dayGroup(day, `<ul class="bbt-list bbr-list">${G.map(row).join('')}</ul>`)}`;
}
async function renderBaseball(sub) {
  bbSwitch(true);
  let fav; try { fav = new Set(JSON.parse(localStorage.getItem('aa_bb_fav') || '[]')); } catch (e) { fav = new Set(); }
  let f; try { f = localStorage.getItem('aa_bb_lg') || 'all'; } catch (e) { f = 'all'; }
  if (sub === 'win') {   /* 12/12 1단계 무료 시범 (겨울 리그 실제 경기) */
    const head = `<section class="band bb"><div class="wrap"><h1>야구</h1>
      <div class="bb-views" role="tablist"><a href="#bb" role="tab">경기</a><a href="#bb/res" role="tab">결과</a><a href="#bb/acc" role="tab">적중률</a><a href="#bb/sh" role="tab">쇼츠</a><a href="#bb/win" class="on bbw-tab" role="tab">🧪 시범 운영</a></div>`;
    view.innerHTML = head + '<p class="loading">겨울 리그 경기를 불러오는 중…</p></div></section>';
    return renderBaseballWinter(head);
  }
  const draw = () => {
    bbOuApply();
    const show = BB_TEST.filter(g => f === 'all' || (f === 'fav' ? fav.has(g.id) : g.lg === f));
    const side = (g, k) => k === 'home' ? g.home : g.away;
    const short = n => n.split(' ')[0];
    const pickLine = g => Object.entries(g.picks).map(([id, [a, b]]) => `<span class="nw"><b>${esc(BB_NAMES[id])}</b> ${a === b ? esc(short(side(g, b))) : `${esc(short(side(g, a)))} → ${esc(short(side(g, b)))}`}</span>`).join(' · ');
    const top = g => g.p.home >= g.p.away ? 'home' : 'away';
    /* 12/12 선발 투수는 이름·방어율을 칩으로 크게 (야구는 선발이 가장 중요) */
    const tm = (name, role, sp, era, win, sc, lead, live) => `<div class="bb-tm"><span class="bb-nm"><span class="${win ? 'bb-win' : ''}">${esc(name)}</span> ${bbHA(role)}${live != null ? `<b class="bb-tsc num${live[1] ? ' lead' : ''}">${live[0]}</b>` : ''}</span>${sp ? `<span class="bb-sp ${role === '홈' ? 'h' : 'a'}"><i>선발</i><b>${esc(sp)}</b>${era ? `<em class="num">방어율 ${esc(era)}</em>` : ''}</span>` : ''}${sc != null ? `<b class="bb-tsc num${lead ? ' lead' : ''}">${sc}</b>` : ''}</div>`;
    const star = g => `<button type="button" class="bb-star${fav.has(g.id) ? ' on' : ''}" data-fav="${g.id}" aria-label="관심 경기">${fav.has(g.id) ? '★' : '☆'}</button>`;
    const pk = g => `<div class="bb-pk"><span>승패: ${esc(short(side(g, top(g))))} 승 ${Math.round(g.p[top(g)] * 100)}%</span><span class="ou">언오버 ${g.line} · ${g.ou === 'over' ? '오버' : '언더'} ${Math.round(g.oup * 100)}%${g.st === 'pre' && (BB_DETAIL[g.id] || {}).ou3 ? `<button type="button" class="ou-pen" data-oue="${g.id}" aria-label="언오버 기준점 수정">✏️</button>` : ''}</span></div>${g.st === 'pre' && bbOuOpen[g.id] != null ? bbOuEditor(g) : ''}`;
    const row = g => {
      const meta = `<div class="bb-meta">${star(g)}<span class="bb-lg ${g.lg.toLowerCase()}">${g.lg}</span><b class="num">${g.t}</b><span>${esc(g.park)}</span>${g.st === 'live' ? ' <span class="bb-tag lv">● LIVE</span>' : ''}</div>`;
      const mid = `<div class="bb-mid"><div class="bb-teams${g.st !== 'fin' && g.asp ? ' has-sp' : ''}">${tm(g.home, '홈', g.st !== 'fin' && g.hsp, ((BB_DETAIL[g.id] || {}).sp || [[], []])[1][0], g.st === 'fin' && g.sc[1] > g.sc[0], g.st === 'fin' ? g.sc[1] : null, g.sc && g.sc[1] > g.sc[0], g.st === 'live' ? [g.sc[1], g.sc[1] > g.sc[0]] : null)}${tm(g.away, '원정', g.st !== 'fin' && g.asp, (BB_DETAIL[g.id] || {sp: [[]]}).sp[0][0], g.st === 'fin' && g.sc[0] > g.sc[1], g.st === 'fin' ? g.sc[0] : null, g.sc && g.sc[0] > g.sc[1], g.st === 'live' ? [g.sc[0], g.sc[0] > g.sc[1]] : null)}</div>${g.st === 'pre' ? `<div class="bb-who small mute">분석가 1차 → 최종: ${pickLine(g)}</div>` : pk(g)}</div>`;
      let right = '';
      if (g.st === 'live') right = `<div class="bb-sb"><div class="bb-sc num"><b class="${g.sc[1] > g.sc[0] ? 'lead' : ''}">${g.sc[1]}</b><b class="${g.sc[0] > g.sc[1] ? 'lead' : ''}">${g.sc[0]}</b></div>
        <div class="bb-bso"><span class="B">B</span>${bbDots(g.b, 3)}<span class="S">S</span>${bbDots(g.s, 2)}<span class="O">O</span>${bbDots(g.o, 2)}</div>
        <div class="bb-base">${bbDia(g.bases)}<span class="bb-inn">${esc(g.inn)}</span></div></div>`;
      else if (g.st === 'pre') { const ah = Math.round(g.p.away * 100), hh = 100 - ah;
        right = `<div class="bb-pre"><div class="bb-bar"><i style="width:${hh}%;background:#ea580c">${esc(short(g.home))} ${hh}%</i><i style="width:${ah}%;background:#2563eb;justify-content:flex-end">${esc(short(g.away))} ${ah}%</i></div>${pk(g)}</div>`; }
      else right = `<div class="bb-final"><div class="bb-fs"><div class="bb-sc num"><b class="${g.sc[1] > g.sc[0] ? 'lead' : ''}">${g.sc[1]}</b><b class="${g.sc[0] > g.sc[1] ? 'lead' : ''}">${g.sc[0]}</b></div><span class="bb-tag end">종료</span></div>
        <div class="bb-pk">${g.wait ? `<span class="bb-tag wait">⏳ 결과 반영 대기 · ${bbNextSettle()}</span>` : `<span class="bb-tag ${g.hit ? 'ok' : 'no'}">승패 ${g.hit ? '적중' : '빗나감'}</span><span class="bb-tag ${g.ouhit ? 'ok' : 'no'}">언오버 ${g.ouhit ? '적중' : '빗나감'}</span>`}</div></div>`;
      return BB_DETAIL[g.id] ? `<div class="bb-row ${g.st}" data-go="${g.id}" role="link" tabindex="0" aria-label="${esc(g.away)} 대 ${esc(g.home)} 분석 보기">${meta}${mid}${right}</div>` : `<div class="bb-row ${g.st} nolink">${meta}${mid}${right}</div>`;
    };
    const sec = (st, title) => { const x = show.filter(g => g.st === st); return x.length ? `<h2 class="bb-h">${title}</h2>${x.map(row).join('')}` : ''; };
    const chip = (k, lab) => `<button type="button" class="bb-chip${f === k ? ' on' : ''}" data-lg="${k}">${lab}</button>`;
    view.innerHTML = `<section class="band bb"><div class="wrap">
      <h1>야구</h1>
      <p class="bb-test">🧪 <b>테스트 데이터</b>예요. 실제 경기가 아니고 화면 확인용이에요. 운영자 주소에서만 보여요. 실제 경기는 3월 시범경기부터 붙여요.</p>
      <div class="bb-views" role="tablist"><a href="#bb" class="${!sub ? 'on' : ''}" role="tab">경기</a><a href="#bb/res" class="${sub === 'res' ? 'on' : ''}" role="tab">결과</a><a href="#bb/acc" class="${sub === 'acc' ? 'on' : ''}" role="tab">적중률</a><a href="#bb/sh" class="${sub === 'sh' ? 'on' : ''}" role="tab">쇼츠</a><a href="#bb/win" class="${sub === 'win' ? 'on' : ''} bbw-tab" role="tab">🧪 시범 운영</a></div>
      <div class="bb-chips">${chip('all', '전체')}${chip('KBO', 'KBO')}${chip('MLB', 'MLB')}${sub ? '' : chip('fav', '관심 경기 ☆')}</div>
      ${sub === 'res' ? bbResultsHtml(f === 'fav' ? 'all' : f) : sub === 'sh' ? bbShortsHtml(f) : sub === 'acc' ? bbAccHtml(f === 'fav' ? 'all' : f) : `${bbAccTop(f === 'fav' ? 'all' : f)}${show.length ? dayGroup(new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10), `<div class="bb-dg">${sec('live', '지금 진행 중')}${sec('pre', '오늘 예정')}${sec('fin', '끝난 경기')}</div>`) : ''}
      ${show.length ? '' : '<p class="empty">해당하는 경기가 없어요.</p>'}`}
    </div></section>`;
    view.querySelectorAll('[data-lg]').forEach(b => b.onclick = () => { f = b.dataset.lg; try { localStorage.setItem('aa_bb_lg', f); } catch (e) {} draw(); });
    view.querySelectorAll('[data-bbc]').forEach(b => b.onclick = async () => {
      const t = bbShortText(BB_TEST.find(x => x.id === b.dataset.id)), k = b.dataset.bbc;
      const msg = {yt: '유튜브 제목과 설명을 복사했어요. 첫 줄이 제목이에요.', insta: '인스타 글을 복사했어요 (해시태그 5개).', naver: '네이버 클립 글을 복사했어요 (해시태그 5개).', tags: '유튜브 태그를 복사했어요.'}[k];
      try { await navigator.clipboard.writeText(t[k]); toast(msg); } catch (e) { toast('복사하지 못했어요. 브라우저가 막았을 수 있어요.'); }
    });
    view.querySelectorAll('[data-go]').forEach(r => { const go = e => { if (e.target.closest('[data-fav]')) return; location.hash = 'bb/' + r.dataset.go; };
      r.onclick = go; r.onkeydown = e => { if (e.key === 'Enter') go(e); }; });
    requestAnimationFrame(() => bbWinBands(view));   /* 12/12 끝난 경기 이긴 팀 노란 띠 (시범 운영과 같게) */
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => bbWinBands(view));
    const stop = e => e.stopPropagation();
    view.querySelectorAll('.ou-ed').forEach(x => x.onclick = stop);
    view.querySelectorAll('[data-oue]').forEach(b => b.onclick = e => { stop(e); const g = BB_TEST.find(x => x.id === b.dataset.oue); bbOuOpen[g.id] != null ? delete bbOuOpen[g.id] : (bbOuOpen[g.id] = g.line); draw(); });
    view.querySelectorAll('[data-oul]').forEach(b => b.onclick = e => { stop(e); bbOuOpen[b.dataset.oul] = +b.dataset.v; draw(); });
    view.querySelectorAll('[data-oum]').forEach(b => b.onclick = e => { stop(e); const id = b.dataset.oum, L = ((BB_DETAIL[id] || {}).ou3 || []).map(x => +x[0]).sort((a, c) => a - c), i = L.indexOf(+bbOuOpen[id]) + +b.dataset.d; if (L[i] != null) bbOuOpen[id] = L[i]; draw(); });
    const saveOu = (id, v) => { const S = bbOuSaved(); if (v == null) delete S[id]; else S[id] = v; try { localStorage.setItem(BB_OU_KEY, JSON.stringify(S)); } catch (e) {} delete bbOuOpen[id]; draw(); };
    view.querySelectorAll('[data-ous]').forEach(b => b.onclick = e => { stop(e); const id = b.dataset.ous, g = BB_TEST.find(x => x.id === id); saveOu(id, +bbOuOpen[id] === +g._ou0.line ? null : +bbOuOpen[id]); toast('언오버 기준점을 저장했어요.'); });
    view.querySelectorAll('[data-our]').forEach(b => b.onclick = e => { stop(e); saveOu(b.dataset.our, null); toast('처음 기준점으로 되돌렸어요.'); });
    view.querySelectorAll('[data-ouc]').forEach(b => b.onclick = e => { stop(e); delete bbOuOpen[b.dataset.ouc]; draw(); });
    view.querySelectorAll('[data-fav]').forEach(b => b.onclick = () => { const id = b.dataset.fav; fav.has(id) ? fav.delete(id) : fav.add(id); try { localStorage.setItem('aa_bb_fav', JSON.stringify([...fav])); } catch (e) {} draw(); });
  };
  draw();
}

async function renderBaseballMatch(id) {
  bbSwitch(true);
  bbOuApply();
  const g = BB_TEST.find(x => x.id === id), d = BB_DETAIL[id];
  if (!g || !d) { location.replace('#bb'); return; }
  const short = n => n.split(' ')[0], side = k => k === 'home' ? g.home : g.away;
  const rk = t => t.split(' (').map((x, i) => `<span class="nw">${i ? '(' : ''}${esc(x)}</span>`).join(' ');   /* '3위 (78승 62패)' 가 글자 중간에서 안 잘리게 */
  const top = g.p.home >= g.p.away ? 'home' : 'away';
  const ah = Math.round(g.p.away * 100), hh = 100 - ah;
  const fin = Object.values(g.picks).map(x => x[1]), agree1 = fin.filter(x => x === top).length;
  const agreeOU = Object.values(d.op).filter(x => x[1] === g.ou).length;
  const better = (a, b, low) => { const x = parseFloat(a), y = parseFloat(b); if (isNaN(x) || isNaN(y) || x === y) return ['', '']; return (low ? x < y : x > y) ? ['good', ''] : ['', 'good']; };
  const spRows = [['방어율', 1], ['WHIP', 1], ['9이닝당 삼진', 0], ['경기당 이닝', 0], ['최근 3경기 평균자책점', 1], ['이 상대 상대로', null], ['쉰 날', null]]
    .map(([k, low], i) => { const a = d.sp[1][i], b = d.sp[0][i], [ca, cb] = low == null ? ['', ''] : better(a, b, low);
      return `<tr><td class="${ca}">${esc(a)}</td><td class="k">${k}</td><td class="${cb}">${esc(b)}</td></tr>`; }).join('');
  const batRows = [['팀 타율', 0], ['OPS', 0], ['최근 7경기 경기당 득점', 0], ['상대 선발 손 상대 타율', 0], ['홈런', 0]]
    .map(([k], i) => { const a = d.bat[1][i], b = d.bat[0][i], [ca, cb] = better(a, b, false); return `<tr><td class="${ca}">${esc(a)}</td><td class="k">${k}</td><td class="${cb}">${esc(b)}</td></tr>`; }).join('');
  const pmax = Math.max(...d.pen, 300);
  const pen = [[g.home, d.pen[1], '#ea580c'], [g.away, d.pen[0], '#2563eb']].map(([n, v, c]) => `<div class="r"><span>${esc(short(n))}</span><i><u style="width:${Math.round(v / pmax * 100)}%;background:${c}"></u></i><span class="num">${v}구</span></div>`).join('');
  const ou3 = d.ou3.map(([l, k, p]) => `<div class="${+l === g.line ? 'on' : ''}"><small>${l}점${+l === g.line ? ' <span class="nw">(기준)</span>' : ''}</small><b class="num">${k === 'over' ? '오버' : '언더'} ${Math.round(p * 100)}%</b></div>`).join('');
  const ops = Object.entries(BB_PERSONA).map(([mid, [ty, , c]]) => { const [a, b] = g.picks[mid], [pp, ou, txt] = d.op[mid];
    const pick = a === b ? `${esc(short(side(b)))} 승` : `<span class="chg">${esc(short(side(a)))} 승 → ${esc(short(side(b)))} 승</span>`;
    return `<div class="bbm-an" style="--c:${c}"><h3>${esc(BB_NAMES[mid])} <small>${esc(ty)}</small></h3><div class="p">${pick} ${Math.round(pp * 100)}% · ${ou === 'over' ? '오버' : '언더'}</div><p>${esc(txt)}</p></div>`; }).join('');
  /* 12/12 점수는 팀 이름 바로 아래 크게 (홈 왼쪽 · 원정 오른쪽), 가운데는 VS / 이닝 / 종료 */
  const tsc = k => g.st === 'pre' ? '' : `<span class="bbm-big num${g.sc[k] > g.sc[1 - k] ? ' lead' : ''}">${g.sc[k]}</span>`;
  const mid = g.st === 'pre' ? '<span class="x">VS</span>' : `<span class="bbm-mid"><span class="bb-tag ${g.st === 'live' ? 'lv' : 'end'}">${g.st === 'live' ? '● ' + esc(g.inn) : '종료'}</span><span class="colon">:</span></span>`;
  view.innerHTML = `<section class="band bb bbm"><div class="wrap">
    <p class="bb-test">🧪 <b>테스트 데이터</b>예요. 숫자와 의견은 모두 가짜예요.</p>
    <a class="bbm-back" href="#bb">← 야구 경기 목록</a>
    <div class="bbm-card">
      <div class="bbm-meta"><span class="bb-lg ${g.lg.toLowerCase()}">${g.lg}</span><b class="num">${g.t}</b> · ${esc(g.park)} · ${esc(d.wx)}</div>
      <div class="bbm-vs"><div><b>${esc(g.home)}</b><small>${bbHA('홈')} ${rk(d.rank[1])}</small>${tsc(1)}</div>${mid}<div><b>${esc(g.away)}</b><small>${bbHA('원정')} ${rk(d.rank[0])}</small>${tsc(0)}</div></div>
      <div class="bb-bar bbm-bar"><i style="width:${hh}%;background:#ea580c">${esc(short(g.home))} 승 ${hh}%</i><i style="width:${ah}%;background:#2563eb;justify-content:flex-end">${esc(short(g.away))} 승 ${ah}%</i></div>
      <div class="bbm-lab"><span>분석팀 평균 확률</span><span>시장 예상 ${esc(short(g.home))} ${Math.round(d.mk.home * 100)}% · ${esc(short(g.away))} ${Math.round(d.mk.away * 100)}%</span></div>
      <div class="bbm-verdict"><div><small>승패 결론 · 4명 중 ${agree1}명</small><b>${esc(short(side(top)))} 승</b></div><div class="ou"><small>언오버 결론 · 기준 ${g.line}점 · 4명 중 ${agreeOU}명</small><b>${g.ou === 'over' ? '오버' : '언더'} ${Math.round(g.oup * 100)}%</b></div></div>
    </div>
    <div class="bbm-grid">
      <div class="bbm-card"><h2>⚾ 선발 투수 비교</h2>
        <div class="bbm-pn"><div><small>${esc(short(g.home))} 선발</small><b>${esc(g.hsp || '미정')}</b><em class="num">방어율 ${esc(d.sp[1][0])}</em></div><div><small>${esc(short(g.away))} 선발</small><b>${esc(g.asp || '미정')}</b><em class="num">방어율 ${esc(d.sp[0][0])}</em></div></div>
        <table class="bbm-t">${spRows}</table></div>
      <div class="bbm-card"><h2>🏏 타선 비교</h2>
        <table class="bbm-t"><tr><th>${esc(short(g.home))}</th><th></th><th>${esc(short(g.away))}</th></tr>${batRows}</table>
        <h2 class="bbm-h2">🧤 불펜 피로도 <small>최근 3일 투구 수</small></h2><div class="bbm-pen">${pen}</div></div>
    </div>
    <div class="bbm-card"><h2>📋 그 밖의 변수</h2><div class="bbm-chips">${d.chips.map(c => `<span>${esc(c)}</span>`).join('')}</div></div>
    <div class="bbm-card"><h2>🔢 총점 언더·오버 <small>기준 7개</small></h2><div class="bbm-ou">${ou3}</div><p class="bbm-ouT">${esc(d.ouTxt)}</p></div>
    <div class="bbm-card"><h2>👥 분석가 4명 의견 <small>1차 → 토론 후 최종</small></h2><div class="bbm-ana">${ops}</div></div>
    <p class="bbm-risk">예측은 참고용 정보예요 · 결과를 보장하지 않으며 배팅을 권하지 않아요<br>불법 스포츠도박은 처벌 대상이에요 · 도박 문제 상담 국번 없이 1336</p>
  </div></section>`;
}
async function route() {
  const pk = subPath();
  const keepHash = pk === 'help';   // /help#my 는 고객센터 안의 위치
  if (onSubPage() && !keepHash && location.hash.length > 1) { location.replace('/' + location.hash); return; }   // 안내·경기 주소에서 다른 화면으로 → 첫 주소로
  const nb = document.getElementById('nbar'); if (nb) nb.remove();
  let h = keepHash ? '' : location.hash.replace(/^#\/?/, '');
  if (!h && SUBS.test(pk)) h = pk;
  if (!h && pk.startsWith('match/') && window.AA_MATCH) h = 'm-' + window.AA_MATCH;
  const navKey = !h || h.startsWith('m-') ? 'list' : h;
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('on', a.dataset.nav === navKey));
  if (READONLY) document.querySelectorAll('.admin-link').forEach(a => a.hidden = true);
  if (MEMBER) {   /* 회원 화면: 경기·분석팀·뉴스만. 배팅 게임·인사평가·관리·분석 요청은 운영자 주소에서만 */
    document.querySelectorAll('[data-nav="bets"],[data-nav="record"],[data-nav="admin"],[data-nav="run"],[data-nav="shorts"]').forEach(a => a.remove());
    if (['bets', 'record', 'admin', 'run', 'shorts', 'cand'].includes(h)) { location.replace('#'); return; }
    if (!document.querySelector('[data-nav="picks"]')) {
      const a = document.createElement('a'); a.href = '#picks'; a.dataset.nav = 'picks'; a.textContent = '분석가 픽';
      const first = document.querySelector('[data-nav="list"]'); first.after(a);
      a.classList.toggle('on', navKey === 'picks');
    }
  }
  document.querySelectorAll('.run-link').forEach(a => a.hidden = !STATIC);
  document.querySelectorAll('.mem-link').forEach(a => a.hidden = !OPERATOR);   /* 회원 관리: 운영자 주소만 */
  if (h !== 'run') clearInterval(runPoll);
  parkAd();
  bbSwitch(h === 'bb' || h.startsWith('bb/'));   /* 12/12 운영자: 맨 위 ⚽ 축구 / ⚾ 야구 탭 */
  try {
    if (h === 'bb' && OPERATOR) await renderBaseball();
    else if (h === 'bb/acc' && OPERATOR) await renderBaseball('acc');
    else if (h === 'bb/res' && OPERATOR) await renderBaseball('res');
    else if (h === 'bb/sh' && OPERATOR) await renderBaseball('sh');
    else if (h === 'bb/win' && OPERATOR) await renderBaseball('win');
    else if (h.startsWith('bb/') && OPERATOR) await renderBaseballMatch(h.slice(3));
    else if (h.startsWith('m-')) await renderMatch(decodeURIComponent(h.slice(2)));
    else if (h === 'team') await renderTeam();
    else if (h === 'record') await renderRecord();
    else if (h === 'bets') await renderBets();
    else if (h === 'cand' && !MEMBER) await renderCand();
    else if (h === 'picks') await renderPicks();
    else if (h === 'join') await renderJoin();
    else if (PAGES.includes(h)) renderPolicy(h);
    else if (h === 'help') await renderHelp();
    else if (h === 'notice') await renderNotices();
    else if (/^notice\/\d+$/.test(h)) await renderNotice(+h.split('/')[1]);
    else if (h === 'login-fail') { toast('로그인하지 못했어요. 다시 시도해 주세요.'); location.replace('#'); return; }
    else if (h === 'members') await renderMembers();
    else if (h === 'shorts' && OPERATOR) await renderShorts();
    else if (h === 'news') await renderNews();
    else if (h === 'admin') await renderAdmin();
    else if (h === 'run' && STATIC) await renderRun();
    else await renderList();
    fitVerdicts();
  } catch (e) {
    view.innerHTML = `<section class="band"><div class="wrap"><h1>불러오지 못했습니다</h1><p class="lead">${esc(e.message)}</p><p><a href="#">경기 목록으로</a></p></div></section>`;
  }
  window.scrollTo(0, 0);
}
/* =====================================================================
   회원 (카카오·구글 로그인) · 관심 경기 ☆ · 실시간 채팅방
   - 회원 주소(raise-fulltime.com): 로그인·가입, ☆, 채팅(회원만 말하기, 비회원은 읽기)
   - 운영자 주소(raise-bet.com·pages.dev, Access 잠금): 채팅에 '운영자'로 말하기, 가리기·차단
   서버: functions/api/{me,fav,auth,chat}, chat/ (raise-chat 워커), db/members.sql
   ===================================================================== */
/* 운영자 경기 화면: 언더/오버 기준점 바꾸기 (2.5·3.5·4.5). 저장하면 GitHub 에서 결과를 고쳐 1~3분 뒤 회원 사이트에 반영 */
function lineBox(m, d, s) {
  const started = !!s.result || (s.kickoff_iso ? Date.parse(s.kickoff_iso) <= Date.now() : false);
  let wait = {}; try { wait = JSON.parse(store.get('aa_line_wait') || '{}') || {}; } catch (e) {}
  const w = wait[m.id];
  const pending = w && Date.now() - w.t < 15 * 60e3 && +w.line !== +d.line ? +w.line : null;
  const btns = LINES.map(v => `<button type="button" class="ln-btn" data-ml="${esc(m.id)}" data-v="${v}" data-need="${s.reline ? '' : '1'}" aria-pressed="${+(pending ?? d.line) === v}"${started ? ' disabled' : ''}>${v}</button>`).join('');
  const note = started ? '경기가 시작돼 기준점을 바꿀 수 없어요.'
    : pending ? `${pending}(으)로 바꾸는 중이에요. 1~3분 뒤 회원 사이트에 반영돼요.`
    : !s.reline ? '예전 방식 분석이라 바꾸려면 분석가들에게 언더/오버만 짧게 보충 질문해요 (경기당 약 40~50원, 승무패 예측은 그대로). 회원 사이트에는 3~5분 뒤 반영돼요.'
    : '바꾸면 다시 분석하지 않고 분석가들이 미리 낸 숫자로 결론을 고쳐요. 회원 사이트에는 1~3분 뒤 반영되고 쇼츠도 다시 만들어요.';
  return `<div class="panel ln-box"><div class="ln-pick" role="group" aria-label="언더/오버 기준점"><b>언더/오버 기준점</b> ${btns}</div>
    ${!started && !store.get('aa_run_pw') ? '<input type="password" class="ln-pw" placeholder="분석 요청 비밀번호" autocomplete="current-password">' : ''}
    <p class="small mute ln-note" role="status">${esc(note)}</p></div>`;
}
document.addEventListener('click', async e => {
  const b = e.target.closest && e.target.closest('[data-ml]');
  if (!b || b.disabled || b.getAttribute('aria-pressed') === 'true') return;
  const box = b.closest('.ln-box'), note = box.querySelector('.ln-note'), pwEl = box.querySelector('.ln-pw');
  const pw = store.get('aa_run_pw') || (pwEl && pwEl.value);
  if (!pw) { note.textContent = '분석 요청 비밀번호를 넣고 다시 눌러 주세요.'; pwEl && pwEl.focus(); return; }
  /* 예전 분석: 보충 질문 비용이 들어서 한 번 더 눌러야 진행 */
  if (b.dataset.need && box.dataset.ok !== b.dataset.v) {
    box.dataset.ok = b.dataset.v;
    box.querySelectorAll('[data-ml]').forEach(x => x.classList.toggle('ask', x === b));
    note.textContent = `${b.dataset.v}(으)로 바꾸려면 보충 질문 비용(약 40~50원)이 들어요. 진행하려면 ${b.dataset.v} 를 한 번 더 누르세요.`;
    return;
  }
  box.querySelectorAll('[data-ml]').forEach(x => x.disabled = true);
  note.textContent = `${b.dataset.v}(으)로 바꾸는 중…`;
  let j = {};
  try { const r = await fetch('/api/lines', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({password: pw, id: b.dataset.ml, line: +b.dataset.v})}); j = await r.json(); }
  catch (err) { j = {error: '연결이 끊겼어요. 다시 눌러 주세요.'}; }
  box.querySelectorAll('[data-ml]').forEach(x => x.disabled = false);
  if (!j.ok) { note.textContent = j.error || '저장하지 못했어요.'; return; }
  if (pwEl) store.set('aa_run_pw', pw);
  let wait = {}; try { wait = JSON.parse(store.get('aa_line_wait') || '{}') || {}; } catch (err) {}
  wait[j.id] = {line: j.line, t: Date.now()}; store.set('aa_line_wait', JSON.stringify(wait));
  box.querySelectorAll('[data-ml]').forEach(x => x.setAttribute('aria-pressed', +x.dataset.v === +j.line));
  box.querySelectorAll('[data-ml]').forEach(x => x.classList.remove('ask')); delete box.dataset.ok;
  note.textContent = `${j.line}(으)로 저장했어요. ${b.dataset.need ? '3~5분' : '1~3분'} 뒤 회원 사이트에 반영되고, 쇼츠는 5~10분 뒤 '쇼츠' 메뉴에 ✅ 새로 만듦으로 표시돼요.`;
  if (pwEl) pwEl.remove();
});
function toast(msg, ms = 2600) {
  let t = document.getElementById('aa-toast');
  if (!t) { t = document.createElement('div'); t.id = 'aa-toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('on');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), ms);
}
function favStar(id) {
  if (!MEMBER) return '';
  const on = FAVS.has(id);
  return `<button type="button" class="favb${on ? ' on' : ''}" data-fav="${esc(id)}" aria-pressed="${on}" aria-label="관심 경기${on ? ' 해제' : ''}" title="관심 경기">${on ? '★' : '☆'}</button>`;
}
function favBarHtml() {
  return `<div class="favbar"><button type="button" id="favonly" class="favonly" aria-pressed="${favOnly}"><span class="st">${favOnly ? '★' : '☆'}</span> 관심 경기 ${ME.user ? `<span class="num">${FAVS.size}</span>` : '<small>회원 전용</small>'}</button>${favOnly ? '<span class="small mute">관심 경기만 보는 중 · 다시 누르면 전체</span>' : ''}</div>`;
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest && e.target.closest('.favb');
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  if (!ME.user) return openLogin('관심 경기는 회원 전용 기능이에요');
  const id = b.dataset.fav, on = !FAVS.has(id);
  on ? FAVS.add(id) : FAVS.delete(id);
  document.querySelectorAll(`.favb[data-fav="${CSS.escape(id)}"]`).forEach(x => { x.classList.toggle('on', on); x.textContent = on ? '★' : '☆'; x.setAttribute('aria-pressed', on); });
  const n = document.querySelector('#favonly .num'); if (n) n.textContent = FAVS.size;
  try {
    const r = await fetch('/api/fav', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({id, on})});
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || '저장하지 못했어요');
    toast(on ? '관심 경기에 넣었어요' : '관심 경기에서 뺐어요', 1400);
  } catch (err) { on ? FAVS.delete(id) : FAVS.add(id); toast(err.message); renderList(); }
}, true);

/* ---------- 로그인 창 ---------- */
function openLogin(reason) {
  closeLogin();
  const ready = ME.ready || {};
  const d = document.createElement('div');
  d.id = 'aa-login'; d.className = 'modal-bg';
  d.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="lg-t">
    <button type="button" class="modal-x" aria-label="닫기">×</button>
    ${reason ? `<p class="modal-why">${esc(reason)}</p>` : ''}
    <h2 id="lg-t">RAISE 회원으로 시작하기</h2>
    <p class="small mute">채팅방에서 대화하고, 관심 경기를 모아 볼 수 있어요.</p>
    <a class="sso kakao${ready.kakao === false ? ' off' : ''}" href="/api/auth/kakao"><span class="ic" aria-hidden="true">💬</span>카카오로 시작하기</a>
    <a class="sso google${ready.google === false ? ' off' : ''}" href="/api/auth/google"><span class="ic g" aria-hidden="true">G</span>구글로 시작하기</a>
    <p class="tiny mute">만 19세 이상만 가입할 수 있어요. 처음이면 닉네임만 정하면 끝나요. 비밀번호는 저장하지 않아요.<br>
    <a href="/terms">이용약관</a> · <a href="/privacy">개인정보 처리방침</a></p></div>`;
  d.addEventListener('click', ev => { if (ev.target === d || ev.target.closest('.modal-x') || ev.target.closest('a[href^="#"]')) closeLogin(); });
  d.querySelectorAll('.sso.off').forEach(a => a.onclick = ev => { ev.preventDefault(); toast('이 로그인은 준비 중이에요. 곧 열려요.'); });
  document.body.appendChild(d);
  d.querySelector('.sso').focus();
}
function closeLogin() { const d = document.getElementById('aa-login'); if (d) d.remove(); }
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeLogin(); });

/* ---------- 머리말 계정 버튼 (회원 주소) ---------- */
function drawAccount() {
  if (!MEMBER) return;
  const top = document.querySelector('.top');
  let b = document.getElementById('acctBtn');
  if (!b) { b = document.createElement('button'); b.id = 'acctBtn'; b.type = 'button'; b.className = 'acctbtn'; (document.getElementById('zoomBtn') || top.querySelector('.brand')).after(b); }
  if (ME.user) {
    b.innerHTML = `<span class="av">${esc(ME.user.nick.slice(0, 1))}</span><span class="nm">${esc(ME.user.nick)}</span>${ME.user.unread ? '<i class="dot" aria-label="새 답변"></i>' : ''}`;
    b.onclick = () => openAccount();
  } else {
    b.textContent = '로그인';
    b.onclick = () => openLogin('');
  }
}
function openAccount() {
  closeLogin();
  const d = document.createElement('div');
  d.id = 'aa-login'; d.className = 'modal-bg';
  d.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><button type="button" class="modal-x" aria-label="닫기">×</button>
    <h2>${esc(ME.user.nick)} 님</h2><p class="small mute">관심 경기 ${FAVS.size}개</p>
    <a class="btn-line" href="/help#my">1:1 문의${ME.user.unread ? ` <b class="newb">새 답변 ${ME.user.unread}</b>` : ''}</a>
    <a class="btn-line" href="/notice">공지사항</a>
    <button type="button" class="btn-line" data-act="logout">로그아웃</button>
    <button type="button" class="btn-line danger" data-act="delete">회원 탈퇴</button>
    <p class="tiny mute"><a href="/terms">이용약관</a> · <a href="/privacy">개인정보 처리방침</a></p></div>`;
  d.addEventListener('click', async ev => {
    if (ev.target === d || ev.target.closest('.modal-x') || ev.target.closest('a[href^="#"]')) return closeLogin();
    const act = ev.target.dataset && ev.target.dataset.act;
    if (!act) return;
    if (act === 'delete' && !confirm('회원 탈퇴하면 닉네임과 관심 경기가 모두 지워지고 되돌릴 수 없어요. 탈퇴할까요?')) return;
    await fetch('/api/auth/' + act, {method: 'POST'}).catch(() => null);
    location.replace('/');
  });
  document.body.appendChild(d);
}

/* ---------- 가입 마무리: 닉네임 · 19세 · 약관 ---------- */
async function renderJoin() {
  const p = await fetch('/api/auth/pending', {cache: 'no-store'}).then(r => r.json()).catch(() => ({pending: false}));
  if (!p.pending) { view.innerHTML = `<section class="band"><div class="wrap narrow"><h1>가입 시간이 지났어요</h1><p class="lead">다시 로그인해 주세요.</p><p><button type="button" class="btn" id="relogin">로그인</button></p></div></section>`; document.getElementById('relogin').onclick = () => openLogin(''); return; }
  view.innerHTML = `<section class="band"><div class="wrap narrow"><h1>거의 다 됐어요</h1>
    <p class="lead mute">채팅방에서 쓸 닉네임을 정하고 동의해 주세요.</p>
    <form id="joinf" class="joinf" novalidate>
      <label class="fld"><span>닉네임 <small class="mute">한글·영문·숫자 2~12자</small></span>
        <input id="jn" name="nick" maxlength="12" autocomplete="off" value="${esc(p.suggest || '')}" required><small id="jn-msg" class="hint" aria-live="polite"></small></label>
      <label class="chk"><input type="checkbox" id="ja"> <span><b>만 19세 이상</b>이에요 (필수)</span></label>
      <label class="chk"><input type="checkbox" id="jt"> <span><a href="/terms" target="_blank">이용약관</a>과 <a href="/privacy" target="_blank">개인정보 처리방침</a>에 동의해요 (필수)</span></label>
      <p id="j-err" class="err" role="alert"></p>
      <button class="btn big" type="submit">가입 완료</button>
    </form></div></section>`;
  const nick = document.getElementById('jn'), msg = document.getElementById('jn-msg');
  let t;
  const check = () => { clearTimeout(t); t = setTimeout(async () => {
    const v = nick.value.trim(); if (!v) { msg.textContent = ''; return; }
    const r = await fetch('/api/auth/nick?n=' + encodeURIComponent(v)).then(x => x.json()).catch(() => null);
    if (r) { msg.textContent = r.ok ? '쓸 수 있는 닉네임이에요' : r.why; msg.className = 'hint ' + (r.ok ? 'ok' : 'bad'); }
  }, 350); };
  nick.oninput = check; check();
  document.getElementById('joinf').onsubmit = async ev => {
    ev.preventDefault();
    const err = document.getElementById('j-err'); err.textContent = '';
    const r = await fetch('/api/auth/join', {method: 'POST', headers: {'content-type': 'application/json'},
      body: JSON.stringify({nick: nick.value.trim(), adult: document.getElementById('ja').checked, terms: document.getElementById('jt').checked})});
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { err.textContent = j.error || '가입하지 못했어요.'; return; }
    location.replace('/#'); location.reload();
  };
}

/* ---------- 이용약관 · 개인정보 처리방침 ---------- */
const CONTACT = 'danielyarn87@gmail.com';   // 문의 이메일 (사용자가 공개로 정함 2026-11-26)
const CONTACT_HTML = CONTACT ? `<a href="mailto:${CONTACT}">${CONTACT}</a>` : '채팅방 운영자에게 남겨 주세요';
const POLICY = {
  about: ['RAISE 소개', `
<p class="lead">RAISE는 AI 분석가 4명이 축구 경기를 각자 분석하고 토론해서, 경기의 흐름과 가능성을 정리해 보여 주는 스포츠 분석 사이트입니다.</p>
<h2>무엇을 보여 주나요</h2><ul>
<li><b>경기 분석</b>: 경기마다 승·무·패와 골 수(언더·오버) 가능성, 그렇게 본 이유</li>
<li><b>실시간 스코어</b>: 경기 중 점수와 진행 시간</li>
<li><b>부상·결장 소식</b>과 최근 경기 흐름</li>
<li><b>분석가 픽</b>: 분석가별 선택과 지난 적중 기록</li>
<li><b>축구 뉴스</b>와 회원 채팅방</li></ul>
<h2>분석가 4명</h2><p>성향이 다른 AI 분석가 4명이 같은 경기를 따로 봅니다. 서로 다른 눈으로 본 의견을 비교하면 한쪽으로 쏠린 판단을 줄일 수 있기 때문입니다.</p><ul>
<li><b>고광렬</b> · 강팀 신뢰형: 전력과 순위를 가장 크게 봅니다</li>
<li><b>고니</b> · 라인업 중시형: 선발 명단과 부상·결장을 먼저 봅니다</li>
<li><b>아귀</b> · 변수 추구형: 일정, 동기, 이변 가능성을 찾습니다</li>
<li><b>호구</b> · 상식형: 많은 사람이 예상하는 쪽을 기준으로 삼습니다</li></ul>
<h2>다루는 리그</h2><p>챔피언스리그, 유로파리그, 프리미어리그, 라리가, 분데스리가, 세리에A, 리그1, K리그, J리그 등 주요 리그의 경기를 매일 업데이트합니다.</p>
<h2>데이터와 분석 방식</h2><p>경기 일정·결과·선수 정보는 축구 데이터 서비스(API-Football)에서 받고, 분석은 AI(Anthropic Claude)가 씁니다. 분석은 하루 두 번, 스코어는 경기 중 수시로 새로 고칩니다.</p>
<h2>꼭 알아 두세요</h2><p>RAISE의 분석은 <b>참고용 정보</b>이며 결과를 보장하지 않습니다. RAISE는 어떤 형태의 도박이나 배팅도 권하지 않고, 도박 사이트를 광고하거나 소개하지 않습니다.</p>
<h2>문의</h2><p>${CONTACT_HTML}</p>
<p class="small mute"><a href="/terms">이용약관</a> · <a href="/privacy">개인정보 처리방침</a></p>`],
  terms: ['이용약관', `
<h2>1. 서비스</h2><p>RAISE(raise-fulltime.com)는 AI 분석가가 축구 경기를 분석한 <b>참고용 정보</b>와 실시간 스코어, 채팅방을 제공합니다. 분석은 결과를 보장하지 않으며, 어떤 형태의 도박이나 배팅도 권하지 않습니다.</p>
<h2>2. 회원</h2><p>만 19세 이상만 가입할 수 있습니다. 카카오 또는 구글 계정으로 가입하며, 한 사람이 여러 계정을 만들어 운영을 방해해서는 안 됩니다. 회원은 언제든 '내 계정 → 회원 탈퇴'로 탈퇴할 수 있습니다.</p>
<h2>3. 채팅방 이용 규칙</h2><ul><li>불법 도박·사설 토토 사이트 홍보, 링크·연락처·메신저 아이디 공유 금지</li><li>욕설·비방·차별·음란한 내용, 다른 사람의 개인정보 공개 금지</li><li>같은 글 반복(도배) 금지 · 3초에 한 번만 보낼 수 있습니다</li></ul>
<p>규칙을 어기면 운영자가 글을 가리거나 채팅을 제한할 수 있습니다. 불법 도박 홍보는 경고 없이 제한합니다.</p>
<h2>4. 대화 보관</h2><p>채팅 대화는 1시간이 지나면 자동으로 지워집니다. 운영자가 쓴 글은 운영자가 지울 때까지 남습니다. 신고된 글과 제재 기록은 운영을 위해 30일 동안 보관합니다.</p>
<h2>5. 책임</h2><p>서비스의 분석·통계·점수는 참고용이며, 이를 근거로 한 이용자의 판단과 결과에 대해 RAISE는 책임지지 않습니다. 서비스 내용은 사전 안내 후 바뀔 수 있습니다.</p>
<p class="small mute">시행일: 2026년 11월 26일</p>`],
  privacy: ['개인정보 처리방침', `
<h2>1. 모으는 정보</h2><ul><li>카카오 로그인: 카카오 회원번호, 카카오 닉네임(가입 때 닉네임 추천에만 사용)</li><li>구글 로그인: 구글 회원번호, 이메일, 이름(가입 때 닉네임 추천에만 사용)</li><li>가입 때 직접 입력: RAISE 닉네임, 만 19세 이상 확인, 약관 동의 시각</li><li>이용 중 생기는 정보: 관심 경기 목록, 채팅 내용, 로그인 유지용 정보(쿠키)</li></ul>
<p>비밀번호와 주민등록번호, 휴대폰 번호는 모으지 않습니다.</p>
<h2>2. 쓰는 목적</h2><p>회원 확인과 로그인 유지, 채팅방 운영(닉네임 표시, 규칙 위반 대응), 관심 경기 저장에만 씁니다. 광고 목적으로 쓰거나 다른 곳에 팔지 않습니다.</p>
<h2>3. 보관 기간</h2><ul><li>회원 정보·관심 경기: 탈퇴하면 바로 지웁니다</li><li>채팅 대화: 1시간 뒤 자동 삭제 (운영자 글은 운영자가 지울 때까지)</li><li>신고된 글·제재 기록: 30일 뒤 자동 삭제</li><li>로그인 유지 정보: 30일</li></ul>
<h2>4. 맡기는 곳(처리 위탁)</h2><p>Cloudflare(사이트 운영·정보 저장), 카카오·구글(로그인 확인). 법에 따른 요청이 아니면 다른 곳에 주지 않습니다.</p>
<h2>5. 이용자의 권리</h2><p>언제든 '내 계정 → 회원 탈퇴'로 모든 정보를 지울 수 있습니다. 카카오·구글 쪽 연결은 각 서비스의 '연결된 앱'에서 끊을 수 있습니다.</p>
<h2>6. 광고와 쿠키</h2><p>사이트에는 쿠팡 파트너스 배너가 있으며, 앞으로 Google 애드센스 광고가 실릴 수 있습니다. 광고는 각 광고 회사가 직접 보여 줍니다.</p>
<ul><li>Google을 포함한 제3자 광고 회사는 쿠키를 사용해 이용자가 이 사이트나 다른 사이트를 방문한 기록을 바탕으로 광고를 보여 줄 수 있습니다.</li>
<li>Google의 광고 쿠키 사용은 <a href="https://adssettings.google.com" target="_blank" rel="noopener">Google 광고 설정</a>에서 끌 수 있고, 다른 광고 회사의 쿠키는 <a href="https://www.aboutads.info" target="_blank" rel="noopener">www.aboutads.info</a>에서 끌 수 있습니다.</li>
<li>Google이 정보를 쓰는 방식은 <a href="https://policies.google.com/technologies/partner-sites" target="_blank" rel="noopener">Google 파트너 사이트 정책</a>에서 볼 수 있습니다.</li>
<li>쿠팡 배너를 누르면 쿠팡의 정책이 적용됩니다.</li></ul>
<p>RAISE가 모은 회원 정보는 광고 회사에 넘기지 않습니다.</p>
<h2>7. 문의</h2><p>개인정보 관련 문의: ${CONTACT_HTML}</p>
<p class="small mute">시행일: 2026년 11월 26일</p>`],
};
function renderPolicy(k) {
  const [title, body] = POLICY[k];
  view.innerHTML = `<section class="band"><div class="wrap narrow policy"><h1>${title}</h1>${body}<p><a href="/">← 경기 목록으로</a></p></div></section>`;
  // 안내 페이지 주소(/about 등)로 들어왔으면 제목·대표 주소도 그 페이지로 (검색엔진용)
  if (location.pathname.replace(/^\/+|\/+$/g, '') === k) {
    document.title = `${title} · RAISE 스포츠 분석`;
    const c = document.querySelector('link[rel=canonical]'); if (c) c.href = `${location.origin}/${k}`;
  }
}
// 안내 페이지 주소에서 # 링크(메뉴·로고)를 누르면 첫 주소로 가서 그 화면을 연다
document.addEventListener('click', e => {
  const a = e.target.closest && e.target.closest('a[href^="#"]');
  if (!a || !onSubPage()) return;
  e.preventDefault(); location.href = '/' + a.getAttribute('href');
});


/* ---------- 공지사항 · 고객센터 ---------- */
let NOTICES = null;
async function loadNotices(force) {
  if (NOTICES && !force) return NOTICES;
  NOTICES = await fetch('/api/notice', {cache: 'no-store'}).then(r => r.ok ? r.json() : {notices: []}).then(j => j.notices || []).catch(() => []);
  return NOTICES;
}
const kdate = ms => new Date(ms).toLocaleDateString('ko-KR', {year: 'numeric', month: 'long', day: 'numeric'});
const isNew = ms => Date.now() - ms < 3 * 864e5;
function setPageMeta(title, path) {
  document.title = `${title} · RAISE 레이즈풀타임`;
  const c = document.querySelector('link[rel=canonical]'); if (c) c.href = location.origin + path;
}
async function renderNotices() {
  const list = await loadNotices(true);
  setPageMeta('공지사항', '/notice');
  view.innerHTML = `<section class="band"><div class="wrap narrow cs-page">
    <h1>공지사항</h1>
    ${list.length ? `<ul class="nlist">${list.map(n => `<li><a href="/notice/${n.id}">${n.pinned ? '<span class="tag ntag">고정</span>' : ''}<b>${escRaw(n.title)}</b>${isNew(n.created) ? '<span class="newb">새 글</span>' : ''}<small>${kdate(n.created)}</small></a></li>`).join('')}</ul>`
      : '<p class="mute">아직 공지가 없어요.</p>'}
    <p class="small mute"><a href="/help">고객센터</a> · <a href="/">경기 목록</a></p></div></section>`;
}
async function renderNotice(id) {
  const r = await fetch('/api/notice/' + id, {cache: 'no-store'}).then(x => x.ok ? x.json() : null).catch(() => null);
  if (!r || !r.notice) { view.innerHTML = '<section class="band"><div class="wrap narrow"><h1>없는 공지예요</h1><p><a href="/notice">공지사항 목록</a></p></div></section>'; return; }
  const n = r.notice;
  setPageMeta(n.title, '/notice/' + id);
  view.innerHTML = `<section class="band"><div class="wrap narrow cs-page">
    <p class="small mute"><a href="/notice">공지사항</a></p>
    <h1 class="ntitle">${escRaw(n.title)}</h1><p class="small mute">${kdate(n.created)}${n.updated > n.created + 6e4 ? ` · 고침 ${kdate(n.updated)}` : ''}</p>
    <div class="nbody">${textHtml(n.body)}</div>
    <p><a class="btn ghost" href="/notice">목록으로</a></p></div></section>`;
}
const FAQ = [
  ['RAISE는 어떤 사이트인가요?', 'AI 분석가 4명이 축구 경기를 각자 분석하고 토론해서 승·무·패와 골 수 가능성을 보여 주는 스포츠 분석 사이트예요. 자세한 내용은 사이트 소개에 있어요.'],
  ['가입은 어떻게 하나요?', '오른쪽 위 로그인 버튼을 눌러 카카오나 구글로 로그인하고 닉네임을 정하면 끝나요. 만 19세 이상만 가입할 수 있어요.'],
  ['회원이 되면 무엇이 좋나요?', '채팅방에서 대화할 수 있고, 경기 시간 앞 ☆을 눌러 관심 경기를 모아 볼 수 있어요. 관심 경기는 계정에 저장돼서 폰과 PC에서 똑같이 보여요.'],
  ['닉네임을 바꾸고 싶어요.', '지금은 직접 바꾸는 기능이 없어요. 아래 1:1 문의로 원하는 닉네임을 남겨 주시면 바꿔 드릴게요.'],
  ['탈퇴는 어떻게 하나요?', '오른쪽 위 내 닉네임 → 회원 탈퇴를 누르면 바로 탈퇴돼요. 닉네임과 관심 경기가 모두 지워지고 되돌릴 수 없어요.'],
  ['채팅이 안 써져요.', '채팅은 회원만 쓸 수 있고, 3초에 한 번까지 보낼 수 있어요. 링크나 전화번호는 가려지고, 운영 정책을 어기면 채팅이 제한될 수 있어요.'],
  ['분석은 언제 올라오나요?', '하루 두 번(오전 6시, 오후 2시쯤) 새 경기를 분석해요. 스코어는 경기 중에 수시로 새로 고쳐요.'],
  ['분석대로 결과가 나오나요?', 'RAISE의 분석은 참고용 정보이며 결과를 보장하지 않아요. RAISE는 어떤 형태의 도박이나 배팅도 권하지 않아요.'],
  ['광고나 제휴 문의는 어디로 하나요?', `1:1 문의에서 "광고·제휴"를 고르거나 ${CONTACT ? `<a href="mailto:${CONTACT}">${CONTACT}</a>` : '운영 메일'}로 보내 주세요. 도박·배팅 관련 광고는 받지 않아요.`],
];
async function renderHelp() {
  setPageMeta('고객센터', '/help');
  const member = MEMBER && ME.user;
  let my = {inquiries: [], kinds: ['오류 신고', '계정', '제안', '광고·제휴', '기타']};
  if (member) my = await fetch('/api/inquiry', {cache: 'no-store'}).then(r => r.ok ? r.json() : my).catch(() => my);
  const inq = q => `<article class="inq${q.answer ? ' done' : ''}"><div class="inq-top"><span class="tag">${escRaw(q.kind)}</span><span class="tag ${q.answer ? 'mg-ok' : 'mg-wait'}">${q.answer ? '답변 완료' : '답변 기다리는 중'}</span>${q.answer && !q.seen ? '<span class="newb">새 답변</span>' : ''}<small class="mute">${kdate(q.created)}</small></div>
    <b class="inq-t">${escRaw(q.title)}</b><p class="inq-b">${textHtml(q.body)}</p>
    ${q.answer ? `<div class="inq-a"><b>운영자 답변</b> <small class="mute">${kdate(q.answered_at)}</small><p>${textHtml(q.answer)}</p></div>` : ''}</article>`;
  view.innerHTML = `<section class="band"><div class="wrap narrow cs-page">
    <h1>고객센터</h1>
    <p class="lead mute">자주 묻는 질문을 먼저 확인해 주세요. 해결되지 않으면 1:1 문의를 남겨 주세요.</p>
    <h2>자주 묻는 질문</h2>
    <div class="faq">${FAQ.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('')}</div>
    <h2 id="my">1:1 문의</h2>
    ${member ? `<form class="inq-form" novalidate>
        <label>문의 종류<select name="kind">${my.kinds.map(k => `<option>${k}</option>`).join('')}</select></label>
        <label>제목<input name="title" maxlength="60" placeholder="예: 관심 경기가 폰에서 안 보여요" required></label>
        <label>내용<textarea name="body" rows="5" maxlength="2000" placeholder="어떤 화면에서 무엇을 했는지 적어 주시면 빨리 확인할 수 있어요." required></textarea></label>
        <p class="inq-err" role="alert"></p>
        <button class="btn">문의 남기기</button></form>
      <h3>내 문의</h3>
      <div class="inq-list">${my.inquiries.length ? my.inquiries.map(inq).join('') : '<p class="mute">남긴 문의가 없어요.</p>'}</div>`
    : `<div class="inq-guest"><p>1:1 문의는 회원만 남길 수 있어요. 답변을 사이트 안에서 바로 확인할 수 있어요.</p>
        ${MEMBER ? '<button type="button" class="btn" id="helpLogin">로그인 · 회원가입</button>' : ''}
        ${CONTACT ? `<p class="small mute">회원이 아니면 <a href="mailto:${CONTACT}">${CONTACT}</a>로 보내 주세요.</p>` : ''}</div>`}
    <p class="small mute"><a href="/notice">공지사항</a> · <a href="/about">사이트 소개</a> · <a href="/terms">이용약관</a> · <a href="/privacy">개인정보 처리방침</a></p>
  </div></section>`;
  const lb = document.getElementById('helpLogin'); if (lb) lb.onclick = () => openLogin('1:1 문의는 회원 전용 기능이에요.');
  if (location.hash === '#my' || location.hash === '') { const t = location.hash === '#my' && document.getElementById('my'); if (t) t.scrollIntoView(); }
  if (member && my.inquiries.some(q => q.answer && !q.seen)) {   // 새 답변 읽음 처리 → 계정 버튼 빨간 점 끄기
    fetch('/api/inquiry/seen', {method: 'POST'}).catch(() => null);
    ME.user.unread = 0; drawAccount();
  }
  const f = view.querySelector('.inq-form');
  if (f) {
    const err = f.querySelector('.inq-err');
    f.oninput = () => { err.textContent = ''; };
    f.onsubmit = async e => {
      e.preventDefault();
      const d = Object.fromEntries(new FormData(f));
      if (d.title.trim().length < 2) { err.textContent = '제목을 2자 이상 써 주세요.'; return; }
      if (d.body.trim().length < 5) { err.textContent = '내용을 5자 이상 써 주세요.'; return; }
      const btn = f.querySelector('button'); btn.disabled = true;
      const r = await fetch('/api/inquiry', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(d)}).catch(() => null);
      const j = r ? await r.json().catch(() => ({})) : {};
      if (!r || !r.ok) { err.textContent = j.error || '보내지 못했어요. 잠시 뒤 다시 해 주세요.'; btn.disabled = false; return; }
      toast('문의를 남겼어요. 답변이 달리면 닉네임 옆에 빨간 점이 떠요.');
      renderHelp();
    };
  }
}
/* 첫 화면 위 공지 띠 (운영자가 '띠로 알리기'를 켠 공지 하나, 닫으면 그 공지는 다시 안 보임) */
async function noticeBar() {
  if (!MEMBER || document.getElementById('nbar')) return;
  const n = (await loadNotices()).find(x => x.banner);
  if (!n || store.get('aa_nb') === String(n.id)) return;
  const el = document.createElement('div');
  el.id = 'nbar'; el.className = 'nbar';
  el.innerHTML = `<a href="/notice/${n.id}"><b>공지</b><span>${escRaw(n.title)}</span><i aria-hidden="true">›</i></a><button type="button" aria-label="공지 닫기">×</button>`;
  el.querySelector('button').onclick = () => { store.set('aa_nb', String(n.id)); el.remove(); };
  const w = view.querySelector('.wrap');
  if (document.getElementById('nbar') || !w) return;
  w.prepend(el);   // 목록 맨 위, 목록과 같은 폭 (운세·로또 카드·오른쪽 배너와 겹치지 않게)
}
/* 채팅방 위: 띠 공지가 있으면 제목 한 줄 */
async function chatNotice() {
  const box = document.querySelector('#chat .ch-n'); if (!box || box.dataset.n) return;
  const n = (await loadNotices()).find(x => x.banner); box.dataset.n = '1';
  if (n) box.insertAdjacentHTML('beforeend', `<a class="ch-pin" href="/notice/${n.id}">공지 · ${escRaw(n.title)}</a>`);
}

/* ---------- 회원 관리 (운영자 주소에서만) ---------- */
/* 회원 사이트 방문 (12/2): 오늘 방문자(어제 같은 시각 대비)·본 페이지·최근 7일·오늘 어디서 왔나 */
const VSRC = {yt: '유튜브 쇼츠', search: '검색 (구글·네이버)', direct: '직접 접속', ig: '인스타', tt: '틱톡', lt: '로또 사이트 배너', fx: '운세 사이트 배너', other: '다른 사이트'};
function visitHtml(v) {
  if (!v) return '';
  const dn = (a, b) => { const d = a - b; return `<span class="kdelta ${d > 0 ? 'up' : d < 0 ? 'dn' : 'eq'}">${d > 0 ? '▲' : d < 0 ? '▼' : '―'} ${Math.abs(d)}</span>`; };
  const card = (t, n, badge, sub) => `<div class="vs-k"><span>${t}</span><b class="num nw">${n}${badge}</b><small>${sub}</small></div>`;
  const tot = Math.max(1, ...(v.sources || []).map(x => x.n));
  const avg = v.days ? Math.round(v.week / v.days) : 0;
  return `<div class="vs-box" id="vsbox"><h2>회원 사이트 방문 <small class="mute"><span class="nw">운영자·내 방문(?notrack=1)·검색로봇 뺌</span> · <span class="nw">${esc(String(v.since).slice(5).replace('-', '/'))}부터 셈</span></small></h2>
    <div class="vs-grid">${card('오늘 방문자', `${v.today}명`, dn(v.today, v.yday_same), `어제 이 시각 ${v.yday_same}명`)}
      ${card('오늘 본 페이지', v.pv, dn(v.pv, v.yday_pv_same), v.today ? `1명당 ${(v.pv / v.today).toFixed(1)}쪽` : '아직 없음')}
      ${card('최근 7일 방문자', `${v.week}명`, '', v.days ? `하루 평균 ${avg}명 (${v.days}일)` : '아직 없음')}
      ${v.total != null ? card('누적 방문자', `${Number(v.total).toLocaleString()}명`, '', `${esc(String(v.since).replace(/-/g, '.'))}부터`) : ''}</div>
    ${(v.sources || []).length ? `<div class="vs-src"><div class="vs-srch"><b>📍 오늘 어디서 왔나</b><span class="nw">${v.sources.reduce((a, x) => a + x.n, 0)}명 · ${v.sources.length}곳</span></div>${v.sources.map(x => `<div class="vs-row"><span>${VSRC[x.src] || esc(x.src)}</span><i><b style="width:${Math.round(x.n / tot * 100)}%"></b></i><span class="num">${x.n}명</span></div>`).join('')}</div>` : '<p class="small mute">오늘은 아직 방문 기록이 없어요.</p>'}${vsDetail(v)}</div>`;
}
/* 방문 자세히 보기 (12/25): 날짜별 14일 · 몇 시에 오나 · 어디서 왔나(7일/누적) · 몇 쪽 보고 갔나 · 요일별 평균 */
let vsOpen = false, vsSrcAll = false;
function vsDetail(v) {
  if (!v.all_days) return '';
  const DAY = 864e5, kday = t => new Date(t + 9 * 36e5).toISOString().slice(0, 10);
  const map = Object.fromEntries(v.all_days.map(r => [r.day, r]));
  const now = Date.now(), WK = '일월화수목금토';
  const last = Array.from({length: 14}, (_, i) => kday(now - (13 - i) * DAY)).filter(d => d >= v.since).map(d => ({d, n: map[d]?.n || 0, w: new Date(d + 'T00:00:00Z').getUTCDay()}));
  const mx = Math.max(1, ...last.map(x => x.n)), top = last.reduce((a, x) => x.n > a.n ? x : a, last[0] || {n: 0});
  const sum = k => Array.from({length: 7}, (_, i) => map[kday(now - (i + k) * DAY)]?.n || 0).reduce((a, b) => a + b, 0);
  const tw = sum(0), lw = sum(7), wow = lw ? Math.round((tw - lw) / lw * 100) : null;
  const cols = last.map(x => `<div class="vsd-cb${x.w === 0 || x.w === 6 ? ' we' : ''}"><em>${x.n}</em><b style="height:${Math.round(x.n / mx * 100)}%"></b><small>${+x.d.slice(8)}<br>${WK[x.w]}</small></div>`).join('');
  const H = Array(24).fill(0); (v.hours || []).forEach(r => { H[r.h] = r.n; });
  const hm = Math.max(1, ...H), ph = H.indexOf(Math.max(...H));
  const hrs = H.map((n, i) => `<div class="vsd-hb" title="${i}시 ${n}명"><b style="height:${Math.round(n / hm * 100)}%"></b><small>${i % 6 ? '' : i}</small></div>`).join('');
  const rows = (list, cls = '') => { const t = list.reduce((a, x) => a + x.n, 0) || 1; const m = Math.max(1, ...list.map(x => x.n));
    return list.map(x => `<div class="vs-row${cls}"><span>${x.t}</span><i><b style="width:${Math.round(x.n / m * 100)}%"></b></i><span class="num">${Math.round(x.n / t * 100)}%</span></div>`).join(''); };
  const src = list => rows((list || []).map(x => ({t: VSRC[x.src] || esc(x.src), n: x.n})));
  const DP = {1: '1쪽만 보고 나감', 2: '2~3쪽', 3: '4쪽 이상'};
  const dp = [1, 2, 3].map(b => ({t: DP[b], n: (v.depth || []).find(r => r.b === b)?.n || 0}));
  const dpN = (v.depth || []).reduce((a, r) => a + r.n, 0), dpP = (v.depth || []).reduce((a, r) => a + r.pv, 0);
  const dw = Array.from({length: 7}, () => [0, 0]); v.all_days.forEach(r => { const w = new Date(r.day + 'T00:00:00Z').getUTCDay(); dw[w][0] += r.n; dw[w][1]++; });
  const dow = [1, 2, 3, 4, 5, 6, 0].map(w => ({t: WK[w] + '요일', n: dw[w][1] ? Math.round(dw[w][0] / dw[w][1]) : 0}));
  const dm = Math.max(1, ...dow.map(x => x.n));
  const n7 = (v.src7 || []).reduce((a, x) => a + x.n, 0), nA = (v.src_all || []).reduce((a, x) => a + x.n, 0);
  return `<details class="vsd" id="vsd"${vsOpen ? ' open' : ''}><summary><span class="op">자세히 보기 ▾</span><span class="cl">접기 ▴</span></summary><div class="vsd-g">
    <div class="vsd-s full"><div class="vs-srch"><b>📅 날짜별 방문자</b><span class="nw">최근 ${last.length}일 · 노랑 = 주말</span></div><div class="vsd-cols">${cols}</div>
      <p class="vsd-n"><span class="nw">가장 많은 날 ${+top.d.slice(5, 7)}/${+top.d.slice(8)}(${WK[top.w]}) ${top.n}명</span>${wow != null ? ` · <span class="nw">지난 7일보다 <span class="${wow > 0 ? 'vsd-up' : wow < 0 ? 'vsd-dn' : ''}">${wow > 0 ? '▲' : wow < 0 ? '▼' : '―'} ${Math.abs(wow)}%</span></span>` : ''}</p></div>
    <div class="vsd-s"><div class="vs-srch"><b>🕒 몇 시에 오나</b><span class="nw">최근 7일 · 처음 들어온 시각</span></div><div class="vsd-hrs">${hrs}</div>
      <p class="vsd-n">${Math.max(...H) ? `가장 많은 시간 ${ph}~${ph + 1}시 (${H[ph]}명)` : '아직 기록이 없어요.'}</p></div>
    <div class="vsd-s" data-n7="${n7}" data-na="${nA}"><div class="vs-srch"><b>📍 어디서 왔나</b><span class="nw">${vsSrcAll ? nA : n7}명</span></div>
      <div class="vsd-tabs"><button type="button" data-vsrc="7" class="${vsSrcAll ? '' : 'on'}">최근 7일</button><button type="button" data-vsrc="all" class="${vsSrcAll ? 'on' : ''}">누적</button></div>
      <div data-vsl="7"${vsSrcAll ? ' hidden' : ''}>${src(v.src7) || '<p class="vsd-n">아직 기록이 없어요.</p>'}</div><div data-vsl="all"${vsSrcAll ? '' : ' hidden'}>${src(v.src_all)}</div></div>
    <div class="vsd-s"><div class="vs-srch"><b>📖 몇 쪽 보고 갔나</b><span class="nw">최근 7일</span></div>${rows(dp, ' y')}
      <p class="vsd-n">${dpN ? `1명당 평균 ${(dpP / dpN).toFixed(1)}쪽` : '아직 기록이 없어요.'}</p></div>
    <div class="vsd-s"><div class="vs-srch"><b>📆 요일별 평균</b><span class="nw">${esc(String(v.since).slice(5).replace('-', '/'))}부터</span></div>${dow.map(x => `<div class="vs-row"><span>${x.t}</span><i><b style="width:${Math.round(x.n / dm * 100)}%"></b></i><span class="num">${x.n}명</span></div>`).join('')}</div>
  </div></details>`;
}
document.addEventListener('toggle', e => { if (e.target.id === 'vsd') vsOpen = e.target.open; }, true);
document.addEventListener('click', e => { const b = e.target.closest('[data-vsrc]'); if (!b) return; const box = b.closest('.vsd-s'); vsSrcAll = b.dataset.vsrc === 'all';
  box.querySelectorAll('[data-vsrc]').forEach(x => x.classList.toggle('on', x === b)); box.querySelectorAll('[data-vsl]').forEach(x => { x.hidden = x.dataset.vsl !== b.dataset.vsrc; });
  box.querySelector('.vs-srch span').textContent = (b.dataset.vsrc === 'all' ? box.dataset.na : box.dataset.n7) + '명'; });
let memTab = 'list', memQ = '', memArm = '', memInqDone = false, memEdit = null;   // memEdit: 고치는 중인 공지   // memArm: 강제 탈퇴 확인 대기 중인 회원 번호
const mapi = async (path, body) => {
  const r = await fetch(path, body ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)} : {cache: 'no-store'});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || '처리하지 못했어요.');
  return j;
};
const kdt = ms => ms ? new Date(ms).toLocaleString('ko-KR', {month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false}) : '—';
const kd = ms => ms ? new Date(ms).toLocaleDateString('ko-KR', {year: '2-digit', month: 'numeric', day: 'numeric'}) : '—';
const BAN_DAYS = [[1, '1일'], [7, '7일'], [30, '30일'], [0, '영구']];
// 운영자 '투표 현황' (12/4): 집계 중(킥오프 전) · 마감(진행 중) · 결과(끝남)
let voteAdmTab = 'open';
function voteAdmin(vt) {
  const [d, md] = vt || [];
  if (!d || d.error) return '<p class="mute">투표 현황을 불러오지 못했어요.</p>';
  const byId = Object.fromEntries((md.matches || []).map(m => [m.id, m]));
  let live = {}; try { live = (JSON.parse(localStorage.getItem('aa_live') || 'null') || {}).live || {}; } catch (e) {}
  const now = Date.now(), K = ['home', 'draw', 'away'];
  const rows = Object.entries(d.counts || {}).map(([id, c]) => {
    const m = byId[id]; if (!m) return null;
    const n = K.reduce((a, k) => a + (c[k] || 0), 0); if (!n) return null;
    const o = m.result ? voteOutcome(m.result) : null, ko = Date.parse(m.kickoff_iso || '');
    const st = o ? 'done' : ko && ko <= now ? 'live' : 'open';
    const top = K.slice().sort((a, b) => (c[b] || 0) - (c[a] || 0))[0];
    return {id, m, c, n, o, st, ko, top};
  }).filter(Boolean);
  const grp = {open: rows.filter(r => r.st === 'open').sort((a, b) => a.ko - b.ko), live: rows.filter(r => r.st === 'live').sort((a, b) => a.ko - b.ko), done: rows.filter(r => r.st === 'done').sort((a, b) => b.ko - a.ko)};
  const done = grp.done, dh = done.filter(r => r.top === r.o).length, ai = done.filter(r => r.m.pick_1x2), ah = ai.filter(r => r.m.pick_1x2 === r.o).length;
  const vp = done.length ? dh / done.length * 100 : null, ap = ai.length ? ah / ai.length * 100 : null, df = vp != null && ap != null ? ap - vp : null;
  const f1 = x => x == null ? '—' : x.toFixed(1) + '%';
  const lab = (m, k) => ({home: `${m.home} 승`, draw: '무승부', away: `${m.away} 승`})[k];
  const md2 = t => { const x = new Date(t); return isNaN(x) ? '' : `${x.getMonth() + 1}/${x.getDate()} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`; };
  const card = r => {
    const p = k => Math.round((r.c[k] || 0) / r.n * 100), sh = {home: '홈 ', draw: '무 ', away: '원정 '};
    const seg = k => { const w = p(k); const win = r.o === k; return `<span class="vb-${k}${win ? ' win' : ''}" style="width:${Math.max(w, win ? 9 : r.c[k] ? 4 : 0)}%">${win ? '<i>✓</i>' : ''}${w >= 18 ? sh[k] : ''}${w >= 8 ? w + '%' : ''}</span>`; };
    const ai = r.m.pick_1x2, lv = live[r.id];
    const tags = [];
    if (r.st === 'live') tags.push(`<span class="vt-t lv">진행 중${lv && lv.h != null ? ` ${lv.h}-${lv.a}` : ''}</span>`);
    if (r.st !== 'done') { tags.push(`<span class="vt-t">방문자 다수: ${esc(lab(r.m, r.top))}</span>`); if (ai) tags.push(ai === r.top ? '<span class="vt-t same">분석가 같음</span>' : `<span class="vt-t diff">분석가 다름 · ${esc(lab(r.m, ai))}</span>`); }
    else { tags.push(`<span class="vt-t ${r.top === r.o ? 'ok' : 'no'}">방문자 ${p(r.o)}% 맞힘 · 다수 ${r.top === r.o ? '적중' : '빗나감'}</span>`); if (ai) tags.push(`<span class="vt-t ${ai === r.o ? 'ok' : 'no'}">분석가 ${ai === r.o ? '적중' : '빗나감'}</span>`); }
    const sub = r.st === 'done' ? `${md2(r.ko)} · ${esc(String(r.m.result.score || ''))}` : `${md2(r.ko)} · ${esc(r.m.league_name || '')}`;
    return `<a class="vr${r.st === 'done' ? ' vr-done' : ''}" href="${matchHref(r.id, r.m.slug)}"><div class="vr-h"><span><b>${esc(r.m.home)} vs ${esc(r.m.away)}</b> <small>${sub}</small></span><span class="vr-n">${r.n}명</span></div>
      <div class="vr-bar">${K.map(seg).join('')}</div><div class="vr-f">${tags.join('')}</div></a>`;
  };
  const T = [['open', '집계 중', 'tr'], ['live', '마감', 'ty'], ['done', '결과', 'tb']];
  const cur = grp[voteAdmTab] ? voteAdmTab : 'open';
  const empty = {open: '투표 받는 경기가 없어요.', live: '진행 중인 경기가 없어요.', done: '결과 난 경기가 아직 없어요.'}[cur];
  return `<div class="vs-sum"><div><b>${(d.today || 0).toLocaleString()}</b><span>오늘 투표</span><small>어제 ${(d.yday || 0).toLocaleString()}</small></div>
    <div><b>${(d.total || 0).toLocaleString()}</b><span>누적 투표</span><small>${d.games || 0}경기</small></div>
    <div><b>${f1(vp)}</b><span>방문자 다수 적중률</span><small>결과 난 ${done.length}경기</small></div>
    <div><b>${f1(ap)}</b><span>분석가 적중률 (같은 경기)</span><small>${df == null ? '—' : `방문자보다 <span class="${df > 0 ? 'vs-up' : df < 0 ? 'vs-dn' : ''}">${df > 0 ? '+' : df < 0 ? '−' : ''}${Math.abs(df).toFixed(1)}%p</span>`}</small></div></div>
    <div class="vs-tabs">${T.map(([k, t, c]) => `<button type="button" class="${c}${k === cur ? ' on' : ''}" data-vst="${k}" aria-pressed="${k === cur}">${t}<i>${grp[k].length}</i></button>`).join('')}</div>
    <p class="small mute">집계 중 = 킥오프 전, 투표 받는 중 · 마감 = 경기 진행 중(결과 대기) · 결과 = 끝난 경기 (최근 120일)</p>
    <div class="vs-list">${grp[cur].map(card).join('') || `<p class="mute">${empty}</p>`}</div>`;
}
async function renderMembers() {
  if (!OPERATOR) { location.replace('#'); return; }
  view.innerHTML = '<section class="band"><div class="wrap"><h1>회원 관리</h1><p class="loading">불러오는 중…</p></div></section>';
  const [d, rp, iq, nt] = await Promise.all([mapi('/api/members' + (memQ ? '?q=' + encodeURIComponent(memQ) : '')), mapi('/api/members/reports').catch(() => ({reports: [], bans: []})),
    mapi('/api/inquiry/all?state=' + (memInqDone ? 'done' : 'open')).catch(() => ({inquiries: [], open: 0})),
    memTab === 'notice' ? loadNotices(true) : Promise.resolve([])]);
  const vt = memTab === 'vote' ? await Promise.all([mapi('/api/vote?all=1').catch(() => null), api('/api/matches').catch(() => ({matches: []}))]) : null;
  const vs = await mapi('/api/members/visits').catch(() => null);
  const s = d.summary || {};
  const nickOf = Object.fromEntries(d.users.map(u => [String(u.id), u.nick]));
  const who = r => r === 'admin' ? '운영자' : r === 'admin-hide' ? '운영자 가림' : r === 'admin-ban' ? '운영자 제한' : (nickOf[r] || '회원 ' + r);
  const userReports = (rp.reports || []).filter(r => !String(r.reporter).startsWith('admin-'));
  const open = userReports.filter(r => !r.done).length;
  const stat = (n, t, sub = '') => `<div class="mg-stat"><b class="num">${esc(n ?? 0)}</b><span>${t}</span>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const banTag = u => { const b = d.bans[String(u.id)]; return b ? `<span class="tag mg-ban">채팅 제한 · ${b.until > Date.now() + 3650 * 864e5 ? '영구' : kd(b.until) + '까지'}</span>` : '<span class="tag mg-ok">정상</span>'; };
  const card = u => { const b = d.bans[String(u.id)]; return `<article class="mg-card" data-uid="${u.id}" data-nick="${esc(u.nick)}">
    <div class="mg-top"><b class="mg-nick">${esc(u.nick)}</b><span class="tag mg-${u.provider}">${u.provider === 'kakao' ? '카카오' : '구글'}</span>${banTag(u)}</div>
    <dl class="mg-meta"><div><dt>가입</dt><dd>${kd(u.created)}</dd></div><div><dt>최근 접속</dt><dd>${kdt(u.last_login)}</dd></div><div><dt>관심 경기</dt><dd>☆ ${esc(u.favs)}</dd></div>${u.email ? `<div class="em"><dt>이메일</dt><dd>${esc(u.email)}</dd></div>` : ''}</dl>
    <div class="mg-act">${b ? '<button class="btn sm ghost" data-unban>제한 해제</button>'
      : `<span class="mg-lbl">채팅 제한</span>${BAN_DAYS.map(([v, t]) => `<button class="btn sm ghost" data-ban="${v}">${t}</button>`).join('')}`}
      <button class="btn sm ${memArm === String(u.id) ? 'mg-danger on' : 'ghost mg-danger'}" data-del>${memArm === String(u.id) ? '정말 탈퇴시키기' : '강제 탈퇴'}</button></div>
    ${memArm === String(u.id) ? '<p class="mg-warn">회원 정보·관심 경기·로그인이 모두 지워지고 되돌릴 수 없어요. 한 번 더 누르면 탈퇴돼요.</p>' : ''}</article>`; };
  const rcard = r => `<article class="mg-card mg-rep${r.done ? ' done' : ''}" data-rid="${r.id}" data-mid="${r.msg_id}" data-uid="${esc(r.uid)}" data-nick="${esc(r.nick)}">
    <div class="mg-top"><b class="mg-nick">${esc(r.nick || '알 수 없음')}</b><span class="tag ${r.done ? 'mg-ok' : 'mg-ban'}">${r.done ? '처리함' : '처리 전'}</span><small class="mute">${kdt(r.ts)} · 신고 ${esc(who(String(r.reporter)))}</small></div>
    <p class="mg-text">${esc(r.text || '')}</p>
    <div class="mg-act">${r.done ? '<button class="btn sm ghost" data-undo>처리 전으로</button>' : `<button class="btn sm ghost" data-hide>글 가리기</button><button class="btn sm ghost" data-rban>7일 제한</button><button class="btn sm" data-done>처리 완료</button>`}</div></article>`;
  const logs = (rp.reports || []).filter(r => String(r.reporter).startsWith('admin-'));
  view.innerHTML = `<section class="band"><div class="wrap mg">
    <h1>회원 관리</h1>
    ${visitHtml(vs)}
    <div class="mg-stats">${stat(s.total, '전체 회원', `카카오 ${s.kakao || 0} · 구글 ${s.google || 0}`)}${stat(s.today, '오늘 가입', `7일 ${s.week || 0}`)}${stat(s.active_today, '오늘 접속')}${stat(s.chatsToday, '오늘 채팅', `지금 ${s.online || 0}명 접속`)}${stat(open, '처리 전 신고')}${stat(iq.open, '답변 전 문의')}</div>
    <div class="segbar mg-tabs" role="group" aria-label="회원 관리 보기"><button class="seg" data-tab="list" aria-pressed="${memTab === 'list'}">회원 목록</button><button class="seg" data-tab="rep" aria-pressed="${memTab === 'rep'}">신고함${open ? ` (${open})` : ''}</button><button class="seg" data-tab="log" aria-pressed="${memTab === 'log'}">제재 기록</button><button class="seg" data-tab="inq" aria-pressed="${memTab === 'inq'}">1:1 문의${iq.open ? ` (${iq.open})` : ''}</button><button class="seg" data-tab="notice" aria-pressed="${memTab === 'notice'}">공지 관리</button><button class="seg" data-tab="vote" aria-pressed="${memTab === 'vote'}">🗳️ 투표 현황</button></div>
    ${memTab === 'list' ? `<form class="mg-search" role="search"><input id="mgq" type="search" placeholder="닉네임 검색" value="${esc(memQ)}" aria-label="닉네임 검색"><button class="btn sm">찾기</button></form>
      <p class="small mute">${memQ ? `"${esc(memQ)}" ` : ''}${d.users.length}명 · 최근 가입 순 · 이메일은 앞 두 글자만 보여요</p>
      <div class="mg-list">${d.users.map(card).join('') || '<p class="mute">아직 가입한 회원이 없어요.</p>'}</div>`
    : memTab === 'rep' ? `<p class="small mute">회원이 신고한 채팅 글 (30일 보관). 1시간이 지나 채팅방에서 지워진 글은 가리기가 필요 없어요.</p>
      <div class="mg-list">${userReports.map(rcard).join('') || '<p class="mute">들어온 신고가 없어요.</p>'}</div>`
    : memTab === 'inq' ? `<div class="segbar mg-sub" role="group" aria-label="문의 상태"><button class="seg" data-inq="open" aria-pressed="${!memInqDone}">답변 전</button><button class="seg" data-inq="done" aria-pressed="${memInqDone}">답변 완료</button></div>
      <div class="mg-list mg-one">${iq.inquiries.map(q => `<article class="mg-card" data-qid="${q.id}">
        <div class="mg-top"><b class="mg-nick">${escRaw(q.nick || '')}</b><span class="tag">${escRaw(q.kind)}</span><small class="mute">${kdt(q.created)}</small></div>
        <p class="mg-q"><b>${escRaw(q.title)}</b></p><p class="mg-text">${textHtml(q.body)}</p>
        ${q.answer ? `<div class="inq-a"><b>보낸 답변</b> <small class="mute">${kdt(q.answered_at)}${q.seen ? ' · 회원이 읽음' : ' · 아직 안 읽음'}</small><p>${textHtml(q.answer)}</p></div>` : ''}
        <form class="mg-ans"><textarea rows="3" maxlength="3000" placeholder="답변을 써 주세요. 회원은 고객센터에서 바로 봐요.">${q.answer ? escRaw(q.answer) : ''}</textarea><button class="btn sm">${q.answer ? '답변 고치기' : '답변 보내기'}</button></form></article>`).join('')
        || `<p class="mute">${memInqDone ? '답변한 문의가 없어요.' : '답변 기다리는 문의가 없어요.'}</p>`}</div>`
    : memTab === 'vote' ? voteAdmin(vt)
    : memTab === 'notice' ? `<form class="mg-note" novalidate><h2>${memEdit ? '공지 고치기' : '새 공지 쓰기'}</h2>
        <input name="title" maxlength="80" placeholder="제목" value="${memEdit ? escRaw(memEdit.title) : ''}">
        <textarea name="body" rows="8" maxlength="5000" placeholder="내용. 줄바꿈과 링크(https://…)는 그대로 보여요.">${memEdit ? escRaw(memEdit.body) : ''}</textarea>
        <label class="mg-chk"><input type="checkbox" name="pinned" ${memEdit && memEdit.pinned ? 'checked' : ''}> 목록 맨 위에 고정</label>
        <label class="mg-chk"><input type="checkbox" name="banner" ${memEdit && memEdit.banner ? 'checked' : ''}> 첫 화면 띠와 채팅방 위에 알리기 (하나만, 켜면 다른 공지의 띠는 꺼져요)</label>
        <p class="inq-err" role="alert"></p>
        <div class="mg-act"><button class="btn">${memEdit ? '고친 내용 저장' : '공지 올리기'}</button>${memEdit ? '<button type="button" class="btn ghost" data-new>새로 쓰기</button>' : ''}</div></form>
      <div class="mg-list mg-one">${nt.map(n => `<article class="mg-card" data-nid="${n.id}"><div class="mg-top"><b class="mg-nick">${escRaw(n.title)}</b>${n.pinned ? '<span class="tag ntag">고정</span>' : ''}${n.banner ? '<span class="tag mg-ok">띠 알림</span>' : ''}<small class="mute">${kdt(n.created)}</small></div>
        <div class="mg-act"><a class="btn sm ghost" href="/notice/${n.id}" target="_blank">보기</a><button class="btn sm ghost" data-edit>고치기</button><button class="btn sm ${memArm === 'n' + n.id ? 'mg-danger on' : 'ghost mg-danger'}" data-ndel>${memArm === 'n' + n.id ? '정말 지우기' : '지우기'}</button></div></article>`).join('') || '<p class="mute">올린 공지가 없어요.</p>'}</div>`
    : `<p class="small mute">운영자가 가리거나 제한한 기록 (30일 보관)</p>
      <div class="mg-list">${logs.map(r => `<article class="mg-card"><div class="mg-top"><b class="mg-nick">${esc(r.nick || '')}</b><span class="tag">${esc(who(String(r.reporter)))}</span><small class="mute">${kdt(r.ts)}</small></div><p class="mg-text">${esc(r.text || '')}</p></article>`).join('') || '<p class="mute">기록이 없어요.</p>'}</div>`}
  </div></section>`;
  view.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { memTab = b.dataset.tab; memArm = ''; memEdit = null; renderMembers(); });
  view.querySelectorAll('[data-vst]').forEach(b => b.onclick = () => { voteAdmTab = b.dataset.vst; renderMembers(); });
  view.querySelectorAll('[data-inq]').forEach(b => b.onclick = () => { memInqDone = b.dataset.inq === 'done'; renderMembers(); });
  view.querySelectorAll('.mg-ans').forEach(f => f.onsubmit = async e => {
    e.preventDefault();
    const answer = f.querySelector('textarea').value.trim();
    if (!answer) { toast('답변을 써 주세요.'); return; }
    try { await mapi('/api/inquiry/answer', {id: +f.closest('.mg-card').dataset.qid, answer}); toast('답변을 보냈어요.'); renderMembers(); } catch (err) { toast(err.message); }
  });
  const nf = view.querySelector('.mg-note');
  if (nf) {
    const err = nf.querySelector('.inq-err');
    nf.oninput = () => { err.textContent = ''; };
    const nw = nf.querySelector('[data-new]'); if (nw) nw.onclick = () => { memEdit = null; renderMembers(); };
    nf.onsubmit = async e => {
      e.preventDefault();
      const title = nf.elements.title.value.trim(), body = nf.elements.body.value.trim();
      if (!title) { err.textContent = '제목을 써 주세요.'; return; }
      if (!body) { err.textContent = '내용을 써 주세요.'; return; }
      try {
        await mapi('/api/notice/save', {id: memEdit && memEdit.id, title, body, pinned: nf.elements.pinned.checked, banner: nf.elements.banner.checked});
        toast(memEdit ? '공지를 고쳤어요.' : '공지를 올렸어요.'); memEdit = null; NOTICES = null; renderMembers();
      } catch (er) { err.textContent = er.message; }
    };
  }
  const f = view.querySelector('.mg-search');
  if (f) f.onsubmit = e => { e.preventDefault(); memQ = view.querySelector('#mgq').value.trim(); renderMembers(); };
  view.querySelectorAll('.mg-list').forEach(l => l.onclick = async e => {
    const b = e.target.closest('button'); if (!b || b.closest('form')) return;
    const c = b.closest('.mg-card'); const uid = c.dataset.uid, nick = c.dataset.nick;
    if (b.hasAttribute('data-edit')) {
      const r = await mapi('/api/notice/' + c.dataset.nid).catch(err => { toast(err.message); return null; });
      if (r) { memEdit = r.notice; renderMembers().then(() => view.querySelector('.mg-note').scrollIntoView({block: 'start'})); }
      return;
    }
    if (b.hasAttribute('data-ndel')) {
      if (memArm !== 'n' + c.dataset.nid) { memArm = 'n' + c.dataset.nid; return renderMembers(); }
      memArm = ''; try { await mapi('/api/notice/delete', {id: +c.dataset.nid}); toast('공지를 지웠어요.'); NOTICES = null; } catch (err) { toast(err.message); }
      return renderMembers();
    }
    b.disabled = true;
    try {
      if (b.hasAttribute('data-ban')) { const days = +b.dataset.ban; await mapi('/api/members/ban', {uid, nick, days}); toast(`${nick} 님 채팅을 ${days ? days + '일' : '영구'} 제한했어요.`); }
      else if (b.hasAttribute('data-unban')) { await mapi('/api/members/unban', {uid}); toast(`${nick} 님 제한을 풀었어요.`); }
      else if (b.hasAttribute('data-del')) {
        if (memArm !== uid) { memArm = uid; return renderMembers(); }
        memArm = ''; await mapi('/api/members/delete', {uid}); toast(`${nick} 님을 탈퇴 처리했어요.`);
      }
      else if (b.hasAttribute('data-hide')) { const r = await mapi('/api/members/hide', {id: +c.dataset.mid}); toast(r.found ? '글을 가렸어요.' : '이미 채팅방에서 지워진 글이에요.'); }
      else if (b.hasAttribute('data-rban')) { await mapi('/api/members/ban', {uid, nick, days: 7}); await mapi('/api/members/done', {id: +c.dataset.rid}); toast(`${nick} 님 채팅을 7일 제한했어요.`); }
      else if (b.hasAttribute('data-done')) await mapi('/api/members/done', {id: +c.dataset.rid});
      else if (b.hasAttribute('data-undo')) await mapi('/api/members/done', {id: +c.dataset.rid, undo: true});
      renderMembers();
    } catch (err) { toast(err.message); b.disabled = false; }
  });
}

/* ---------- 실시간 채팅방 ---------- */
const Chat = {
  ws: null, tries: 0, open: false, unread: 0, me: {role: 'guest'}, list: [], online: 0, ok: false,
  isWide: () => matchMedia('(min-width:1100px)').matches,
  build() {
    if (!(MEMBER || OPERATOR) || document.getElementById('chat')) return;
    const el = document.createElement('aside');
    el.id = 'chat'; el.className = 'chat'; el.setAttribute('aria-label', '실시간 채팅');
    el.innerHTML = `<div class="ch-h"><div><span class="live" aria-hidden="true"></span><b>실시간 채팅</b> <small class="ch-on"></small></div>
      <div class="ch-hb"><button type="button" class="ch-min" aria-label="채팅 접기" title="접기">◀</button><button type="button" class="ch-x" aria-label="채팅 닫기">×</button></div></div>
      ${OPERATOR ? `<div class="ch-rooms" role="tablist" aria-label="채팅방"><button type="button" data-room="main" role="tab">⚽ 축구</button><button type="button" data-room="bb" role="tab">⚾ 야구</button></div>` : ''}
      <div class="ch-n">분석은 예측일 뿐이에요 · 돈 거는 이야기·링크·홍보는 제재돼요 · 불법 도박 홍보는 즉시 차단</div>
      <div class="ch-l" aria-live="polite"><p class="ch-sys">채팅방에 연결하는 중…</p></div>
      <p class="ch-flash" role="status"></p>
      <div class="ch-f"></div>`;
    document.body.appendChild(el);
    const fab = document.createElement('button');
    fab.type = 'button'; fab.id = 'chatFab'; fab.className = 'chat-fab'; fab.innerHTML = '💬 채팅<i hidden></i>';
    document.body.appendChild(fab);
    /* 12/10: 맨 위로 버튼 (채팅 버튼 바로 위, 600px 넘게 내려가면 보임) */
    if (!document.getElementById('toTop')) {
      const tt = document.createElement('button');
      tt.type = 'button'; tt.id = 'toTop'; tt.className = 'to-top'; tt.hidden = true; tt.setAttribute('aria-label', '맨 위로'); tt.innerHTML = '▲<span>맨 위로</span>';
      tt.onclick = () => window.scrollTo({top: 0, behavior: 'smooth'});
      document.body.appendChild(tt);
      const upd = () => { tt.hidden = window.scrollY < 600; };
      window.addEventListener('scroll', upd, {passive: true}); upd();
    }
    const tab = document.createElement('button');
    tab.type = 'button'; tab.id = 'chatTab'; tab.className = 'chat-tab'; tab.innerHTML = '💬<span>채팅</span><i hidden></i>'; tab.setAttribute('aria-label', '채팅 펼치기');
    document.body.appendChild(tab);
    fab.onclick = () => this.show(true);
    tab.onclick = () => { store.set('aa_chat_min', ''); this.layout(); };
    el.querySelector('.ch-x').onclick = () => this.show(false);
    el.querySelector('.ch-min').onclick = () => { store.set('aa_chat_min', '1'); this.layout(); };
    el.querySelector('.ch-l').addEventListener('click', e => this.onListClick(e));
    /* 12/12 운영자: 채팅방 축구/야구 나눔 (야구 방은 운영자만, 회원 공개는 야구 공개 때) */
    this.room = OPERATOR && store.get('aa_chat_room') === 'bb' ? 'bb' : 'main';
    const markRoom = () => el.querySelectorAll('[data-room]').forEach(b => { const on = b.dataset.room === this.room; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
    markRoom();
    el.querySelectorAll('[data-room]').forEach(b => b.onclick = () => {
      if (b.dataset.room === this.room) return;
      this.room = b.dataset.room; store.set('aa_chat_room', this.room === 'bb' ? 'bb' : ''); markRoom();
      this.list = []; this.unread = 0; this.badge(); this.status('채팅방에 연결하는 중…');
      if (this.ws) { this.ws.onclose = null; try { this.ws.close(); } catch (e) {} }
      this.tries = 0; this.connect();
    });
    addEventListener('resize', () => this.layout());
    const hdr = document.querySelector('.top');
    const setTop = () => document.documentElement.style.setProperty('--toph', (hdr ? hdr.getBoundingClientRect().height : 60) + 'px');
    setTop(); addEventListener('resize', setTop);
    this.drawFoot(); this.layout();
    if (ME.ready && ME.ready.chat === false) this.status('채팅방 오픈 준비 중이에요. 곧 열려요!'); else this.connect();
  },
  layout() {
    const wide = this.isWide(), min = !!store.get('aa_chat_min');
    const el = document.getElementById('chat'); if (!el) return;
    document.body.classList.toggle('chat-dock', wide && !min);
    el.classList.toggle('chdock', wide && !min);
    el.classList.toggle('chsheet', !wide);
    el.hidden = wide ? min : !this.open;
    document.getElementById('chatTab').hidden = !(wide && min);
    document.getElementById('chatFab').hidden = wide || this.open;
    if (!el.hidden) { this.unread = 0; this.badge(); this.scroll(true); }
  },
  show(on) { this.open = on; this.layout(); if (on) { const i = document.querySelector('#chat .ch-f input'); if (i && this.isWide()) i.focus(); } },
  badge() {
    ['#chatFab i', '#chatTab i'].forEach(s => { const i = document.querySelector(s); if (i) { i.hidden = !this.unread; i.textContent = this.unread > 99 ? '99+' : this.unread; } });
  },
  connect() {
    let ws;
    try { ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/chat' + (this.room === 'bb' ? '?room=bb' : '')); } catch (e) { return this.status('채팅방 준비 중이에요.'); }
    this.ws = ws;
    ws.onopen = () => { this.tries = 0; this.ok = true; };
    ws.onmessage = ev => { let d; try { d = JSON.parse(ev.data); } catch (e) { return; } this.on(d); };
    ws.onclose = () => {
      if (this.ws !== ws) return;   /* 방을 바꿔서 닫은 옛 연결 */
      this.ok = false;
      if (this.tries === 0 && !this.list.length) this.status('채팅방 준비 중이에요. 잠시 후 다시 연결할게요.');
      const wait = Math.min(30000, 3000 * 2 ** this.tries++);
      setTimeout(() => this.connect(), wait);
    };
  },
  status(t) { const l = document.querySelector('#chat .ch-l'); if (l && !this.list.length) l.innerHTML = `<p class="ch-sys">${esc(t)}</p>`; },
  flash(t, bad) { const f = document.querySelector('#chat .ch-flash'); if (!f) return; f.textContent = t; f.className = 'ch-flash on' + (bad ? ' bad' : ''); clearTimeout(f._h); f._h = setTimeout(() => f.className = 'ch-flash', 2800); },
  on(d) {
    if (d.t === 'hello') {
      this.me = d.me || {role: 'guest'}; this.list = d.msgs || []; this.drawList(); this.drawFoot();
      clearInterval(this.ageT); this.ageT = setInterval(() => this.prune(), 60e3);   // 열어 둔 화면에서도 1시간 지난 대화는 1분 안에 사라짐
    }
    else if (d.t === 'msg') {
      this.list.push(d.m); if (this.list.length > 300) this.list.shift();
      const l = document.querySelector('#chat .ch-l'); const atEnd = l && l.scrollHeight - l.scrollTop - l.clientHeight < 60;
      if (l) { const sys = l.querySelector('.ch-sys.wait'); if (sys) sys.remove(); l.insertAdjacentHTML('beforeend', this.item(d.m)); }
      const el = document.getElementById('chat');
      if (el && el.hidden && d.m.nick !== this.me.nick) { this.unread++; this.badge(); }
      if (atEnd || d.m.nick === this.me.nick) this.scroll(true);
    }
    else if (d.t === 'hide' || d.t === 'hideMany') {
      const ids = d.t === 'hide' ? [d.id] : d.ids;
      this.list.forEach(m => { if (ids.includes(m.id)) m.hidden = true; });
      ids.forEach(id => { const n = document.querySelector(`#chat [data-mid="${id}"]`); if (n) n.outerHTML = this.item(this.list.find(m => m.id === id) || {id, hidden: true}); });
    }
    else if (d.t === 'sched') {   // 운영자 글 삭제 예약 바뀜 (운영자 화면만 받음)
      const m = this.list.find(x => x.id === d.id); if (!m) return;
      m.del_at = d.del_at || null;
      const n = document.querySelector(`#chat [data-mid="${d.id}"]`); if (n) n.outerHTML = this.item(m);
    }
    else if (d.t === 'del') {   // 운영자가 자기 글을 지움
      this.list = this.list.filter(m => m.id !== d.id);
      const n = document.querySelector(`#chat [data-mid="${d.id}"]`); if (n) n.remove();
      if (!this.list.length) this.drawList();
    }
    else if (d.t === 'online') { this.online = d.n; const o = document.querySelector('#chat .ch-on'); if (o) o.textContent = `접속 ${d.n}명`; }
    else if (d.t === 'err') this.flash(d.msg, true);
    else if (d.t === 'ok') this.flash(d.msg);
  },
  prune() {
    const now = Date.now(), cut = now - 3600e3;
    const old = this.list.filter(m => m.role === 'admin' ? (m.del_at && m.del_at <= now) : (m.ts && m.ts < cut));   // 운영자 글은 삭제 예약 시각까지 남김 (12/3)
    if (!old.length) return;
    this.list = this.list.filter(m => !old.includes(m));
    old.forEach(m => { const n = document.querySelector(`#chat [data-mid="${m.id}"]`); if (n) n.remove(); });
    if (!this.list.length) this.drawList();
  },
  item(m) {
    const admin = this.me.role === 'admin';
    if (m.hidden && !admin) return `<div class="m hid" data-mid="${m.id}"><div class="txt">관리자가 가린 메시지예요</div></div>`;
    const mine = m.nick && m.nick === this.me.nick;
    const t = new Date(m.ts).toLocaleTimeString('ko-KR', {hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul'});
    const op = m.role === 'admin';
    const kd = x => { const d = new Date(new Date(x).toLocaleString('en-US', {timeZone: 'Asia/Seoul'})); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
    // 12/5: 운영자 글 관리 버튼은 말풍선 아래 한 줄로 (머리줄이 줄바꿈으로 깨지지 않게)
    const opbar = admin && op ? `<div class="ch-opbar">${m.del_at ? `<span class="ch-dl">⏰ ${kd(m.del_at)} 삭제 예정</span>` : '<span class="ch-dl none">삭제 예약 없음</span>'}<span class="tools"><button type="button" data-act="sched">${m.del_at ? '예약 변경' : '삭제 예약'}</button><button type="button" data-act="del">삭제</button></span></div>` : '';
    const tools = admin && op ? ''
      : admin && !op ? `<span class="tools"><button type="button" data-act="hide">가리기</button><button type="button" data-act="ban">차단</button></span>`
      : (!mine && !op && this.me.role !== 'guest') ? `<button type="button" class="rp" data-act="report">신고</button>` : '';
    return `<div class="m${mine ? ' me' : ''}${op ? ' op' : ''}${m.hidden ? ' wasHid' : ''}" data-mid="${m.id}">
      <div class="who">${op ? '<b class="opname">👑 운영자</b>' : `<b>${esc(m.nick || '')}</b>`}<span>${t}</span>${tools}</div>
      <div class="txt">${esc(m.text || '')}${m.hidden ? ' <small>(가림)</small>' : ''}</div>${opbar}</div>`;
  },
  drawList() {
    const l = document.querySelector('#chat .ch-l'); if (!l) return;
    l.innerHTML = `<p class="ch-sys">1시간 지난 대화는 자동으로 지워져요<br><small>(운영자 글 제외)</small></p>`
      + (this.list.length ? this.list.map(m => this.item(m)).join('') : '<p class="ch-sys wait">아직 대화가 없어요. 첫 마디를 남겨 보세요!</p>');
    this.scroll(true);
  },
  drawFoot() {
    const f = document.querySelector('#chat .ch-f'); if (!f) return;
    if (this.me.role === 'guest') {
      f.innerHTML = `<div class="ch-lock">채팅은 회원만 쓸 수 있어요. 읽기는 누구나 가능해요.<br><button type="button" class="ch-join">로그인 · 회원가입</button></div>`;
      f.querySelector('.ch-join').onclick = () => openLogin('채팅은 회원만 쓸 수 있어요');
      return;
    }
    if (this.me.banned) { f.innerHTML = '<div class="ch-lock">운영 정책 위반으로 채팅이 제한된 상태예요.</div>'; return; }
    f.innerHTML = `<form class="ch-in"><input maxlength="200" placeholder="메시지 입력 (링크·전화번호는 자동으로 가려져요)" aria-label="메시지"><button type="submit">보내기</button></form>
      <div class="ch-meta"><span>${this.me.role === 'admin' ? '👑 운영자로 말하는 중' : '닉네임: ' + esc(this.me.nick || '')}</span>${this.me.role === 'admin'
        ? `<select class="ch-delh" aria-label="삭제 예약"><option value="0">삭제 예약 안 함</option><option value="1">1시간 뒤 삭제</option><option value="6">6시간 뒤 삭제</option><option value="24">하루 뒤 삭제</option><option value="72">3일 뒤 삭제</option><option value="168">7일 뒤 삭제</option></select>`
        : '<span>3초에 1번</span>'}</div>`;
    f.querySelector('form').onsubmit = e => {
      e.preventDefault();
      const i = f.querySelector('input'), v = i.value.trim();
      if (!v) return;
      if (!this.ws || this.ws.readyState !== 1) return this.flash('연결이 끊겼어요. 잠시 후 다시 보내 주세요.', true);
      const dh = f.querySelector('.ch-delh');
      this.ws.send(JSON.stringify({t: 'say', text: v, delH: dh ? Number(dh.value) : 0})); i.value = '';
    };
  },
  onListClick(e) {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const id = Number(b.closest('[data-mid]').dataset.mid), act = b.dataset.act;
    if (act === 'report' && !confirm('이 메시지를 신고할까요?')) return;
    if (act === 'del' && !confirm('이 운영자 글을 지울까요? 지우면 되돌릴 수 없어요.')) return;
    if (act === 'sched') {
      const h = prompt('몇 시간 뒤에 지울까요? (예: 1, 6, 24, 72 · 0 = 예약 해제 · 최대 720)', '24'); if (h === null) return;
      if (!(Number(h) >= 0)) return this.flash('숫자로 입력해 주세요.', true);
      return this.ws && this.ws.send(JSON.stringify({t: 'sched', id, hours: Number(h)}));
    }
    if (act === 'ban') {
      const days = prompt('며칠 동안 채팅을 막을까요? (1~365)', '7'); if (!days) return;
      return this.ws && this.ws.send(JSON.stringify({t: 'ban', id, days: Number(days)}));
    }
    this.ws && this.ws.send(JSON.stringify({t: act, id}));
  },
  scroll(force) { const l = document.querySelector('#chat .ch-l'); if (l && force) l.scrollTop = l.scrollHeight; },
};

/* 로그인 5시간 규칙 (12/6): 사장님 계정 말고는 로그인 5시간 뒤 끝남. 끝나기 1분 전에 연장을 묻고, 누르지 않으면 로그아웃 */
let extT = 0, extTick = 0;
function extWatch() {
  clearTimeout(extT); clearInterval(extTick);
  const u = ME.user;
  if (!u || u.long || !u.exp) return;
  const wait = u.exp - 60e3 - Date.now();
  extT = setTimeout(extAsk, Math.max(0, Math.min(wait, 2 ** 31 - 1)));
}
let extOut = false;
async function extLogout() {
  if (extOut) return; extOut = true;
  clearInterval(extTick); document.getElementById('aa-ext')?.remove();
  await fetch('/api/auth/logout', {method: 'POST'}).catch(() => null);
  location.reload();
}
function extAsk() {
  if (!ME.user || document.getElementById('aa-ext')) return;
  const d = document.createElement('div'); d.id = 'aa-ext'; d.className = 'modal-bg';
  d.innerHTML = `<div class="modal ext-md" role="alertdialog" aria-modal="true" aria-labelledby="extH"><div class="ext-ic">⏰</div><h2 id="extH">로그인을 연장할까요?</h2>
    <p>로그인한 지 5시간이 지났어요.<br>1분 안에 누르지 않으면 자동으로 로그아웃돼요.</p>
    <div class="ext-ring"><b id="extS">60</b></div>
    <button type="button" class="ext-go">로그인 연장하기 (5시간 더)</button><button type="button" class="ext-no">지금 로그아웃</button>
    <small>로그아웃돼도 경기 정보는 그대로 볼 수 있어요</small></div>`;
  document.body.appendChild(d);
  const end = Math.min(ME.user.exp, Date.now() + 60e3);
  const draw = () => {
    const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    d.querySelector('#extS').textContent = left;
    d.querySelector('.ext-ring').style.setProperty('--p', (left / 60 * 100) + '%');
    if (!left) extLogout();
  };
  draw(); extTick = setInterval(draw, 250);
  d.querySelector('.ext-no').onclick = extLogout;
  d.querySelector('.ext-go').onclick = async () => {
    const b = d.querySelector('.ext-go'); b.disabled = true; b.textContent = '연장하는 중…';
    try {
      const r = await fetch('/api/auth/extend', {method: 'POST'}); const j = await r.json();
      if (!r.ok || !j.exp) throw new Error(j.error || '연장하지 못했어요');
      ME.user.exp = j.exp; clearInterval(extTick); d.remove(); toast('로그인을 5시간 연장했어요'); extWatch();
    } catch (e) { toast(e.message); extLogout(); }
  };
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ME.user && !ME.user.long && ME.user.exp) { if (Date.now() >= ME.user.exp) extLogout(); else extWatch(); } });

/* 시작: 회원 상태 받고 → 계정 버튼, ☆, 채팅방 */
(async function startMembers() {
  if (!(MEMBER || OPERATOR)) return;
  try {
    const r = await fetch('/api/me', {cache: 'no-store'});
    if (r.ok) ME = await r.json();
  } catch (e) {}
  if (ME.user) {
    try { const f = await fetch('/api/fav', {cache: 'no-store'}).then(r => r.json()); FAVS = new Set(f.ids || []); } catch (e) {}
  }
  drawAccount();
  extWatch();
  const h = location.hash.replace(/^#\/?/, '');
  const onPage = onSubPage();   // 소개·약관·경기 주소면 목록으로 덮지 않음
  if ((!h || h === 'list') && !onPage) renderList().catch(() => {});
  if (subPath() === 'help') renderHelp();   // 회원 상태를 받은 뒤 문의 칸을 다시 그림
  Chat.build(); chatNotice();
})();

window.addEventListener('hashchange', route);
/* 회원 사이트 방문 세기 (12/2): 회원 주소에서만, '내 방문 빼기'(?notrack=1) 브라우저는 안 보냄. 화면을 옮길 때마다 본 페이지 +1 */
function visitSrc() {
  try { const k = sessionStorage.getItem('aa_vsrc'); if (k) return k; } catch (e) {}
  const p = location.pathname.match(/^\/(yt|ig|tt|lt|fx)(?:\/|$)/);
  let src = p ? p[1] : 'direct';
  if (!p && document.referrer) {
    let h = '';
    try { h = new URL(document.referrer).hostname; } catch (e) {}
    if (!h || h.endsWith(location.hostname)) src = 'direct';
    else if (/google\.|naver\.|daum\.|bing\.|yahoo\.|zum\.|duckduckgo\./.test(h)) src = 'search';
    else if (/youtube\.|youtu\.be/.test(h)) src = 'yt';
    else if (/instagram\.|facebook\./.test(h)) src = 'ig';
    else if (/raise-lotto\./.test(h)) src = 'lt';
    else if (/raise-lucky\./.test(h)) src = 'fx';
    else src = 'other';
  }
  try { sessionStorage.setItem('aa_vsrc', src); } catch (e) {}
  return src;
}
function sendVisit() {
  if (OPERATOR || /(?:^|;\s*)aa_nt=1/.test(document.cookie) || navigator.webdriver) return;
  try { fetch('/api/visit', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({src: visitSrc()}), keepalive: true}).catch(() => {}); } catch (e) {}
}
sendVisit();
window.addEventListener('hashchange', sendVisit);
candWatch();   // 운영자 화면: 새 1등급 알림 (5분마다)
window.addEventListener('hashchange', () => setTimeout(cwBadge, 50));
route();
}
window.addEventListener('hashchange', () => { if (typeof pickBar === 'function') pickBar(); });
/* ---------- 운세 배너 (오른쪽에 따라다님, 모든 탭) ----------
   운세 사이트 주소가 정해지면 FORTUNE_URL 에 넣는다. 비어 있으면 눌렀을 때 '준비 중'만 보여 준다. */
const FORTUNE_URL = 'https://raise-lucky.com/';
(function fortuneAd() {
  if (document.querySelector('.fad')) return;
  const a = document.createElement('a');
  a.className = 'fad';
  a.setAttribute('aria-label', '연도별 띠 운세 보러 가기');
  a.innerHTML = '<span class="fh" aria-hidden="true">福</span><span class="ft">연도별 띠 운세</span><span class="fc">열어 보기</span>';
  if (FORTUNE_URL) { a.href = FORTUNE_URL; a.target = '_blank'; a.rel = 'noopener'; }
  else {
    a.href = '#';
    a.onclick = e => { e.preventDefault(); const c = a.querySelector('.fc'); c.textContent = '준비 중'; setTimeout(() => { c.textContent = '열어 보기'; }, 1500); };
  }
  document.body.appendChild(a);
})();
/* ---------- 로또 배너 (운세 배너 바로 아래, 모든 탭) ----------
   로또 페이지 주소. raise-lotto.com 연결이 끝나면 그 주소로 바꾼다. 비어 있으면 눌렀을 때 '준비 중'만 보여 준다. */
const LOTTO_URL = 'https://raise-lotto.com/';
(function lottoAd() {
  if (document.querySelector('.fad.lad')) return;
  const BC = n => n <= 10 ? '#f2b705' : n <= 20 ? '#4fb3e8' : n <= 30 ? '#f25c5c' : n <= 40 ? '#9a9a9a' : '#8cc43c';
  const a = document.createElement('a');
  a.className = 'fad lad';
  a.setAttribute('aria-label', '띠별 행운 번호 보러 가기');
  a.innerHTML = '<span class="fh" aria-hidden="true">福</span><span class="lb" aria-hidden="true">'
    + [6, 14, 28].map(n => `<span style="background:${BC(n)}">${n}</span>`).join('')
    + '</span><span class="ft">띠별 행운 번호</span><span class="fs">재미용 · 하루 동안 고정</span><span class="fc">열어 보기</span>';
  if (LOTTO_URL) { a.href = LOTTO_URL; a.target = '_blank'; a.rel = 'noopener'; }
  else {
    a.href = '#';
    a.onclick = e => { e.preventDefault(); const c = a.querySelector('.fc'); c.textContent = '준비 중'; setTimeout(() => { c.textContent = '열어 보기'; }, 1500); };
  }
  document.body.appendChild(a);
})();
/* ---------- 모바일 배너 (1100px 미만 화면: 머리말 아래 한 줄씩 두 개) ----------
   큰 화면의 옆 배너(.fad)와 같은 주소·같은 색. 보이는 조건은 style.css 의 .mad 에서 정한다. */
(function mobileAds() {
  if (document.querySelector('.mad')) return;
  const view = document.getElementById('view');
  if (!view) return;
  const BC = n => n <= 10 ? '#f2b705' : n <= 20 ? '#4fb3e8' : n <= 30 ? '#f25c5c' : n <= 40 ? '#9a9a9a' : '#8cc43c';
  const box = document.createElement('div');
  box.className = 'mad';
  const item = (cls, url, label, lead, title, sub) => {
    const a = document.createElement('a');
    a.className = 'mad-i ' + cls;
    a.setAttribute('aria-label', label);
    a.innerHTML = lead + `<span class="mad-t"><b>${title}</b><small>${sub}</small></span><span class="mad-go" aria-hidden="true">›</span>`;
    if (url) { a.href = url; a.target = '_blank'; a.rel = 'noopener'; } else { a.href = '#'; a.onclick = e => e.preventDefault(); }
    return a;
  };
  box.appendChild(item('mad-f', FORTUNE_URL, '연도별 띠 운세 보러 가기',
    '<span class="mad-h" aria-hidden="true">福</span>', '연도별 띠 운세', '태어난 해로 오늘 운세 확인'));
  box.appendChild(item('mad-l', LOTTO_URL, '띠별 행운 번호 보러 가기',
    '<span class="mad-b" aria-hidden="true">' + [6, 14, 28].map(n => `<span style="background:${BC(n)}">${n}</span>`).join('') + '</span>',
    '띠별 행운 번호', '재미용 · 하루 동안 고정'));
  view.parentNode.insertBefore(box, view);
})();
