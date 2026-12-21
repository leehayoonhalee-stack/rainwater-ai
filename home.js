// 홈 (#home, #qr): 제목 · 자료 기준 ⓘ → 화면 고르기 카드 세 장(AI 판정 · 리포트 · 관제 대시보드)
//  → 짧은 요약(판정 사례 사진 한 장 + 추천 경로 예시 숫자 세 칸) → 맨 아래 ‘30초 둘러보기’ 글 단추.
// 관제 대시보드는 같은 탭에서 연다 (팝업·새 창 없음). 판정 사례·추천 경로 카드를 누르면 관제 대시보드로 간다.
// 휴대폰(1023px 이하)의 사례는 104px 정사각 사진 + 오른쪽 글로 짧게, 데스크톱은 16:10.
// 사진 칸 비율은 CSS 로 덮어쓰지 않고 여기서 photoFrame 에 넘긴다 (빗물받이 상자 좌표가 같은 잘라내기로 계산되게).
// 판정 모델은 받지 않는다. 지도는 성동구에서 바로 시작하고(전국 지도 파일을 받지 않음), 손으로 움직이지 않는다.
// 숫자는 모두 지난 신고(신고 당시 사진) 기준이다. 지금 출동할 일처럼 쓰지 않는다.
import { $, el, GRADES, num, chip, placeName, photoFrame, openPhoto, infoDialog, cropRect, rainSafety } from './ui.js';
import { rainCheck, RAIN_POLICY_NOTE } from './rain-policy.js';
import { loadSd, routeStops, pipeline, SD_SGG } from './data.js';
import { RegionMap } from './map.js';
import { initLayers } from './layers.js';
import { SPEED_KMH, DEPOT } from './routes.js';
import { onMineChange, loadMine } from './mine.js';
let homeCountHooked = false;

const SD_CODES = ['11', SD_SGG];
let started = false, sd = null, layers = null, caseIdx = -1;
const desktopMq = window.matchMedia('(min-width: 1024px)');
const shortMq = window.matchMedia('(max-width: 1023px)');
/** 사례 사진 칸 비율: 휴대폰·태블릿은 정사각(104×104), 데스크톱은 16:10 */
const caseFrame = () => (shortMq.matches ? { frameAr: 1, fy: 0.5 } : { frameAr: 16 / 10, fy: 0.5 });

/** 이동 시간: 분 단위 정수 (예: 92분). 60분이 넘어도 분으로 적어 숫자 하나로 읽히게 한다 */
export const minutes = (km) => Math.round(km / SPEED_KMH * 60);
/** 경로 숫자 세 칸: [값, 단위, 설명] */
export function routeNums(R) {
  return [[num(R.order.length), '곳', '방문 대상'], [R.km.toFixed(1), 'km', '이동 거리'], [num(minutes(R.km)), '분', '예상 이동']];
}
export function numBlocks(box, R) {
  box.replaceChildren();
  for (const [v, u, k] of routeNums(R)) {
    const d = el('div', 'nb');
    const dd = el('dd'); dd.append(v); dd.appendChild(el('small', '', u));
    d.append(el('dt', '', k), dd);
    box.appendChild(d);
  }
}

/**
 * 홈 대표 사례 (둘러보기도 같은 곳): 우선순위 순서대로 상 등급 장소 중
 *  ① 같은 신고의 처리 결과 사진이 있고(전후 비교를 보일 수 있음) ② 16:10 칸 위쪽 65% 안에 빗물받이 상자가 들어오는 첫 곳.
 * 없으면 ②만 맞는 곳, 그것도 없으면 우선순위 1번.
 */
