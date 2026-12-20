// 예상 대시보드 (dashboard.html, 따로 여는 쪽): 위 = 녹화 영상(강서구청 제공, 계속 반복 재생) · 아래 = 신고 사진을 한 장씩 판별 → 지도·목록·숫자에 쌓인다. 영상과 사진은 다른 자료다.
//  · 새로 판정하지 않는다: 사진 등급·상자는 data/seongdong.json 에 저장된 모델 판정 결과를 신고일 순서대로 다시 보여 줄 뿐이다.
//    판정 모델을 받지 않는다. 실제 출동 정보가 아니다.
//  · 지도: 서울특별시(25개 구) → 구 → 동. ‘위로’·이동 경로(서울특별시 › 성동구 › 동)·브라우저 뒤로 가기로 한 단계씩 올라간다.
//    판정 자료는 성동구(와 내 사진의 위치)에만 있다. 다른 구는 ‘자료 없음’으로 회색이다 (값을 만들어 넣지 않는다).
//  · 내 사진: 앱(./#judge)에서 판정해 저장하면 같은 기기의 저장소(IndexedDB)에서 읽어 목록 맨 위와 지도 점(흰 가운데 점)에 올린다
//    (BroadcastChannel 알림 + 화면이 보일 때 4초마다 확인). 바깥 서버로 보내지 않는다.
//    공개 자료 집계(판정 수·등급·동 순위·지도 색·요약)는 재생 기록(S.judged)만 센다. 내 사진은 S.mineList 에 따로 두고 ‘내 판정 N장’으로만 센다.
//    개발용 가짜 판정(it.mock)은 이 화면 주소에도 ?mock 이 있을 때만 내 사진으로 보인다.
//  · 화면이 가려지면(다른 탭) 멈추고, 동작 줄이기 설정이면 자동으로 넘기지 않는다(‘다음’으로 한 장씩).
import { $, el, GRADES, ORDER, NEED, num, chip, photoFrame, placeName, infoDialog, hubBack } from './ui.js';
import { loadSd, pipeline, heatOf, dateText, myRecord, SD_SGG } from './data.js';
import { project } from './map.js';
import { DashboardMap } from './dashboard-map.js';
import { gradeCounts, unknownReasons, replayPairs } from './dashboard-insights.js';
import { findHotspots } from './hotspots.js';
import { allItems } from './db.js';
import { mountViewToggle } from './viewmode.js';

hubBack(document.getElementById('hub-back')); // 머리 맨 왼쪽 ‘← 달빗 홈’ (따로 된 창이면 ‘닫기’)

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const desktop = window.matchMedia('(min-width: 1024px)');
const shortDesktop = window.matchMedia('(min-width: 1024px) and (max-height: 800px)');
const STEP_MS = 2500; // 1배속에서 사진 한 장 간격
const RANK = { high: 4, mid: 3, capped: 2, unknown: 1, low: 0 };
const SEOUL = ['11'];
const MOCK = new URLSearchParams(location.search).get('mock');

const S = {
  sd: null, order: [], idx: 0, judged: [], feed: [], mineList: [], mine: new Map(), baseline: null,
  playing: !reduceMotion.matches, speed: 1, timer: 0, show: new Set(ORDER), sel: null, pulses: [], // 기본 1배속 (둘러보기에서만 4배속으로 바꿔 보여 준다)
  effects: new Set(), epoch: 0, pairRn: null, showAddresses: false,
};
let rmap = null;

// ───────────── 자료 ─────────────
/** 재생 순서: 위치가 확인된 신고 당시 사진(지도에 오르는 사진)을 신고일 → 신고번호 순으로 */
function buildOrder(sd) {
  const list = sd.recs.filter((r) => r.src === 'sd' && r.k === '신고당시' && r.located);
  return list.sort((a, b) => (a.rdate || '').localeCompare(b.rdate || '') || String(a.rn).localeCompare(String(b.rn), 'ko', { numeric: true }));
}
const shortAddr = (r) => (r.mine && !r.addr ? '위치 확인 전' : placeName(r, true) || r.addr || '위치 미상');
const afterOf = (r) => (S.sd && r.rn ? S.sd.recs.find((x) => x.rn === r.rn && x.k === '처리결과') : null);

// ───────────── 숫자 · 막대 ─────────────
// 진행도는 재생 원본 기준. 공개 수치·순위·비교는 선택한 신고 당시 등급만 센다.
const included = (r) => S.show.has(r.key);
const shown = () => S.judged.filter(included);
const filtered = () => S.show.size !== ORDER.length;
function paintCounts() {
  const records = shown(), c = gradeCounts(records), n = records.length;
  const mine = S.mineList.filter(included).length;
  const box = $('#dh-count'); box.replaceChildren();
  const tot = el('span', 'dh-n'); tot.append(filtered() ? '표시 ' : '판정 '); tot.appendChild(el('b', '', num(n))); tot.append('장');
  box.appendChild(tot);
  for (const k of ORDER) {
    const s = el('span', 'dh-n c-' + k); s.appendChild(el('i', 'dh-dot')); s.append(GRADES[k].name + ' '); s.appendChild(el('b', '', num(c[k])));
    box.appendChild(s);
  }
  if (mine) box.appendChild(el('span', 'dh-n dh-n-mine', `이 기기 ${num(mine)}장 · 집계 제외`));
  const bar = $('#dh-stack');
  if (!bar.firstChild) for (const k of ORDER) { const i = el('i', 'c-' + k); i.dataset.k = k; bar.appendChild(i); }
  for (const i of bar.children) i.style.flexGrow = String(n ? c[i.dataset.k] : 0);
  bar.setAttribute('aria-label', `판정 등급 구성: ${ORDER.map((k) => `${GRADES[k].name} ${c[k]}장`).join(', ')}`);
  $('#dh-st-n').textContent = [`${num(n)}장`, mine ? `이 기기 ${num(mine)}` : ''].filter(Boolean).join(' · ');
  $('#dh-progress').textContent = `${S.idx}/${S.order.length}`;
  const stream = $('#dh-stream');
  const empty = stream.querySelector('.dh-empty');
  if (S.feed.length && !n && !mine) {
    if (!empty) stream.appendChild(el('li', 'dh-empty', '선택 등급 없음'));
  } else if (S.feed.length) empty?.remove();
  // 신고일 순서 막대
  const rg = $('#dh-range');
  rg.max = String(S.order.length); rg.value = String(S.idx);
  const last = S.idx ? S.order[S.idx - 1] : null;
  $('#dh-range-o').textContent = last ? `${dateText(last.rdate) || '날짜 모름'} 신고까지 · ${S.idx}/${S.order.length}장` : `시작 전 · 0/${S.order.length}장`;
  rg.setAttribute('aria-valuetext', $('#dh-range-o').textContent);
}

