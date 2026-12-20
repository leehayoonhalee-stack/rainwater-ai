// 1분 둘러보기: 실제 앱 화면 위에서 하나씩 눌러 가며 보여 준다 (따로 된 슬라이드가 아니다).
//  홈 → 청소 지도(장소 하나) → AI 판정(예시) → 리포트 → 홈 → 예상 대시보드(재생·지도·성동구) → 홈
//  → 관제 대시보드(목록·장소 창·가상 운행) → 홈. 약 1분
//  · 화면마다: 파란 강조 상자가 볼 곳에서 서서히 나타나고(살짝 커지며 0.25초) 설명 말풍선(글만)이 그 옆에 생긴다.
//  · 누를 때마다: 말풍선이 그 단추 옆에 “다음: [단추 글자] — 들어가면 볼 것”으로 새로 생기고, 포인터가 그 단추로 부드럽게 옮겨 가
//    도착 0.2초 뒤 누름(제자리 눌림 + 물결) → 0.3초 뒤 화면이 바뀐다. 누르면 강조 상자(0.2초)·말풍선(0.15초)은 사라졌다가 다음 대상에서 다시 생긴다.
//  · 포인터는 다음에 누를 곳으로만 한 번에 곧장 간다(0.6~0.8초, 가속·감속, 살짝 휜 길). 설명하는 동안(약 1.5초)은 제자리에 있다.
//    늘 지금 자리에서 출발한다(쪽이 바뀌어도 이어서). 누를 곳이 생기자마자 출발하고, 화면이 자리를 잡는 동안에는 움직이면서 대상을 따라간다.
//    한 화면(프레임)에 화면 폭 5% 넘게 옮기지 않는다 → 순간 이동·튐이 없다. 스크롤·화면 전환이 끝나 자리가 멈춘 뒤에 재고 옮긴다.
//  · 진행 조작(n/N·진행 막대·이전·일시정지·다음·✕)은 화면 아래 가운데(휴대폰은 아래 탭 막대 바로 위)에 고정된 막대 하나에 모은다.
//  · 쪽을 넘나들 때(index ↔ dashboard ↔ ops)는 sessionStorage 에 지금 단계와 포인터 자리만 적고 같은 탭에서 옮긴다. 새 쪽의 tour-resume.js 가 이어 간다.
//  · 아무것도 저장하지 않는다: 저장소는 이 둘러보기의 sessionStorage 칸 하나뿐이고, 끝·✕·Esc 때 지운다. (가상 운행도 화면에만 돈다)
//  · 앱 코드를 고치지 않는다: 주소(#map 등)와 화면의 실제 단추 누르기만 쓴다. 대상이 없으면 그 단계를 건너뛴다.
//  · 동작 줄이기 설정이면 움직임 없이 바로 바뀐다. Esc 닫기 · ← → 이전/다음.
const KEY = 'dalbit.tour';
const TTL = 10 * 60 * 1000; // 오래된 진행 기록으로 다시 시작하지 않는다
const ANNOUNCE = 200; // 포인터가 도착한 뒤 누르기까지 (ms). “다음: …” 은 포인터가 움직이기 시작할 때 이미 보인다
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const frame = () => new Promise((r) => { requestAnimationFrame(() => r()); setTimeout(r, 50); });
const q = (s) => document.querySelector(s);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const txtOf = (el, sel) => ((sel ? el.querySelector(sel) : el)?.textContent || '').replace(/\s+/g, ' ').trim();

/** 지금 쪽: index(홈 앱) · dash(예상 대시보드) · ops(관제 대시보드) */
const page = () => (q('#view-home') ? 'index' : q('#dh-main') ? 'dash' : q('#o-main') ? 'ops' : '');
const urlOf = (st) => (st.pg === 'dash' ? './dashboard.html' : st.pg === 'ops' ? './ops.html' : `./#${st.hash || 'home'}`);

// ───────────── 요소 찾기 ─────────────
function shown(el) {
  if (!el || !el.isConnected) return false;
  const r = el.getBoundingClientRect();
  return r.width > 2 && r.height > 2 && getComputedStyle(el).visibility !== 'hidden';
}
/** 선택자(또는 함수)로 보이는 첫 요소 */
function pick(sel) {
  if (!sel) return null;
  if (typeof sel === 'function') return sel();
  for (const el of document.querySelectorAll(sel)) if (shown(el)) return el;
  return null;
}
/** 둘러보기 덮개를 빼고, 요소 가운데를 실제로 덮고 있는 것이 이 요소(안쪽)인지 */
function onTop(el) {
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return true;
  const hit = document.elementsFromPoint(x, y).find((n) => !n.closest('.wt-ui'));
  return !hit || el === hit || el.contains(hit) || hit.contains(el);
}
const phoneOps = () => shown(q('#o-mtabs'));
const opsTab = (id) => { const b = q('#mt-' + id); return b && b.getAttribute('aria-selected') === 'true'; };
const mapDetailOpen = () => !!pick('#mv-head .back-btn');
const firstRow = () => pick('#mv-body .prow');
/** 휴대폰 청소 지도: 목록 줄이 시트 아래에 가려 있으면 손잡이를 먼저 눌러 시트를 올린다 */
function sheetHandleIfNeeded() {
  const r = firstRow();
  if (r && r.getBoundingClientRect().bottom <= innerHeight - bottomInset() + 1) return null;
  return pick('#mv-grabbtn');
}
/** 화면 아래에 붙은 탭 막대 높이 (그 위에 설명을 놓는다) */
function bottomInset() {
  const t = q('nav.tabs');
  if (t && getComputedStyle(t).position === 'fixed') {
    const r = t.getBoundingClientRect();
    if (r.top > innerHeight / 2) return Math.max(0, innerHeight - r.top);
  }
  return 0;
}
/** 대상이 보일 때까지 기다린다 (ms 안에 없으면 null) */
async function waitFor(sel, ms) {
  const until = performance.now() + ms;
  for (;;) {
    const el = pick(sel);
    if (el) return el;
    if (performance.now() > until) return null;
    await sleep(100);
  }
}

