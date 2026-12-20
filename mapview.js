// 청소 지도 (#map): 지도 한 장 + 아래에서 끌어 올리는 목록 한 장 (데스크톱은 왼쪽 400px 칸)
//  - 모드: 막힘 현황(등급 점) | 추천 경로(경로 선 · 방문 순서). 숫자는 모두 지난 신고(신고 당시 사진) 기준
//  - 지도 점·목록·경로는 장소(같은 주소) 단위이고 신고 당시 사진만 쓴다. 처리 결과 사진은 같은 신고번호끼리만 짝지어 상세에서 보여 준다
//  - 지도 설정: 등급 거르기 · 신고 집중 지역 · 동별 막힘 분포 · 강수량 · 청소차 평소 동선 · 내 판정 기록
//  - 시트 높이는 실제 내용으로 잰다: 접힘(머리만) · 중간(목록 세 줄, 높이 700px 미만은 두 줄) · 상세(사진과 핵심 숫자까지) · 전체 90%
//  - 시트 높이가 바뀌어도 지도 축척은 그대로 두고, 보이는 범위의 가운데만 옮긴다
//  - 상세를 닫으면(뒤로 단추·휴대폰 뒤로 가기) 열기 전의 지도 범위·모드·시트 단계·목록 위치로 돌아간다
//  - 지점이 화면에서 26px 보다 가까우면 묶음 원(개수), 경로 순번이 겹치면 ‘6–9’ 묶음 (map.js cluster · layers.js declutter)
//  - 주소·동 검색(search.js): 휴대폰은 위 검색 단추 → 검색 화면, 데스크톱은 왼쪽 목록 위 검색창
//  - 차량 단추(차량 주행): 지도 위 작은 창(녹화 영상만) + 경로를 따라 움직이는 차. 지난 신고 지점 카드는 왼쪽(휴대폰은 목록 위). 작은 창이 가리는 쪽은 지도 맞춤 범위에서 뺀다 (데스크톱)
import { $, el, GRADES, ORDER, chip, renderResult, placeName, photoPager, infoDialog } from './ui.js';
import { loadSd, routeStops, myRecord, heatOf, kakaoTo, dateText, SCORE_PARTS, SD_SGG } from './data.js';
import { HOT_LABEL, MULTI_LABEL } from './hotspots.js';
import { RegionMap, project, locate } from './map.js';
import { initLayers } from './layers.js';
import { SPEED_KMH } from './routes.js';
import { onMineChange, loadMine } from './mine.js';
import { minutes, showBasis } from './home.js';
import { createSearch } from './search.js';
import { downloadCSV, printWorkOrder } from './export.js';

const SD_CODES = ['11', SD_SGG];
const HOME = ['11']; // 처음 화면: 서울특별시 (구 경계·이름). 줌아웃하면 대한민국 전체, 구·동으로 들어갈 수 있다
const desktop = window.matchMedia('(min-width: 1024px)');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const view = $('#view-map'), sheet = $('#mv-sheet'), head = $('#mv-head'), body = $('#mv-body'), lyBox = $('#mv-layers'), grabBtn = $('#mv-grabbtn');
const M = {
  mode: 'status', grades: new Set(ORDER), hot: false, heat: true, rain: false, sweep: false, mine: false,
  view: 'list', sel: null, snap: 'peek', route: null, routeBusy: false, routeErr: '', others: false, mapSheetH: 0, listTop: 0,
};
let sd = null, rmap = null, layers = null, started = null, myRecs = [], live = null, liveP = null, cam = 'none', showSeq = 0, search = null;
const short = (p) => placeName(p.rep || p, true);
const ready = () => !!(rmap && layers);

// ───────────── 지도 점 · 동 색 ─────────────
const shown = () => (sd ? sd.places.filter((p) => M.grades.has(p.key)) : []);
/** 목록 범위 (막힘 현황만): 내 주변이 켜졌으면 가까운 순 > 동으로 확대했으면 그 동 > 성동구 전체(null) */
function scope() {
  if (M.mode !== 'status' || !sd) return null;
  if (nearMark && nearMark.me) return { type: 'near', me: nearMark.me };
  const st = rmap && rmap.st;
  if (st && st.level === 3 && st.d) return { type: 'dong', code: String(st.d.code), name: st.d.name };
  return null;
}
const scopeKey = (sc) => (sc ? (sc.type === 'near' ? `near:${sc.me.lat},${sc.me.lng}` : `dong:${sc.code}`) : '');
let listScope = '';
/** 범위에 맞춘 목록: 동이면 그 동 장소만, 내 주변이면 가까운 순 (위치 없는 곳은 뒤로) */
function scopedList(sc = scope()) {
  const list = shown();
  if (!sc) return list;
  if (sc.type === 'dong') return list.filter((p) => p.codes && String(p.codes.dong) === sc.code);
  const d = (p) => (p.lat != null ? metresTo(sc.me, p) : Infinity);
  return list.map((p) => [p, d(p)]).sort((a, b) => a[1] - b[1]).map(([p]) => p);
}
function points() {
  if (M.mode === 'route') return [];
  const list = shown();
  if (M.mine) list.push(...myRecs.filter((r) => r.located && M.grades.has(r.key)));
  return list;
}
let agg = null;
function aggregate() {
  agg = { sgg: new Map(), dong: new Map() };
  for (const p of shown()) {
    for (const lk of ['sgg', 'dong']) {
      const code = p.codes[lk]; if (!code) continue;
      let a = agg[lk].get(code); if (!a) agg[lk].set(code, (a = { n: 0, hm: 0, hi: 0, md: 0, judged: 0 }));
      a.n++; if (p.key !== 'unknown') a.judged++;
      if (p.key === 'high') { a.hi++; a.hm++; } else if (p.key === 'mid') { a.md++; a.hm++; }
    }
  }
}
// 동 색(막힘 분포): 기본으로 켜져 아주 옅게, 동 단계에만 (구·시·도 면은 칠하지 않는다). 강수량을 켜면 끈다 (면 색 두 가지를 겹치지 않는다)
const HEAT_SOFT = 0.45;
function regionInfo(lk, code) {
  if (lk !== 'dong' || M.mode !== 'status' || !M.heat || M.rain || !agg || !agg[lk]) return null;
  const a = agg[lk].get(code);
  if (!a) return null;
  return { heat: heatOf(a) * HEAT_SOFT, label: `장소 ${a.n}곳, 상 ${a.hi}곳·중 ${a.md}곳` };
}
function refreshMap() {
  if (!rmap) return;
  aggregate();
  rmap.setPoints(points());
  rmap.paint();
  if (M.sel && M.mode === 'status') { const p = rmap.points.find((x) => x.id === M.sel.id); if (p) rmap.selectPoint(p, false); }
}