function paintMonths() {
  const box = $('#dh-months'); box.replaceChildren();
  const months = new Map();
  S.order.forEach((r, i) => { const ym = (r.rdate || r.d || '').slice(0, 6); if (ym.length === 6 && !months.has(ym)) months.set(ym, i); });
  const years = new Set([...months.keys()].map((ym) => ym.slice(0, 4)));
  for (const [ym, i] of months) {
    // 좁은 막대에서도 겹치지 않게 짧게: 한 해 안이면 ‘11월’, 해가 넘어가면 ‘’27.1월’
    const tick = el('span', '', `${years.size > 1 ? `’${ym.slice(2, 4)}.` : ''}${Number(ym.slice(4))}월`);
    const at = i / Math.max(1, S.order.length);
    tick.style.left = `${100 * at}%`;
    if (at > 0.9) tick.classList.add('end'); // 오른쪽 끝 눈금은 왼쪽으로 글자를 단다
    tick.title = `${ym.slice(0, 4)}년 ${Number(ym.slice(4))}월 첫 신고`;
    box.appendChild(tick);
  }
}

// 공용 photoFrame은 원본 비율을 알면 이미지 로드 전에 상자 좌표를 만든다.
// 대시보드에서는 실제 사진을 받은 뒤에만 상자와 확대 동작을 노출한다.
function dashboardPhoto(r, alt, { lazy = false, zoom = false } = {}) {
  const missing = () => el('span', 'pf-none', '사진 없음');
  if (!r?.thumb) return missing();
  const frame = photoFrame(r.thumb, { ar: r.ar, box: r.box, key: r.key, frameAr: 4 / 3, alt, lazy, zoom });
  const img = frame.querySelector('img'), box = frame.querySelector('.pf-bx');
  if (!lazy) img.fetchPriority = 'high';
  if (box) box.hidden = true;
  if (zoom) frame.disabled = true;
  const ready = () => {
    if (!img.naturalWidth) { frame.replaceWith(missing()); return; }
    if (box) box.hidden = false;
    if (zoom) frame.disabled = false;
  };
  if (img.complete) {
    if (!img.naturalWidth) return missing();
    ready();
  } else {
    img.addEventListener('load', ready, { once: true });
    img.addEventListener('error', () => frame.replaceWith(missing()), { once: true });
  }
  return frame;
}

function paintPairs(move = 0) {
  const p = replayPairs(S.sd?.recs || [], shown());
  p.pairs ||= []; // 오래된 캐시의 insights 모듈과 섞여도 멈추지 않게
  let i = p.pairs.findIndex(({ at }) => at.rn === S.pairRn);
  if (i < 0) { i = p.n - 1; S.pairRn = null; }
  if (move && p.n) {
    i = (i + move + p.n) % p.n;
    S.pairRn = p.pairs[i].at.rn;
  }
  $('#dh-pair-n').textContent = `${i + 1} / ${p.n}`;
  $('#dh-prev-pair').disabled = $('#dh-next-pair').disabled = p.n < 2;
  const stats = $('#dh-pair-stats'); stats.replaceChildren();
  const bar = el('div', 'dh-pair-bar');
  const labels = el('div', 'dh-pair-labels');
  const names = { better: '나아짐', same: '같음', worse: '더 막힘', other: '보류' };
  for (const k of Object.keys(names)) {
    if (k !== 'other') {
      const segment = el('i', 'dh-pair-' + k); segment.style.flexGrow = String(p[k]); bar.appendChild(segment);
    }
    labels.appendChild(el('span', 'dh-pair-' + k, `${names[k]} ${num(p[k])}`));
  }
  bar.setAttribute('aria-hidden', 'true');
  stats.append(bar, labels);
  const latest = $('#dh-pair-latest'), pair = p.pairs[i];
  const rn = pair ? String(pair.at.rn) : '';
  if (latest.dataset.rn === rn) return;
  latest.dataset.rn = rn;
  latest.replaceChildren();
  if (!pair) { latest.appendChild(el('p', 'dh-empty', '비교 사례 없음')); return; }
  const { at, after, result } = pair;
  for (const [r, label] of [[at, '신고 당시'], [after, '처리 결과']]) {
    const fig = el('figure', 'dh-fig');
    fig.appendChild(dashboardPhoto(r, `${r.rn}번 ${label}`, { zoom: true }));
    const caption = el('figcaption', '', label + ' '); caption.appendChild(chip(r.key)); fig.appendChild(caption);
    latest.appendChild(fig);
  }
  latest.appendChild(el('p', 'dh-pair-caption', `${at.rn}번 · ${result === 'other' ? '비교 보류' : names[result]}`));
}
$('#dh-prev-pair').addEventListener('click', () => paintPairs(-1));
$('#dh-next-pair').addEventListener('click', () => paintPairs(1));