// ───────────── 단계 ─────────────
const STEPS = [
  { pg: 'index', hash: 'home', t: '.launch', cap: '홈: 다섯 화면으로 바로 가요',
    tap: [{ el: 'a.lc[href="#map"]', name: '청소 지도', see: '막힌 빗물받이를 지도에서 봐요' }] },
  { pg: 'index', hash: 'map', t: '#mv-map', cap: '막힌 곳이 등급별 점으로 보여요', // 휴대폰은 목록이 접힌 시트 안이라 ‘보이는 줄’을 기다리지 않는다
    prep: async () => { const b = pick('#mv-head .back-btn'); if (b) { b.click(); await sleep(250); } },
    tap: [{ el: sheetHandleIfNeeded, ms: 0, name: '목록 펼치기', see: '막힌 곳 목록을 올려요' },
      { el: firstRow, ms: 4000, name: (e) => txtOf(e, '.pw b') || '첫 장소', see: '이 장소의 사진과 막힘 등급을 봐요' }] },
  { pg: 'index', hash: 'map', t: '#mv-sheet', cap: '장소마다 신고 사진과 막힘 등급이 나와요',
    prep: async () => {
      if (mapDetailOpen()) return;
      const r = await waitFor('#mv-body .prow', 6000); if (!r) return;
      const h = sheetHandleIfNeeded(); if (h) { h.click(); await sleep(350); }
      const f = firstRow(); if (f) { f.click(); await sleep(350); }
    },
    tap: [{ el: '.tabs a[data-tab="judge"]', name: 'AI 판정', see: '사진으로 막힘 정도를 판정해요' }] },
  { pg: 'index', hash: 'judge', t: '.j-ex', cap: '내 사진이나 예시 사진으로 해 볼 수 있어요', wait: '#ex3 button',
    tap: [{ el: '#ex3 button', name: (e) => `예시 사진 (${[...(e.querySelector('.ex-tc')?.childNodes || [])].map((n) => n.textContent.trim()).filter(Boolean).join(' ') || '첫째'})`, see: 'AI가 이 사진을 판정해요' }] },
  { pg: 'index', hash: 'judge', t: '#result-wrap', cap: 'AI가 빗물받이를 찾아 막힘 정도를 판정했어요',
    prep: async () => { if (shown(q('#result-wrap'))) return; const b = await waitFor('#ex3 button', 5000); if (b) { b.click(); await sleep(450); } },
    tap: [{ el: '.tabs a[data-tab="report"]', name: '리포트', see: '전체 판정 결과를 숫자로 봐요' }] },
  { pg: 'index', hash: 'report', t: '#rp-kpi', cap: '리포트: 전체 결과와 AI 시험 결과',
    tap: [{ el: '.tabs a[data-tab="home"]', name: '홈', see: '대시보드 두 개로 가는 곳이에요' }] },
  { pg: 'index', hash: 'home', tap: [{ el: 'a.lc[href="./dashboard.html"]', name: '예상 대시보드', see: '지난 판정을 지도에서 다시 재생해 봐요' }] },
  { pg: 'dash', t: '.dh-left', cap: '시연 영상 속 빗물받이 사진을 하나씩 판별해요', wait: '#dh-pp',
    tap: [{ el: () => { const b = pick('#dh-pp'); return b && b.getAttribute('aria-pressed') !== 'true' ? b : null; }, ms: 0, name: '재생', see: '판별 결과가 지도에 하나씩 쌓여요' },
      { el: () => { const b = pick('.dh-speed button[data-speed="4"]'); return b && b.getAttribute('aria-pressed') !== 'true' ? b : null; }, ms: 0, name: '4×', see: '빠르게 재생' }] },
  { pg: 'dash', t: '#dh-map', cap: '판별 결과가 지도에 쌓여요',
    tap: [{ el: () => pick('.dh-gu') || pick('#dh-context-go'), name: (e) => (e.classList.contains('dh-gu') ? txtOf(e, 'b') || '성동구' : '동별로 보기'), see: '성동구를 동별로 자세히 봐요' }] },
  { pg: 'dash', t: '#dh-map', cap: '성동구를 동별로 봐요. 진할수록 점검이 급해요',
    tap: [{ el: '#hub-back', name: '달빗 홈', see: '관제 대시보드로 가 볼게요' }] },
  { pg: 'index', hash: 'home', tap: [{ el: 'a.lc[href="./ops.html"]', name: '관제 대시보드', see: '점검할 곳과 차량 배정을 봐요' }] },
  { pg: 'ops', t: '#o-queue', cap: '관제: 점검할 곳 목록 (급한 곳부터)', wait: '#q-list .o-qmain',
    prep: async () => { if (phoneOps() && !opsTab('queue')) { q('#mt-queue').click(); await sleep(200); } },
    tap: [{ el: () => pick('#q-list .o-qmain'), name: (e) => txtOf(e, '.o-qt b') || '첫 장소', see: '장소 창에서 차량 배정과 결과를 기록해요' }] },
  { pg: 'ops', t: '#o-drawer', cap: '장소마다 차량 배정·결과 기록',
    prep: async () => {
      if (shown(q('#o-drawer'))) return;
      if (phoneOps() && !opsTab('queue')) { q('#mt-queue').click(); await sleep(200); }
      const b = await waitFor('#q-list .o-qmain', 6000); if (b) { b.click(); await sleep(300); }
    },
    tap: [{ el: () => pick('#d-x'), name: '닫기', see: '장소 창을 닫아요' },
      { el: () => { if (phoneOps() && !opsTab('map')) return pick('#mt-map'); return null; }, ms: 0, name: '지도', see: '점검 지도로 가요' },
      { el: () => { const b = pick('.sim-go'); return b && !b.classList.contains('on') ? b : null; }, ms: 4000, name: '가상 운행', see: '신고 → 사진 판정 → 차량 이동 → 청소 완료를 보여 줘요' },
      { el: '.sim-spd button[data-v="16"]', ms: 6000, near: '#o-mapp', waitCap: '가상 운행을 준비하고 있어요', name: '16×', see: '빠르게 돌려 볼게요' }] },
  { pg: 'ops', t: '#o-mapp', cap: '신고가 들어오면 사진을 판정하고, 차량이 가서 청소를 마쳐요', hold: 5000,
    prep: async () => { if (phoneOps() && !opsTab('map')) { q('#mt-map').click(); await sleep(200); } },
    tap: [{ el: '#hub-back', name: '달빗 홈', see: '처음 화면으로 돌아가요' }] },
  { pg: 'index', hash: 'home', t: '.launch', cap: '끝! 이제 직접 눌러 보세요', end: true },
];
const N = STEPS.length;

