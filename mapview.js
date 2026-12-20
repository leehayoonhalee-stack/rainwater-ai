// 청소 지도 (#map): 지도 한 장 + 아래에서 끌어 올리는 목록 한 장 (데스크톱은 왼쪽 400px 칸)
//  - 모드: 막힘 현황(등급 점) | 추천 경로(경로 선 · 방문 순서). 숫자는 모두 지난 신고(신고 당시 사진) 기준
//  - 지도 점·목록·경로는 장소(같은 주소) 단위이고 신고 당시 사진만 쓴다. 처리 결과 사진은 같은 신고번호끼리만 짝지어 상세에서 보여 준다
//  - 레이어: 등급 거르기 · 반복 신고 지역 · 동별 막힘 분포 · 강수량 · 청소차 평소 동선 · 내 판정 기록
//  - 시트 높이가 바뀌어도 지도 축척은 그대로 두고, 보이는 범위의 가운데만 옮긴다
//  - 청소차 카메라: 휴대폰은 전체 화면, 데스크톱은 지도 위 작은 창(처음에는 접혀 있음)
import { $, el, GRADES, ORDER, chip, renderResult, placeName, photoFrame, trapOutside } from './ui.js';
import { loadSd, routeStops, myRecord, heatOf, kakaoTo, dateText, SCORE_PARTS, SD_SGG } from './data.js';
import { RegionMap, project } from './map.js';
import { initLayers } from './layers.js';
import { SPEED_KMH } from './routes.js';
import { onMineChange, loadMine } from './mine.js';
import { minutes, numBlocks } from './home.js';
import { downloadCSV, printWorkOrder } from './export.js';

const SD_CODES = ['11', SD_SGG];
const desktop = window.matchMedia('(min-width: 1024px)');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const view = $('#view-map'), sheet = $('#mv-sheet'), head = $('#mv-head'), body = $('#mv-body'), lyBox = $('#mv-layers'), grabBtn = $('#mv-grabbtn');
const M = {
  mode: 'status', grades: new Set(ORDER), hot: false, heat: false, rain: false, sweep: false, mine: false,
  view: 'list', sel: null, snap: 'peek', route: null, routeBusy: false, routeErr: '', others: false, mapSheetH: 0, listTop: 0,
};
let sd = null, rmap = null, layers = null, started = null, myRecs = [], live = null, liveP = null, cam = 'none', showSeq = 0;
const short = (p) => placeName(p.rep || p, true);
const ready = () => !!(rmap && layers);

// ───────────── 지도 점 · 동 색 ─────────────
const shown = () => (sd ? sd.places.filter((p) => M.grades.has(p.key)) : []);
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
// 동 색(막힘 분포)은 레이어에서 켤 때만. 강수량을 켜면 끈다 (면 색 두 가지를 겹치지 않는다)
function regionInfo(lk, code) {
  if (M.mode !== 'status' || !M.heat || M.rain || !agg || !agg[lk]) return null;
  const a = agg[lk].get(code);
  if (!a) return null;
  return { heat: heatOf(a), label: `장소 ${a.n}곳, 상 ${a.hi}곳·중 ${a.md}곳` };
}
function refreshMap() {
  if (!rmap) return;
  aggregate();
  rmap.setPoints(points());
  rmap.paint();
  if (M.sel && M.mode === 'status') { const p = rmap.points.find((x) => x.id === M.sel.id); if (p) rmap.selectPoint(p, false); }
}

