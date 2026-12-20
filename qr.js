// QR 첫 화면 (#qr): 발표 자료의 QR 로 들어온 사람이 휴대폰으로 30초~2분 안에 볼 것만 보여 준다.
//  - 핵심 숫자 · 성동구 위험 지도(추천 경로를 켜 둠, 점을 누르면 그 자리 사진과 판정) · 예시 비 · 실시간 판독 보기(재생 예시) · 미리 판정해 둔 예시 · 근거와 한계
//  - 판정 모델은 받지 않는다. 지도는 성동구에서 바로 시작하고(전국 지도 파일을 받지 않음), 도로망은 지도가 뜬 뒤에 받는다.
//  - 숫자는 모두 data/ 파일에서 그 자리에서 센다 (경로 거리·시간은 브라우저에서 계산한 추천 경로 값).
import { $, el, GRADES, ORDER, NEED, num, renderResult } from './ui.js';
import { loadSd, heatOf, pointTip, createViewer, mapAttribution, SD_SGG } from './dash.js';
import { RegionMap } from './map.js';
import { initLayers, minText } from './layers.js';
import { SPEED_KMH, DEPOT } from './routes.js';
import { loadExamples, renderExampleStrip } from './examples.js';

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
  setKpi('qk-n', num(sd.s.n), '장', '성동구 신고 사진');
  const loc = sd.recs.filter((r) => r.located);
  const rn = new Set(loc.map((r) => r.rn)).size;
  $('#qrmap-sub').textContent = `위치 공개 신고 ${num(rn)}건 · 사진 ${num(loc.length)}장`;
  const attr = mapAttribution(sd.mapIndex, sd.loc);
  if (attr) $('#qr-src-map').textContent = attr + ' · 추천 경로 도로망: © OpenStreetMap contributors';
}
function onRoute(R) {
  if (!R || R.empty || !R.order || !R.order.length) { setKpi('qk-hi', '–', '', '경로에 넣을 상·중 지점 없음'); setKpi('qk-km', '–', '', ''); return; }
  const nh = R.order.filter((x) => !x.stop.rank).length, nm = R.order.length - nh;
  setKpi('qk-hi', num(nh), '곳', `그다음 중 ${num(nm)}곳`);
  setKpi('qk-km', R.km.toFixed(1), 'km', `약 ${minText(R.km / SPEED_KMH * 60)}`);
}

// ───────────── 지도 범례 ─────────────
function fillLegend() {
  const lg = $('#qr-legend'); lg.replaceChildren();
  const row = el('div', 'ml1');
  for (const k of ORDER) { const s = el('span', 'lk c-' + k); s.appendChild(el('i')); s.append(GRADES[k].name); row.appendChild(s); }
  const tone = el('span', 'lk tone'); tone.appendChild(el('i')); tone.append('지역 색: 상·중이 많을수록 붉게'); row.appendChild(tone);
  lg.appendChild(row);
  lg.appendChild(el('p', 'ml2', '점은 주소가 공개된 신고 자리입니다. 같은 자리 사진은 모아 찍었습니다. 실제 청소차 영상의 판독 결과가 아닙니다.'));
}

// ───────────── 근거와 한계 (숫자는 자료에서 센다. 83–93% 는 ‘이 모델은’ 화면과 같은 문장) ─────────────
function fillWhy() {
  const s = sd.s, h = s.hg, body = $('#qr-why-body'); body.replaceChildren();
  const loc = sd.recs.filter((r) => r.located), rnLoc = new Set(loc.map((r) => r.rn)).size;
  const item = (title, text) => { const li = el('li'); li.appendChild(el('b', '', title)); li.append(' ' + text); body.appendChild(li); };
  item('판정한 사진', `성동구 주민 신고 사진 ${num(s.n)}장(차량 옆 카메라와 비슷한 각도로 찍힌 사진)을 이 모델로 판정했습니다. 실제 청소차 영상이 아닙니다.`);
  if (h.n) item('정확도', `팀이 눈으로 등급을 매긴 시험 사진 ${num(h.n)}장 기준, 5등급이 같은 비율 ${(100 * h.same / h.n).toFixed(1)}%(${num(h.same)}장), 청소가 필요한 ${num(h.need)}장 중 ${num(h.needFound)}장을 찾았습니다. 같은 ${num(h.need)}장을 학습 없이 쓴 상용 비전 AI들은 83–93% 찾아냈고, 우리 모델은 아직 그보다 낮습니다. 달리는 차량 영상에서 잰 정확도가 아닙니다.`);
  const exact = sd.loc && sd.loc.counts && sd.loc.counts.exact; // 위치 자료(seongdong_loc.json)에서 주소가 정확히 공개된 신고 수
  const head = exact && exact !== rnLoc ? `주소가 정확히 공개된 신고는 ${num(exact)}건뿐이고, 지도에는 그중 판정한 사진이 있는 ${num(rnLoc)}건(사진 ${num(loc.length)}장)만 찍었습니다.`
    : `주소가 정확히 공개된 신고는 ${num(rnLoc)}건(사진 ${num(loc.length)}장)뿐이라 지도에는 이것만 찍었습니다.`;
  item('위치', `${head} 나머지 ${num(s.reports - rnLoc)}건은 주소가 가려져 숫자에만 들어갑니다.`);
  item('추천 경로', `출발지 ${DEPOT.name.replace('(예시)', '')}은 실제 차고지가 아닌 예시이고, 시간은 시속 ${SPEED_KMH}km 가정입니다. 상을 먼저 모두 들른 뒤 중을 돌고, 일방통행은 고려하지 않았습니다.`);
  item('예시 비', '위험 표시가 어떻게 보이는지 보여 주려고 만든 가짜 값입니다. 실제 강수가 아닙니다. (1시간 30mm 이상이거나 3시간 60mm 이상이면 위험)');
}

// ───────────── 미리 판정해 둔 예시 ─────────────
async function fillExamples() {
  const strip = $('#qr-ex-strip'), out = $('#qr-ex-result');
  let list;
  try { list = await loadExamples(); } catch { strip.replaceChildren(el('p', 'note', '예시 사진을 불러오지 못했습니다.')); return; }
  renderExampleStrip(strip, list, (ex) => {
    renderResult(out, ex.result, { photo: ex.rec.thumb, example: { kind: ex.kind } });
    out.hidden = false;
    out.scrollIntoView({ block: 'nearest', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  });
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
    label: '성동구 위험 지도: 점을 누르면 그 자리 사진과 판정을 봅니다. 동을 누르면 확대하고, 끌어서 옮깁니다',
    regionInfo, pointTip, heatLabel: '상·중이 많을수록 붉게',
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
    only: ['route', 'rain'], labels: { rain: ['예시 비 보기', '예시'] }, fixedStart: true, demoRain: true, overlay: false, collapsed: true, onRoute,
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
        getMap: () => rmap, recs: sd.recs, feedRows: 4, watch: [$('#qr-map')],
        onPick: (r) => showOnMap(r),
      });
      live.setActive(onQr);
    })
    .catch(() => { liveP = null; $('#qr-live').replaceChildren(el('p', 'note', '실시간 판독 예시를 불러오지 못했습니다.')); });
}

export function showQr() { onQr = true; if (live) live.setActive(true); start(); }
export function hideQr() { onQr = false; if (live) live.setActive(false); viewer.close(); }