// ───────────── 방금 판정된 사진 (목록) ─────────────
function streamItem(r, fresh) {
  const li = el('li', 'dh-si c-' + r.key + (fresh ? ' new' : '') + (S.show.has(r.key) ? '' : ' off'));
  li.dataset.id = r.id;
  const b = el('button', 'dh-it'); b.type = 'button';
  const ph = el('span', 'dh-ph');
  ph.appendChild(dashboardPhoto(r, '', { lazy: true }));
  b.appendChild(ph);
  const t = el('span', 'dh-it-t');
  const l1 = el('span', 'dh-l1'); l1.append(chip(r.key), el('i', 'dh-judging', '판별 중…'));
  t.appendChild(l1);
  t.appendChild(el('span', 'dh-ad', shortAddr(r)));
  // 출처: 성동구 지난 신고 사진 · 이 기기에서 새로 판정한 사진 (녹화 영상에서 꺼낸 장면이 아니다)
  t.appendChild(el('span', 'dh-source', r.mine ? '이 기기 새 판정' : '신고 사진'));
  if (!r.mine && r.rdate) t.appendChild(el('span', 'dh-meta', dateText(r.rdate)));
  b.appendChild(t);
  b.setAttribute('aria-label', `${shortAddr(r)}, ${GRADES[r.key].name}, ${r.mine ? '이 기기 새 판정' : '신고 사진'}. 누르면 자세히`);
  b.addEventListener('click', () => select(r, b));
  li.appendChild(b);
  return li;
}
function renderStream() {
  const ol = $('#dh-stream'); ol.replaceChildren();
  for (let i = S.feed.length - 1; i >= 0; i--) ol.appendChild(streamItem(S.feed[i], false));
  if (!S.feed.length) ol.appendChild(el('li', 'dh-empty', S.playing ? '곧 시작…' : '‘재생’을 누르세요'));
  markNow();
}
/** 맨 위(보이는 것 중 가장 최근) 한 장을 크게: ‘지금 판별한 사진’ */
function markNow() {
  const ol = $('#dh-stream');
  for (const o of ol.querySelectorAll('.now')) o.classList.remove('now');
  ol.querySelector('.dh-si:not(.off)')?.classList.add('now');
}
function pushStream(r) {
  const ol = $('#dh-stream');
  const e = ol.querySelector('.dh-empty'); if (e) e.remove();
  for (const o of ol.querySelectorAll('.new')) o.classList.remove('new');
  const atStart = ol.scrollTop < 60 && ol.scrollLeft < 60; // 사용자가 내려(넘겨) 보고 있으면 자리를 그대로 둔다
  const li = streamItem(r, true);
  ol.prepend(li);
  markNow();
  // 들어온 사진: 잠깐 ‘판별 중…’ → 등급·상자가 나타난다 (동작 줄이기면 바로)
  if (!reduceMotion.matches) {
    li.classList.add('judging');
    setTimeout(() => li.classList.remove('judging'), Math.max(250, 700 / S.speed));
  }
  if (atStart) { ol.scrollTop = 0; ol.scrollLeft = 0; }
  return li;
}

