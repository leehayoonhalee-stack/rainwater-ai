// QR 첫 화면 (#qr): 발표 자료의 QR 로 들어온 사람이 휴대폰으로 30초~2분 안에 볼 것만 보여 준다.
//  - 핵심 숫자 · 성동구 위험 지도(추천 경로를 켜 둠, 점을 누르면 그 자리 사진과 판정) · 예시 비 · 실시간 판독 보기(재생 예시) · 미리 판정해 둔 예시 · 근거와 한계
//  - 판정 모델은 받지 않는다. 지도는 성동구에서 바로 시작하고(전국 지도 파일을 받지 않음), 도로망은 지도가 뜬 뒤에 받는다.
//  - 숫자는 모두 data/ 파일에서 그 자리에서 센다 (경로 거리·시간은 브라우저에서 계산한 추천 경로 값).
import { $, el, GRADES, ORDER, NEED, num, renderResult, donut } from './ui.js';
import { loadSd, heatOf, pointTip, createViewer, SD_SGG } from './dash.js';
import { RegionMap } from './map.js';
import { initLayers, minText } from './layers.js';
import { SPEED_KMH } from './routes.js';
import { renderGallery } from './examples.js';

const SD_CODES = ['11', SD_SGG];
const desktop = window.matchMedia('(min-width: 1024px)');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
/** 한 번 그린 뒤로 미룬다. 탭이 뒤에 있어 requestAnimationFrame 이 멈춰도 0.15초 뒤에는 넘어간다 */
const nextPaint = () => new Promise((r) => { let done = false; const go = () => { if (!done) { done = true; r(); } }; requestAnimationFrame(() => setTimeout(go, 0)); setTimeout(go, 150); });

let sd = null, rmap = null, layers = null, agg = null, points = [], started = false, live = null, liveP = null, onQr = false;
const viewer = createViewer(() => rmap, () => (sd ? sd.recs : []));

// ───────────── 지역 색 (대시보드와 같은 계산: 상·중이 많고 비율이 높을수록 붉게) ─────────────
function aggregate() {
  agg = { sido: new Map(), sgg: new Map(), dong: new Map() };
  for (const r of sd.recs) {
    for (const lk of ['sido', 'sgg', 'dong']) {
      const code = r.codes[lk]; if (!code) continue;
      let a = agg[lk].get(code); if (!a) agg[lk].set(code, (a = { n: 0, all: 0, need: 0, hm: 0, hi: 0, md: 0, judged: 0 }));
      a.all++; a.n++; if (NEED.includes(r.key)) a.need++;
      if (r.located) {
        if (r.key !== 'unknown') a.judged++;
        if (r.key === 'high') { a.hi++; a.hm++; }
        if (r.key === 'mid') { a.md++; a.hm++; }
      }
    }
  }
}
function regionInfo(lk, code) {
  const a = agg && agg[lk].get(code);
  if (!a || !a.all) return null;
  return { count: a.n, heat: heatOf(a), label: `사진 ${num(a.n)}장, 상 ${num(a.hi)}장·중 ${num(a.md)}장` };
}

// ───────────── 숫자 ─────────────
function setKpi(id, big, unit, sub) {
  const b = $(`#${id} b`); b.replaceChildren(String(big)); if (unit) b.appendChild(el('em', '', unit));
  if (sub != null) $(`#${id} small`).textContent = sub;
}
function fillNumbers() {
  setKpi('qk-n', num(sd.s.n), '장', '성동구');
  $('#qr-pie').replaceChildren(donut(sd.s.count, { compact: true }));
}
function onRoute(R) {
  if (!R || R.empty || !R.order || !R.order.length) { setKpi('qk-hi', '–', '', ''); setKpi('qk-km', '–', '', ''); return; }
  const nh = R.order.filter((x) => !x.stop.rank).length;
  setKpi('qk-hi', num(nh), '곳', '많이 막힘(상)');
  setKpi('qk-km', R.km.toFixed(1), 'km', `약 ${minText(R.km / SPEED_KMH * 60)}`);
}

// ───────────── 지도 범례 ─────────────
function fillLegend() {
  const lg = $('#qr-legend'); lg.replaceChildren();
  const row = el('div', 'ml1');
  for (const k of ORDER) { const s = el('span', 'lk c-' + k); s.appendChild(el('i')); s.append(GRADES[k].name); row.appendChild(s); }
  const tone = el('span', 'lk tone'); tone.appendChild(el('i')); tone.append('붉을수록 많이 막힘'); row.appendChild(tone);
  lg.appendChild(row);
}

// ───────────── 근거와 한계 (숫자는 자료에서 센다. 83–93% 는 ‘이 모델은’ 화면과 같은 문장) ─────────────
function fillWhy() {
  const s = sd.s, h = s.hg, body = $('#qr-why-body'); body.replaceChildren();
  const item = (title, text) => { const li = el('li'); li.appendChild(el('b', '', title)); li.append(' ' + text); body.appendChild(li); };
  item('사진', `성동구 주민 신고 사진 ${num(s.n)}장 (청소차 영상 아님)`);
  if (h.n) item('정확도', `팀 판정과 일치 ${(100 * h.same / h.n).toFixed(1)}% (${num(h.n)}장 중 ${num(h.same)}장) · 청소 필요 ${num(h.need)}장 중 ${num(h.needFound)}장 찾음`);
  item('지도', '주소가 공개된 신고만 표시');
  item('청소차 길', `출발 성동구청(예시) · 시속 ${SPEED_KMH}km 가정`);
  item('비', '예시 값');
  item('영상', '강서구 노면청소차 블랙박스 (강서구청 제공)');
}