// ───────────── 진행 기록 (이 탭 sessionStorage 한 칸) ─────────────
function save(i) { try { sessionStorage.setItem(KEY, JSON.stringify({ i, p: paused, at: Date.now(), xy: fingAt })); } catch { /* 저장 못 해도 이 쪽 안에서는 이어 간다 */ } }
function load() {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    return v && Number.isInteger(v.i) && v.i >= 0 && v.i < N && Date.now() - v.at < TTL ? v : null;
  } catch { return null; }
}
function clear() { try { sessionStorage.removeItem(KEY); } catch { /* 무시 */ } }

// ───────────── 화면 (덮개 · 강조 상자 · 포인터 · 말풍선 · 조작 막대) ─────────────
let ui = null, cur = -1, tok = 0, paused = false, leaving = false, navTimer = 0, rq = 0, tm = 0, last = 0, opener = null;
let fingAt = null, mot = null;               // 포인터 자리 [x, y] · 포인터 움직임
let rT = null, rb = null, rOn = false, rSnap = false, rSeq = 0;   // 강조 상자: 대상 · 그린 자리 · 보이는지
let cT = null, cb = null, cOn = false, cSnap = false, cSeq = 0, side = 'none', tailAt = null; // 말풍선
let K = 1;                                    // 화면을 축소해 보여 주는 쪽(휴대폰의 관제 대시보드 등)에서 둘러보기를 제 크기로 되돌리는 배율
let sx0 = 0, sy0 = 0;                         // 지난 화면의 스크롤 자리

function loadCss() {
  if (q('#wt-css')) return Promise.resolve();
  const l = document.createElement('link');
  l.id = 'wt-css'; l.rel = 'stylesheet'; l.href = new URL('./tour.css', import.meta.url).href;
  document.head.appendChild(l);
  return new Promise((r) => { l.onload = r; l.onerror = r; setTimeout(r, 1500); });
}
const ICON = {
  prev: '<path d="m14.5 6-6 6 6 6"/>', next: '<path d="m9.5 6 6 6-6 6"/>',
  pause: '<path d="M9 6v12M15 6v12"/>', play: '<path class="f" d="M8 5.5v13l10-6.5z"/>', again: '<path d="M5 12a7 7 0 1 0 2.1-5"/><path d="M5 4.5V8h3.5"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
};
const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
function mk(tag, cls, html) { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; }
function btn(cls, label, icon) { const b = mk('button', 'wt-b ' + cls, svg(icon) + `<span>${label}</span>`); b.type = 'button'; b.setAttribute('aria-label', label); b.title = label; return b; }

/** 화면 배율·조작 막대 자리 (쪽마다 한 번, 크기가 바뀔 때) */
function fit() {
  if (!ui) return;
  const z = window.visualViewport ? window.visualViewport.scale : 1;
  K = z > 0 && z < 0.95 ? 1 / z : 1;
  const de = document.documentElement;
  de.style.setProperty('--wt-k', String(K));
  const narrow = innerWidth / K < 768;
  // 휴대폰: 아래 탭 막대 바로 위 (탭 막대가 없는 쪽도 같은 높이) · 넓은 화면: 아래 가운데
  const bb = narrow ? Math.max(66 * K, bottomInset() + 8 * K) : 18 * K;
  de.style.setProperty('--wt-bb', bb + 'px');
  de.classList.toggle('wt-narrow', narrow);
}