// ───────────── 지도 ─────────────
const dataSggs = () => { const s = new Set([SD_SGG]); for (const r of S.judged) if (r.codes && r.codes.sgg) s.add(String(r.codes.sgg)); return s; };
function agg(level, code) {
  let n = 0, hi = 0, md = 0, need = 0;
  for (const r of shown()) {
    const c = r.codes || {};
    if (String(level === 'sido' ? (c.sido || String(c.sgg || '').slice(0, 2)) : level === 'sgg' ? c.sgg : c.dong) !== String(code)) continue;
    n++; if (r.key === 'high') hi++; if (r.key === 'mid') md++; if (NEED.includes(r.key)) need++;
  }
  return { n, hi, md, need };
}
function regionInfo(lk, code) {
  if (lk === 'sgg' && !dataSggs().has(String(code))) return { label: '자료 없음' };
  if (lk === 'dong' && rmap && rmap.st && rmap.st.g && !dataSggs().has(String(rmap.st.g.code))) return { label: '자료 없음' };
  const a = agg(lk, code);
  if (!a.n) return { label: filtered() ? '선택 등급 없음' : '아직 판정 없음' };
  return { count: a.n, heat: heatOf({ hm: a.hi + a.md, hi: a.hi, md: a.md, judged: a.n }) * (lk === 'dong' ? 0.45 : 0.3), label: `판정 ${a.n}장 · 상 ${a.hi} · 중 ${a.md}` };
}
/** 자료가 없는 구·동은 회색 + 말풍선(title) ‘자료 없음’ */
function markNoData() {
  if (!rmap || !rmap.st) return;
  const lvl = rmap.st.level, ds = dataSggs();
  const inNoData = lvl >= 2 && rmap.st.g && !ds.has(String(rmap.st.g.code));
  for (const p of rmap.gReg.children) {
    const no = lvl === 1 ? !ds.has(String(p.dataset.code)) : inNoData;
    p.classList.toggle('nodata', no);
    let t = p.querySelector('title');
    if (!t) { t = document.createElementNS('http://www.w3.org/2000/svg', 'title'); p.appendChild(t); }
    t.textContent = p.getAttribute('aria-label') || '';
  }
  $('#dh-map').classList.toggle('in-nodata', !!inNoData);
}
function repaintMap() {
  if (!rmap || !rmap.st) return;
  rmap.paint(); markNoData();
  const lvl = rmap.st.level;
  // 구 단위(서울특별시)에서는 점 대신 구 위에 판정 수를 단다. 구 안으로 들어가면 점(가까우면 묶음)
  const pts = lvl >= 2 ? contextRecords().concat(contextMine()).filter((r) => r.lat != null).map(pointOf) : [];
  const selId = S.sel && S.sel.id;
  rmap.setPoints(pts);
  if (selId) { const p = pts.find((x) => x.id === selId); if (p) rmap.selectPoint(p, false); }
  paintGuBadge();
}
const ptCache = new Map();
function pointOf(r) {
  let p = ptCache.get(r.id);
  if (!p || p.lat !== r.lat || p.lng !== r.lng) { p = { id: r.id, lat: r.lat, lng: r.lng, key: r.key, mine: !!r.mine, rec: r }; ptCache.set(r.id, p); }
  p.key = r.key;
  return p;
}
let guBadge = null;
function paintGuBadge() {
  if (!rmap || !rmap.st) return;
  if (!guBadge) { guBadge = el('button', 'dh-gu'); guBadge.type = 'button'; guBadge.addEventListener('click', () => rmap.go([SEOUL[0], SD_SGG])); rmap.marks.appendChild(guBadge); }
  const f = rmap.st.level === 1 && rmap.st.sgg ? rmap.st.sgg.byCode.get(SD_SGG) : null;
  guBadge.hidden = !f;
  if (!f) return;
  const a = agg('sgg', SD_SGG);
  guBadge.replaceChildren(el('b', '', f.name), el('span', '', a.n ? `${filtered() ? '표시' : '판정'} ${num(a.n)}장 · 점검 필요 ${num(a.need)}` : filtered() ? '선택 등급 없음' : '판정 대기'));
  guBadge.setAttribute('aria-label', `${f.name}: 판정 ${a.n}장, 점검 필요 ${a.need}장. 누르면 ${f.name} 동별로 봅니다`);
  placeGuBadge();
}
function placeGuBadge() {
  if (!guBadge || guBadge.hidden || !rmap.st || !rmap.st.sgg) return;
  const f = rmap.st.sgg.byCode.get(SD_SGG); if (!f) return;
  const [x, y] = f.lp || [(f.bbox[0] + f.bbox[2]) / 2, (f.bbox[1] + f.bbox[3]) / 2];
  const [px, py] = rmap.toPx(x, y);
  guBadge.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
}
/** 새 판정 한 장: 그 자리(구 단위면 성동구 위)에서 등급 색 고리가 한 번 퍼진다 */
function pulse(r) {
  if (!rmap || !rmap.st || r.lat == null || !NEED.includes(r.key) || reduceMotion.matches || !S.show.has(r.key)) return;
  let x, y;
  if (rmap.st.level <= 1) {
    const f = rmap.st.sgg && rmap.st.sgg.byCode.get(String((r.codes && r.codes.sgg) || SD_SGG));
    if (!f) return;
    [x, y] = f.lp || [(f.bbox[0] + f.bbox[2]) / 2, (f.bbox[1] + f.bbox[3]) / 2];
    const path = rmap.gReg.querySelector(`[data-code="${f.code}"]`);
    if (path && !reduceMotion.matches) { path.classList.remove('flash'); void path.getBoundingClientRect(); path.classList.add('flash'); }
  } else [x, y] = project(r.lng, r.lat);
  const d = el('span', 'dh-pulse c-' + r.key); d.setAttribute('aria-hidden', 'true');
  rmap.marks.appendChild(d);
  const p = { x, y, el: d }; S.pulses.push(p); placePulses();
  setTimeout(() => { d.remove(); S.pulses = S.pulses.filter((q) => q !== p); }, 650);
}
function placePulses() {
  for (const p of S.pulses) { const [px, py] = rmap.toPx(p.x, p.y); p.el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`; }
}

// 지도 이동을 브라우저 기록에 남긴다: 뒤로 가기 = 한 단계 위로 (같은 주소 안이라 다른 화면으로 넘어가지 않는다)
function onNavigate(st) {
  cancelEffects();
  S.showAddresses = false;
  rmap.hideNoData?.(true);
  if (S.sel && (st.level < 3 || String(S.sel.codes?.dong) !== String(st.d?.code))) closeDetail();
  const key = st.codes.join('/');
  const cur = history.state && history.state.dh;
  if (cur === undefined || cur === null) history.replaceState({ dh: key }, '');
  else if (cur !== key) { if (st.auto) history.replaceState({ ...history.state, dh: key }, ''); else history.pushState({ dh: key }, ''); } // 줌아웃으로 오른 단계는 기록을 쌓지 않는다
  paintResults();
}
window.addEventListener('popstate', (e) => {
  if (!rmap) return;
  const key = e.state && e.state.dh;
  rmap.go(typeof key === 'string' ? key.split('/') : SEOUL); // '' = 대한민국
});

// ───────────── 먼저 확인할 곳 · 동별 순위 ─────────────
function inContext(list) {
  const st = rmap?.st;
  if (!st || st.level <= 1) return list.filter((r) => String(r.codes?.sgg) === SD_SGG);
  return list.filter((r) => String(r.codes?.sgg) === String(st.g?.code) && (st.level < 3 || String(r.codes?.dong) === String(st.d?.code)));
}
/** 지도 범위 안의 재생 기록 (공개 자료 집계는 이것만) */
const contextRecords = () => inContext(shown());
/** 지도 범위 안의 내 사진 (점으로만 보이고 집계에는 넣지 않는다) */
const contextMine = () => inContext(S.mineList.filter(included));
function paintTop() {
  const st = rmap?.st, records = contextRecords(), c = gradeCounts(records);
  const dong = st?.level === 3, city = !st || st.level <= 1; // 대한민국·시·도 화면은 성동구 요약
  const name = dong ? st.d.name : city ? '성동구' : st.g.name;
  // 동을 골랐을 때만 동 이름을 붙인다. 서울·구·대한민국 화면은 그냥 ‘누적 요약’
  $('#dh-top-t').textContent = dong ? `${name} ${filtered() ? '선택 등급' : '현황'}` : (filtered() ? '선택 등급 요약' : '누적 요약');
  const go = $('#dh-context-go');
  go.hidden = dong;
  go.textContent = city ? '동별로 보기 →' : S.showAddresses ? '동별 순위' : '우선 주소';
  const context = $('#dh-context'); context.replaceChildren();
  context.appendChild(el('p', 'dh-summary', `${filtered() ? '표시' : '판정'} ${num(records.length)}장 · 점검 필요 ${num(c.high + c.mid + c.capped)}장`));
  const split = el('div', 'dh-local-split');
  for (const k of ORDER) {
    const seg = el('span', 'c-' + k, `${GRADES[k].name} ${c[k]}`);
    const dot = el('i', 'dh-dot'); seg.prepend(dot); split.appendChild(seg);
  }
  context.appendChild(split);
  if (dong) {
    const ratio = el('div', 'dh-stack');
    ratio.setAttribute('role', 'img');
    ratio.setAttribute('aria-label', `${name} 등급 비율: ${ORDER.map((k) => `${GRADES[k].name} ${records.length ? Math.round(100 * c[k] / records.length) : 0}%`).join(', ')}`);
    for (const k of ORDER) { const segment = el('i', 'c-' + k); segment.style.flexGrow = String(c[k]); ratio.appendChild(segment); }
    context.appendChild(ratio);
    const hot = findHotspots(shown());
    const n = hot.filter((h) => h.reports.some((r) => r.recs.some((rec) => String(rec.codes?.dong) === String(st.d.code)))).length;
    context.appendChild(el('p', 'dh-hot-count', `신고 집중 ${num(n)}곳`));
  }
  const by = new Map();
  for (const r of records) {
    if (r.lat == null) continue;
    const k = r.addr || r.id;
    const g = by.get(k) || { r, n: 0, rank: -1, last: '' };
    g.n++; if (RANK[r.key] > g.rank) { g.rank = RANK[r.key]; g.r = r; }
    if ((r.rdate || '') > g.last) g.last = r.rdate || '';
    by.set(k, g);
  }
  const list = [...by.values()].sort((a, b) => b.rank - a.rank || b.n - a.n || b.last.localeCompare(a.last)).slice(0, dong ? by.size : 5);
  const ol = $('#dh-top5'); ol.replaceChildren();
  $('#dh-addr-card').hidden = city || (!dong && !S.showAddresses);
  $('#dh-address-t').textContent = dong ? '이 동의 우선 확인 주소' : '먼저 확인할 곳 · 상위 5곳';
  ol.setAttribute('aria-label', dong ? `${name} 우선 확인 주소` : `${name} 먼저 확인할 곳 상위 5곳`);
  if (!list.length) { ol.appendChild(el('li', 'dh-empty', '표시할 주소 없음')); return; }
  list.forEach((g, i) => {
    const li = el('li');
    const b = el('button', 'dh-tr c-' + g.r.key); b.type = 'button';
    b.appendChild(el('span', 'dh-tn', String(i + 1)));
    b.appendChild(chip(g.r.key));
    const t = el('span', 'dh-tt');
    t.append(el('b', '', shortAddr(g.r)), el('span', '', [g.r.dong, `판정 ${g.n}장`, g.last ? `최근 신고 ${dateText(g.last)}` : (g.r.mine ? '내 사진' : '')].filter(Boolean).join(' · ')));
    b.appendChild(t); b.addEventListener('click', () => select(g.r, b));
    li.appendChild(b); ol.appendChild(li);
  });
}
function dongRanks(sggCode = rmap?.st?.g?.code || SD_SGG) {
  const by = new Map(), st = rmap?.st;
  const sgg = sggCode;
  // 재생 전에도 성동구 전체 동의 0 막대를 보여 주고, 값은 판정된 사진만 센다.
  for (const f of (!filtered() && String(st?.g?.code) === String(sgg) ? st?.dong?.features || [] : [])) by.set(f.code, { code: f.code, sgg, name: f.name, n: 0, hi: 0, md: 0, need: 0 });
  for (const r of shown()) {
    const code = r.codes?.dong;
    if (!code || !r.dong || String(r.codes.sgg) !== String(sgg)) continue;
    const g = by.get(String(code)) || { code: String(code), sgg, name: r.dong, n: 0, hi: 0, md: 0, need: 0 };
    g.n++; if (r.key === 'high') g.hi++; if (r.key === 'mid') g.md++; if (NEED.includes(r.key)) g.need++;
    by.set(String(code), g);
  }
  return [...by.values()].sort((a, b) => (b.hi + b.md) - (a.hi + a.md) || b.hi - a.hi || b.need - a.need || b.n - a.n || a.name.localeCompare(b.name, 'ko'));
}
$('#dh-context-go').addEventListener('click', () => {
  if (rmap?.st?.level !== 2) { rmap?.go([SEOUL[0], SD_SGG]); return; }
  S.showAddresses = !S.showAddresses;
  paintTop(); paintRank();
});
const rankAll = $('#dh-rank-all');
rankAll.addEventListener('click', () => {
  rankAll.setAttribute('aria-expanded', String(rankAll.getAttribute('aria-expanded') !== 'true'));
  paintRank();
  $('#dh-rank').scrollTop = 0;
});
shortDesktop.addEventListener('change', paintRank);
function paintRank() {
  const box = $('#dh-rank'), card = box.closest('.dh-card');
  card.hidden = rmap?.st?.level === 3 || S.showAddresses;
  if (card.hidden) return;
  const limit = shortDesktop.matches ? 3 : 5;
  const list = dongRanks();
  rankAll.hidden = list.length <= limit;
  if (rankAll.hidden) rankAll.setAttribute('aria-expanded', 'false');
  const expanded = rankAll.getAttribute('aria-expanded') === 'true';
  rankAll.textContent = expanded ? '접기' : '전체 보기';
  $('#dh-rank-t').textContent = expanded || rankAll.hidden ? '동별 순위' : `상위 ${limit}개 동`;
  box.replaceChildren();
  if (!list.length) { box.appendChild(el('p', 'dh-empty', '표시할 동 없음')); return; }
  const max = Math.max(1, ...list.map((g) => g.hi + g.md));
  for (const g of expanded ? list : list.slice(0, limit)) {
    const b = el('button', 'dh-rank-row'); b.type = 'button';
    b.setAttribute('aria-label', `${g.name}: 상 ${g.hi}, 중 ${g.md}, 점검 필요 ${g.need}, 판정 ${g.n}장. 동 지도로 보기`);
    const head = el('span', 'dh-rank-head'); head.append(el('b', '', g.name), el('span', '', `상 ${g.hi} · 중 ${g.md} / ${g.n}장`));
    const track = el('span', 'dh-rank-track');
    for (const [key, n] of [['high', g.hi], ['mid', g.md]]) { const bar = el('i', 'c-' + key); bar.style.width = `${100 * n / max}%`; track.appendChild(bar); }
    b.append(head, track);
    b.addEventListener('click', () => rmap?.go([SEOUL[0], String(g.sgg), String(g.code)])); box.appendChild(b);
  }
}

// ───────────── 고른 곳 자세히 ─────────────
let selOpener = null;
function select(r, opener) {
  S.sel = r; selOpener = opener || null;
  const box = $('#dh-detail'); box.hidden = false; box.replaceChildren();
  const h = el('header', 'dh-ch');
  const t = el('h2', '', shortAddr(r)); t.id = 'dh-dt-t';
  const x = el('button', 'dh-x'); x.type = 'button'; x.setAttribute('aria-label', '자세히 닫기');
  x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  x.addEventListener('click', closeDetail);
  h.append(t, x); box.appendChild(h);
  const l1 = el('p', 'dh-l1'); l1.append(chip(r.key), el('span', 'dh-source', r.mine ? '이 기기 새 판정' : '신고 사진')); box.appendChild(l1);
  box.appendChild(el('p', 'dh-meta', [r.dong, r.rdate ? dateText(r.rdate) : '', r.rn ? `${r.rn}번` : ''].filter(Boolean).join(' · ')));
  const pair = el('div', 'dh-pair');
  const fig = (rec, label) => {
    const f = el('figure', 'dh-fig');
    f.appendChild(dashboardPhoto(rec, `${shortAddr(r)} ${label} 사진`, { zoom: true }));
    const c = el('figcaption'); c.append(el('span', '', label)); if (rec) c.appendChild(chip(rec.key)); f.appendChild(c);
    return f;
  };
  pair.appendChild(fig(r, r.mine ? '내 사진' : '신고 당시'));
  const af = r.mine ? null : afterOf(r);
  if (af) pair.appendChild(fig(af, '처리 결과'));
  box.appendChild(pair);
  // 지도: 그 동으로 옮겨 그 점을 고른다
  if (rmap && r.lat != null && r.codes && r.codes.dong) {
    const want = [SEOUL[0], String(r.codes.sgg || SD_SGG), String(r.codes.dong)];
    const cur = rmap.state().codes.join('/');
    if (cur !== want.join('/')) rmap.go(want).then(() => { const pt = rmap.points.find((q) => q.id === r.id); if (pt) rmap.selectPoint(pt, false); });
    else { const pt = rmap.points.find((q) => q.id === r.id); if (pt) rmap.selectPoint(pt, false); }
  }
  if (!desktop.matches) box.scrollIntoView({ block: 'nearest', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
  x.focus({ preventScroll: !!desktop.matches });
}
function closeDetail() {
  const box = $('#dh-detail'); if (box.hidden) return;
  box.hidden = true; box.replaceChildren(); S.sel = null;
  if (rmap) rmap.selectPoint(null, false);
  if (selOpener && selOpener.isConnected) selOpener.focus({ preventScroll: true });
}

// ───────────── 진행 ─────────────
function paintResults() { paintCounts(); paintTop(); paintRank(); paintPairs(); repaintMap(); }
function cancelEffects() {
  S.epoch++;
  for (const effect of S.effects) { effect.animation.cancel(); effect.dot.remove(); }
  S.effects.clear();
  for (const p of S.pulses) p.el.remove(); S.pulses = [];
}
function flyPhoto(r, li, done) {
  if (reduceMotion.matches || !NEED.includes(r.key) || !S.show.has(r.key) || !rmap?.vb || r.lat == null || !li?.isConnected) { done(); return; }
  let xy;
  if (rmap.level === 1) {
    const f = rmap.st.sgg?.byCode.get(String(r.codes?.sgg || SD_SGG));
    if (!f) { done(); return; }
    xy = f.lp;
  } else xy = project(r.lng, r.lat);
  const [px, py] = rmap.toPx(...xy), stage = rmap.stage.getBoundingClientRect();
  const from = li.querySelector('.dh-ph').getBoundingClientRect();
  const fx = from.left + from.width / 2, fy = from.top + from.height / 2, tx = stage.left + px, ty = stage.top + py;
  if (!from.width || fy < 0 || fy > innerHeight || tx < 0 || tx > innerWidth || ty < 0 || ty > innerHeight || px < 0 || py < 0 || px > stage.width || py > stage.height) { done(); return; }
  const dot = el('i', 'dh-fly c-' + r.key); dot.setAttribute('aria-hidden', 'true'); document.body.appendChild(dot);
  const animation = dot.animate([
    { transform: `translate(${fx}px, ${fy}px) scale(1)`, opacity: .5 },
    { transform: `translate(${(fx + tx) / 2}px, ${Math.min(fy, ty) - 24}px) scale(1)`, opacity: 1, offset: .5 },
    { transform: `translate(${tx}px, ${ty}px) scale(.65)`, opacity: 1 },
  ], { duration: 450, easing: 'ease-in-out' });
  const effect = { dot, animation }, epoch = S.epoch; S.effects.add(effect);
  let over = false;
  const finish = () => { if (over) return; over = true; clearTimeout(guard); dot.remove(); S.effects.delete(effect); if (epoch === S.epoch) { pulse(r); done(); } };
  const guard = setTimeout(finish, 700); // 애니메이션이 멈춰도(가려진 탭 등) 집계는 반드시 갱신한다
  animation.onfinish = finish;
  animation.oncancel = () => { over = true; clearTimeout(guard); dot.remove(); S.effects.delete(effect); };
}
function add(r, fresh = true) {
  cancelEffects();
  S.feed.push(r);
  if (r.mine) S.mineList.push(r); else S.judged.push(r);
  const li = fresh ? pushStream(r) : null;
  flyPhoto(r, li, () => {
    paintResults();
    if (!reduceMotion.matches && fresh && included(r) && !r.mine) for (const number of document.querySelectorAll(`#dh-count .dh-n:first-child b, #dh-count .c-${r.key} b`)) number.animate([{ opacity: .55, transform: 'translateY(3px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 300 });
  });
}
function step() {
  if (!S.order.length) return;
  if (S.idx >= S.order.length) { setPlaying(false); return; }
  add(S.order[S.idx++]);
  if (S.idx >= S.order.length) setPlaying(false);
}
/** 처음부터 (내 사진은 그대로 둔다) */
function restart() {
  cancelEffects();
  S.idx = 0; S.pairRn = null;
  S.judged = [];
  S.feed = S.feed.filter((r) => r.mine);
  closeDetail(); renderStream(); paintResults();
}
/** 신고일 막대: 그 지점까지 판정한 상태로 바로 맞춘다 */
function seek(v) {
  cancelEffects(); closeDetail();
  v = Math.max(0, Math.min(S.order.length, v | 0));
  S.pairRn = null; S.idx = v; S.judged = S.order.slice(0, v);
  S.feed = S.judged.concat(S.mineList);
  renderStream(); paintResults();
}
function jumpEnd() { setPlaying(false); seek(S.order.length); }
function nextHigh() {
  const i = S.order.findIndex((r, i) => i >= S.idx && r.key === 'high');
  if (i < 0) { setPlaying(false); $('#dh-range-o').textContent += ' · 이후 상 등급 없음'; return; }
  setPlaying(false); seek(i); step();
}
function representativeDong() {
  const ranks = dongRanks(SD_SGG);
  const r = ranks.find((g) => g.hi) || ranks.find((g) => g.n);
  const fallback = S.order.find((r) => r.key === 'high' && r.codes?.dong) || S.order.find((r) => r.codes?.dong);
  if (r) rmap?.go([SEOUL[0], String(r.sgg), String(r.code)]);
  else if (fallback) rmap?.go([SEOUL[0], String(fallback.codes.sgg || SD_SGG), String(fallback.codes.dong)]);
}
const visible = () => !document.hidden;
function schedule() {
  clearTimeout(S.timer); S.timer = 0;
  if (S.playing && visible() && S.order.length) S.timer = setTimeout(() => { step(); schedule(); }, STEP_MS / S.speed);
}
function paintPlay() {
  const b = $('#dh-pp');
  b.textContent = S.playing ? '멈춤' : '재생';
  b.setAttribute('aria-pressed', String(S.playing));
  b.setAttribute('aria-label', S.playing ? '재생 멈춤' : '재생 시작');
  $('#dh-next').classList.toggle('btn-primary-ish', !S.playing);
  $('#dh-speed-mobile').value = String(S.speed);
  for (const x of document.querySelectorAll('.dh-speed button')) x.setAttribute('aria-pressed', String(+x.dataset.speed === S.speed));
}
function setPlaying(v) {
  if (v && S.order.length && S.idx >= S.order.length) restart();
  S.playing = !!v; paintPlay(); schedule();
  if (!S.feed.length) renderStream();
}