// ───────────── 아래 칸 (휴대폰: 끌어 올리는 시트 · 데스크톱: 왼쪽 칸) ─────────────
// 높이: 접힘 = 머리(손잡이·제목) · 중간 = 머리 + 목록 세 줄(지도 칸 700px 미만은 두 줄)이 온전히 · 상세 = 사진과 핵심 숫자까지 · 전체 90%
// 모두 실제 그려진 줄 높이를 재서 정한다. 중간·상세는 지도 칸의 34~62% 안으로만
const SNAPS = ['peek', 'half', 'full'];
const SNAP_NAME = { peek: '접힘', half: '중간', full: '전체' };
function headH() { return Math.round($('#mv-grab').getBoundingClientRect().height) || 84; }
/** 목록 n 줄이 끝나는 곳 (시트 몸통 위에서부터 px). 줄이 없으면 null */
function rowsBottom(n) {
  const rows = [...body.querySelectorAll('.plist > li')].filter((li) => li.offsetParent);
  if (!rows.length) return null;
  const top = body.getBoundingClientRect().top - body.scrollTop;
  const r = rows[Math.min(n, rows.length) - 1].getBoundingClientRect();
  return Math.ceil(r.bottom - top);
}
function snapPx(s) {
  const H = view.clientHeight || 600;
  const hh = headH();
  if (s === 'peek') return hh + 8;
  if (s === 'full') return Math.round(H * 0.9);
  const lo = Math.round(H * 0.34), hi = Math.round(H * (M.view === 'detail' ? 0.56 : 0.62));
  if (M.view === 'detail') {
    // 상세: 사진 두 장과 숫자 칸(이 주소 · 주변 · 경로)까지 보이게
    const f = body.querySelector('.cmp2') || body.querySelector('.res-body');
    if (f) { const top = body.getBoundingClientRect().top - body.scrollTop; return Math.max(lo, Math.min(hi, hh + Math.ceil(f.getBoundingClientRect().bottom - top) + 12)); }
    return Math.round(H * 0.5);
  }
  const rb = rowsBottom(H < 700 ? 2 : 3);
  if (rb == null) return Math.round(H * 0.4);
  return Math.max(lo, Math.min(hi, hh + rb + 4));
}
/** 지도가 지금 맞춰 둔 시트 높이에서 새 높이로: 축척은 그대로, 중심만 옮긴다. 전체 펼침은 지도를 그대로 둔다 */
function followSheet(h, instant) {
  if (!rmap || desktop.matches || M.snap === 'full') return;
  const d = h - (M.mapSheetH || h);
  M.mapSheetH = h;
  if (M.sel && M.sel.lat != null) { const [x, y] = project(M.sel.lng, M.sel.lat); rmap.centerOn(x, y, instant ? 0 : 260); }
  else if (d) rmap.panBy(0, d / 2, instant ? 0 : 260);
}
function setSnap(s, instant) {
  M.snap = s;
  sheet.dataset.snap = s;
  grabBtn.setAttribute('aria-expanded', String(s !== 'peek'));
  grabBtn.setAttribute('aria-label', `목록 ${s === 'full' ? '접기' : '펼치기'} (지금 ${SNAP_NAME[s]})`);
  if (desktop.matches) { sheet.style.height = ''; view.style.removeProperty('--sheet-h'); return; }
  sheet.classList.toggle('instant', !!instant || reduceMotion.matches);
  const h = snapPx(s);
  sheet.style.height = h + 'px';
  view.style.setProperty('--sheet-h', Math.min(h, snapPx('half')) + 'px');
  followSheet(h, instant);
}
// 끌기: 손잡이·머리를 위아래로. 6px 안이면 누르기(한 단계 펼치기)
(function drag() {
  const grab = $('#mv-grab');
  let d = null;
  grab.addEventListener('pointerdown', (e) => {
    if (desktop.matches || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (e.target.closest('button, a') && !e.target.closest('.sh-handle')) return;
    d = { y0: e.clientY, h0: sheet.getBoundingClientRect().height, moved: false, t0: performance.now(), id: e.pointerId };
    try { grab.setPointerCapture(e.pointerId); } catch { /* 이미 끝난 포인터 */ }
  });
  grab.addEventListener('pointermove', (e) => {
    if (!d || e.pointerId !== d.id) return;
    const dy = e.clientY - d.y0;
    if (!d.moved && Math.abs(dy) < 6) return;
    d.moved = true;
    sheet.classList.add('instant'); // 끄는 동안에는 지도를 움직이지 않는다
    const H = view.clientHeight, h = Math.max(snapPx('peek') - 30, Math.min(H * 0.92, d.h0 - dy));
    sheet.style.height = h + 'px';
  });
  const end = (e) => {
    if (!d || e.pointerId !== d.id) return;
    const was = d; d = null;
    if (!was.moved) { tapAt = performance.now(); cycleSnap(); return; }
    // 속도: 높이가 늘면 양수(위로 밀기) → 다음 단계, 줄면 음수 → 이전 단계. 이미 그보다 멀리 끌었으면 가까운 단계를 그대로 쓴다
    const h = sheet.getBoundingClientRect().height, v = (h - was.h0) / Math.max(1, performance.now() - was.t0);
    let bi = SNAPS.indexOf(SNAPS.reduce((a, s) => (Math.abs(snapPx(s) - h) < Math.abs(snapPx(a) - h) ? s : a), 'peek'));
    if (Math.abs(v) > 0.6) {
      const fi = Math.max(0, Math.min(2, SNAPS.indexOf(M.snap) + (v > 0 ? 1 : -1)));
      bi = v > 0 ? Math.max(bi, fi) : Math.min(bi, fi);
    }
    setSnap(SNAPS[bi]);
  };
  grab.addEventListener('pointerup', end);
  // 취소(스크롤로 넘어감·알림 등): 펼치거나 접지 않고 원래 높이로
  grab.addEventListener('pointercancel', (e) => { if (!d || e.pointerId !== d.id) return; d = null; setSnap(M.snap); });
})();
let tapAt = -1e9; // 손잡이를 끌기 처리에서 방금 눌렀을 때: 뒤따르는 click 을 한 번 더 세지 않는다
function cycleSnap() { setSnap(M.snap === 'peek' ? 'half' : (M.snap === 'half' ? 'full' : 'peek')); }
// 키보드·보조 기술: 손잡이 단추 — Enter·Space 한 단계씩, 위·아래 화살표로 펼치고 접기
grabBtn.addEventListener('click', (e) => { if (e.detail === 0 && performance.now() - tapAt > 600) cycleSnap(); }); // 손가락·마우스 누르기는 위 끌기 처리에서 한다
grabBtn.addEventListener('keydown', (e) => {
  const i = SNAPS.indexOf(M.snap);
  if (e.key === 'ArrowUp') { e.preventDefault(); setSnap(SNAPS[Math.min(2, i + 1)]); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); setSnap(SNAPS[Math.max(0, i - 1)]); }
});
window.addEventListener('resize', () => { if (started && !view.hidden) setSnap(M.snap, true); }); // 숨긴 동안(높이 0)에는 재지 않는다

