// 1분 둘러보기: 실제 앱 화면 위에서 하나씩 눌러 가며 보여 준다 (따로 된 슬라이드가 아니다).
//  홈 → AI 판정(예시) → 리포트 → 홈
//  → 관제 대시보드(목록·장소 창·가상 운행) → 홈. 약 1분
//  · 화면마다: 파란 강조 상자가 볼 곳에서 서서히 나타나고(살짝 커지며 0.25초) 설명 말풍선(푸리가 하는 말)이 그 옆에 생긴다.
//  · 누를 때마다: 말풍선이 그 단추 옆에 “다음: [단추 글자] — 들어가면 볼 것”으로 새로 생기고, 포인터가 그 단추로 부드럽게 옮겨 가
//    도착 0.2초 뒤 누름(제자리 눌림 + 물결) → 0.3초 뒤 화면이 바뀐다. 누르면 강조 상자(0.2초)·말풍선(0.15초)은 사라졌다가 다음 대상에서 다시 생긴다.
//  · 포인터는 다음에 누를 곳으로만 한 번에 곧장 간다(0.6~0.8초, 가속·감속, 살짝 휜 길). 설명하는 동안(약 1.5초)은 제자리에 있다.
//    늘 지금 자리에서 출발한다(쪽이 바뀌어도 이어서). 누를 곳이 생기자마자 출발하고, 화면이 자리를 잡는 동안에는 움직이면서 대상을 따라간다.
//    한 화면(프레임)에 화면 폭 5% 넘게 옮기지 않는다 → 순간 이동·튐이 없다. 스크롤·화면 전환이 끝나 자리가 멈춘 뒤에 재고 옮긴다.
//  · 진행 조작(n/N·진행 막대·이전·일시정지·다음·✕)은 화면 아래 가운데(휴대폰은 아래 탭 막대 바로 위)에 고정된 막대 하나에 모은다.
//  · 쪽을 넘나들 때(index ↔ ops)는 sessionStorage 에 지금 단계와 포인터 자리만 적고 같은 탭에서 옮긴다. 새 쪽의 tour-resume.js 가 이어 간다.
//  · 아무것도 저장하지 않는다: 저장소는 이 둘러보기의 sessionStorage 칸 하나뿐이고, 끝·✕·Esc 때 지운다. (가상 운행도 화면에만 돈다)
//  · 앱 코드를 고치지 않는다: 주소(#judge 등)와 화면의 실제 단추 누르기만 쓴다. 대상이 없으면 그 단계를 건너뛴다.
//  · 푸리(달빗 캐릭터)가 설명 말풍선 왼쪽에 서서 말하고, 말풍선이 새 자리에 생기면 그리로 뛰어간다. 누를 때는 폴짝 뛰고 끝에서는 두 팔을 든다.
//    그림은 media/puri/*.webp (가로로 이어 붙인 장면 묶음). 그림이 없어도 둘러보기는 그대로 돈다.
//  · 동작 줄이기 설정이면 움직임 없이 바로 바뀐다. Esc 닫기 · ← → 이전/다음.
/** 휴대폰용 5탭 화면(mobile/)인지: 그 화면은 한 쪽 안에서 탭만 바꾸며 돈다 */
const MOB = !!document.querySelector('.app > nav[aria-label="주 메뉴"]');
const KEY = MOB ? 'dalbit.tour.m' : 'dalbit.tour'; // 5탭 화면 안의 관제 대시보드(ops.html)가 이 기록을 제 것으로 읽지 않게 칸을 나눈다
const TTL = 10 * 60 * 1000; // 오래된 진행 기록으로 다시 시작하지 않는다
const ANNOUNCE = 200; // 포인터가 도착한 뒤 누르기까지 (ms). “다음: …” 은 포인터가 움직이기 시작할 때 이미 보인다
const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const frame = () => new Promise((r) => { requestAnimationFrame(() => r()); setTimeout(r, 50); });
const q = (s) => document.querySelector(s);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const txtOf = (el, sel) => ((sel ? el.querySelector(sel) : el)?.textContent || '').replace(/\s+/g, ' ').trim();