// ───────────── 최근 판정된 이미지 ─────────────
function fillExamples() {
  const out = $('#qr-ex-result');
  renderGallery($('#qr-ex-strip'), (ex) => {
    if (ex.mine) renderResult(out, ex.result, {});
    else renderResult(out, ex.result, { photo: ex.thumb, example: true, place: ex.place });
    out.hidden = false;
    out.scrollIntoView({ block: 'nearest', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  }, { page: 8 });
}

// ───────────── 지도 ─────────────
async function showOnMap(r) {
  if (!rmap || !r.located) return;
  const st = rmap.state();
  if (st.level === 3 && st.codes[2] !== r.codes.dong) await rmap.go(SD_CODES);
  const p = rmap.points.find((x) => x.id === r.id);
  if (!p) return;
  rmap.selectPoint(p, true, 'click'); // 사진 창까지 연다
  if (!desktop.matches) $('#qr-map').scrollIntoView({ block: 'center', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
}
async function initMap() {
  rmap = new RegionMap($('#qr-map'), {
    mode: 'browse', base: { codes: SD_CODES, sidoName: '서울특별시' }, prefetchRoads: false,
    label: '성동구 막힘 지도: 점을 누르면 그 자리 사진과 판정을 봅니다. 동을 누르면 확대하고, 끌어서 옮깁니다',
    regionInfo, pointTip, heatLabel: '붉을수록 많이 막힘',
    onNavigate: () => { viewer.close(); if (layers) layers.onNavigate(); },
    onPoint: (p, how) => { if (p && how === 'click') viewer.open(p); else if (!p) viewer.close(); },
    onOverlays: () => { viewer.place(); if (layers) layers.place(); if (live) live.place(); },
  });
  $('#qr-map').classList.add('rm-dark');
  // 겹쳐 보기는 추천 경로와 예시 비만 (청소차 예시 동선·자주 막힌 곳·출발지 고르기는 전체 대시보드에서)
  layers = initLayers({
    rmap, after: $('#qr-steps'), mapBox: $('#qr-map'),
    getRecs: () => sd.recs,
    getStops: () => points.filter((r) => (r.key === 'high' || r.key === 'mid') && r.codes.sgg === SD_SGG),
    onStop: (r) => showOnMap(r),
    only: ['route', 'rain'], labels: { route: ['청소차가 갈 길'], rain: ['비 오면', '예시'] }, fixedStart: true, demoRain: true, overlay: false, collapsed: true, onRoute,
  });
  points = sd.recs.filter((r) => r.located);
  aggregate();
  rmap.setPoints(points);
  await rmap.go(SD_CODES, { instant: true });
  await nextPaint(); // 지도가 먼저 보이고 나서 도로망(경로 계산용)을 받는다
  layers.set('route', true);
}

async function start() {
  if (started) return;
  started = true;
  const msg = $('#qr-msg');
  try { sd = await loadSd(); } catch (e) {
    started = false;
    msg.hidden = false;
    msg.replaceChildren(el('span', '', `자료를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요. (${String((e && e.message) || e)}) `));
    const b = el('button', 'kbtn', '다시 시도'); b.type = 'button'; b.addEventListener('click', () => { msg.hidden = true; start(); }); msg.appendChild(b);
    return;
  }
  fillNumbers(); fillLegend(); fillWhy();
  await nextPaint();
  try { await initMap(); } finally { fillExamples(); lazyLive(); }
}

// ───────────── 실시간 판독 보기 (livefeed.js): 첫 화면이 다 뜬 뒤, 브라우저가 한가할 때 따로 받는다 ─────────────
// 판정 모델은 받지 않는다. 저장된 판정 결과와 이미 받은 도로망만 쓴다. 청소차는 위 지도 위를 달린다.
function lazyLive() {
  if (liveP) return;
  const idle = window.requestIdleCallback ? (f) => window.requestIdleCallback(f, { timeout: 1500 }) : (f) => setTimeout(f, 400);
  liveP = new Promise((res) => idle(res))
    .then(() => import('./livefeed.js'))
    .then(({ createLiveFeed }) => {
      live = createLiveFeed($('#qr-live'), {
        getMap: () => rmap, recs: sd.recs, feedRows: 4, watch: [$('#qr-map')], pipMq: '(max-width: 1023px)',
        onPick: (r) => showOnMap(r),
      });
      live.setActive(onQr);
    })
    .catch(() => { liveP = null; $('#qr-live').replaceChildren(el('p', 'note', '불러오지 못했습니다.')); });
}

export function showQr() { onQr = true; if (live) live.setActive(true); start(); }
export function hideQr() { onQr = false; if (live) live.setActive(false); viewer.close(); }