// ───────────── 목록 ─────────────
function basisBtn() {
  const b = el('button', 'basis-btn'); b.type = 'button'; b.setAttribute('aria-haspopup', 'dialog');
  b.append('자료 기준');
  b.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.2M12 7.8v.2"/></svg>');
  b.addEventListener('click', () => showBasis(b));
  return b;
}
const LOC_FAIL = '위치 자료를 불러오지 못했습니다';
const locFail = () => !!(sd && sd.locFailed); // 0곳이 아니라 ‘모름’: 숫자는 —, 경로·내보내기 멈춤
function retryBtn() { const b = el('button', 'kbtn', '다시 시도'); b.type = 'button'; b.addEventListener('click', () => location.reload()); return b; }
function headList() {
  head.replaceChildren();
  const t = el('div', 'sh-t');
  if (locFail()) {
    t.appendChild(el('b', '', '우선 확인 —곳'));
    t.appendChild(el('span', 'sh-sub', '지난 신고 —건 · —곳'));
    head.appendChild(t);
    return;
  }
  if (M.mode === 'status') {
    const L = scopedList();
    const n = L.filter((p) => p.key === 'high' || p.key === 'mid').length;
    t.appendChild(el('b', '', `우선 확인 ${n}곳`));
    const reports = L.reduce((s, p) => s + p.reports, 0);
    const sub = el('span', 'sh-sub', `지난 신고 ${reports}건 · ${L.length}곳 `); sub.appendChild(basisBtn());
    t.appendChild(sub);
    head.appendChild(t);
    const b = el('button', 'btn btn-primary btn-small', '경로 보기'); b.type = 'button';
    b.addEventListener('click', () => setMode('route'));
    head.appendChild(b);
  } else {
    const R = M.route;
    if (M.routeBusy) t.appendChild(el('b', '', '경로 계산 중…'));
    else if (M.routeErr) t.appendChild(el('b', '', '경로를 계산하지 못했습니다'));
    else if (!R || !R.order || !R.order.length) t.appendChild(el('b', '', '방문할 곳이 없습니다'));
    else {
      t.appendChild(el('b', '', `추천 경로 ${R.order.length}곳`));
      t.appendChild(el('span', 'sh-sub', `${R.km.toFixed(1)}km · 이동 약 ${minutes(R.km)}분`));
    }
    head.appendChild(t);
    const b = el('button', 'btn btn-secondary btn-small', '막힘 현황'); b.type = 'button';
    b.addEventListener('click', () => setMode('status'));
    head.appendChild(b);
  }
}
/** 목록 한 줄: [등급] 주소 › / 동 · 사진 N장 · 신고 N건 · 집중 */
function placeRow(p, i, dist) {
  const li = el('li');
  const b = el('button', `prow c-${p.key}`); b.type = 'button'; b.dataset.id = p.id;
  if (i != null) b.appendChild(el('span', `ord c-${p.key}`, String(i + 1)));
  else b.appendChild(chip(p.key));
  const w = el('span', 'pw');
  w.appendChild(el('b', 'a', short(p)));
  const m = el('span', 'm');
  const bits = [];
  if (dist != null && Number.isFinite(dist)) bits.push(mText(dist));
  if (i != null) bits.push(GRADES[p.key].name);
  if (p.dong) bits.push(p.dong);
  bits.push(`사진 ${p.photos}장`);
  if (p.reports > 1) bits.push(`신고 ${p.reports}건`);
  m.append(bits.join(' · '));
  if (p.hot) m.appendChild(el('span', 'hotb', p.hot.multiDay ? '여러 날' : '집중'));
  w.appendChild(m);
  b.appendChild(w);
  b.appendChild(chev());
  b.setAttribute('aria-label', `${i != null ? `${i + 1}번째 방문, ` : ''}${dist != null && Number.isFinite(dist) ? `${mText(dist)}, ` : ''}${short(p)}${p.dong ? `, ${p.dong}` : ''}, ${GRADES[p.key].name} ${GRADES[p.key].plain}, 사진 ${p.photos}장${p.reports > 1 ? `, 이 주소 신고 ${p.reports}건` : ''}${p.hot ? `, ${p.hot.multiDay ? MULTI_LABEL : HOT_LABEL}` : ''}. 자세히 보기`);
  b.addEventListener('click', () => openPlace(p, b));
  if (desktop.matches) {
    b.addEventListener('mouseenter', () => rmap && rmap.highlight(p));
    b.addEventListener('mouseleave', () => rmap && rmap.highlight(null));
  }
  b.addEventListener('focus', () => rmap && rmap.highlight(p));
  b.addEventListener('blur', () => rmap && rmap.highlight(null));
  li.appendChild(b);
  return li;
}
const chev = () => { const s = el('span', 'chev'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = '<svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg>'; return s; };
/** 내보낼 장소: 막힘 현황은 보이는 장소 전체(방문 순서 없음) · 추천 경로는 경로에 든 장소만 방문 순서대로 */
function exportSet() {
  const R = M.mode === 'route' && M.route && Array.isArray(M.route.order) && M.route.order.length ? M.route : null;
  if (!R) return { list: scopedList(), route: null }; // 목록과 같은 범위(동 · 내 주변)
  const list = [];
  for (const o of R.order) for (const it of o.stop.items) { const p = it.rec || it; if (p && !list.includes(p)) list.push(p); }
  return { list, route: R };
}
/** 목록 맨 아래: 내보내기 (구청용) */
function exportRow(withPrint) {
  const row = el('div', 'exp-row');
  const csv = el('button', 'kbtn', '목록 내보내기(CSV)'); csv.type = 'button';
  csv.addEventListener('click', () => { const x = exportSet(); downloadCSV(x.list, undefined, { route: x.route }); });
  row.appendChild(csv);
  if (withPrint) {
    const wo = el('button', 'kbtn', '작업지시서 인쇄'); wo.type = 'button';
    wo.addEventListener('click', () => { const x = exportSet(); printWorkOrder(x.list, { route: x.route }); });
    row.appendChild(wo);
  }
  return row;
}
/** 목록 범위 칩: ‘행당1동 · 7곳 ✕’ / ‘내 주변 · 가까운 순 ✕’. ✕ = 내 주변 끄기 · 성동구 전체로 */
function scopeChip(sc, n) {
  const row = el('div', 'sc-row');
  const c = el('span', 'sc-chip');
  const label = sc.type === 'near' ? `내 주변 · 가까운 순 · ${n}곳` : `${sc.name} · ${n}곳`;
  c.appendChild(el('span', 'sc-t', label));
  const x = el('button', 'sc-x'); x.type = 'button';
  x.setAttribute('aria-label', sc.type === 'near' ? '내 주변 끄기 (목록을 원래 순서로)' : `${sc.name}만 보기 끄기 (성동구 전체로)`);
  x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>';
  x.addEventListener('click', () => {
    if (sc.type === 'near') { clearNear(); const f = body.querySelector('.sc-x') || grabBtn; f.focus({ preventScroll: true }); return; }
    if (rmap) { M.mapSheetH = snapPx(M.snap === 'full' ? 'half' : M.snap); rmap.go(SD_CODES); }
  });
  c.appendChild(x);
  row.appendChild(c);
  return row;
}
function bodyList() {
  body.replaceChildren();
  if (locFail()) { const p = el('p', 'empty-l', LOC_FAIL + ' '); p.appendChild(retryBtn()); body.appendChild(p); return; }
  if (M.mode === 'route') {
    const st = layers ? layers.routeState() : null;
    const row = el('div', 'start-row');
    const s = el('span', 'st'); s.append('출발 '); s.appendChild(el('b', '', st ? st.start.name : '성동구청(예시)')); row.appendChild(s);
    const pk = el('button', 'kbtn', '변경'); pk.type = 'button'; pk.setAttribute('aria-label', '출발지 변경: 지도에서 고르기');
    pk.addEventListener('click', () => { if (!ready()) return; layers.setPicking(true); if (!desktop.matches) setSnap('peek'); });
    row.appendChild(pk);
    if (st && st.own) { const r = el('button', 'kbtn', '구청으로'); r.type = 'button'; r.addEventListener('click', () => layers.resetStart()); row.appendChild(r); }
    body.appendChild(row);
    const R = M.route;
    if (R && R.order && R.order.length) {
      const ol = el('ol', 'plist');
      R.order.forEach((o, i) => ol.appendChild(placeRow(o.stop.items[0].rec, i)));
      body.appendChild(ol);
      // 경로 계산 기준 ⓘ (전체로 펼쳐 읽는 곳): 조건 · 내보내기
      const nh = R.order.filter((x) => !x.stop.rank).length;
      const cond = el('details', 'rt-cond');
      const sm = el('summary'); sm.appendChild(el('b', '', '경로 계산 기준')); cond.appendChild(sm);
      cond.appendChild(el('p', '', `상 ${nh}곳 · 중 ${R.order.length - nh}곳을 가까운 순서로 잇습니다. 시속 ${SPEED_KMH}km 가정, 작업·복귀 시간 제외, 도로 방향(일방통행)은 반영하지 않은 예시 경로입니다.`));
      body.appendChild(cond);
      if (!M.routeBusy && !M.routeErr) body.appendChild(exportRow(true));
    }
    if (R && R.skipped && R.skipped.length) body.appendChild(el('p', 'note', `길이 닿지 않아 뺀 곳 ${R.skipped.length}곳`));
    return;
  }
  const sc = scope();
  listScope = scopeKey(sc);
  const list = scopedList(sc);
  const dist = (p) => (sc && sc.type === 'near' && p.lat != null ? metresTo(sc.me, p) : null);
  if (sc) body.appendChild(scopeChip(sc, list.length));
  if (!list.length) { body.appendChild(el('p', 'empty-l', sc && sc.type === 'dong' ? '이 동에는 조건에 맞는 장소가 없습니다' : '조건에 맞는 장소가 없습니다')); return; }
  if (sc && sc.type === 'near') { // 내 주변: 등급으로 나누지 않고 가까운 순 한 목록
    const ol = el('ol', 'plist');
    for (const p of list) ol.appendChild(placeRow(p, null, dist(p)));
    body.appendChild(ol);
    body.appendChild(exportRow(false));
    return;
  }
  const pri = list.filter((p) => p.key === 'high' || p.key === 'mid'), rest = list.filter((p) => !pri.includes(p));
  if (pri.length) {
    const ol = el('ol', 'plist');
    for (const p of pri) ol.appendChild(placeRow(p, null, dist(p)));
    body.appendChild(ol);
  }
  if (rest.length) {
    const cnt = (k) => rest.filter((p) => p.key === k).length;
    const parts = [['capped', '덮개'], ['unknown', '판단 불가'], ['low', '하']].filter(([k]) => cnt(k)).map(([k, n]) => `${n} ${cnt(k)}`);
    const t = el('button', 'others-t'); t.type = 'button'; t.setAttribute('aria-expanded', String(M.others)); t.setAttribute('aria-controls', 'mv-others');
    const tt = el('span', 'ot'); tt.appendChild(el('b', '', `그 밖의 장소 ${rest.length}곳`)); tt.appendChild(el('span', '', parts.join(' · '))); t.appendChild(tt);
    t.appendChild(chev());
    t.addEventListener('click', () => { M.others = !M.others; bodyList(); const nt = body.querySelector('.others-t'); if (nt) nt.focus({ preventScroll: true }); });
    body.appendChild(t);
    const ol = el('ol', 'plist'); ol.id = 'mv-others'; ol.hidden = !M.others;
    for (const p of rest) ol.appendChild(placeRow(p, null, dist(p)));
    body.appendChild(ol);
  }
  body.appendChild(exportRow(false));
}
function renderSheet() {
  sheet.classList.toggle('is-detail', M.view === 'detail');
  if (M.view === 'detail' && M.sel) return renderDetail();
  headList(); bodyList();
}

// ───────────── 장소 상세 (같은 시트 안에서 바꿔 보인다) ─────────────
function routeIndex(p) {
  const R = M.route || (layers && layers.routeState().route);
  if (!R || !R.order) return -1;
  return R.order.findIndex((o) => o.stop.items[0].rec === p);
}
/** 상세의 ‘추천 경로 N번째’ 칸 (경로에 없으면 사진 수) */
function routeFact(p) {
  const ri = routeIndex(p);
  return ri >= 0 ? ['추천 경로', `${ri + 1}번째`] : ['신고 당시 사진', `${p.photos}장`];
}
const statusText = (st) => (st ? `공개 신고 ${st}` : '');
function renderDetail() {
  const p = M.sel;
  head.replaceChildren();
  const back = el('button', 'back-btn'); back.type = 'button'; back.setAttribute('aria-label', '목록으로');
  back.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  back.addEventListener('click', () => closeDetail());
  head.appendChild(back);
  const t = el('div', 'sh-t'); t.appendChild(el('b', '', p.mine ? '내 판정' : short(p)));
  if (!p.mine && p.dong) t.appendChild(el('span', '', p.dong));
  head.appendChild(t);
  body.replaceChildren();
  const box = el('div', 'pd');
  if (p.mine) { renderResult(box, p.item, {}); body.appendChild(box); return; }
  // 신고 한 건(신고번호)을 골라 보인다. 처음은 대표 신고. ‘이 주소의 다른 신고’에서 바꾸면 사진·날짜·상태가 함께 바뀐다
  let c = p.cases.find((x) => x.rn === M.caseRn) || p.repCase || p.cases[0];
  // 등급 · 신고일 · 신고번호 · 처리 상태
  const gr = el('div', 'pd-grade');
  const gt = el('div', 'pd-gt');
  const stEl = el('span', 'pd-st');
  gr.append(el('span'), gt, stEl);
  box.appendChild(gr);
  // 숫자: 이 주소 신고 · 반경 50m 신고 · 경로 순서 (각각 뜻을 적는다)
  const facts = el('dl', 'pd-facts');
  const fact = (k, v) => { const d = el('div'); d.appendChild(el('dt', '', k)); d.appendChild(el('dd', '', v)); facts.appendChild(d); };
  fact('이 주소 신고', `${p.addrReports ?? p.reports}건`);
  fact('반경 50m 신고', `${p.near ?? p.reports}건`);
  fact(...routeFact(p)); facts.lastChild.dataset.f = 'route';
  box.appendChild(facts); // 숫자 칸을 사진 위에 둔다: 시트 중간 높이에서 등급·숫자·사진이 한 번에 보이게
  // 같은 신고의 신고 당시 · 처리 결과 (각각 여러 장이면 1 / 2 로 넘긴다)
  const cmp = el('div', 'cmp2');
  const fAt = el('figure', 'cmp-t'), fAf = el('figure', 'cmp-t');
  const capAt = el('figcaption'), capAf = el('figcaption');
  const capChip = (f, r) => { const old = f.querySelector('.chip'); if (old) old.remove(); if (r) f.appendChild(chip(r.key)); };
  const pgAt = photoPager([], { label: '신고 당시', frameAr: 4 / 5, onChange: (i, r) => capChip(capAt, r) });
  const pgAf = photoPager([], { label: '처리 결과', frameAr: 4 / 5, emptyText: '처리 결과 사진 없음', onChange: (i, r) => capChip(capAf, r) });
  fAt.append(pgAt.el, capAt); fAf.append(pgAf.el, capAf);
  cmp.append(fAt, fAf);
  box.appendChild(cmp);
  const rnEl = el('p', 'pd-rn');
  box.appendChild(rnEl);
  function paintCase() {
    gr.className = `pd-grade c-${c.key}`;
    gr.firstChild.replaceWith(chip(c.key, 'lg'));
    gt.replaceChildren(el('b', '', GRADES[c.key].plain), el('span', '', `${c.date ? dateText(c.date) + ' 신고' : '신고일 모름'} · ${c.rn}번`));
    stEl.textContent = statusText(c.status); stEl.hidden = !c.status;
    stEl.className = 'pd-st' + (c.status === '처리완료' ? ' done' : '');
    pgAt.set(c.at); pgAf.set(c.after);
    const cap = (f, list, label) => { f.replaceChildren(el('span', '', list.length > 1 ? `${label} ${list.length}장` : label)); capChip(f, list[0]); };
    cap(capAt, c.at, '신고 당시'); cap(capAf, c.after, '처리 결과');
    rnEl.textContent = c.after.length ? `신고 ${c.rn}번` : `신고 ${c.rn}번 · 처리 결과 사진 없음`;
  }
  paintCase();
  const a = el('a', 'btn btn-primary pd-kakao', '카카오맵 길찾기');
  a.href = kakaoTo(p.lat, p.lng); a.target = '_blank'; a.rel = 'noopener noreferrer';
  box.appendChild(a);
  // 왜 먼저 확인하나요? (점수와 근거, 접힘)
  const why = el('details', 'pd-why');
  const sm = el('summary'); sm.appendChild(el('b', '', '왜 먼저 확인하나요?')); sm.appendChild(el('span', 'sc', `우선 점수 ${p.score}`)); why.appendChild(sm);
  const bar = el('div', 'scbar'); bar.setAttribute('aria-hidden', 'true');
  const lg = el('ul', 'sclg');
  for (const [k, name] of SCORE_PARTS) {
    const v = p.parts[k];
    if (v) { const i = el('i', 'sp-' + k); i.style.width = v + '%'; bar.appendChild(i); }
    const li = el('li'); li.appendChild(el('i', 'sp-' + k)); li.append(name + ' '); li.appendChild(el('b', '', `+${v}`)); lg.appendChild(li);
  }
  why.append(bar, lg);
  why.appendChild(el('p', 'pd-help', '우선순위 산정 예시입니다. 등급이 먼저이고, 같은 등급 안에서는 점수 → 최근 신고일 순입니다. '
    + `같은 날 들어온 신고는 한 번으로 셉니다. ‘반경 50m 신고’는 이 주소 좌표에서 50m 안에 있는 과거 신고 수입니다.`
    + (p.hot ? ` 이 주소는 ${p.hot.multiDay ? MULTI_LABEL : HOT_LABEL}(서로 50m 안에 이어진 막힘 신고 ${p.hot.n}건)에 속합니다.` : '')));
  box.appendChild(why);
  // 이 주소의 다른 신고 (신고번호별): 누르면 위 사진·날짜·상태가 그 신고로 바뀐다
  if (p.cases.length > 1) {
    const oc = el('details', 'pd-cases');
    const s2 = el('summary'); s2.appendChild(el('b', '', `이 주소의 신고 ${p.cases.length}건`)); oc.appendChild(s2);
    const ul = el('ul');
    for (const cc of p.cases) {
      const li = el('li');
      const b = el('button', 'case-pick'); b.type = 'button'; b.setAttribute('aria-pressed', String(cc === c));
      b.appendChild(chip(cc.key));
      const m = el('span', 'cp-m'); m.appendChild(el('b', '', `신고 ${cc.rn}번`));
      m.appendChild(el('span', '', [cc.date ? dateText(cc.date) : '', `사진 ${cc.at.length + cc.after.length}장`, cc.status].filter(Boolean).join(' · ')));
      b.appendChild(m);
      b.addEventListener('click', () => {
        c = cc; M.caseRn = cc.rn; paintCase();
        for (const x of ul.querySelectorAll('.case-pick')) x.setAttribute('aria-pressed', String(x === b));
        cmp.scrollIntoView({ block: 'nearest', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
      });
      li.appendChild(b); ul.appendChild(li);
    }
    oc.appendChild(ul);
    box.appendChild(oc);
  }
  body.appendChild(box);
}
// 상세를 열기 전 상태: 지도 범위 · 행정구역 · 모드 · 시트 단계 · 목록 위치 · 마지막으로 고른 줄
let saved = null, pushed = false;
function openPlace(p, opener) {
  if (M.view === 'list') {
    saved = { vb: rmap && rmap.vb ? rmap.vb.slice() : null, codes: rmap && rmap.st ? rmap.state().codes : null, mode: M.mode, snap: M.snap, listTop: body.scrollTop, id: p.id };
    M.listTop = body.scrollTop;
  }
  M.sel = p; M.view = 'detail'; M.opener = opener || null; M.caseRn = null;
  if (search) search.close(false);
  renderSheet();
  body.scrollTop = 0;
  if (!desktop.matches) setSnap(M.snap === 'full' ? 'full' : 'half'); // 상세 높이(사진·숫자까지)로 맞추고 고른 곳을 보이는 가운데로
  if (rmap) {
    if (M.mode === 'status') { const pt = rmap.points.find((x) => x.id === p.id); if (pt) rmap.selectPoint(pt, false); }
    else layers.markStop(p.id);
    if (desktop.matches && p.lat != null) { const [x, y] = project(p.lng, p.lat); rmap.centerOn(x, y); } // 맞춤 범위(inset)에서 카메라 작은 창 쪽을 비우므로 고른 곳이 창 뒤에 숨지 않는다
  }
  // 휴대폰 뒤로 가기로 상세를 닫을 수 있게 같은 주소로 한 칸 쌓는다 (주소가 바뀌지 않아 화면 전환은 일어나지 않는다)
  if (!pushed) { try { history.pushState({ dalbitDetail: 1 }, '', location.href); pushed = true; } catch { /* 무시 */ } }
  const bk = head.querySelector('.back-btn'); if (bk) bk.focus({ preventScroll: true });
}
/** 쌓아 둔 상세 기록 한 칸을 걷어 낸다 (화면 단추로 닫을 때). 뒤따르는 popstate 는 아무것도 하지 않는다 */
function dropPushed() { if (pushed) { pushed = false; try { history.back(); } catch { /* 무시 */ } } }
/** 상세 닫기. fromPop: 휴대폰·브라우저 뒤로 가기(popstate)로 닫힐 때 */
function closeDetail(fromPop) {
  if (M.view !== 'detail') return;
  if (fromPop) pushed = false; else dropPushed();
  const id = M.sel && M.sel.id;
  M.view = 'list'; M.sel = null;
  if (rmap) { rmap.selectPoint(null, false); if (layers) layers.markStop(null); }
  const sv = saved; saved = null;
  if (sv && sv.mode !== M.mode) setMode(sv.mode, true);
  renderSheet();
  if (!desktop.matches) setSnap(sv ? sv.snap : M.snap, true);
  body.scrollTop = sv ? sv.listTop : (M.listTop || 0); // 목록 위치 되돌리기
  // 지도 범위 되돌리기 (같은 행정구역이면 그 자리로, 아니면 그 구역으로 옮긴 뒤)
  if (rmap && sv && sv.vb) {
    const same = rmap.st && sv.codes && rmap.state().codes.join() === sv.codes.join();
    if (same) rmap.animateTo(sv.vb, false, 320);
    else if (sv.codes) rmap.go(sv.codes).then(() => rmap.animateTo(sv.vb, true));
    M.mapSheetH = desktop.matches ? 0 : snapPx(M.snap);
  }
  // 목록에서 연 상세면: 처음 누른 줄(saved.id)로 초점을 돌리고, 되돌린 목록 위치는 그대로 둔다 (상세에서 지도로 다른 곳을 골랐어도)
  // 목록을 거치지 않고 연 상세면: 방금 본 줄을 보이게 한다
  const rid = sv && sv.id ? sv.id : id;
  const b = rid && body.querySelector(`[data-id="${rid}"]`);
  if (b) { b.classList.add('on'); b.focus({ preventScroll: true }); if (!sv) b.scrollIntoView({ block: 'nearest' }); }
}
window.addEventListener('popstate', () => { if (pushed && M.view === 'detail' && !view.hidden) closeDetail(true); else pushed = false; });

// ───────────── 모드 · 레이어 ─────────────
const modeBtns = [...document.querySelectorAll('.mv-mode button')];
for (const b of modeBtns) b.addEventListener('click', () => { if (ready()) setMode(b.dataset.mode); });
function setControlsReady(v) {
  for (const b of [...modeBtns, $('#mv-lybtn'), $('#mv-cam'), $('#mv-near'), $('#mv-up'), $('#mv-find')]) { b.disabled = !v; b.setAttribute('aria-busy', String(!v)); }
  if (locFail()) for (const b of modeBtns) if (b.dataset.mode === 'route') b.disabled = true; // 위치 자료 없이 경로를 계산하지 않는다
}
setControlsReady(false); // 지도가 준비되기 전에는 모드·레이어를 못 누른다
/** keepView: 지도 범위를 그대로 둔다 (상세를 닫으며 이전 범위로 되돌릴 때) */
function setMode(m, keepView) {
  M.mode = m === 'route' ? 'route' : 'status';
  for (const b of modeBtns) b.setAttribute('aria-pressed', String(b.dataset.mode === M.mode));
  view.dataset.mode = M.mode;
  if (M.view === 'detail' && !keepView) { dropPushed(); saved = null; }
  M.view = 'list'; M.sel = null;
  if (rmap) rmap.selectPoint(null, false);
  if (layers) layers.set('route', M.mode === 'route');
  refreshMap(); renderSheet();
  // 모드를 바꾸면 성동구 전체가 보이게 되돌린다 (상세에서 옮겨 둔 화면이 경로를 자르지 않게)
  // 서울특별시·대한민국 화면의 막힘 현황은 그 화면 그대로 둔다 (성동구 점이 그 위에 보인다)
  if (!keepView && rmap && rmap.st) {
    const st = rmap.st;
    const inSdGu = st.level === 2 && st.g && st.g.code === SD_SGG;
    if (M.mode === 'route' && !inSdGu) rmap.go(SD_CODES); // 추천 경로는 성동구
    else if (st.level === 3) rmap.go([st.s.code, st.g.code]);
    else { rmap.goal = rmap.target(); rmap.animateTo(rmap.goal, false); }
  }
}
function filterCount() { return (ORDER.length - M.grades.size) + M.hot + !M.heat + M.rain + M.sweep + M.mine; } // 동별 막힘 분포는 켜진 것이 기본
function paintLyBtn() {
  const n = filterCount();
  $('#mv-lylab').textContent = n ? `지도 설정 ${n}` : '지도 설정';
  $('#mv-lybtn').classList.toggle('on', n > 0);
}
function renderLayers() {
  lyBox.replaceChildren();
  const h = el('div', 'ly-h'); h.appendChild(el('b', '', '지도 설정'));
  const x = el('button', 'kbtn', '닫기'); x.type = 'button'; x.dataset.id = 'close'; x.addEventListener('click', () => openLayers(false)); h.appendChild(x);
  lyBox.appendChild(h);
  const g = el('div', 'ly-sec'); g.appendChild(el('span', 'ly-k', '등급 · 신고 당시 사진 기준'));
  const row = el('div', 'ly-grades'); row.setAttribute('role', 'group'); row.setAttribute('aria-label', '지도에 보일 등급 (지금 막혀 있다는 뜻은 아닙니다)');
  for (const k of ORDER) {
    const b = el('button', `gbtn c-${k}`); b.type = 'button'; b.setAttribute('aria-pressed', String(M.grades.has(k))); b.dataset.id = 'g-' + k;
    b.appendChild(el('i')); b.append(GRADES[k].name);
    b.addEventListener('click', () => {
      if (M.grades.has(k)) { if (M.grades.size > 1) M.grades.delete(k); } else M.grades.add(k);
      afterFilter();
    });
    row.appendChild(b);
  }
  g.appendChild(row);
  lyBox.appendChild(g);
  const sw = (id, name, sub, on, fn) => {
    const b = el('button', 'ly-sw'); b.type = 'button'; b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', String(on)); b.dataset.id = id;
    const t = el('span', 'lt'); t.appendChild(el('b', '', name)); if (sub) t.appendChild(el('small', '', sub)); b.appendChild(t);
    b.appendChild(el('i', 'tg'));
    b.addEventListener('click', fn);
    lyBox.appendChild(b);
    return b;
  };
  sw('hot', HOT_LABEL, sd ? `${sd.hot.length}곳 · ${MULTI_LABEL} ${sd.hot.filter((h) => h.multiDay).length}곳` : '', M.hot, () => { M.hot = !M.hot; layers.set('hot', M.hot); afterFilter(); });
  sw('heat', '동별 막힘 분포', '상·중 많을수록 붉게', M.heat, () => { M.heat = !M.heat; if (M.heat && M.rain) { M.rain = false; layers.set('rain', false); } afterFilter(); });
  sw('rain', '강수량', layers && layers.demo() ? '예시 비' : '지난 1시간', M.rain, () => { M.rain = !M.rain; if (M.rain) M.heat = false; layers.set('rain', M.rain); afterFilter(); });
  if (M.rain) {
    const d = el('div', 'ly-demo seg small');
    for (const [v, name] of [[true, '예시 비'], [false, '실제 강수']]) {
      const b = el('button', '', name); b.type = 'button'; b.setAttribute('aria-pressed', String(layers.demo() === v)); b.dataset.id = 'demo-' + v;
      b.addEventListener('click', () => { layers.setDemo(v); renderLayers(); const f = lyBox.querySelector(`[data-id="demo-${v}"]`); if (f) f.focus({ preventScroll: true }); });
      d.appendChild(b);
    }
    lyBox.appendChild(d);
  }
  sw('sweep', '청소차 평소 동선', '예시', M.sweep, () => { M.sweep = !M.sweep; layers.set('sweep', M.sweep); afterFilter(); });
  const nm = myRecs.filter((r) => r.located).length;
  sw('mine', '내 판정 기록', `${nm}곳`, M.mine, () => { M.mine = !M.mine; afterFilter(); });
  if (filterCount()) {
    const r = el('button', 'kbtn ly-reset', '모두 처음대로'); r.type = 'button'; r.dataset.id = 'reset';
    r.addEventListener('click', () => {
      M.grades = new Set(ORDER); M.heat = true;
      for (const id of ['hot', 'rain', 'sweep']) if (M[id]) { M[id] = false; layers.set(id, false); }
      M.mine = false; afterFilter();
    });
    lyBox.appendChild(r);
  }
}
function afterFilter() {
  const focusId = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.id : null;
  // 지도에서 사라진 장소(거른 등급 · 끈 내 판정 기록)의 상세는 닫는다. 초점은 아래에서 레이어 칸의 같은 단추로 되돌린다
  if (M.sel && (!M.grades.has(M.sel.key) || (M.sel.mine && !M.mine))) closeDetail();
  renderLayers(); paintLyBtn(); refreshMap();
  if (M.view === 'list') renderSheet();
  if (layers) layers.refresh();
  const f = focusId && lyBox.querySelector(`[data-id="${focusId}"]`);
  if (f) f.focus({ preventScroll: true });
  else if (lyBox.contains(document.activeElement) === false && !lyBox.hidden) { const c = lyBox.querySelector('button'); if (c) c.focus({ preventScroll: true }); }
}
function openLayers(v) {
  if (v && !ready()) return;
  lyBox.hidden = !v;
  $('#mv-lybtn').setAttribute('aria-expanded', String(v));
  if (v) { renderLayers(); const f = lyBox.querySelector('button'); if (f) f.focus({ preventScroll: true }); }
  else $('#mv-lybtn').focus({ preventScroll: true });
}
$('#mv-lybtn').addEventListener('click', () => openLayers(lyBox.hidden));
// capture: 아래 목록 시트가 pointerdown 을 멈춰도(stopPropagation) 바깥 누르기로 닫히게
document.addEventListener('pointerdown', (e) => { if (!lyBox.hidden && !lyBox.contains(e.target) && !$('#mv-lybtn').contains(e.target)) { lyBox.hidden = true; $('#mv-lybtn').setAttribute('aria-expanded', 'false'); } }, { capture: true });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !lyBox.hidden) openLayers(false); });
for (const t of ['wheel', 'pointerdown', 'gesturestart']) { lyBox.addEventListener(t, (e) => e.stopPropagation()); sheet.addEventListener(t, (e) => e.stopPropagation()); }