// ───────────── 내 사진 (다른 창에서 저장 → 여기 반영) ─────────────
async function checkMine() {
  if (!S.sd) return; // 재생 자료가 준비된 뒤에만 (위치 자료 실패 화면을 덮지 않게)
  let items;
  try { items = await allItems(); } catch { return; }
  if (!S.baseline) { S.baseline = new Set(items.map((i) => i.id)); return; } // 이 쪽을 열기 전 기록은 올리지 않는다
  // 앱에서 지운 내 사진은 여기서도 뺀다
  const alive = new Set(items.map((i) => i.id));
  const gone = [...S.mine.keys()].filter((id) => !alive.has(id));
  if (gone.length) {
    cancelEffects();
    for (const id of gone) { const r = S.mine.get(id); S.mine.delete(id); S.mineList = S.mineList.filter((x) => x !== r); S.feed = S.feed.filter((x) => x !== r); if (S.sel === r) closeDetail(); }
    renderStream(); paintResults();
  }
  for (const it of items) {
    if (S.baseline.has(it.id)) continue;
    if (it.mock && !MOCK) continue; // 개발용 가짜 판정은 ?mock 으로 연 화면에서만
    const r = myRecord(it);
    r.mine = true;
    const was = S.mine.get(it.id);
    if (!was) { S.mine.set(it.id, r); add(r); continue; }
    // 판정 뒤에 위치를 고른 경우 · 등급을 고친 경우: 같은 줄·점을 고친다
    if (was.lat !== r.lat || was.lng !== r.lng || was.addr !== r.addr || was.codes?.dong !== r.codes?.dong || was.key !== r.key) {
      cancelEffects();
      Object.assign(was, r);
      const li = $(`#dh-stream [data-id="${CSS.escape(String(was.id))}"]`);
      if (li) { li.replaceWith(streamItem(was, true)); markNow(); }
      paintResults();
      if (S.sel?.id === was.id) { if (included(was)) select(was); else closeDetail(); }
    }
  }
}
let pollT = 0;
function poll() { clearInterval(pollT); pollT = 0; if (visible()) pollT = setInterval(checkMine, 4000); }
if (typeof BroadcastChannel === 'function') { const bc = new BroadcastChannel('dalbit-judge'); bc.onmessage = () => checkMine(); }