/** 지금 쪽: index(홈 앱) · ops(관제 대시보드) */
const page = () => (MOB ? 'm' : q('#view-home') ? 'index' : q('#o-main') ? 'ops' : '');
const urlOf = (st) => (st.pg === 'ops' ? './ops.html' : `./#${st.hash || 'home'}`);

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
/** 화면 아래에 붙은 탭 막대 높이 (그 위에 설명을 놓는다) */
function bottomInset() {
  const t = q('nav.tabs') || q('.app > nav');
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
const D_STEPS = [
  { pg: 'index', hash: 'home', t: '.launch', cap: '안녕하세요, 푸리예요! 여기 홈에서 세 화면으로 바로 갈 수 있어요',
    tap: [{ el: 'a.lc[href="#judge"]', name: 'AI 판정', see: '사진으로 막힘 정도를 판정해 드려요' }] },
  { pg: 'index', hash: 'judge', t: '.j-ex', cap: '내 사진이나 예시 사진으로 해 볼 수 있어요', wait: '#ex3 button',
    tap: [{ el: '#ex3 button', name: (e) => `예시 사진 (${[...(e.querySelector('.ex-tc')?.childNodes || [])].map((n) => n.textContent.trim()).filter(Boolean).join(' ') || '첫째'})`, see: 'AI가 이 사진을 판정할 거예요' }] },
  { pg: 'index', hash: 'judge', t: '#result-wrap', cap: '짠! AI가 빗물받이를 찾아서 막힘 정도를 알려 줬어요',
    prep: async () => { if (shown(q('#result-wrap'))) return; const b = await waitFor('#ex3 button', 5000); if (b) { b.click(); await sleep(450); } }, },
  { pg: 'index', hash: 'report', t: '#rp-kpi', cap: '리포트예요. 전체 결과와 AI 시험 결과를 볼 수 있어요',
    tap: [{ el: '.brand', name: '달빗 로고', see: '누르면 홈으로 돌아가요' }] },
  { pg: 'index', hash: 'home', tap: [{ el: 'a.lc[href="./ops.html"]', name: '관제 대시보드', see: '점검할 곳과 차량 배정을 볼 수 있어요' }] },
  { pg: 'ops', t: '#o-queue', cap: '여기는 관제예요. 급한 곳부터 점검할 곳이 줄지어 있어요', wait: '#q-list .o-qmain',
    prep: async () => { if (phoneOps() && !opsTab('queue')) { q('#mt-queue').click(); await sleep(200); } },
    tap: [{ el: () => pick('#q-list .o-qmain'), name: (e) => txtOf(e, '.o-qt b') || '첫 장소', see: '장소 창을 열어 볼게요' }] },
  { pg: 'ops', t: '#o-drawer', cap: '장소마다 차량을 배정하고 결과를 기록해요',
    prep: async () => {
      if (shown(q('#o-drawer'))) return;
      if (phoneOps() && !opsTab('queue')) { q('#mt-queue').click(); await sleep(200); }
      const b = await waitFor('#q-list .o-qmain', 6000); if (b) { b.click(); await sleep(300); }
    },
    tap: [{ el: () => pick('#d-x'), name: '닫기', see: '장소 창을 닫을게요' },
      { el: () => { if (phoneOps() && !opsTab('map')) return pick('#mt-map'); return null; }, ms: 0, name: '지도', see: '점검 지도로 갈게요' },
      { el: () => { const b = pick('.sim-go'); return b && !b.classList.contains('on') ? b : null; }, ms: 4000, name: '가상 운행', see: '강서구 도로에서 하루를 가상으로 돌려 볼게요' },
      { el: '.sim-spd button[data-v="6"]', ms: 6000, near: '#o-mapp', waitCap: '가상 운행을 준비하고 있어요. 잠깐만요!', name: '6×', see: '빠르게 돌려 볼게요' }] },
  { pg: 'ops', t: '#o-mapp', cap: '가상 운행이에요. 달리는 차량이 빗물받이를 찍으면 AI가 판정하고, 청소차가 가서 청소를 마쳐요', hold: 13000, // 6배속에서 첫 탐지·첫 청소 완료가 보일 때까지
    prep: async () => { if (phoneOps() && !opsTab('map')) { q('#mt-map').click(); await sleep(200); } },
    tap: [{ el: '#hub-back', name: '달빗 홈', see: '처음 화면으로 돌아갈게요' }] },
  { pg: 'index', hash: 'home', t: '.launch', cap: '끝! 이제 직접 눌러 보세요. 푸리가 응원할게요', end: true },
];
// 휴대폰용 5탭 화면(mobile/): 홈 → 지도 → AI 분석 → 리포트(현황 · AI 성능) → 대시보드 → 홈
const mNav = (i) => document.querySelectorAll('.app > nav button')[i] || null;
/** i 번째 탭이 아니면 그 탭으로 (이전 단추 등으로 건너왔을 때) */
const mTab = (i, more) => async () => {
  const b = mNav(i);
  if (b && !b.hasAttribute('aria-current')) { b.click(); await sleep(250); }
  if (more) await more();
};
// 지도: 서울 전체 보기로 되돌리기 · 이름표(구·동) 찾기
const mCity = async () => { const b = q('.crumb button'); if (b && !b.classList.contains('here')) { b.click(); await sleep(900); } };
const mRg = (name) => [...document.querySelectorAll('#leaf .rg')].find((e) => e.textContent.startsWith(name)) || null;
const mRtab = (n) => async () => { const b = q(`.pr-tabs [data-id="${n}"]`); if (b && b.getAttribute('aria-selected') !== 'true') { b.click(); await sleep(200); } };
/** 대시보드 탭 안쪽 화면(ops.html)의 단추: 안쪽 화면의 요소는 바깥에서 자리를 잴 수 없어, 같은 자리에 보이지 않는 대역을 놓고 그것을 가리킨다.
 *  대역을 누르면 안쪽의 진짜 단추가 눌린다 */
function inOps(sel) {
  const f = q('iframe.ops'); let d = null;
  try { d = f && f.contentDocument; } catch { return null; }
  if (!d || !f.contentWindow) return null;
  let src = null;
  for (const n of d.querySelectorAll(sel)) { const r = n.getBoundingClientRect(); if (r.width > 2 && r.height > 2 && f.contentWindow.getComputedStyle(n).visibility !== 'hidden') { src = n; break; } }
  if (!src) return null;
  let p = q('#wt-px');
  if (!p) { p = document.createElement('div'); p.id = 'wt-px'; p.setAttribute('aria-hidden', 'true'); p.style.cssText = 'position:fixed;pointer-events:none;'; document.body.appendChild(p); }
  const fr = f.getBoundingClientRect(), k = fr.width / (f.contentWindow.innerWidth || fr.width), r = src.getBoundingClientRect();
  p.style.left = (fr.left + r.left * k) + 'px'; p.style.top = (fr.top + r.top * k) + 'px'; p.style.width = (r.width * k) + 'px'; p.style.height = (r.height * k) + 'px';
  p.textContent = ''; p._src = src; p.click = () => src.click();
  return p;
}
/** 가상 운행을 볼 때: 안쪽 화면을 내려 지도가 화면 가운데쯤 오게 한다 */
async function opsMapMid() {
  const f = q('iframe.ops'); let m = null;
  try { m = f && f.contentDocument && f.contentDocument.querySelector('#o-map'); } catch { return; }
  if (!m) return;
  m.scrollIntoView({ block: 'center', behavior: reduce.matches ? 'auto' : 'smooth' });
  await sleep(reduce.matches ? 50 : 500);
}
/** 대시보드 아래쪽 자료 보여 주기: 안쪽 화면을 지도 아래로 천천히 내린다 (기다리지 않고 내리기 시작만 한다) */
async function opsDown() {
  const f = q('iframe.ops'); let d = null, w = null;
  try { d = f && f.contentDocument; w = f && f.contentWindow; } catch { return; }
  if (!d || !w) return;
  const se = d.scrollingElement || d.documentElement, inner = se.scrollHeight - w.innerHeight > 40;
  const top = () => (inner ? se.scrollTop : scrollY), max = inner ? se.scrollHeight - w.innerHeight : document.documentElement.scrollHeight - innerHeight;
  const from = top(), dist = Math.min(max - from, 2600), my = tok;
  if (dist < 40) return;
  if (reduce.matches) { (inner ? w : window).scrollTo(0, from + dist); return; }
  const t0 = performance.now(), dur = 5200;
  const tick = (now) => {
    if (my !== tok) return;
    const k = Math.min(1, (now - t0) / dur);
    (inner ? w : window).scrollTo(0, from + dist * (k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k)));
    if (k < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  await sleep(200);
}
/** 대시보드 화면에서 지금 보이는 영역(아래 탭 줄 위까지): 화면이 내려가는 동안 강조를 이 영역에 둔다 */
function opsView() {
  const f = q('iframe.ops'); if (!f) return null;
  let p = q('#wt-pv');
  if (!p) { p = document.createElement('div'); p.id = 'wt-pv'; p.setAttribute('aria-hidden', 'true'); p.style.cssText = 'position:fixed;pointer-events:none;'; document.body.appendChild(p); }
  const fr = f.getBoundingClientRect(), nav = q('.app > nav'), bot = nav ? nav.getBoundingClientRect().top : innerHeight;
  const top = Math.max(8, fr.top + 8), l = Math.max(8, fr.left + 8), r = Math.min(innerWidth - 8, fr.right - 8);
  p.style.left = l + 'px'; p.style.top = top + 'px'; p.style.width = (r - l) + 'px'; p.style.height = Math.max(120, bot - 150 - top) + 'px';
  return p;
}
const M_STEPS = [
  { pg: 'm', t: '.rail', cap: '안녕하세요, 푸리예요! 관심 동네의 빗물받이 상태를 여기서 바로 봐요', prep: mTab(0),
    tap: [{ el: () => mNav(1), name: '지도', see: '신고된 빗물받이를 지도에서 볼게요' }] },
  { pg: 'm', t: '#leaf', cap: '지도예요. 서울에서 구 이름을 누르면 그 구로, 동 이름을 누르면 그 동으로 들어가요', prep: mTab(1, mCity), wait: '#leaf .rg',
    tap: [{ el: () => mRg('성동'), ms: 6000, name: '성동구', see: '성동구로 들어가 볼게요', after: () => sleep(1400) },
      { el: () => mRg('행당1동'), ms: 6000, name: '행당1동', see: '동으로 들어가면 빗물받이가 하나씩 보여요. 색깔이 막힘 정도예요', after: () => sleep(1600) },
      { el: () => mNav(2), name: 'AI 분석', see: '사진으로 막힘을 판정해 볼게요' }] },
  { pg: 'm', t: 'label.file', cap: '빗물받이 사진을 올리면 기기 안에서 바로 판정해요. 사진은 밖으로 보내지 않아요', prep: mTab(2),
    tap: [{ el: () => mNav(3), name: '리포트', see: '전체 결과를 푸리가 설명해 드려요' }] },
  { pg: 'm', t: '.pr-tabs', cap: '리포트예요. 현황과 AI 성능, 두 탭으로 나눠서 보여 드려요', hold: 1700, prep: mTab(3, mRtab(0)), // 현황에 오래 머물지 않고 AI 성능 탭에도 잠깐 들렀다 온다
    tap: [{ el: () => q('.pr-tabs [data-id="1"]'), ms: 4000, name: 'AI 성능', see: 'AI 성능 탭도 잠깐 볼게요', after: async () => { await sleep(1500); await mRtab(0)(); await sleep(300); } },
      { el: () => mNav(4), name: '대시보드', see: '구청이 쓰는 관제 화면으로 갈게요' }] },
  { pg: 'm', t: '.mapwrap', cap: '관제 대시보드예요. 급한 곳부터 점검하고 차량을 배정해요', prep: mTab(4), wait: () => inOps('#mt-map'),
    tap: [{ el: () => inOps('#mt-map'), ms: 6000, name: '지도', see: '점검 지도로 갈게요' },
      { el: () => { const b = inOps('.sim-go'); return b && !b._src.classList.contains('on') ? b : null; }, ms: 5000, name: '가상 운행', see: '도로 위 하루를 가상으로 돌려 볼게요',
        after: async () => { await opsMapMid(); await sleep(1200); } }, // 누른 뒤 지도가 잘 보이게 내리고 잠깐 본 다음 3배속
      { el: () => inOps('.sim-spd button[data-v="3"]'), ms: 6000, name: '3×', see: '조금 빠르게 돌려 볼게요' }] },
  { pg: 'm', t: '.mapwrap', cap: '달리는 차량이 빗물받이를 찍으면 AI가 판정하고, 청소차가 가서 치워요', hold: 9000, prep: mTab(4, opsMapMid) },
  { pg: 'm', t: opsView, cap: '지도 아래로 쭉 내리면 급한 곳 목록 같은 여러 자료도 볼 수 있어요', hold: 7600, prep: mTab(4, opsDown),
    tap: [{ el: () => mNav(0), name: '홈', see: '처음 화면으로 돌아갈게요' }] },
  { pg: 'm', t: '.promos', cap: '여기 배너는 옆으로 밀면 넘어가요. 둘러보기와 리포트, 두 장이 있어요', prep: mTab(0) },
  { pg: 'm', t: '.promos', cap: '끝! 이 배너를 누르면 제 설명을 언제든 다시 들을 수 있어요', prep: mTab(0), end: true },
];
const STEPS = MOB ? M_STEPS : D_STEPS;
const N = STEPS.length;

// ───────────── 진행 기록 (이 탭 sessionStorage 한 칸) ─────────────
function save(i) { try { sessionStorage.setItem(KEY, JSON.stringify({ i, p: paused, at: Date.now(), xy: fingAt, pu: pAt })); } catch { /* 저장 못 해도 이 쪽 안에서는 이어 간다 */ } }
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
let pAt = null, pMode = '', pFlip = false, pHopT = 0, pCheer = 0; // 푸리: 발 자리 [x, y] · 지금 동작 · 좌우 뒤집힘
/** 푸리 동작별 장면 수 (media/puri/<이름>.webp) */
const PURI = { run: 12, idle: 16, wave: 16, talk: 12, point: 12, cheer: 12 };
const puW = () => (MOB || innerWidth / K < 768 ? 116 : 148) * K; // 푸리 그림 한 변 (푸리는 그 가운데 절반 폭)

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
  const narrow = MOB || innerWidth / K < 768;
  // 휴대폰: 아래 탭 막대 바로 위 (탭 막대가 없는 쪽도 같은 높이) · 넓은 화면: 아래 가운데
  const bb = narrow ? Math.max(66 * K, bottomInset() + 8 * K) : 18 * K;
  de.style.setProperty('--wt-bb', bb + 'px');
  de.classList.toggle('wt-narrow', narrow);
  de.style.setProperty('--wt-pu', puW() + 'px');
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
  // 푸리: 바깥(.wt-puri)은 발 자리만, 안쪽 그림(.wt-pu-s)이 동작 장면을 넘긴다
  const puri = mk('div', 'wt-ui wt-puri', '<i class="wt-pu-sh"></i><i class="wt-pu-s"></i>'); puri.setAttribute('aria-hidden', 'true');
  for (const k of Object.keys(PURI)) { const im = new Image(); im.src = new URL(`./media/puri/${k}.webp`, import.meta.url).href; }
  document.body.append(blk, dim, ring, fing, cap, puri, bar);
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
  ui = { blk, dim, ring, fing, cap, tail, txt, bar, ct, segs, bPrev, bPause, bNext, x, puri };
  fit();
  if (restore) { // 다른 쪽에서 이어 올 때: 덮개·포인터·조작 막대는 이전 쪽에서 있던 모습 그대로 (나타나는 연출 없이)
    for (const n of [dim, fing, bar, puri]) n.style.transition = 'none';
    if (fingAt) { fing.classList.toggle('arrow', mouse()); fing.classList.toggle('touch', !mouse()); setPtr(fingAt[0], fingAt[1]); fing.classList.add('show'); }
    bar.classList.add('show');
    if (pAt) { setPuri(pAt[0], pAt[1]); puriMode('idle', false); puri.classList.add('show'); }
    void bar.offsetWidth;
    for (const n of [dim, fing, bar, puri]) n.style.transition = '';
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
const onHide = () => { tok++; clearTimeout(navTimer); }; // 쪽을 떠나면(BFCache 포함) 기다리던 일을 모두 멈춘다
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
const TYPE_MS = MOB ? 47 : 30; // 5탭 화면은 천천히 · 말풍선 글이 적히는 빠르기 (한 글자당)
let cHtml = '', typeTm = 0, typeEnd = 0;
/** 말풍선 글을 푸리가 말하듯 한 글자씩 적는다. 크기는 처음부터 다 적힌 크기라 말풍선이 흔들리지 않는다 */
function typeOut() {
  clearInterval(typeTm); typeEnd = 0;
  if (reduce.matches) return;
  const chars = [];
  const walk = (n) => {
    for (const c of [...n.childNodes]) {
      if (c.nodeType === 3) {
        const f = document.createDocumentFragment();
        for (const ch of c.textContent) { const sp = document.createElement('span'); sp.className = 'wt-ch'; sp.textContent = ch; f.appendChild(sp); if (ch.trim()) chars.push(sp); else sp.classList.add('on'); }
        c.replaceWith(f);
      } else walk(c);
    }
  };
  walk(ui.txt);
  ui.txt.setAttribute('aria-label', ui.txt.textContent); // 읽어 주기는 한 번에
  let i = 0; const t0 = performance.now();
  typeEnd = t0 + chars.length * TYPE_MS;
  typeTm = setInterval(() => {
    if (!ui) { clearInterval(typeTm); return; }
    const upto = Math.min(chars.length, Math.floor((performance.now() - t0) / TYPE_MS) + 1);
    for (; i < upto; i++) chars[i].classList.add('on');
    if (i >= chars.length) clearInterval(typeTm);
  }, 16);
}
function capShow(el, html) { cT = el; cHtml = html; ui.txt.innerHTML = html; typeOut(); cSnap = true; cOn = true; }
function capHide() { cSeq++; cT = null; cOn = false; if (ui) ui.cap.classList.remove('show'); }
/** 말풍선을 el 옆에 html 로: 보이고 있으면 먼저 사라지고(0.15초) 새 자리에서 생긴다(0.25초) */
function capTo(el, html) {
  if (!el) return;
  if (cOn && el === cT && cHtml === html) return;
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
  const room = puW() * 0.46, lm = Math.min(m + room, Math.max(m, vw - w - m)); // 말풍선 왼쪽에 푸리가 설 자리
  const cx = clamp(ax - w / 2, lm, Math.max(lm, vw - w - m)), cy = clamp(ay - h / 2, top0, bot0 - h);
  const opts = [
    ['below', cx, R.b + gap, R.b + gap + h <= bot0],
    // 대상이 조작 막대 아래(휴대폰 아래 탭)에 있으면 막대 위로 올린다
    ['above', cx, Math.min(R.t - gap, bot0) - h, Math.min(R.t - gap, bot0) - h >= top0],
    ['right', R.r + gap + room, cy, R.r + gap + room + w <= vw - m],
    ['left', R.l - gap - w, cy, R.l - gap - w >= lm],
  ];
  const o = opts.find((v) => v[3]);
  if (o) return { g: [o[1], o[2]], side: o[0], ax, ay };
  return { g: [clamp(R.l + 16 * K, lm, Math.max(lm, vw - w - m)), clamp(R.t + 16 * K, top0, Math.max(top0, bot0 - h))], side: 'none', ax, ay };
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
  puriTick(dt, ddx, ddy);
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
// ───────────── 푸리 ─────────────
function setPuri(x, y) { ui.puri.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`; pAt = [x, y]; }
function puriMode(m, flip) {
  if (m !== pMode) { pMode = m; ui.puri.dataset.m = m; ui.puri.style.setProperty('--n', String(PURI[m] || 1)); ui.puri.querySelector('.wt-pu-s').style.backgroundImage = `url("${new URL(`./media/puri/${m}.webp`, import.meta.url).href}")`; }
  if (flip !== pFlip) { pFlip = flip; ui.puri.classList.toggle('flip', flip); }
}
/** 푸리가 설 자리(발 가운데): 말풍선 왼쪽. 말풍선이 대상 아래에 있으면 푸리는 아래로 내려 서서 대상을 가리지 않는다 */
function puriWant() {
  if (!cOn || !cb || !ui.cap.classList.contains('show')) return null;
  const w = puW(), h = ui.cap.offsetHeight;
  const bot = Math.min(innerHeight - bottomInset(), ui.bar.getBoundingClientRect().top) - 2 * K;
  const x = Math.max(w * 0.27, cb[0] - w * 0.2);
  const y = side === 'below' ? cb[1] - 6 * K + w : cb[1] + h + 8 * K;
  return [x, clamp(y, w + 4 * K, Math.max(w + 4 * K, bot))];
}
function puriTick(dt, ddx, ddy) {
  const pu = ui.puri, want = puriWant(), w = puW();
  if (!pAt) { // 처음: 화면 왼쪽 밖에서 뛰어 들어온다
    if (!want) return;
    setPuri(reduce.matches ? want[0] : -w, want[1]); pu.classList.add('show');
  }
  const now = performance.now();
  const endStep = STEPS[cur] && STEPS[cur].end;
  if (want) {
    const dx = want[0] - pAt[0], dy = want[1] - pAt[1], d = Math.hypot(dx, dy);
    const byScroll = Math.hypot(pAt[0] + ddx - want[0], pAt[1] + ddy - want[1]) <= 3; // 스크롤이면 말풍선과 함께 붙어 간다
    if (d < 1.5 || reduce.matches || byScroll) setPuri(want[0], want[1]);
    else {
      const v = clamp(d * 4.5, 240 * K, 1300 * K) * dt / 1000, k = Math.min(1, v / d);
      setPuri(pAt[0] + dx * k, pAt[1] + dy * k);
      if (d > 6 * K) { puriMode('run', dx < 0); return; }
    }
    if (endStep) { // 끝: 두 팔을 번쩍 든 뒤 손을 흔든다
      if (!pCheer) pCheer = now;
      puriMode(now - pCheer < 1100 && !reduce.matches ? 'cheer' : 'wave', false);
    } else if (ui.txt.querySelector('b') && tailAt) puriMode('point', tailAt[0] < pAt[0]); // 누를 곳을 가리킨다
    else puriMode('talk', false);
  } else if (pMode === 'run' || !pMode) puriMode('idle', pFlip); // 말풍선이 없는 사이: 제자리에서 기다린다
  if (!endStep) pCheer = 0;
  pu.classList.toggle('hop', now < pHopT);
}
function paintRing() {
  const s = ui.ring.style, v = rb.map((n) => Math.round(n) + 'px');
  if (s.left !== v[0] || s.top !== v[1] || s.width !== v[2] || s.height !== v[3]) { s.left = v[0]; s.top = v[1]; s.width = v[2]; s.height = v[3]; }
}
function paintCap() {
  const c = ui.cap, s = c.style;
  s.left = Math.round(cb[0]) + 'px'; s.top = Math.round(cb[1]) + 'px';
  // 말풍선은 푸리가 하는 말이라 꼬리가 푸리 쪽(왼쪽, 푸리 얼굴 높이)에서 나온다
  if (c.dataset.side !== 'right') c.dataset.side = 'right';
  const h = c.offsetHeight, e = 14 * K, pw = puW();
  const face = side === 'below' ? pw * 0.3 : h + 8 * K - pw * 0.5; // 푸리 얼굴 높이 (말풍선 위쪽 기준)
  s.setProperty('--ty', Math.round(clamp(face, e, Math.max(e, h - e))) + 'px');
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
  pHopT = performance.now() + 320; // 푸리도 폴짝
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
  return `<b>${esc(nm)}</b> 눌러 볼게요! ${esc(tp.see || '')}`; // 푸리가 하는 말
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
      // 푸리의 말이 다 적히고 조금 뒤에 누른다
      if (!(await hold(reduce.matches ? 400 : ANNOUNCE + Math.max(0, typeEnd - performance.now()) + (MOB ? 900 : 350), my, st.t ? 0.5 : 0, 1))) return;
      press(fingAt);
      await sleep(reduce.matches ? 0 : 300); if (my !== tok) return;
    }
    ringHide(); capHide(); // 누르면 강조 상자·말풍선은 사라지고, 다음 대상에서 다시 생긴다
    if (away) { leaving = true; save(k + 1); } // 누르면 쪽이 바뀔 수 있으니 먼저 다음 단계를 적어 둔다
    el.click();
    await sleep(instant ? 120 : 220); if (my !== tok) return;
    if (tp.after && !instant) { await tp.after(); if (my !== tok) return; } // 누른 다음 할 일 (화면 내리기·잠깐 기다리기)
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
    const hd = st.hold || (MOB ? clamp(1575 + st.cap.length * 64, 2900, 5200) : clamp(1000 + st.cap.length * 32, 1500, 2600)); // 새 화면 설명: 푸리가 말하는 글 길이에 맞춰 1.5~2.6초
    if (!(await hold(hd, my, 0, 0.5))) return;
  }
  runTaps(my, false);
}

/** 둘러보기 끝: 덮개를 걷고 기록을 지우고 초점을 돌려준다 */
function end() {
  clear();
  if (!ui) return;
  tok++; clearTimeout(navTimer); cancelAnimationFrame(rq); clearTimeout(tm);
  if (mot) { const r = mot.res; mot = null; r(false); }
  document.removeEventListener('keydown', onKey, true);
  removeEventListener('pagehide', onHide);
  removeEventListener('resize', fit);
  if (window.visualViewport) window.visualViewport.removeEventListener('resize', fit);
  document.removeEventListener('visibilitychange', onVis);
  for (const n of [ui.blk, ui.dim, ui.ring, ui.fing, ui.cap, ui.puri, ui.bar]) n.remove();
  document.querySelectorAll('.wt-rip, #wt-px').forEach((n) => n.remove());
  clearInterval(typeTm); cHtml = '';
  const de = document.documentElement;
  de.classList.remove('wt-on', 'wt-narrow'); de.style.removeProperty('--wt-k'); de.style.removeProperty('--wt-bb'); de.style.removeProperty('--wt-pu');
  window.__dalbitTourUi = false;
  leaving = false; ui = null; rT = null; rb = null; rOn = false; cT = null; cb = null; cOn = false; fingAt = null; tailAt = null; side = 'none'; cur = -1; paused = false; pAt = null; pMode = ''; pFlip = false; pCheer = 0;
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
  const pu = Array.isArray(v.pu) && v.pu.length === 2 && v.pu.every(Number.isFinite) ? v.pu : null;
  await loadCss();
  if (!ui) {
    if (xy) fingAt = xy.slice();
    if (pu) pAt = [clamp(pu[0], 0, innerWidth), clamp(pu[1], 0, innerHeight)];
    build(v); ui.bPause.focus({ preventScroll: true });
  } else { // 앞뒤 이동 캐시(BFCache)로 되살아난 쪽: 떠날 때 모습이 아니라 방금 전 쪽에서 있던 자리로 맞춘다
    fit(); ringHide(); capHide();
    if (xy) setPtr(xy[0], xy[1]);
  }
  if (fingAt) setPtr(clamp(fingAt[0], 8, innerWidth - 8), clamp(fingAt[1], 8, innerHeight - 8));
  go(v.i);
}
export function stopTour() { end(); }