// ───────────── 지도 ─────────────
/** 지도 위에 겹친 칸: 위 조작부 아래 12px ~ 시트 위 12px 가 실제로 보이는 범위 */
function inset() {
  // 위쪽 단추 줄(보기 전환·검색) 높이만 뺀다. 오른쪽 세로 단추(카메라·전체 보기)는 폭이 좁아 가운데를 가리지 않는다
  const top = ($('.mv-mode').getBoundingClientRect().bottom - view.getBoundingClientRect().top || 0) + 16;
  if (desktop.matches) {
    // 카메라 작은 창이 열려 있으면 그 폭만큼 오른쪽(또는 왼쪽)을 맞춤 범위에서 뺀다 (고른 지점이 창 뒤에 숨지 않게)
    const pip = view.querySelector('.lf-pip');
    if (pip && pip.offsetWidth) {
      const w = pip.offsetWidth + 24, left = pip.classList.contains('pl');
      return { top, bottom: 16, left: left ? w : 0, right: left ? 0 : w };
    }
    return { top, bottom: 16 };
  }
  return { top, bottom: snapPx(M.snap === 'full' ? 'half' : M.snap) + 12 };
}
async function initMap() {
  if (!rmap) rmap = new RegionMap($('#mv-map'), {
    mode: 'browse', wide: true, inset, cluster: true,
    label: '청소 지도: 점을 누르면 그 장소를 봅니다. 동을 누르면 확대하고, 끌어서 옮깁니다',
    regionInfo,
    // 상세를 연 동안에는 지도 위 말풍선을 띄우지 않는다 (아래 칸에 같은 주소·등급이 있다)
    pointTip: (p) => (M.view === 'detail' && M.sel && p.id === M.sel.id ? [] : [`${GRADES[p.key].name} · ${GRADES[p.key].plain}`, p.mine ? '내 판정' : short(p)]),
    onNavigate: () => { if (layers) layers.onNavigate(); syncScope(); },
    onPoint: (p, how) => { if (p && how === 'click') openPlace(p); },
    onCluster: (list) => clusterList(list),
    onOverlays: () => { if (layers) layers.place(); if (live) live.place(); placeNear(); },
  });
  if (!layers) layers = initLayers({
    rmap, declutter: true, hotSpots: () => sd.hot, getStops: () => routeStops(shown()),
    onStop: (p) => openPlace(p),
    onRoute: (st) => {
      M.route = st.route; M.routeBusy = st.busy; M.routeErr = st.err;
      if (M.mode === 'route' && M.view === 'list') renderSheet();
      if (M.sel && !st.busy) {
        layers.markStop(M.sel.id);
        // 상세 전체를 다시 그리지 않고 경로 순번 칸만 바꾼다 (초점·펼친 설명을 그대로 둔다)
        const cell = M.view === 'detail' && !M.sel.mine && body.querySelector('.pd-facts [data-f="route"]');
        if (cell) { const [k, v] = routeFact(M.sel); cell.querySelector('dt').textContent = k; cell.querySelector('dd').textContent = v; }
      }
    },
    onPick: () => { if (M.mode === 'route' && M.view === 'list') renderSheet(); },
  });
  aggregate();
  rmap.setPoints(points());
  M.mapSheetH = desktop.matches ? 0 : snapPx(M.snap);
  await rmap.go(HOME, { instant: true });
  initSearch();
  setControlsReady(true);
}
/** 지도 범위(동 확대 · 내 주변)가 바뀌어 목록 범위가 달라졌을 때만 목록을 다시 그린다 (목록 위치·초점을 괜히 잃지 않게) */
function syncScope() {
  if (!sd || M.view !== 'list' || M.mode !== 'status') return;
  if (scopeKey(scope()) !== listScope) { headList(); bodyList(); }
}
/** 아주 가까운 곳(확대해도 겹치는 묶음): 목록으로 고른다 */
function clusterList(list) {
  const ul = el('ul', 'sx-list');
  let close = null;
  for (const p of list) {
    const li = el('li');
    const b = el('button', 'sx-it'); b.type = 'button';
    b.appendChild(chip(p.key));
    const t = el('span', 'sx-t'); t.appendChild(el('b', '', p.mine ? '내 판정' : short(p))); t.appendChild(el('span', '', [p.dong, p.reports ? `신고 ${p.reports}건` : ''].filter(Boolean).join(' · ')));
    b.appendChild(t);
    b.addEventListener('click', () => { if (close) close(); openPlace(p); });
    li.appendChild(b); ul.appendChild(li);
  }
  close = infoDialog({ title: `가까운 곳 ${list.length}곳`, body: [el('p', 'bs-note', '지도에서 거의 같은 자리에 있는 장소입니다.'), ul], cls: 'clist' });
}
// ───────────── 주소·동 검색 (search.js) ─────────────
function initSearch() {
  if (search) return;
  search = createSearch({
    view, slot: $('#mv-search'), desktop,
    getPlaces: () => (sd ? sd.places : []),
    getFeatures: () => (rmap && rmap.st && rmap.st.dong ? rmap.st.dong.features : []),
    isShown: (p) => M.grades.has(p.key),
    onClearFilter: () => { M.grades = new Set(ORDER); afterFilter(); },
    onPlace: (p) => {
      if (M.view === 'detail') closeDetail();
      if (M.mode === 'route' && routeIndex(p) < 0) setMode('status'); // 경로에 없는 곳은 막힘 현황에서 보인다
      openPlace(p);
    },
    onDong: (code) => {
      if (M.view === 'detail') closeDetail();
      clearNear(); // 다른 동을 찾으면 ‘내 주변’ 거리순 목록을 끄고 그 동 목록으로
      if (rmap && code) rmap.go([...SD_CODES, code]);
    },
  });
}
$('#mv-find').addEventListener('click', (e) => { if (ready() && search) search.open(e.currentTarget); });
$('#mv-up').addEventListener('click', () => { if (rmap) { M.mapSheetH = snapPx(M.snap === 'full' ? 'half' : M.snap); rmap.go(HOME); } });