// ───────────── 자료 기준 ⓘ · 전체 화면 · 단축키(Space 재생·멈춤 등) ─────────────
async function showBasis(opener) {
  const P = S.sd.pipe || pipeline(S.sd.recs, S.sd.places);
  const ol = el('ol', 'bs-steps');
  const stepLi = (n, u, t) => { const li = el('li'); const b = el('b', '', num(n)); b.appendChild(el('small', '', u)); li.append(b, el('span', '', t)); ol.appendChild(li); };
  stepLi(P.photos, '장', '전체 사진 (신고 당시 + 처리 결과)');
  stepLi(P.onsetPhotos, '장', '신고 당시 사진');
  stepLi(P.locatedOnsetPhotos, '장', '위치를 확인할 수 있는 신고 당시 사진 — 이 화면에서 신고일 순서로 다시 보여 주는 사진');
  stepLi(P.mappedReports, '건', '지도에 오른 신고');
  stepLi(P.places, '곳', '그 신고를 주소별로 묶은 장소');
  stepLi(P.routeTargets, '곳', '이 중 상·중 등급 — 추천 경로에 포함');
  infoDialog({
    title: '어떤 자료를 사용했나요?', opener, cls: 'basis',
    body: [
      el('p', 'bs-lead', `성동구 시민 신고 ${num(P.reports)}건의 사진 ${num(P.photos)}장을 분석했습니다.`), ol,
      el('p', 'bs-note', '등급과 빗물받이 상자는 저장된 모델 판정 결과입니다. 이 화면에서 새로 판정하지 않고, 판정 모델도 받지 않습니다. 위쪽 영상은 강서구청이 제공한 녹화 영상을 반복해 트는 것이고, 아래에서 판별하는 사진은 영상에서 꺼낸 장면이 아니라 성동구 신고 사진(과 이 기기에서 새로 판정한 사진)입니다. 서울의 다른 구는 공개 신고 자료가 없어 ‘자료 없음’으로 둡니다.'),
    ],
  });
}
$('#dh-basis').addEventListener('click', (e) => { if (S.sd) showBasis(e.currentTarget); });
// 보기 전환: 휴대폰·태블릿은 데스크톱 배치(1280 축소) ⇄ 휴대폰 배치 (저장 후 새로고침해 배율을 처음으로), 컴퓨터는 휴대폰 미리보기 틀 (viewmode.js)
mountViewToggle($('#dh-view'), {
  isDesk: () => document.documentElement.classList.contains('desk'),
  onSwitch: (toDesk) => { try { localStorage.setItem('dalbit.dash.view', toDesk ? 'desk' : 'phone'); } catch { /* 저장 못 하면 이번만 */ } location.reload(); },
});
document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
  const t = e.target, tag = t && t.tagName;
  const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable);
  if (document.querySelector('.idlg-back, .lbox:not([hidden])')) return; // 대화 상자·사진 크게 보기가 열려 있으면 그쪽이 받는다
  if (typing || e.repeat) return;
  if (!S.sd) return; // 자료(또는 위치 자료) 준비 전에는 재생 단축키를 받지 않는다
  if (e.key === 'Escape') { closeDetail(); rmap?.hideNoData?.(true); return; }
  const key = e.key.toLowerCase();
  if (key === ' ' && !t.closest?.('.rmap, button, a')) { e.preventDefault(); setPlaying(!S.playing); }
  else if (key === 'arrowright') { e.preventDefault(); step(); schedule(); }
  else if (key === 'n') { e.preventDefault(); nextHigh(); }
  else if (key === 'e') { e.preventDefault(); jumpEnd(); }
  else if (key === '1') { e.preventDefault(); rmap?.go(SEOUL); }
  else if (key === '2') { e.preventDefault(); rmap?.go([SEOUL[0], SD_SGG]); }
  else if (key === '3') { e.preventDefault(); representativeDong(); }
});