export function pickCase(places) {
  const fits = (p) => {
    const r = p.rep;
    if (!r || !r.thumb || !r.box || !r.ar) return false;
    const c = cropRect(r.ar, 16 / 10, r.box, 0.33);
    return (r.box[3] - c.y) / c.h <= 0.6 && (r.box[1] - c.y) / c.h >= 0.04;
  };
  const high = places.filter((p) => p.key === 'high');
  return high.find((p) => p.repAfter && fits(p)) || high.find(fits) || places[0] || null;
}
let caseP = null;
function fillCase() {
  const p = caseP || (caseP = pickCase(sd.places)); // 판정 사례 (신고 당시 대표 사진)
  const box = $('#home-case');
  if (!p) { box.hidden = true; return; }
  const r = p.rep, g = GRADES[r.key];
  const link = $('#home-case-link');
  link.href = `./ops.html?place=${encodeURIComponent(p.addr || '')}`; // 관제 대시보드에서 이 장소 창을 연다 (ops.js applyUrl)
  const fig = $('#home-case-ph');
  if (r.thumb) fig.replaceChildren(photoFrame(r.thumb, { ar: r.ar, box: r.box, key: r.key, ...caseFrame(), zoom: false, alt: '' }));
  else { const n = el('span', 'pf-none'); n.appendChild(el('span', '', '사진 없음')); fig.replaceChildren(n); } // 미리 보기 목록을 못 받으면 ‘null’ 주소를 요청하지 않는다
  const cap = $('#home-case-cap'); cap.replaceChildren();
  const l1 = el('span', 'cc-l1'); l1.appendChild(chip(r.key)); l1.appendChild(el('b', '', g.plain)); l1.appendChild(el('span', 'cc-when', '지난 신고 당시'));
  cap.appendChild(l1);
  cap.appendChild(el('span', 'cc-addr', placeName(r, true)));
  const l3 = el('span', 'cc-meta'); l3.id = 'home-case-meta'; l3.textContent = p.dong || '';
  cap.appendChild(l3);
  cap.appendChild(el('span', 'cc-go', '관제에서 보기'));
  link.setAttribute('aria-label', `판정 사례: ${placeName(r, true)}, 신고 당시 ${g.name} ${g.plain}. 관제 대시보드에서 이 장소 보기`);
  const z = $('#home-case-zoom');
  z.hidden = !r.thumb;
  z.onclick = () => { if (r.thumb) openPhoto(r.thumb, { box: r.box, key: r.key, alt: `${placeName(r, true)} 신고 당시 사진`, opener: z }); };
}
// 화면 높이·폭이 바뀌어 사진 칸 비율이 바뀌면 다시 자른다
for (const mq of [shortMq, desktopMq]) mq.addEventListener('change', () => { if (sd) fillCase(); });

/** 숫자 칸(<dl>) 대신 안내 한 줄 (<dl> 안에는 <p> 를 넣지 않는다) */
function routeWait(text, retry) {
  const w = $('#home-route-wait');
  $('#home-route').hidden = true; w.hidden = false;
  w.replaceChildren(text);
  if (retry) { const b = el('button', 'kbtn', '다시 시도'); b.type = 'button'; b.addEventListener('click', retry); w.append(' ', b); }
}
function paintRoute(st) {
  const nums = $('#home-route');
  if (st.busy) { routeWait('경로 계산 중…'); return; }
  if (st.err || !st.route || !st.route.order || !st.route.order.length) { routeWait('경로를 계산하지 못했습니다'); return; }
  const R = st.route;
  $('#home-route-wait').hidden = true; nums.hidden = false;
  numBlocks(nums, R);
  const p = caseP;
  caseIdx = p ? R.order.findIndex((o) => o.stop.items[0].rec === p) : -1;
  const meta = $('#home-case-meta');
  if (meta && caseIdx >= 0) meta.textContent = `${p.dong ? p.dong + ' · ' : ''}추천 경로 ${caseIdx + 1}번째`;
  if (layers && p) setTimeout(() => layers.markStop(p.id), 0); // 순번 표식은 경로 알림 뒤에 그려진다 (미리 보기는 이 표식만 번호와 함께 보인다)
}