// ───────────── 내 주변 300m (누를 때만 현재 위치를 읽는다 · 이 기기 안에서만 계산 · 저장·전송 없음) ─────────────
const NEAR_M = 300;
const nearCard = $('#mv-nearcard');
let nearMark = null, nearSeq = 0; // { x, y, dot, ring }
const metresTo = (a, b) => {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};
const mText = (m) => (m < 1000 ? `약 ${Math.max(10, Math.round(m / 10) * 10)}m` : `약 ${(m / 1000).toFixed(1)}km`);
function placeNear() {
  if (!nearMark || !rmap) return;
  const [px, py] = rmap.toPx(nearMark.x, nearMark.y);
  const [qx] = rmap.toPx(nearMark.x + nearMark.r, nearMark.y);
  const rp = Math.max(6, qx - px);
  nearMark.dot.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
  nearMark.ring.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
  nearMark.ring.style.width = nearMark.ring.style.height = `${(rp * 2).toFixed(1)}px`;
}
function clearNear() {
  nearSeq++;
  if (nearMark) { nearMark.dot.remove(); nearMark.ring.remove(); nearMark = null; }
  nearCard.hidden = true; nearCard.replaceChildren();
  $('#mv-near').setAttribute('aria-pressed', 'false');
  syncScope();
}
function nearShow(parts, actions = []) {
  nearCard.replaceChildren();
  const x = el('button', 'icon-btn mv-nx'); x.type = 'button'; x.setAttribute('aria-label', '내 주변 닫기');
  x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  x.addEventListener('click', () => { clearNear(); $('#mv-near').focus({ preventScroll: true }); });
  const tx = el('div', 'mv-nt');
  for (const p of parts) tx.appendChild(p);
  nearCard.append(tx, x);
  if (actions.length) { const row = el('div', 'mv-na'); for (const a of actions) row.appendChild(a); nearCard.appendChild(row); }
  nearCard.appendChild(el('p', 'mv-nn', '위치는 이 기기 안에서만 쓰고 저장·전송하지 않습니다.'));
  nearCard.hidden = false;
}
const nbtn = (text, fn, cls = 'kbtn') => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; };
async function showNear(pos) {
  const me = { lat: pos.coords.latitude, lng: pos.coords.longitude };
  const my = nearSeq;
  let r = null;
  try { r = await locate(me.lat, me.lng); } catch { r = null; }
  if (my !== nearSeq || !rmap) return;
  if (!r || !r.sgg || r.sgg.code !== SD_SGG) {
    nearShow([el('b', '', '현재 위치는 성동구 밖입니다'), ],
      [nbtn('성동구 지도 보기', () => { clearNear(); if (rmap) { M.mapSheetH = snapPx(M.snap === 'full' ? 'half' : M.snap); rmap.go(SD_CODES); } }, 'kbtn primary')]);
    return;
  }
  // 300m 안의 지난 신고(신고번호 기준, 위치가 확인된 신고 당시 사진)
  const rns = new Set();
  for (const x of sd.recs) if (x.src === 'sd' && x.located && x.k === '신고당시' && x.rn && metresTo(me, x) <= NEAR_M) rns.add(x.rn);
  let hot = null, hd = Infinity;
  for (const h of sd.hot || []) { const d = metresTo(me, h); if (d < hd) { hd = d; hot = h; } }
  let near = null, pd = Infinity;
  for (const p of sd.places) if (p.lat != null) { const d = metresTo(me, p); if (d < pd) { pd = d; near = p; } }
  // 지도: 내 위치가 든 동으로 가서 300m 원이 보이게 맞춘다
  const [x, y] = project(me.lng, me.lat);
  const R = (NEAR_M / 1000) / 1.11; // 투영 1단위 ≈ 1.11km (map.js) — 아래 계산이 안 될 때만 쓴다
  const [x2] = project(me.lng + NEAR_M / (111320 * Math.cos(me.lat * Math.PI / 180)), me.lat);
  if (nearMark) { nearMark.dot.remove(); nearMark.ring.remove(); }
  const ring = el('span', 'mv-nring'), dot = el('span', 'mv-ndot');
  ring.setAttribute('aria-hidden', 'true'); dot.setAttribute('aria-hidden', 'true');
  rmap.marks.append(ring, dot);
  nearMark = { x, y, r: Math.abs(x2 - x) || R, dot, ring, me };
  if (M.view === 'detail') closeDetail();
  M.mapSheetH = snapPx(M.snap === 'full' ? 'half' : M.snap);
  const codes = r.dong ? [...SD_CODES, r.dong.code] : SD_CODES;
  await rmap.go(codes);
  if (my !== nearSeq) return;
  const parts = [el('b', '', `내 주변 300m 안 지난 신고 ${rns.size}건`), el('span', '', `${r.dong ? r.dong.name + ' · ' : ''}지난 공개 신고 기준`)];
  if (hot) parts.push(el('span', 'mv-nh', `가장 가까운 ${hot.multiDay ? MULTI_LABEL : HOT_LABEL}: ${hot.dong || ''} ${mText(hd)} · 신고 ${hot.n}건`));
  const acts = [];
  if (hot) acts.push(nbtn('집중 지점 보기', () => {
    const [hx, hy] = project(hot.lng, hot.lat);
    if (!M.hot) { M.hot = true; layers.set('hot', true); afterFilter(); }
    rmap.centerOn(hx, hy);
  }));
  if (near) acts.push(nbtn(`가까운 곳 ${mText(pd)}`, () => openPlace(near)));
  nearShow(parts, acts);
  // 300m 원이 카드에 가리지 않게: 카드 높이의 절반만큼 원을 위로 올려 맞춘다
  const k = nearMark.r * 1.5;
  let vb = rmap.fit([x - k, y - k, x + k, y + k], 0.05);
  const [W, H] = rmap.size;
  if (!desktop.matches && W && H) {
    // 휴대폰: 위쪽 단추 줄과 카드 사이의 빈 곳 가운데에 원이 다 들어오게 맞춘다
    const st = $('#mv-map').getBoundingClientRect();
    const top = $('.mv-mode').getBoundingClientRect().bottom - st.top + 8;
    const bot = nearCard.getBoundingClientRect().top - st.top - 8;
    const avail = Math.max(80, bot - top);
    const p = Math.min(W / vb[2], avail / (2 * nearMark.r * 1.12), (W - 24) / (2 * nearMark.r * 1.12));
    const cy = top + avail / 2;
    vb = [x - (W / 2) / p, y - cy / p, W / p, H / p];
  }
  rmap.animateTo(vb, reduceMotion.matches);
  placeNear();
}
$('#mv-near').addEventListener('click', () => {
  if (!ready()) return;
  clearNear();
  const my = nearSeq;
  $('#mv-near').setAttribute('aria-pressed', 'true');
  if (!('geolocation' in navigator)) { nearShow([el('b', '', '이 브라우저에서는 현재 위치를 쓸 수 없습니다'), el('span', '', '위쪽 검색에서 주소나 동 이름으로 찾아 주세요.')]); return; }
  nearShow([el('b', '', '현재 위치를 찾는 중…'), el('span', '', '처음이면 브라우저가 위치 사용을 물어봅니다.')]);
  navigator.geolocation.getCurrentPosition((pos) => { if (my === nearSeq) showNear(pos).catch(() => nearShow([el('b', '', '내 주변을 계산하지 못했습니다'), el('span', '', '잠시 뒤 다시 눌러 주세요.')])); }, (err) => {
    if (my !== nearSeq) return;
    if (err && err.code === 1) nearShow([el('b', '', '위치 사용이 꺼져 있습니다'), el('span', '', '브라우저 설정에서 이 사이트의 위치를 허용하거나, 위쪽 검색에서 주소·동 이름으로 찾아 주세요.')]);
    else nearShow([el('b', '', '현재 위치를 찾지 못했습니다'), el('span', '', err && err.code === 3 ? '시간이 오래 걸려 멈췄습니다. 잠시 뒤 다시 눌러 주세요.' : '위치 신호가 약합니다. 잠시 뒤 다시 눌러 주세요.')]);
  }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
});

// ───────────── 차량 주행 (livefeed.js driveOnly) ─────────────
// 차량 단추: 지도 위 작은 창(강서구청 블랙박스 녹화 영상만, 사진으로 바뀌지 않음) + 추천 경로를 따라 움직이는 1번 차량.
// 차가 신고 지점을 지날 때마다 왼쪽(휴대폰은 목록 위 띠)에 그 지점의 ‘신고 사진’ 카드를 위에서부터 쌓는다.
// 카드는 영상에서 잡아낸 장면이 아니라 그 지점에 이미 있는 성동구 신고 사진이다. 저장하지 않고, 끄면 지운다.
const drv = el('section', 'mv-drv'); drv.hidden = true; drv.setAttribute('aria-label', '1번 차량이 지난 신고 지점');
const drvHead = el('div', 'mv-drv-h'); const drvCount = el('span', 'n', '');
drvHead.append(el('b', '', '지난 신고 지점'), drvCount);
const drvList = el('ol', 'mv-drv-l'); drvList.setAttribute('aria-live', 'polite');
const drvEmpty = el('p', 'mv-drv-0', '차가 신고 지점을 지나면 여기에 쌓입니다.');
drv.append(drvHead, drvEmpty, drvList);
let drvN = 0;
/** 데스크톱: 왼쪽 목록 칸 맨 위(검색 아래) · 휴대폰: 아래 목록 바로 위 띠 */
function placeDrv() {
  if (desktop.matches) { if (drv.parentNode !== sheet || drv.nextSibling !== $('#mv-grab')) sheet.insertBefore(drv, $('#mv-grab')); }
  else if (drv.parentNode !== view || drv.nextSibling !== sheet) view.insertBefore(drv, sheet);
}
function clearDrv() { drvList.replaceChildren(); drvN = 0; drvCount.textContent = ''; drvEmpty.hidden = false; }
function addDrv(r) {
  const p = sd && sd.places.find((x) => x.addr === r.addr);
  drvN++; drvCount.textContent = `${drvN}곳`; drvEmpty.hidden = true;
  const li = el('li', 'new');
  const b = el('button', 'mv-drv-c'); b.type = 'button';
  const th = el('img', 'th'); th.alt = ''; th.decoding = 'async'; th.loading = 'lazy'; th.src = r.thumb;
  const tx = el('span', 'tx');
  const l1 = el('span', 'l1'); l1.append(chip(r.key), el('small', 'src', '신고 사진'));
  tx.append(l1, el('span', 'ad', placeName(r, true)));
  b.append(th, tx);
  b.setAttribute('aria-label', `${placeName(r)}, 등급 ${GRADES[r.key].name}, 신고 사진. 이 장소 보기`);
  b.addEventListener('click', () => { if (p) openPlace(p, b); });
  li.appendChild(b);
  for (const o of drvList.children) o.classList.remove('new');
  drvList.prepend(li);
  while (drvList.children.length > 30) drvList.lastChild.remove();
  drvList.scrollTop = 0; drvList.scrollLeft = 0;
}
function ensureLive() {
  if (liveP) return liveP;
  liveP = import('./livefeed.js').then(({ createLiveFeed }) => {
    live = createLiveFeed($('#cv-live'), {
      getMap: () => rmap, recs: sd.recs, driveOnly: true,
      onPass: (r) => { if (cam === 'pip') addDrv(r); },
      onCollapse: () => setCam('none'),
      // 작은 창을 다른 귀퉁이로 옮기면 고른 지점을 다시 보이는 범위 가운데로
      onMove: () => { if (M.sel && M.sel.lat != null && rmap) { const [x, y] = project(M.sel.lng, M.sel.lat); rmap.centerOn(x, y); } },
    });
    return live;
  }).catch(() => { liveP = null; });
  return liveP;
}
/** cam: 'none' 꺼짐 · 'pip' 차량 주행 (지도 위 작은 영상 창 + 움직이는 차). 전체 화면 카메라는 쓰지 않는다 */
async function setCam(v) {
  if (v !== 'pip') v = 'none';
  const was = cam; cam = v;
  $('#mv-cam').setAttribute('aria-pressed', String(v !== 'none'));
  if (v === 'pip') { placeDrv(); drv.hidden = false; if (was !== 'pip') clearDrv(); }
  else { drv.hidden = true; clearDrv(); }
  if (v === 'none' && !live) return;
  await ensureLive();
  if (!live || cam !== v) return;
  live.dock(v === 'pip' ? 'pip' : 'none');
  if (v === 'none' && was === 'pip') live.clearTrail();
  live.setActive(v !== 'none' && !view.hidden);
  if (v === 'pip' && was !== 'pip') {
    // 켤 때: 서울 전체처럼 넓게 보고 있으면 성동구로 들어가 차가 움직이는 게 보이게 한다 (동까지 들어가 있으면 그대로)
    if (rmap && rmap.state().level < 2) { M.mapSheetH = snapPx(M.snap === 'full' ? 'half' : M.snap); rmap.go(SD_CODES); }
    const ae = document.activeElement;
    if (desktop.matches && (ae === $('#mv-cam') || ae === document.body || !ae)) { const pm = view.querySelector('.lf-pip .lf-pb2.min'); if (pm) pm.focus({ preventScroll: true }); }
  } else if (v === 'none' && was !== 'none') {
    const ae = document.activeElement;
    if (!ae || ae === document.body || !ae.isConnected || !ae.offsetParent) $('#mv-cam').focus({ preventScroll: true });
  }
}
$('#mv-cam').addEventListener('click', () => { if (ready()) setCam(cam === 'pip' ? 'none' : 'pip'); });
desktop.addEventListener('change', () => { if (!started) return; if (!view.hidden) setSnap(M.snap, true); if (cam === 'pip') placeDrv(); });

// ───────────── 시작 · 탭 전환 ─────────────
onMineChange((items) => {
  myRecs = items.map(myRecord);
  if (rmap && M.mine) refreshMap();
  if (!lyBox.hidden) renderLayers();
});
async function start() {
  const msg = $('#mv-msg');
  // 자료·지도 준비 중 어디서 실패해도 started 를 비우고 ‘다시 시도’를 띄운다 (실패한 약속에 영영 묶이지 않게)
  try {
    sd = await loadSd();
    msg.hidden = true;
    // 내 기록(IndexedDB)이 다른 탭 때문에 열리지 않아도 지도는 연다: 1.5초만 기다리고, 늦게 오면 onMineChange 로 점을 더한다
    await Promise.race([loadMine().catch(() => {}), new Promise((r) => setTimeout(r, 1500))]);
    setSnap('peek', true);
    renderSheet(); paintLyBtn();
    await initMap();
  } catch (e) {
    started = null; msg.hidden = false;
    msg.replaceChildren(el('span', '', `${sd ? '지도를 준비하지 못했습니다' : '자료를 불러오지 못했습니다'}. (${String((e && e.message) || e)}) `));
    const b = el('button', 'kbtn', '다시 시도'); b.type = 'button'; b.addEventListener('click', () => { msg.hidden = true; showMap(); }); msg.appendChild(b);
    throw e;
  }
}
/** opt: '' | 'route' | 'rain' | 'hot' | 'camera' | 'place-<id>' (홈에서 들어올 때) */
export async function showMap(opt = '') {
  const seq = ++showSeq;
  if (!started) started = start();
  try { await started; } catch { return; }
  // 기다리는 동안 다른 탭으로 갔거나 새로 불렸으면 이 요청은 버린다
  if (seq !== showSeq || view.hidden) return;
  setSnap(M.snap, true);
  if (opt === 'route' && M.mode !== 'route') setMode('route');
  if (opt === 'rain' && !M.rain) { M.rain = true; M.heat = false; layers.set('rain', true); afterFilter(); }
  if (opt === 'hot' && M.mode !== 'status') setMode('status'); // 신고 집중 지역은 막힘 현황 위에서 본다
  if (opt === 'hot' && !M.hot) { M.hot = true; layers.set('hot', true); afterFilter(); }
  if (opt.startsWith('place-')) {
    const p = sd.places.find((x) => x.id === opt.slice(6));
    if (p) { if (M.mode !== 'route') setMode('route'); openPlace(p); }
  }
  if (opt === 'camera') setCam('pip'); // #camera 도 차량 주행으로 연다 (전체 화면 카메라는 없다)
  else if (cam !== 'none') setCam(cam); // 다른 탭에서 돌아왔을 때 작은 창을 실제로 다시 붙인다
}
export function hideMap() {
  showSeq++;
  if (live) live.setActive(false);
  $('#mv-cam').setAttribute('aria-pressed', String(cam !== 'none'));
  if (!lyBox.hidden) { lyBox.hidden = true; $('#mv-lybtn').setAttribute('aria-expanded', 'false'); }
}