// ───────────── 조작부 ─────────────
$('#dh-pp').addEventListener('click', () => setPlaying(!S.playing));
$('#dh-next').addEventListener('click', () => { step(); schedule(); });
$('#dh-reset').addEventListener('click', () => { restart(); schedule(); });
$('#dh-end').addEventListener('click', jumpEnd);
function changeSpeed(value) {
  S.speed = Number(value); paintPlay(); schedule();
}
for (const b of document.querySelectorAll('.dh-speed button')) b.addEventListener('click', () => changeSpeed(b.dataset.speed));
$('#dh-speed-mobile').addEventListener('change', (e) => changeSpeed(e.target.value));
$('#dh-range').addEventListener('input', (e) => { seek(+e.target.value); schedule(); });
$('#dh-more').addEventListener('click', ({ currentTarget: button }) => {
  button.setAttribute('aria-expanded', String(button.getAttribute('aria-expanded') !== 'true'));
});
(function filters() {
  const box = $('#dh-filter'), reset = el('button', 'dh-fc', '전체');
  reset.type = 'button'; reset.setAttribute('aria-label', '등급 필터 초기화');
  reset.disabled = true;
  box.appendChild(reset);
  function apply() {
    cancelEffects();
    if (S.sel && !included(S.sel)) closeDetail();
    reset.disabled = !filtered();
    $('#dh-more').classList.toggle('filtered', filtered());
    for (const b of box.querySelectorAll('[data-grade]')) {
      const k = b.dataset.grade;
      b.setAttribute('aria-pressed', String(S.show.has(k)));
      for (const li of document.querySelectorAll(`#dh-stream .dh-si.c-${k}`)) li.classList.toggle('off', !S.show.has(k));
    }
    markNow();
    if (S.sd) paintResults();
  }
  reset.addEventListener('click', () => { S.show = new Set(ORDER); apply(); });
  for (const k of ORDER) {
    const b = el('button', 'dh-fc c-' + k); b.type = 'button'; b.setAttribute('aria-pressed', 'true');
    b.dataset.grade = k;
    b.append(el('i', 'dh-dot'), GRADES[k].name);
    b.setAttribute('aria-label', `${GRADES[k].name} 보이기`);
    b.addEventListener('click', () => {
      if (S.show.has(k)) S.show.delete(k); else S.show.add(k);
      apply();
    });
    box.appendChild(b);
  }
})();