async function initMini() {
  const box = $('#home-map');
  box.inert = true; // 미리 보기: 누르면 바깥 링크(추천 경로)로 간다
  const rmap = new RegionMap(box, { mode: 'browse', base: { codes: SD_CODES, sidoName: '서울특별시' }, prefetchRoads: false, label: '성동구 추천 경로 미리 보기' });
  layers = initLayers({
    rmap, info: false, declutter: 'sel', getStops: () => routeStops(sd.places), onStop: () => {},
    onRoute: (st) => {
      paintRoute(st);
      // 경로가 나오면 성동구 전체보다 실제 경로 범위에 맞춘다
      if (!st.busy && st.route && st.route.pts && st.route.pts.length > 1) rmap.setFocus(bboxOf(st.route.pts));
    },
  });
  rmap.o.onOverlays = () => layers.place();
  await rmap.go(SD_CODES, { instant: true });
  layers.set('route', true);
}
function bboxOf(pts) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; }
  return b;
}

// 10분이 지나면 홈에 다시 올 때 새로 묻는다 (오래 열어 둔 화면이 옛 비 안내를 붙들지 않게)
let rainAt = 0;
function fillRain() {
  if (Date.now() - rainAt < 10 * 60 * 1000) return;
  rainAt = Date.now();
  import('./rain.js').then(({ fetchRain }) => fetchRain('home', [{ code: 'gu', lat: DEPOT.lat, lng: DEPOT.lng }])) // 바깥 요청: Open-Meteo 에 좌표만
    .then((r) => {
      const x = r.by.get('gu');
      if (r.stale || !x || !Number.isFinite(x.mm1)) { $('#home-safety').hidden = true; throw new Error('no data'); } // 저장본으로 ‘지금’ 비를 말하지 않는다
      // 점검 주의(15mm/h) 이상이면 비 올 때 안전 수칙 카드를 띄운다 (달빗 점검 기준 · 공식 특보 아님)
      const c = rainCheck(x.mm1, Number.isFinite(x.mm3) ? x.mm3 : null);
      const box = $('#home-safety');
      if (c && (c.level === 'warn' || c.level === 'danger')) {
        box.replaceChildren(rainSafety(`지금 성동구 ${c.name} (지난 1시간 ${x.mm1.toFixed(1)}mm) · ${RAIN_POLICY_NOTE}`));
        box.hidden = false;
      } else { box.hidden = true; box.replaceChildren(); }
    })
    .catch(() => { rainAt = 0; const box = $('#home-safety'); box.hidden = true; box.replaceChildren(); }); // 실패하면 옛 ‘지금’ 경고를 남기지 않는다
}

async function start() {
  if (started) return;
  started = true;
  const msg = $('#home-msg');
  try { sd = await loadSd(); } catch (e) {
    started = false; msg.hidden = false;
    msg.replaceChildren(el('span', '', `자료를 불러오지 못했습니다. (${String((e && e.message) || e)}) `));
    const b = el('button', 'kbtn', '다시 시도'); b.type = 'button'; b.addEventListener('click', () => { msg.hidden = true; start(); }); msg.appendChild(b);
    return;
  }
  if (sd.locFailed) { // 위치 자료가 없으면 장소·경로가 0곳처럼 보인다 → ‘모름’으로 알리고 다시 받게
    msg.hidden = false; msg.replaceChildren(el('span', '', '위치 자료를 불러오지 못했습니다 '));
    const b = el('button', 'kbtn', '다시 시도'); b.type = 'button'; b.addEventListener('click', () => location.reload()); msg.appendChild(b);
  }
  // 현재 분석한 사진 수 = 지난 신고 사진 + 이 기기에서 판정해 저장한 사진 (판정을 저장할 때마다 늘어난다, 시험용 mock 제외)
  const paintCount = (items) => {
    const mineN = (items || []).filter((it) => !it.mock).reduce((n, it) => n + (Array.isArray(it.frames) ? Math.max(1, it.frames.length) : 1), 0);
    $('#home-sub').textContent = `현재 ${num(sd.s.n + mineN)}장 분석`;
  };
  paintCount([]);
  if (!homeCountHooked) { homeCountHooked = true; onMineChange(paintCount); }
  loadMine().then(paintCount).catch(() => {});
  $('#home-basis').onclick = (e) => showBasis(e.currentTarget);
  fillCase();
  startMini();
}
// 미리 보기 지도: 실패하면 ‘다시 시도’로 다시 만든다 (start() 는 한 번만 돌므로 따로 둔다)
function startMini() {
  initMini().catch(() => routeWait('지도를 불러오지 못했습니다', () => { routeWait('경로 계산 중…'); startMini(); }));
}