function build(restore) {
  const blk = mk('div', 'wt-ui wt-blk'); blk.setAttribute('aria-hidden', 'true');
  const dim = mk('div', 'wt-ui wt-dim on'); dim.setAttribute('aria-hidden', 'true');
  const ring = mk('div', 'wt-ui wt-ring off'); ring.setAttribute('aria-hidden', 'true');
  // 포인터: 바깥(.wt-fing)은 위치만, 안쪽(.wt-p)이 모양·눌림 → 누를 때 위치가 흔들리지 않는다
  const fing = mk('div', 'wt-ui wt-fing', '<span class="wt-p"><svg viewBox="0 0 24 32" aria-hidden="true"><path d="M2.5 1.5v24.2l6.4-6.1 4.3 10 4.2-1.8-4.3-9.9h8.9z"/></svg></span>'); fing.setAttribute('aria-hidden', 'true');
  // 설명 말풍선: 글만. 강조한 대상 옆에 꼬리를 달고 생긴다
  const cap = mk('div', 'wt-ui wt-cap');
  const tail = mk('i', 'wt-tail'); tail.setAttribute('aria-hidden', 'true');
  const txt = mk('p', 'wt-txt'); txt.setAttribute('aria-live', 'polite');
  cap.append(tail, txt);
  // 조작 막대: 한 자리에 고정
  const bar = mk('section', 'wt-ui wt-bar');
  bar.setAttribute('role', 'dialog'); bar.setAttribute('aria-modal', 'false'); bar.setAttribute('aria-label', '달빗 둘러보기');
  const ct = mk('span', 'wt-ct');
  const prog = mk('div', 'wt-prog'); prog.setAttribute('aria-hidden', 'true');
  const segs = STEPS.map(() => { const s = mk('span', 'wt-seg', '<i></i>'); prog.appendChild(s); return s.firstChild; });
  const bPrev = btn('pv', '이전', ICON.prev), bPause = btn('pa', '일시정지', ICON.pause), bNext = btn('nx', '다음', ICON.next);
  const x = mk('button', 'wt-b wt-x', svg(ICON.x)); x.type = 'button'; x.setAttribute('aria-label', '둘러보기 닫기 (Esc)'); x.title = '닫기 (Esc)';
  bar.append(ct, prog, bPrev, bPause, bNext, x);
  document.body.append(blk, dim, ring, fing, cap, bar);
  document.documentElement.classList.add('wt-on');
  window.__dalbitTourUi = true;

  bPrev.addEventListener('click', () => go(cur - 1));
  bNext.addEventListener('click', () => (STEPS[cur] && STEPS[cur].end ? end() : skipAhead()));
  bPause.addEventListener('click', () => (STEPS[cur] && STEPS[cur].end ? go(0) : setPaused(!paused)));
  x.addEventListener('click', () => end());
  blk.addEventListener('click', () => { if (!paused && !(STEPS[cur] && STEPS[cur].end)) setPaused(true); }); // 화면을 누르면 잠깐 멈춘다
  document.addEventListener('keydown', onKey, true);
  addEventListener('pagehide', onHide);
  addEventListener('resize', fit);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', fit);
  document.addEventListener('visibilitychange', onVis);
  ui = { blk, dim, ring, fing, cap, tail, txt, bar, ct, segs, bPrev, bPause, bNext, x };
  fit();
  if (restore) { // 다른 쪽에서 이어 올 때: 덮개·포인터·조작 막대는 이전 쪽에서 있던 모습 그대로 (나타나는 연출 없이)
    for (const n of [dim, fing, bar]) n.style.transition = 'none';
    if (fingAt) { fing.classList.toggle('arrow', mouse()); fing.classList.toggle('touch', !mouse()); setPtr(fingAt[0], fingAt[1]); fing.classList.add('show'); }
    bar.classList.add('show');
    void bar.offsetWidth;
    for (const n of [dim, fing, bar]) n.style.transition = '';
  } else requestAnimationFrame(() => ui && ui.bar.classList.add('show'));
  loop();
}
function onKey(e) {
  if (!ui) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(); }
  else if (e.key === 'ArrowRight' && !e.target.closest('input, select, textarea')) { e.preventDefault(); e.stopPropagation(); if (STEPS[cur].end) return; skipAhead(); }
  else if (e.key === 'ArrowLeft' && !e.target.closest('input, select, textarea')) { e.preventDefault(); e.stopPropagation(); go(cur - 1); }
  else if (e.key === 'Tab') { // 조작 막대 안에서만 돈다
    const f = [...ui.bar.querySelectorAll('button:not([disabled]):not([hidden])')];
    if (!f.length) return;
    e.preventDefault(); e.stopPropagation();
    const k = f.indexOf(document.activeElement);
    f[(k + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
  }
}
const onHide = () => { tok++; clearTimeout(navTimer); speed1(); }; // 예상 대시보드를 떠날 때는 1배속으로 되돌려 둔다 // 쪽을 떠나면(BFCache 포함) 기다리던 일을 모두 멈춘다
const onVis = () => { if (document.hidden && ui && !leaving && !paused && !STEPS[cur].end) setPaused(true); }; // 쪽을 옮기는 중에 숨겨지는 것은 멈춤이 아니다

// ───────────── 강조 상자 · 말풍선 (사라졌다가 새 자리에서 나타난다) ─────────────
function ringShow(el) { rT = el; rSnap = true; rOn = true; }
function ringHide() { rSeq++; rT = null; rOn = false; if (ui) { ui.ring.classList.add('off'); ui.dim.classList.add('on'); } }
/** 강조 상자를 el 로: 다른 대상이 보이고 있으면 먼저 사라지고(0.2초) 새 자리에서 나타난다(0.25초) */
function ringTo(el) {
  if (!el || (el === rT && rOn)) return;
  if (rOn && !reduce.matches) { ringHide(); const my = rSeq; setTimeout(() => { if (ui && my === rSeq) ringShow(el); }, 200); }
  else { rSeq++; ringShow(el); }
}
function capShow(el, html) { cT = el; ui.txt.innerHTML = html; cSnap = true; cOn = true; }
function capHide() { cSeq++; cT = null; cOn = false; if (ui) ui.cap.classList.remove('show'); }
/** 말풍선을 el 옆에 html 로: 보이고 있으면 먼저 사라지고(0.15초) 새 자리에서 생긴다(0.25초) */
function capTo(el, html) {
  if (!el) return;
  if (cOn && el === cT && ui.txt.innerHTML === html) return;
  if (cOn && !reduce.matches) { capHide(); const my = cSeq; setTimeout(() => { if (ui && my === cSeq) capShow(el, html); }, 150); }
  else { cSeq++; capShow(el, html); }
}

// ───────────── 자리 계산 ─────────────
const mouse = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches && innerWidth / K >= 768;
const EASE = (t) => 0.5 - Math.cos(Math.PI * t) / 2; // 가속·감속
/** 이동 시간: 거리(실제 화면에서 본 거리)에 따라 0.6~0.8초 */
const moveDur = (d) => (reduce.matches ? 0 : clamp(600 + (d / K) * 0.2, 600, 800));
/** 요소에서 가리킬 점: 작은 단추는 가운데, 큰 영역(지도·목록)은 안쪽 왼쪽 위 */
function aimOf(el) {
  const r = el.getBoundingClientRect();
  const big = r.width > innerWidth * 0.4 || r.height > innerHeight * 0.35;
  const x = big ? r.left + Math.min(r.width * 0.32, 220 * K) : r.left + r.width / 2;
  const y = big ? r.top + Math.min(r.height * 0.3, 160 * K) : r.top + r.height / 2;
  return [clamp(x, 8, innerWidth - 8), clamp(y, 8, innerHeight - 8)];
}
const centerOf = (el) => { const r = el.getBoundingClientRect(); return [clamp(r.left + r.width / 2, 8, innerWidth - 8), clamp(r.top + r.height / 2, 8, innerHeight - 8)]; };
function setPtr(x, y) { ui.fing.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`; fingAt = [x, y]; }
/** 강조 상자가 놓일 자리 */
function ringWant() {
  if (!rT || !rT.isConnected) return null;
  const r = rT.getBoundingClientRect();
  if (r.width <= 2 || r.height <= 2) return null;
  const pad = 6 * K, m = 3 * K;
  const L = Math.max(m, r.left - pad), T = Math.max(m, r.top - pad);
  const R = Math.min(innerWidth - m, r.right + pad), B = Math.min(innerHeight - m, r.bottom + pad);
  return [L, T, Math.max(8, R - L), Math.max(8, B - T)];
}
/** 말풍선이 놓일 자리: 대상의 아래 → 위 → 오른쪽 → 왼쪽 중 화면 안이고 조작 막대·아래 탭 막대에 걸리지 않는 곳.
 *  대상이 화면을 거의 채우면(지도) 그 안쪽 왼쪽 위 모서리에 꼬리 없이. 꼬리는 가리키는 점을 향한다 */
function capWant() {
  if (!cT || !cT.isConnected) return null;
  const r = cT.getBoundingClientRect();
  if (r.width <= 2 || r.height <= 2) return null;
  const vw = innerWidth, vh = innerHeight, m = 8 * K, gap = 14 * K, w = ui.cap.offsetWidth, h = ui.cap.offsetHeight;
  const top0 = m, bot0 = Math.min(vh - bottomInset(), ui.bar.getBoundingClientRect().top) - m;
  const R = { l: Math.max(0, r.left), t: Math.max(0, r.top), r: Math.min(vw, r.right), b: Math.min(vh, r.bottom) };
  const [ax, ay] = aimOf(cT);
  const cx = clamp(ax - w / 2, m, vw - w - m), cy = clamp(ay - h / 2, top0, bot0 - h);
  const opts = [
    ['below', cx, R.b + gap, R.b + gap + h <= bot0],
    // 대상이 조작 막대 아래(휴대폰 아래 탭)에 있으면 막대 위로 올린다
    ['above', cx, Math.min(R.t - gap, bot0) - h, Math.min(R.t - gap, bot0) - h >= top0],
    ['right', R.r + gap, cy, R.r + gap + w <= vw - m],
    ['left', R.l - gap - w, cy, R.l - gap - w >= m],
  ];
  const o = opts.find((v) => v[3]);
  if (o) return { g: [o[1], o[2]], side: o[0], ax, ay };
  return { g: [clamp(R.l + 16 * K, m, vw - w - m), clamp(R.t + 16 * K, top0, Math.max(top0, bot0 - h))], side: 'none', ax, ay };
}
const stepTo = (from, to, lim) => from.map((v, i) => v + clamp(to[i] - v, -lim, lim));
/** 보이는 동안: 스크롤이면 대상에 그대로 붙어 가고, 그 밖(그림이 늦게 들어와 대상이 커짐 등)이면 서서히 따라간다 */
function follow(cur0, want, ddx, ddy, lim) {
  const byScroll = [cur0[0] + ddx, cur0[1] + ddy, ...cur0.slice(2)].every((v, i) => Math.abs(v - want[i]) <= 3);
  if (byScroll) return want.slice();
  return stepTo(cur0, cur0.map((v, i) => (Math.abs(want[i] - v) < 0.5 ? want[i] : v + (want[i] - v) * 0.2)), lim);
}

function tick(now) {
  const dt = Math.min(20, Math.max(0, now - last)); last = now; // 한 번에 20ms 분까지만 → 화면이 잠깐 멈췄다 그려져도 건너뛰지 않는다
  const lim = reduce.matches ? 1e9 : innerWidth * 0.05;
  const ddx = sx0 - scrollX, ddy = sy0 - scrollY; sx0 = scrollX; sy0 = scrollY;
  // 강조 상자: 보이지 않는 동안 대상 자리에 놓고 서서히 드러낸다. 그 뒤로는 대상에 붙어 간다
  const rw = rOn ? ringWant() : null;
  if (rw) {
    if (!rb || rSnap) { rb = rw.slice(); rSnap = false; paintRing(); void ui.ring.offsetWidth; ui.ring.classList.remove('off'); ui.dim.classList.remove('on'); }
    else { rb = follow(rb, rw, ddx, ddy, lim); paintRing(); }
  }
  // 말풍선: 같은 방식
  const cw = cOn ? capWant() : null;
  if (cw) {
    tailAt = [cw.ax, cw.ay];
    if (!cb || cSnap) { cb = cw.g.slice(); side = cw.side; cSnap = false; paintCap(); void ui.cap.offsetWidth; ui.cap.classList.add('show'); }
    else { if (cw.side === side) cb = follow(cb, cw.g, ddx, ddy, lim); paintCap(); }
  }
  // 포인터
  if (mot) {
    mot.el += dt;
    const t = mot.T ? Math.min(1, mot.el / mot.T) : 1, e = EASE(t), u = 1 - e;
    const [x0, y0] = mot.pFrom, [x, y] = typeof mot.pTo === 'function' ? mot.pTo() : mot.pTo; // 대상이 자리를 잡는 동안에도 따라간다
    const dx = x - x0, dy = y - y0, nx = -dy * mot.bend, ny = dx * mot.bend; // 살짝 휜 길
    const p1 = [x0 + dx * 0.3 + nx, y0 + dy * 0.3 + ny], p2 = [x0 + dx * 0.7 + nx * 0.6, y0 + dy * 0.7 + ny * 0.6];
    const nxt = [u * u * u * x0 + 3 * u * u * e * p1[0] + 3 * u * e * e * p2[0] + e * e * e * x,
      u * u * u * y0 + 3 * u * u * e * p1[1] + 3 * u * e * e * p2[1] + e * e * e * y];
    const st = stepTo(fingAt, nxt, lim); setPtr(st[0], st[1]);
    if (t >= 1 && Math.hypot(st[0] - x, st[1] - y) > 1) { mot.el = mot.T - 1; return; } // 한도에 걸려 덜 갔으면 마저 간다
    if (t >= 1) { const r = mot.res; mot = null; r(true); }
  }
}
function paintRing() {
  const s = ui.ring.style, v = rb.map((n) => Math.round(n) + 'px');
  if (s.left !== v[0] || s.top !== v[1] || s.width !== v[2] || s.height !== v[3]) { s.left = v[0]; s.top = v[1]; s.width = v[2]; s.height = v[3]; }
}
function paintCap() {
  const c = ui.cap, s = c.style;
  s.left = Math.round(cb[0]) + 'px'; s.top = Math.round(cb[1]) + 'px';
  if (c.dataset.side !== side) c.dataset.side = side;
  if (tailAt) {
    const w = c.offsetWidth, h = c.offsetHeight, e = 16 * K;
    if (side === 'below' || side === 'above') s.setProperty('--tx', Math.round(clamp(tailAt[0] - cb[0], e, w - e)) + 'px');
    else s.setProperty('--ty', Math.round(clamp(tailAt[1] - cb[1], e, h - e)) + 'px');
  }
}
function loop() {
  last = performance.now(); sx0 = scrollX; sy0 = scrollY;
  const run = (now) => {
    cancelAnimationFrame(rq); clearTimeout(tm);
    if (!ui) return;
    tick(now);
    rq = requestAnimationFrame(run);
    tm = setTimeout(() => run(performance.now()), 40); // 화면을 그리지 않을 때도 멈추지 않게
  };
  rq = requestAnimationFrame(run);
}
/** 포인터를 ptr 까지 부드럽게 옮긴다 (살짝 휜 길, 가속·감속). 도착하면 true */
async function glide(to, my, dur) {
  const ptr = () => (typeof to === 'function' ? to() : to);
  const f = ui.fing;
  f.classList.toggle('arrow', mouse()); f.classList.toggle('touch', !mouse());
  if (!f.classList.contains('show')) { // 처음 나타날 때: 이전 자리(없으면 화면 가운데)에서 서서히
    const s0 = fingAt || [innerWidth / 2, innerHeight / 2];
    setPtr(clamp(s0[0], 8, innerWidth - 8), clamp(s0[1], 8, innerHeight - 8));
    f.classList.add('show');
    await sleep(reduce.matches ? 0 : 260); if (my !== tok || !ui) return false;
  }
  if (mot) { const r = mot.res; mot = null; r(false); }
  const [x0, y0] = fingAt, p = ptr(), L = Math.hypot(p[0] - x0, p[1] - y0);
  if (L < 2 || reduce.matches) { setPtr(p[0], p[1]); return my === tok; }
  return new Promise((res) => {
    mot = { el: 0, T: dur || moveDur(L), pFrom: [x0, y0], pTo: typeof to === 'function' ? to : p, bend: Math.min(60 * K, L * 0.08) / L, res: (v) => res(v && my === tok && !!ui) };
  });
}
/** 누름: 제자리에서 살짝 눌림 + 물결 */
function press([x, y]) {
  const f = ui.fing;
  f.classList.add('down');
  const rip = mk('div', 'wt-ui wt-rip'); rip.style.left = Math.round(x) + 'px'; rip.style.top = Math.round(y) + 'px';
  document.body.appendChild(rip); setTimeout(() => rip.remove(), 600);
  setTimeout(() => f.classList.remove('down'), 140);
}
/** 스크롤·화면 전환이 끝나 자리가 멈출 때까지 (두 화면 + 글꼴·그림 로드 + 같은 자리 두 번). 길어도 0.45초만 기다리고,
 *  그 뒤에도 대상이 움직이면 강조 상자·말풍선이 서서히 따라간다 (멈춰 기다리지 않는다) */
async function settle(el) {
  const until = performance.now() + 450, left = () => Math.max(0, until - performance.now());
  await frame(); await frame();
  try { await Promise.race([document.fonts.ready, sleep(Math.min(200, left()))]); } catch { /* 무시 */ }
  const imgs = [...el.querySelectorAll('img')].filter((i) => !i.complete).slice(0, 12);
  if (imgs.length && left()) await Promise.race([Promise.all(imgs.map((i) => new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); }))), sleep(Math.min(250, left()))]);
  let k0 = '', same = 0;
  while (left() > 0) {
    await frame();
    const r = el.getBoundingClientRect(), k = [r.left, r.top, r.width, r.height].map(Math.round).join();
    if (k === k0) { if (++same >= 2) break; } else { same = 0; k0 = k; }
  }
}
/** 대상이 화면 밖이면 보이게 옮긴다 (스크롤이 다 멈출 때까지 기다린다) */
async function bringIntoView(el) {
  const r = el.getBoundingClientRect(), top = 56 * K, bot = Math.min(innerHeight - bottomInset(), ui.bar.getBoundingClientRect().top);
  if (r.top >= top - 2 && r.bottom <= bot + 2) return;
  if (r.height > bot - top - 40 && r.top >= 0 && r.top < innerHeight * 0.4) return; // 큰 대상(지도)은 위쪽이 보이면 그대로
  el.scrollIntoView({ block: r.height <= bot - top - 40 ? 'center' : 'start', inline: 'nearest', behavior: reduce.matches ? 'auto' : 'smooth' });
  const t0 = performance.now(); let y0 = NaN, still = 0;
  while (performance.now() - t0 < 1500) {
    await sleep(60);
    const y = Math.round(el.getBoundingClientRect().top);
    if (y === y0) { if (++still >= 2) break; } else { still = 0; y0 = y; }
  }
}
const announce = (tp, el) => {
  const nm = (typeof tp.name === 'function' ? tp.name(el) : tp.name) || txtOf(el) || '다음';
  return `다음: <b>${esc(nm)}</b> — ${esc(tp.see || '')}`;
};
function paint() {
  const st = STEPS[cur];
  ui.ct.textContent = `${cur + 1}/${N}`;
  ui.segs.forEach((s, j) => { s.style.width = j < cur || (st.end && j === cur) ? '100%' : '0%'; });
  ui.bPrev.disabled = cur === 0;
  const pl = (b, label, icon) => { b.querySelector('span').textContent = label; b.querySelector('svg').innerHTML = icon; b.setAttribute('aria-label', label); b.title = label; };
  ui.bNext.classList.toggle('lbl', !!st.end); ui.x.hidden = !!st.end;
  if (st.end) { pl(ui.bPause, '처음부터', ICON.again); pl(ui.bNext, '닫기', ''); ui.bPause.removeAttribute('aria-pressed'); }
  else {
    pl(ui.bPause, paused ? '계속' : '일시정지', paused ? ICON.play : ICON.pause); ui.bPause.setAttribute('aria-pressed', String(paused));
    pl(ui.bNext, '다음', ICON.next);
  }
}
function setPaused(v) {
  if (!ui || leaving || STEPS[cur].end) return;
  paused = v; save(cur); paint();
}
/** ms 동안 머문다 (일시정지 동안은 시간이 가지 않는다). 진행 막대를 a → b 로 채운다 */
async function hold(ms, my, a, b) {
  let el = 0, t = performance.now();
  for (;;) {
    if (my !== tok || !ui) return false;
    ui.segs[cur].style.width = (100 * (a + (b - a) * Math.min(1, el / ms))) + '%';
    if (el >= ms) return true;
    await sleep(40);
    const now = performance.now(); if (!paused) el += now - t; t = now;
  }
}

// ───────────── 누르기 ─────────────
/** 이 단계의 ‘누르기’를 차례로 한다. instant: ‘다음’ 단추로 건너뛸 때(움직임·안내 없이 바로 누른다) */
async function runTaps(my, instant) {
  const k = cur, st = STEPS[k], next = STEPS[k + 1];
  if (!st || st.end) return;
  const away = next && next.pg !== page();
  for (const tp of st.tap || []) {
    // 누를 곳이 아직 안 보이면(가상 운행 준비 등) 그 근처(near)에 강조 상자·안내를 띄우고 기다린다
    //  ms: 0 은 ‘필요할 때만 누르는’ 단추 (없으면 기다리지 않고 넘어간다)
    let el = pick(tp.el);
    if (!el && !instant && tp.near) {
      const n = pick(tp.near);
      if (n && tp.waitCap) { ringTo(n); capTo(n, esc(tp.waitCap)); } // 준비되는 동안 그 자리에 안내만 (포인터는 제자리)
    }
    if (!el) el = await waitFor(tp.el, instant ? Math.min(600, tp.ms ?? 600) : (tp.ms ?? 1500)); if (my !== tok) return;
    if (!el) continue;
    if (!instant) {
      // 포인터는 바로 출발해 대상을 따라가고, 그동안 화면(스크롤·그림)이 자리를 잡으면 강조 상자·말풍선(“다음: …”)이 생긴다
      const moving = glide(() => centerOf(el), my);
      await bringIntoView(el); if (my !== tok) return;
      await settle(el); if (my !== tok) return;
      ringTo(el); capTo(el, announce(tp, el));
      if (!(await moving)) return;
      // 도착 0.25초 뒤 누른다 → 0.3초 뒤 화면이 바뀐다
      if (!(await hold(reduce.matches ? 400 : ANNOUNCE, my, st.t ? 0.5 : 0, 1))) return;
      press(fingAt);
      await sleep(reduce.matches ? 0 : 300); if (my !== tok) return;
    }
    ringHide(); capHide(); // 누르면 강조 상자·말풍선은 사라지고, 다음 대상에서 다시 생긴다
    if (away) { leaving = true; save(k + 1); } // 누르면 쪽이 바뀔 수 있으니 먼저 다음 단계를 적어 둔다
    el.click();
    await sleep(instant ? 120 : 220); if (my !== tok) return;
  }
  if (away) { // 누른 단추가 쪽을 옮긴다. 2.5초 안에 안 옮겨지면 직접 간다
    leaving = true; save(k + 1);
    clearTimeout(navTimer);
    navTimer = setTimeout(() => { if (my === tok && ui) location.href = urlOf(next); }, 2500);
    return;
  }
  go(k + 1);
}
function skipAhead() {
  if (!ui || cur >= N - 1) return;
  const my = ++tok;
  runTaps(my, true);
}

// ───────────── 단계 이동 ─────────────
async function go(k) {
  if (!ui) return;
  k = Math.max(0, Math.min(N - 1, k));
  const my = ++tok;
  clearTimeout(navTimer); leaving = false;
  cur = k; save(k);
  const st = STEPS[k];
  paint();
  if (st.pg !== page()) { leaving = true; save(k); location.href = urlOf(st); return; } // 다른 쪽의 단계 (이전 단추 등)
  if (st.pg === 'index' && st.hash) {
    const h = location.hash.slice(1) || 'home';
    if (h !== st.hash && !(st.hash === 'home' && h === 'qr')) { ringHide(); capHide(); location.hash = '#' + st.hash; await sleep(80); if (my !== tok) return; }
  }
  if (st.prep) { try { await st.prep(); } catch { /* 맞추지 못해도 대상만 있으면 보인다 */ } if (my !== tok) return; }
  if (st.wait) { await waitFor(st.wait, 6000); if (my !== tok) return; }
  if (st.t) { // 먼저 이 화면에서 볼 영역
    const el = await waitFor(st.t, 6000); if (my !== tok) return;
    if (!el) { if (st.end) { end(); return; } runTaps(my, true); return; } // 대상이 없으면 이 단계를 건너뛴다
    await bringIntoView(el); if (my !== tok) return; // 설명 단계: 포인터는 제자리 (누를 곳이 정해지면 그때 곧장 간다)
    await settle(el); if (my !== tok) return;
    ringTo(el); capTo(el, esc(st.cap));
    if (st.end) {
      paint(); save(k); ui.bNext.focus({ preventScroll: true }); return;
    }
    const hd = st.hold || clamp(1100 + st.cap.length * 15, 1300, 1700); // 새 화면 설명: 약 1.5초 (글 길이에 맞춰)
    if (!(await hold(hd, my, 0, 0.5))) return;
  }
  runTaps(my, false);
}

/** 예상 대시보드 재생 속도를 1배속으로 되돌린다 (둘러보기가 4× 를 눌렀으면) */
function speed1() { const b = page() === 'dash' && q('.dh-speed button[data-speed="1"]'); if (b && b.getAttribute('aria-pressed') !== 'true') b.click(); }
/** 둘러보기 끝: 덮개를 걷고 기록을 지우고 초점을 돌려준다 */
function end() {
  clear();
  if (!ui) return;
  speed1();
  tok++; clearTimeout(navTimer); cancelAnimationFrame(rq); clearTimeout(tm);
  if (mot) { const r = mot.res; mot = null; r(false); }
  document.removeEventListener('keydown', onKey, true);
  removeEventListener('pagehide', onHide);
  removeEventListener('resize', fit);
  if (window.visualViewport) window.visualViewport.removeEventListener('resize', fit);
  document.removeEventListener('visibilitychange', onVis);
  for (const n of [ui.blk, ui.dim, ui.ring, ui.fing, ui.cap, ui.bar]) n.remove();
  document.querySelectorAll('.wt-rip').forEach((n) => n.remove());
  const de = document.documentElement;
  de.classList.remove('wt-on', 'wt-narrow'); de.style.removeProperty('--wt-k'); de.style.removeProperty('--wt-bb');
  window.__dalbitTourUi = false;
  leaving = false; ui = null; rT = null; rb = null; rOn = false; cT = null; cb = null; cOn = false; fingAt = null; tailAt = null; side = 'none'; cur = -1; paused = false;
  const f = (opener && opener.isConnected && shown(opener)) ? opener : pick('#home-tour');
  opener = null;
  if (f) f.focus({ preventScroll: true });
}

/** 홈의 ‘둘러보기’ 단추: 처음부터 */
export async function startTour({ opener: o } = {}) {
  opener = o || document.activeElement;
  paused = false;
  await loadCss();
  if (!ui) build();
  ui.bPause.focus({ preventScroll: true });
  go(0);
}
/** 다른 쪽에서 넘어왔을 때 (tour-resume.js): 적어 둔 단계와 포인터 자리에서 잇는다. 기록이 없으면 남은 덮개를 걷는다 */
export async function resumeTour() {
  const v = load();
  if (!v) { if (ui) end(); return; }
  paused = !!v.p;
  if (mot) { const r = mot.res; mot = null; r(false); }
  const xy = Array.isArray(v.xy) && v.xy.length === 2 && v.xy.every(Number.isFinite) ? v.xy : null;
  await loadCss();
  if (!ui) {
    if (xy) fingAt = xy.slice();
    build(v); ui.bPause.focus({ preventScroll: true });
  } else { // 앞뒤 이동 캐시(BFCache)로 되살아난 쪽: 떠날 때 모습이 아니라 방금 전 쪽에서 있던 자리로 맞춘다
    fit(); ringHide(); capHide();
    if (xy) setPtr(xy[0], xy[1]);
  }
  if (fingAt) setPtr(clamp(fingAt[0], 8, innerWidth - 8), clamp(fingAt[1], 8, innerHeight - 8));
  go(v.i);
}
export function stopTour() { end(); }