document.addEventListener('visibilitychange', () => { schedule(); poll(); if (visible()) checkMine(); });
reduceMotion.addEventListener('change', () => { if (reduceMotion.matches) { cancelEffects(); paintResults(); setPlaying(false); } });

// ───────────── 녹화 영상 (강서구청 제공): 사진 재생과 상관없이 계속 반복해서 튼다 ─────────────
//  · 사진으로 바뀌지 않는다. 아래 ‘판별’ 사진은 이 영상에서 꺼낸 장면이 아니다 (다른 자료).
//  · 탭이 가려지면 잠시 멈췄다가 돌아오면 이어서 튼다. 동작 줄이기 설정이면 멈춘 채로 두고 ▶ 로 튼다.
const cam = (() => {
  const v = $('#dh-vid'), btn = $('#dh-vbtn'), live = $('#dh-live');
  v.muted = true; v.defaultMuted = true; v.loop = true; v.playsInline = true; v.disablePictureInPicture = true;
  let on = !reduceMotion.matches;
  const ICON = { play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>', pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13M16 5.5v13"/></svg>' };
  const paint = () => {
    const playing = on && !v.paused;
    btn.innerHTML = playing ? ICON.pause : ICON.play;
    btn.setAttribute('aria-label', playing ? '영상 멈춤' : '영상 재생');
    btn.classList.toggle('big', !playing);
    live.classList.toggle('on', playing); // 제목줄 점: 초록(재생 중) · 회색(멈춤)
  };
  const sync = () => {
    if (on && !document.hidden) {
      if (v.paused) { const p = v.play(); if (p && p.catch) p.catch(() => { on = false; paint(); }); }
    } else if (!v.paused) v.pause();
    paint();
  };
  btn.addEventListener('click', (e) => { e.stopPropagation(); on = !(on && !v.paused); sync(); });
  $('#dh-cam').addEventListener('click', () => btn.click()); // 영상을 눌러도 멈춤·재생
  for (const t of ['play', 'pause', 'playing']) v.addEventListener(t, paint);
  // 하루 종일 틀어 둘 때: 끝에서 멈추거나(loop 무시) 오래 멈춰 있으면 다시 튼다
  v.addEventListener('ended', () => { v.currentTime = 0; sync(); });
  setInterval(() => { if (on && !document.hidden && v.paused && v.readyState >= 2) sync(); }, 5000);
  document.addEventListener('visibilitychange', sync);
  reduceMotion.addEventListener('change', () => { if (reduceMotion.matches) { on = false; sync(); } });
  sync();
  return { video: v, sync };
})();

// ───────────── 시작 ─────────────
async function start() {
  paintPlay();
  let sd;
  try { sd = await loadSd(); } catch (e) {
    $('#dh-stream').replaceChildren(el('li', 'dh-empty', `자료를 불러오지 못했습니다. (${String((e && e.message) || e)})`));
    return;
  }
  if (sd.locFailed) { // 위치 자료를 못 받으면 재생할 사진이 0장처럼 보인다 → 0이 아니라 ‘모름’
    const li = el('li', 'dh-empty', '위치 자료를 불러오지 못했습니다 ');
    const rb = el('button', 'dh-b', '다시 시도'); rb.type = 'button'; rb.addEventListener('click', () => location.reload()); li.appendChild(rb);
    $('#dh-stream').replaceChildren(li);
    const n = el('span', 'dh-n'); n.append('판정 '); n.appendChild(el('b', '', '—')); n.append('장');
    $('#dh-count').replaceChildren(n);
    $('#dh-range-o').textContent = '—';
    for (const id of ['#dh-pp', '#dh-next', '#dh-reset', '#dh-end', '#dh-range']) $(id).disabled = true;
    S.playing = false; paintPlay();
    return;
  }
  S.sd = sd; S.order = buildOrder(sd);
  paintMonths(); renderStream(); paintResults();
  // 내 기록(IndexedDB)이 늦게 열려도 지도는 먼저 띄운다 (최대 1.5초 대기, 늦게 오면 checkMine이 다시 그림)
  await Promise.race([checkMine().catch(() => {}), new Promise((r) => setTimeout(r, 1500))]); poll();
  rmap = new DashboardMap($('#dh-map'), {
    mode: 'browse', wide: true, prefetchRoads: false, cluster: true,
    label: '판정 지도: 서울특별시 구 → 동 (줌아웃하면 대한민국 전체)', heatLabel: '점검 필요 정도',
    regionInfo, onNavigate,
    pointTip: (p) => [shortAddr(p.rec), GRADES[p.key].name],
    onPoint: (p, how) => { if (p && how === 'click') select(p.rec); },
    onOverlays: () => { placePulses(); placeGuBadge(); },
  });
  await rmap.go(SEOUL, { instant: true });
  schedule();
}
start();