// ── 자료 기준 ⓘ: 사진 1,069장 → 지도 36곳 → 경로 25곳 (data.js pipeline, 홈·지도·둘러보기가 같은 함수) ──
export async function basisNodes() {
  const d = await loadSd();
  const P = d.pipe || pipeline(d.recs, d.places);
  const lead = el('p', 'bs-lead', `시민 신고 ${num(P.reports)}건의 사진 ${num(P.photos)}장을 분석했습니다.`);
  const ol = el('ol', 'bs-steps');
  const step = (n, u, t) => { const li = el('li'); const b = el('b', '', num(n)); b.appendChild(el('small', '', u)); li.append(b, el('span', '', t)); ol.appendChild(li); };
  step(P.photos, '장', '전체 사진 (신고 당시 + 처리 결과)');
  step(P.onsetPhotos, '장', '신고 당시 사진');
  step(P.locatedOnsetPhotos, '장', '위치를 확인할 수 있는 신고 당시 사진');
  step(P.mappedReports, '건', '지도에 오른 신고');
  step(P.places, '곳', `그 신고를 주소별로 묶은 장소`);
  step(P.routeTargets, '곳', '이 중 상·중 등급 — 추천 경로에 포함');
  const foot = el('p', 'bs-note', '공개 자료에서 위치가 확인되는 신고만 지도에 표시합니다. 과거 신고 사진 기준이라 지금 막힘 상태와 다를 수 있습니다.');
  return [lead, ol, foot];
}
export async function showBasis(opener) {
  let body;
  try { body = await basisNodes(); } catch (e) { body = [el('p', '', `자료를 불러오지 못했습니다. (${String((e && e.message) || e)})`)]; }
  return infoDialog({ title: '어떤 자료를 사용했나요?', body, opener, cls: 'basis' });
}

// ── 두 대시보드: 같은 사이트 안에서 같은 탭으로 연다 (새 창·팝업 없음). 돌아오기는 대시보드 왼쪽 위 ‘‹ 달빗 홈’ ──

// ── 30초 둘러보기 (tour.js 를 누를 때 받는다) ──
function startTour(opener) {
  import('./tour.js').then(({ startTour: go }) => go({ opener })).catch((e) => { console.warn(e); });
}
$('#home-tour').addEventListener('click', (e) => startTour(e.currentTarget));
/** QR 로 들어온 탭에서 한 번만 저절로 시작한다 (새로고침·뒤로 가기로 되풀이하지 않는다). 다시 보려면 ‘1분 둘러보기’ 단추를 누른다 */
function autoTour() {
  try {
    if (sessionStorage.getItem('dalbit.tour.auto') || sessionStorage.getItem('dalbit.tour')) return; // 이미 했거나 진행 중
    sessionStorage.setItem('dalbit.tour.auto', '1');
  } catch { return; } // 적어 둘 수 없으면 되풀이될 수 있으니 시작하지 않는다
  setTimeout(() => { if (location.hash === '#qr' && !window.__dalbitTourUi) startTour($('#home-tour')); }, 700);
}

// 도시 모형: 홈이 처음 보일 때 한 번만 그린다 (실패하면 기존 그림이 남는다)
let miniDone = false;
function startMiniature() {
  if (miniDone) return; miniDone = true;
  import('./miniature.js').then(({ drawMiniature }) => drawMiniature($('.city'))).catch((e) => { miniDone = false; console.warn(e); });
}
export function initHome() {}
export function showHome() {
  // QR 로 들어오면(#qr) 둘러보기 단추를 파란 큰 단추로 하고, 둘러보기를 바로 한 번 시작한다
  const qr = location.hash === '#qr';
  $('#view-home').classList.toggle('from-qr', qr);
  startMiniature(); fillRain(); // 홈 하단 요약(판정 사례·추천 경로)은 뺐다
  if (qr) autoTour();
}