// ───────────── 아래 칸 (휴대폰: 끌어 올리는 시트 · 데스크톱: 왼쪽 칸) ─────────────
// 높이: 접힘 108px · 목록 38% · 상세 46% · 전체 88% (지도 칸 높이 기준)
const SNAPS = ['peek', 'half', 'full'];
const SNAP_NAME = { peek: '접힘', half: '중간', full: '전체' };
function snapPx(s) {
  const H = view.clientHeight || 600;
  if (s === 'peek') return 108;
  if (s === 'full') return Math.round(H * 0.88);
  return Math.round(H * (M.view === 'detail' ? 0.46 : 0.38));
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
function headList() {
  head.replaceChildren();
  const t = el('div', 'sh-t');
  if (M.mode === 'status') {
    const n = shown().filter((p) => p.key === 'high' || p.key === 'mid').length;
    t.appendChild(el('b', '', `우선 확인 ${n}곳`));
    const reports = shown().reduce((s, p) => s + p.reports, 0);
    t.appendChild(el('span', '', `지난 신고 ${reports}건 · ${shown().length}곳 · 신고 당시 기준`));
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
      const nh = R.order.filter((x) => !x.stop.rank).length;
      t.appendChild(el('b', '', `추천 경로 ${R.order.length}곳`));
      t.appendChild(el('span', '', `상 ${nh} · 중 ${R.order.length - nh} · ${R.km.toFixed(1)}km · 이동 약 ${minutes(R.km)}분`));
    }
    head.appendChild(t);
    const b = el('button', 'btn btn-secondary btn-small', '막힘 현황'); b.type = 'button';
    b.addEventListener('click', () => setMode('status'));
    head.appendChild(b);
  }
}
/** 목록 한 줄: [등급] 주소 › / 동 · 사진 N장 · 신고 N건 · 반복 */
function placeRow(p, i) {
  const li = el('li');
  const b = el('button', `prow c-${p.key}`); b.type = 'button'; b.dataset.id = p.id;
  if (i != null) b.appendChild(el('span', `ord c-${p.key}`, String(i + 1)));
  else b.appendChild(chip(p.key));
  const w = el('span', 'pw');
  w.appendChild(el('b', 'a', short(p)));
  const m = el('span', 'm');
  const bits = [];
  if (i != null) bits.push(GRADES[p.key].name);
  if (p.dong) bits.push(p.dong);
  bits.push(`사진 ${p.photos}장`);
  if (p.reports > 1) bits.push(`신고 ${p.reports}건`);
  m.append(bits.join(' · '));
  if (p.hot) m.appendChild(el('span', 'hotb', '반복'));
  w.appendChild(m);
  b.appendChild(w);
  b.appendChild(chev());
  b.setAttribute('aria-label', `${i != null ? `${i + 1}번째 방문, ` : ''}${short(p)}${p.dong ? `, ${p.dong}` : ''}, ${GRADES[p.key].name} ${GRADES[p.key].plain}, 사진 ${p.photos}장${p.reports > 1 ? `, 이 주소 신고 ${p.reports}건` : ''}${p.hot ? ', 반복 신고 지역' : ''}. 자세히 보기`);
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
  if (!R) return { list: shown(), route: null };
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
function bodyList() {
  body.replaceChildren();
  if (M.mode === 'route') {
    const st = layers ? layers.routeState() : null;
    const row = el('div', 'start-row');
    const s = el('span', 'st'); s.append('출발 '); s.appendChild(el('b', '', st ? st.start.name : '성동구청(예시)')); row.appendChild(s);
    const pk = el('button', 'kbtn', '지도에서 고르기'); pk.type = 'button';
    pk.addEventListener('click', () => { if (!ready()) return; layers.setPicking(true); if (!desktop.matches) setSnap('peek'); });
    row.appendChild(pk);
    if (st && st.own) { const r = el('button', 'kbtn', '구청으로'); r.type = 'button'; r.addEventListener('click', () => layers.resetStart()); row.appendChild(r); }
    body.appendChild(row);
    const R = M.route;
    if (R && R.order && R.order.length) {
      const nb = el('dl', 'rc-nums sh-nums'); numBlocks(nb, R); body.appendChild(nb);
      body.appendChild(el('p', 'sh-note', `시속 ${SPEED_KMH}km 가정 · 작업·복귀 시간 제외 · 도로 방향(일방통행)은 반영하지 않은 예시 경로`));
      const ol = el('ol', 'plist');
      R.order.forEach((o, i) => ol.appendChild(placeRow(o.stop.items[0].rec, i)));
      body.appendChild(ol);
      if (!M.routeBusy && !M.routeErr) body.appendChild(exportRow(true));
    }
    if (R && R.skipped && R.skipped.length) body.appendChild(el('p', 'note', `길이 닿지 않아 뺀 곳 ${R.skipped.length}곳`));
    return;
  }
  const list = shown();
  if (!list.length) { body.appendChild(el('p', 'empty-l', '고른 등급의 장소가 없습니다')); return; }
  const pri = list.filter((p) => p.key === 'high' || p.key === 'mid'), rest = list.filter((p) => !pri.includes(p));
  if (pri.length) {
    const ol = el('ol', 'plist');
    for (const p of pri) ol.appendChild(placeRow(p));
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
    for (const p of rest) ol.appendChild(placeRow(p));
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
/** 사진 한 칸 (4:5, 빗물받이 가운데로 자름). 누르면 원본 */
function photoTile(r, label, emptyText) {
  const f = el('figure', 'cmp-t');
  if (r && r.thumb) f.appendChild(photoFrame(r.thumb, { ar: r.ar, box: r.box, key: r.key, frameAr: 4 / 5, alt: `${label} 사진, ${GRADES[r.key].name} ${GRADES[r.key].plain}` }));
  else { const n = el('div', 'pf-none'); n.appendChild(el('span', '', emptyText || '사진 없음')); f.appendChild(n); }
  const cap = el('figcaption'); cap.append(el('span', '', label)); if (r) cap.appendChild(chip(r.key));
  f.appendChild(cap);
  return f;
}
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
function renderDetail() {
  const p = M.sel;
  head.replaceChildren();
  const back = el('button', 'back-btn'); back.type = 'button'; back.setAttribute('aria-label', '목록으로');
  back.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  back.addEventListener('click', closeDetail);
  head.appendChild(back);
  const t = el('div', 'sh-t'); t.appendChild(el('b', '', p.mine ? '내 판정' : short(p)));
  if (!p.mine && p.dong) t.appendChild(el('span', '', p.dong));
  head.appendChild(t);
  body.replaceChildren();
  const box = el('div', 'pd');
  if (p.mine) { renderResult(box, p.item, {}); body.appendChild(box); return; }
  const g = GRADES[p.key];
  // 등급 · 처리 상태 · 신고일 (대표 신고 하나)
  const gr = el('div', `pd-grade c-${p.key}`);
  gr.appendChild(chip(p.key, 'lg'));
  const gt = el('div', 'pd-gt'); gt.appendChild(el('b', '', g.plain));
  gt.appendChild(el('span', '', `${p.date ? dateText(p.date) + ' 신고' : '신고일 모름'} · 신고 당시`)); gr.appendChild(gt);
  if (p.status) gr.appendChild(el('span', 'pd-st' + (p.status === '처리완료' ? ' done' : ''), p.status));
  box.appendChild(gr);
  // 같은 신고의 신고 당시 · 처리 결과
  const cmp = el('div', 'cmp2');
  cmp.append(photoTile(p.rep, '신고 당시'), photoTile(p.repAfter, '처리 결과', '처리 결과 사진 없음'));
  box.appendChild(cmp);
  box.appendChild(el('p', 'pd-rn', p.repAfter ? `두 사진 모두 신고 ${p.rep.rn}번 · 사진을 누르면 원본을 봅니다` : `신고 ${p.rep.rn}번 · 같은 신고의 처리 결과 사진은 없습니다`));
  // 숫자: 이 주소 신고 · 주변 50m 신고 · 경로 순서 (각각 뜻을 적는다)
  const facts = el('dl', 'pd-facts');
  const fact = (k, v) => { const d = el('div'); d.appendChild(el('dt', '', k)); d.appendChild(el('dd', '', v)); facts.appendChild(d); };
  fact('이 주소 신고', `${p.reports}건`);
  if (p.hot) fact('주변 50m 신고', `${p.hot.n}건`);
  fact(...routeFact(p)); facts.lastChild.dataset.f = 'route';
  box.appendChild(facts);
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
    + `‘주변 50m 신고’는 서로 50m 안에 이어진 막힘 신고를 한 묶음으로 센 수입니다.`));
  box.appendChild(why);
  // 이 주소의 다른 신고 (신고번호별)
  if (p.cases.length > 1) {
    const oc = el('details', 'pd-cases');
    const s2 = el('summary'); s2.appendChild(el('b', '', `이 주소의 신고 ${p.cases.length}건`)); oc.appendChild(s2);
    const ul = el('ul');
    for (const c of p.cases) {
      const li = el('li', 'case-row');
      const meta = el('div', 'cr-m'); meta.appendChild(el('b', '', `신고 ${c.rn}번`)); meta.appendChild(el('span', '', [c.date ? dateText(c.date) : '', c.status].filter(Boolean).join(' · ')));
      li.appendChild(meta);
      const ph = el('div', 'cr-ph');
      ph.append(photoTile(c.at[0], '신고 당시'), photoTile(c.after[0] || null, '처리 결과', '없음'));
      li.appendChild(ph);
      ul.appendChild(li);
    }
    oc.appendChild(ul);
    box.appendChild(oc);
  }
  body.appendChild(box);
}
function openPlace(p, opener) {
  if (M.view === 'list') M.listTop = body.scrollTop;
  M.sel = p; M.view = 'detail'; M.opener = opener || null;
  renderSheet();
  body.scrollTop = 0;
  if (!desktop.matches) setSnap(M.snap === 'full' ? 'full' : 'half'); // 상세 높이(46%)로 맞추고 고른 곳을 보이는 가운데로
  if (rmap) {
    if (M.mode === 'status') { const pt = rmap.points.find((x) => x.id === p.id); if (pt) rmap.selectPoint(pt, false); }
    else layers.markStop(p.id);
    if (desktop.matches && p.lat != null) { const [x, y] = project(p.lng, p.lat); rmap.centerOn(x, y); }
  }
  const bk = head.querySelector('.back-btn'); if (bk) bk.focus({ preventScroll: true });
}
function closeDetail() {
  const id = M.sel && M.sel.id;
  M.view = 'list'; M.sel = null;
  if (rmap) { rmap.selectPoint(null, false); if (layers) layers.markStop(null); }
  renderSheet();
  if (!desktop.matches && M.snap === 'half') setSnap('half');
  body.scrollTop = M.listTop || 0; // 목록 위치 되돌리기
  const b = id && body.querySelector(`[data-id="${id}"]`);
  if (b) { b.classList.add('on'); b.focus({ preventScroll: true }); b.scrollIntoView({ block: 'nearest' }); } // 방금 본 줄 표시 (데스크톱)
}

// ───────────── 모드 · 레이어 ─────────────
const modeBtns = [...document.querySelectorAll('.mv-mode button')];
for (const b of modeBtns) b.addEventListener('click', () => { if (ready()) setMode(b.dataset.mode); });
function setControlsReady(v) {
  for (const b of [...modeBtns, $('#mv-lybtn'), $('#mv-cam'), $('#mv-up')]) { b.disabled = !v; b.setAttribute('aria-busy', String(!v)); }
}
setControlsReady(false); // 지도가 준비되기 전에는 모드·레이어를 못 누른다
function setMode(m) {
  M.mode = m === 'route' ? 'route' : 'status';
  for (const b of modeBtns) b.setAttribute('aria-pressed', String(b.dataset.mode === M.mode));
  view.dataset.mode = M.mode;
  M.view = 'list'; M.sel = null;
  if (rmap) rmap.selectPoint(null, false);
  if (layers) layers.set('route', M.mode === 'route');
  refreshMap(); renderSheet();
  // 모드를 바꾸면 성동구 전체가 보이게 되돌린다 (상세에서 옮겨 둔 화면이 경로를 자르지 않게)
  if (rmap && rmap.st) { if (rmap.st.level === 2) { rmap.goal = rmap.target(); rmap.animateTo(rmap.goal, false); } else rmap.go(SD_CODES); }
}
function filterCount() { return (ORDER.length - M.grades.size) + M.hot + M.heat + M.rain + M.sweep + M.mine; }
function paintLyBtn() {
  const n = filterCount();
  $('#mv-lylab').textContent = n ? `레이어 ${n}` : '레이어';
  $('#mv-lybtn').classList.toggle('on', n > 0);
}
function renderLayers() {
  lyBox.replaceChildren();
  const h = el('div', 'ly-h'); h.appendChild(el('b', '', '레이어'));
  const x = el('button', 'kbtn', '닫기'); x.type = 'button'; x.dataset.id = 'close'; x.addEventListener('click', () => openLayers(false)); h.appendChild(x);
  lyBox.appendChild(h);
  const g = el('div', 'ly-sec'); g.appendChild(el('span', 'ly-k', '등급 · 지도 점 색'));
  const row = el('div', 'ly-grades');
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
  g.appendChild(el('p', 'ly-note', '지난 신고의 신고 당시 사진 기준입니다. 지금 막혀 있다는 뜻은 아닙니다.'));
  lyBox.appendChild(g);
  const sw = (id, name, sub, on, fn) => {
    const b = el('button', 'ly-sw'); b.type = 'button'; b.setAttribute('role', 'switch'); b.setAttribute('aria-checked', String(on)); b.dataset.id = id;
    const t = el('span', 'lt'); t.appendChild(el('b', '', name)); if (sub) t.appendChild(el('small', '', sub)); b.appendChild(t);
    b.appendChild(el('i', 'tg'));
    b.addEventListener('click', fn);
    lyBox.appendChild(b);
    return b;
  };
  sw('hot', '반복 신고 지역', sd ? `${sd.hot.length}곳 · 50m 안 막힘 신고 2건 이상` : '', M.hot, () => { M.hot = !M.hot; layers.set('hot', M.hot); afterFilter(); });
  sw('heat', '동별 막힘 분포', '상·중 장소 비율이 높을수록 붉게', M.heat, () => { M.heat = !M.heat; if (M.heat && M.rain) { M.rain = false; layers.set('rain', false); } afterFilter(); });
  if (M.heat && !M.rain) {
    const lg = el('div', 'ly-heatlg'); lg.setAttribute('aria-hidden', 'true');
    lg.append(el('span', '', '적음'), el('i'), el('span', '', '많음'));
    lyBox.appendChild(lg);
  }
  sw('rain', '강수량', layers && layers.demo() ? '예시 비' : '지난 1시간 · Open-Meteo', M.rain, () => { M.rain = !M.rain; if (M.rain) M.heat = false; layers.set('rain', M.rain); afterFilter(); });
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
      M.grades = new Set(ORDER); M.heat = false;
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
  const top = ($('.mv-top').offsetHeight || 0) + 22;
  if (desktop.matches) return { top, bottom: 16 };
  return { top, bottom: snapPx(M.snap === 'full' ? 'half' : M.snap) + 12 };
}
async function initMap() {
  if (!rmap) rmap = new RegionMap($('#mv-map'), {
    mode: 'browse', base: { codes: SD_CODES, sidoName: '서울특별시' }, inset,
    label: '청소 지도: 점을 누르면 그 장소를 봅니다. 동을 누르면 확대하고, 끌어서 옮깁니다',
    regionInfo,
    // 상세를 연 동안에는 지도 위 말풍선을 띄우지 않는다 (아래 칸에 같은 주소·등급이 있다)
    pointTip: (p) => (M.view === 'detail' && M.sel && p.id === M.sel.id ? [] : [`${GRADES[p.key].name} · ${GRADES[p.key].plain}`, p.mine ? '내 판정' : short(p)]),
    onNavigate: () => { if (layers) layers.onNavigate(); },
    onPoint: (p, how) => { if (p && how === 'click') openPlace(p); },
    onOverlays: () => { if (layers) layers.place(); if (live) live.place(); },
  });
  if (!layers) layers = initLayers({
    rmap, hotSpots: () => sd.hot, getStops: () => routeStops(shown()),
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
  await rmap.go(SD_CODES, { instant: true });
  setControlsReady(true);
}
$('#mv-up').addEventListener('click', () => { if (rmap) { M.mapSheetH = snapPx(M.snap === 'full' ? 'half' : M.snap); rmap.go(SD_CODES); } });

// ───────────── 청소차 카메라 (livefeed.js) ─────────────
const camview = $('#camview');
let camRelease = null;
function ensureLive() {
  if (liveP) return liveP;
  liveP = import('./livefeed.js').then(({ createLiveFeed }) => {
    live = createLiveFeed($('#cv-live'), {
      getMap: () => rmap, recs: sd.recs, feedRows: 4,
      onPick: (r) => { const p = sd.places.find((x) => x.addr === r.addr); setCam(desktop.matches ? 'pip' : 'none'); if (p) openPlace(p); },
      onExpand: () => setCam('full'), onCollapse: () => setCam('none'),
    });
    return live;
  }).catch(() => { liveP = null; $('#cv-live').replaceChildren(el('p', 'lf-load', '불러오지 못했습니다.')); });
  return liveP;
}
/** cam: 'none' 닫힘 · 'pip' 지도 위 작은 창(데스크톱) · 'full' 전체 화면 */
let camOpener = null;
async function setCam(v) {
  if (v === 'pip' && !desktop.matches) v = 'none';
  const was = cam; cam = v;
  if (v === 'full' && was !== 'full') camOpener = document.activeElement;
  camview.hidden = v !== 'full';
  document.body.classList.toggle('lock', v === 'full');
  // 전체 화면 카메라가 열린 동안 바깥(지도·탭)은 Tab 으로 갈 수 없다
  if (v === 'full' && !camRelease) camRelease = trapOutside(camview);
  if (v !== 'full' && camRelease) { camRelease(); camRelease = null; }
  $('#mv-cam').setAttribute('aria-pressed', String(v !== 'none'));
  if (v === 'none' && !live) return;
  await ensureLive();
  if (!live || cam !== v) return;
  live.dock(v === 'pip' ? 'pip' : 'home');
  live.setActive(v !== 'none' && !view.hidden);
  const camBtn = $('#mv-cam'), ae = document.activeElement;
  if (v === 'full') $('#cv-x').focus({ preventScroll: true });
  else if (was === 'full' && camOpener && camOpener.isConnected && camOpener.offsetParent) camOpener.focus({ preventScroll: true });
  else if (v === 'pip' && was !== 'pip' && (ae === camBtn || ae === document.body || !ae)) {
    // 데스크톱: 작은 창이 열리면 카메라 단추가 숨으므로 초점을 작은 창의 ‘접기’로 옮긴다
    const pm = view.querySelector('.lf-pip .lf-pb2.min'); if (pm) pm.focus({ preventScroll: true });
  } else if (v === 'none' && was !== 'none' && (!ae || ae === document.body || !ae.isConnected || !ae.offsetParent)) camBtn.focus({ preventScroll: true });
}
$('#mv-cam').addEventListener('click', () => { if (ready()) setCam(desktop.matches ? (cam === 'pip' ? 'none' : 'pip') : 'full'); });
$('#cv-x').addEventListener('click', () => setCam(desktop.matches ? 'pip' : 'none'));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && cam === 'full') setCam(desktop.matches ? 'pip' : 'none'); });
desktop.addEventListener('change', () => { if (!started) return; if (!view.hidden) setSnap(M.snap, true); if (cam === 'pip') setCam('none'); });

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
    await loadMine().catch(() => {});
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
  if (opt === 'hot' && M.mode !== 'status') setMode('status'); // 반복 신고 지역은 막힘 현황 위에서 본다
  if (opt === 'hot' && !M.hot) { M.hot = true; layers.set('hot', true); afterFilter(); }
  if (opt.startsWith('place-')) {
    const p = sd.places.find((x) => x.id === opt.slice(6));
    if (p) { if (M.mode !== 'route') setMode('route'); openPlace(p); }
  }
  if (opt === 'camera') setCam(desktop.matches ? 'pip' : 'full');
  else if (cam === 'full') setCam(desktop.matches ? 'pip' : 'none'); // #camera 에서 뒤로 가기 등으로 지도 주소가 되면 전체 화면을 닫는다
  else if (cam !== 'none') setCam(cam); // 다른 탭에서 돌아왔을 때 작은 창을 실제로 다시 붙인다
}
export function hideMap() {
  showSeq++;
  if (live) live.setActive(false);
  if (cam === 'full') {
    cam = desktop.matches ? 'pip' : 'none'; camview.hidden = true; document.body.classList.remove('lock');
    if (camRelease) { camRelease(); camRelease = null; }
  }
  $('#mv-cam').setAttribute('aria-pressed', String(cam !== 'none'));
  if (!lyBox.hidden) { lyBox.hidden = true; $('#mv-lybtn').setAttribute('aria-expanded', 'false'); }
}
