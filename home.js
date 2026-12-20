// 홈 (#home, #qr): 제목 → 판정 사례 큰 사진 한 장(누르면 지도에서 그 장소) → 청소차 추천 경로 미리 보기와 숫자 세 칸 → 단추 두 개 → 네 칸 카드
// 판정 모델은 받지 않는다. 지도는 성동구에서 바로 시작하고(전국 지도 파일을 받지 않음), 손으로 움직이지 않는다.
// 숫자는 모두 지난 신고(신고 당시 사진) 기준이다. 지금 출동할 일처럼 쓰지 않는다.
import { $, el, GRADES, num, chip, placeName, photoFrame, openPhoto } from './ui.js';
import { loadSd, routeStops, SD_SGG } from './data.js';
import { RegionMap } from './map.js';
import { initLayers } from './layers.js';
import { SPEED_KMH, DEPOT } from './routes.js';

const SD_CODES = ['11', SD_SGG];
let started = false, sd = null, layers = null, caseIdx = -1;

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

function fillCase() {
  const p = sd.places[0]; // 우선 확인 1번 장소 (신고 당시 대표 사진)
  const box = $('#home-case');
  if (!p) { box.hidden = true; return; }
  const r = p.rep, g = GRADES[r.key];
  const link = $('#home-case-link');
  link.href = `#map-place-${p.id}`;
  const fig = $('#home-case-ph');
  if (r.thumb) fig.replaceChildren(photoFrame(r.thumb, { ar: r.ar, box: r.box, key: r.key, frameAr: 4 / 3, zoom: false, alt: '' }));
  else { const n = el('span', 'pf-none'); n.appendChild(el('span', '', '사진 없음')); fig.replaceChildren(n); } // 미리 보기 목록을 못 받으면 ‘null’ 주소를 요청하지 않는다
  const cap = $('#home-case-cap'); cap.replaceChildren();
  const l1 = el('span', 'cc-l1'); l1.appendChild(chip(r.key)); l1.appendChild(el('b', '', g.plain)); l1.appendChild(el('span', 'cc-when', '신고 당시'));
  cap.appendChild(l1);
  cap.appendChild(el('span', 'cc-addr', placeName(r, true)));
  const l3 = el('span', 'cc-meta'); l3.id = 'home-case-meta'; l3.textContent = p.dong || '';
  cap.appendChild(l3);
  cap.appendChild(el('span', 'cc-go', '지도에서 보기'));
  link.setAttribute('aria-label', `판정 사례: ${placeName(r, true)}, 신고 당시 ${g.name} ${g.plain}. 지도에서 이 장소 보기`);
  const z = $('#home-case-zoom');
  z.hidden = !r.thumb;
  z.onclick = () => { if (r.thumb) openPhoto(r.thumb, { box: r.box, key: r.key, alt: `${placeName(r, true)} 신고 당시 사진`, opener: z }); };
}

/** 숫자 칸(<dl>) 대신 안내 한 줄 (<dl> 안에는 <p> 를 넣지 않는다) */
function routeWait(text, retry) {
  const w = $('#home-route-wait');
  $('#home-route').hidden = true; w.hidden = false;
  w.replaceChildren(text);
  if (retry) { const b = el('button', 'kbtn', '다시 시도'); b.type = 'button'; b.addEventListener('click', retry); w.append(' ', b); }
}
function paintRoute(st) {
  const nums = $('#home-route'), note = $('#home-route-note');
  if (st.busy) { routeWait('경로 계산 중…'); return; }
  if (st.err || !st.route || !st.route.order || !st.route.order.length) { routeWait('경로를 계산하지 못했습니다'); return; }
  const R = st.route;
  $('#home-route-wait').hidden = true; nums.hidden = false;
  numBlocks(nums, R);
  const nh = R.order.filter((x) => !x.stop.rank).length;
  note.textContent = `상 ${nh} · 중 ${R.order.length - nh} · 시속 ${SPEED_KMH}km 가정, 작업·복귀 제외`;
  const p = sd.places[0];
  caseIdx = p ? R.order.findIndex((o) => o.stop.items[0].rec === p) : -1;
  const meta = $('#home-case-meta');
  if (meta && caseIdx >= 0) meta.textContent = `${p.dong ? p.dong + ' · ' : ''}추천 경로 ${caseIdx + 1}번째`;
  if (layers && p) setTimeout(() => layers.markStop(p.id), 0); // 순번 표식은 경로 알림 뒤에 그려진다
}

async function initMini() {
  const box = $('#home-map');
  box.inert = true; // 미리 보기: 누르면 바깥 링크(추천 경로)로 간다
  const rmap = new RegionMap(box, { mode: 'browse', base: { codes: SD_CODES, sidoName: '서울특별시' }, prefetchRoads: false, label: '성동구 추천 경로 미리 보기' });
  layers = initLayers({
    rmap, info: false, getStops: () => routeStops(sd.places), onStop: () => {},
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

// ── 네 칸 카드: 실제 값 ──
function fillCards() {
  const h = sd.s.hg;
  $('#hc-hot').textContent = `${num(sd.hot.length)}곳`;
  const top = sd.hot[0];
  $('#hc-hot-sub').textContent = top ? `${placeName({ located: true, addr: top.addrs[0] }, true)} 등` : '같은 자리 50m 안 2건 이상';
  if (h.n) {
    $('#hc-ai').textContent = `${num(h.needFound)}/${num(h.need)}장`;
    $('#hc-ai-sub').textContent = '청소 필요 사진을 찾음';
    $('#hc-ai-bar').style.width = (100 * h.needFound / h.need).toFixed(1) + '%';
  }
}
let rainDone = false;
function fillRain() {
  if (rainDone) return;
  rainDone = true;
  const v = $('#hc-rain'), sub = $('#hc-rain-sub');
  import('./rain.js').then(({ fetchRain }) => fetchRain('home', [{ code: 'gu', lat: DEPOT.lat, lng: DEPOT.lng }])) // 바깥 요청: Open-Meteo 에 좌표만
    .then((r) => {
      const x = r.by.get('gu');
      if (!x) throw new Error('no data');
      v.textContent = `${x.mm1 >= 10 ? Math.round(x.mm1) : x.mm1.toFixed(1)}mm`;
      sub.textContent = x.mm1 < 0.1 ? '지난 1시간 · 비 없음' : `지난 1시간 · 3시간 ${x.mm3.toFixed(1)}mm`;
    })
    .catch(() => { rainDone = false; v.textContent = '–'; sub.textContent = '지난 1시간 · 불러오지 못함'; });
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
  $('#home-sub').textContent = `성동구 지난 신고 사진 ${num(sd.s.n)}장 분석`;
  fillCase(); fillCards();
  startMini();
}
// 미리 보기 지도: 실패하면 ‘다시 시도’로 다시 만든다 (start() 는 한 번만 돌므로 따로 둔다)
function startMini() {
  initMini().catch(() => routeWait('지도를 불러오지 못했습니다', () => { routeWait('경로 계산 중…'); startMini(); }));
}

export function initHome() {}
export function showHome() { start(); fillRain(); }
