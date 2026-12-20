// 달빗 관제 대시보드 (ops.html) — 구청 담당자용 한 화면.
// 숫자는 모두 data/ 의 자료(성동구 지난 신고 사진의 AI 판정)와 이 기기의 작업 표시(localStorage)에서 그 자리에서 센다.
//  - 장소·우선순위·추천 경로·자주 막힌 곳은 신고 당시 사진만 쓴다. 처리 결과 사진은 같은 신고번호의 비교에만 쓴다.
//  - 바깥 요청: Open-Meteo 강수(좌표만). 차량 카메라는 녹화 영상으로 만든 시연이다.
//  - 신고인 이름·연락처·신고 내용은 자료에 없고 보여 주지도 않는다.
import { $, el, GRADES, ORDER, NEED, chip, num, photoFrame, openPhoto, placeName } from './ui.js';
import { loadSd, routeStops, heatOf, kakaoTo, dateText, SCORE_PARTS, SD_SGG, RANK } from './data.js';
import { RegionMap, loadDong, project } from './map.js';
import { initLayers, minText } from './layers.js';
import { planRoute, SPEED_KMH, DEPOT } from './routes.js';
import { toCSV, printWorkOrder } from './export.js';
import { derive, pairStats, aiStats, monthStats, reasonStats, gradeCount, nearCount, dongStats, asOfDate, ymd, fromYmd, NEAR_M } from './ops-data.js';
import { work, CARS, STATUS } from './ops-state.js';
import { fetchForecast, rainStage, mmText, hourText, REF_LINES, TH } from './ops-rain.js';

// 저장 시각(ISO, UTC)을 이 기기 시각 'YYYY-MM-DD HH:MM'으로
const stamp = (iso) => { const d = new Date(iso); if (isNaN(d)) return ''; const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`; };

const THEME_KEY = 'dalbit.ops.theme';
const SD_CODES = ['11', SD_SGG];
const SVGNS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const short = (p) => placeName(p.rep || p, true);
const pct = (a, b, d = 0) => (b ? (100 * a / b).toFixed(d) : (0).toFixed(d));
const two = (n) => String(n).padStart(2, '0');
const isTarget = (p) => p.key === 'high' || p.key === 'mid';
const btn = (cls, text, attrs = {}) => { const b = el('button', cls, text); b.type = 'button'; for (const k in attrs) b.setAttribute(k, attrs[k]); return b; };

// ───────────── 상태 ─────────────
const F = { dong: '', grades: new Set(ORDER), from: '', to: '', preset: 'all' };
const L = { dots: true, heat: true, route: true, sweep: false, hot: true, rain: false };
const Q = { sort: 'pri', q: '', status: 'all', hot: false, sel: new Set() };
let sd = null, D = null, placesG = [], placesF = [], asOf = '', dongs = [];
let rmap = null, layers = null, live = null, liveP = null;
let route = null, routeBusy = false, routeErr = '', routeKey = '', routeSeq = 0, visit = new Map();
let fc = null, fcErr = '', fcBusy = false;
let drawer = null; // { key, opener }
let tab = 'alert';

// ───────────── 머리: 시각 · 화면 밝기 · 전체 화면 ─────────────
function tickClock() {
  const d = new Date();
  $('#o-clock').textContent = `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  const dark = t === 'dark';
  $('#o-theme').setAttribute('aria-label', dark ? '밝은 화면으로 바꾸기' : '어두운 화면으로 바꾸기');
  $('#o-theme-t').textContent = dark ? '밝게' : '어둡게';
  const m = document.querySelector('meta[name="theme-color"]'); if (m) m.content = dark ? '#0B0F14' : '#F4F6F9';
}
$('#o-theme').addEventListener('click', () => {
  const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  applyTheme(t);
  try { localStorage.setItem(THEME_KEY, t); } catch { /* 저장 못 해도 이번에는 바뀐다 */ }
});
const fsOk = !!(document.documentElement.requestFullscreen && document.fullscreenEnabled);
if (!fsOk) $('#o-full').hidden = true;
$('#o-full').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen().catch(() => {});
});
document.addEventListener('fullscreenchange', () => {
  const on = !!document.fullscreenElement;
  $('#o-full').setAttribute('aria-pressed', String(on));
  $('#o-full-t').textContent = on ? '전체 화면 끝' : '전체 화면';
  $('#o-full').setAttribute('aria-label', on ? '전체 화면 끝내기' : '전체 화면');
});
$('#o-rainpill').addEventListener('click', () => { setTab('rain'); $('#t-rain').focus(); });

// 지도·대기열 칸 높이: 머리·거르기·지표 줄을 뺀 화면 높이 (줄이 접혀 높이가 바뀌어도 맞춘다)
const chromeRO = new ResizeObserver(() => {
  const h = ['.o-top', '.o-filter', '#o-kpis'].reduce((t, s) => t + ($(s) ? $(s).offsetHeight : 0), 0);
  document.documentElement.style.setProperty('--chrome', h + 'px');
});
for (const s of ['.o-top', '.o-filter', '#o-kpis']) chromeRO.observe($(s));

// ───────────── 거르기 ─────────────
function buildFilters() {
  const sel = $('#f-dong');
  for (const d of dongs) {
    const n = sd.places.filter((p) => p.codes.dong === d.code).length;
    const o = el('option', '', n ? `${d.name} (${n})` : d.name); o.value = d.code;
    sel.appendChild(o);
  }
  sel.addEventListener('change', () => setDong(sel.value, true));

  const gbox = $('#f-grades');
  for (const k of ORDER) {
    const b = btn(`o-gchip c-${k}`, '', { 'aria-pressed': 'true', 'data-k': k });
    b.appendChild(el('i')); b.append(GRADES[k].name);
    b.title = `${GRADES[k].name} · ${GRADES[k].plain}`;
    b.addEventListener('click', () => {
      if (F.grades.has(k)) { if (F.grades.size > 1) F.grades.delete(k); } else F.grades.add(k);
      paintFilters(); recompute();
    });
    gbox.appendChild(b);
  }

  const pre = $('#f-preset');
  for (const [id, name] of [['all', '전체'], ['7', '7일'], ['30', '30일'], ['90', '90일'], ['365', '1년']]) {
    const b = btn('', name, { 'aria-pressed': String(id === 'all'), 'data-p': id });
    b.addEventListener('click', () => setPreset(id));
    pre.appendChild(b);
  }
  const lo = sd.recs.reduce((m, r) => (r.d && (!m || r.d < m) ? r.d : m), '');
  const iso = (s) => (s ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : '');
  for (const id of ['#f-from', '#f-to']) { $(id).min = iso(lo); $(id).max = iso(asOf); }
  const onDate = () => {
    F.from = ($('#f-from').value || '').replace(/-/g, ''); F.to = ($('#f-to').value || '').replace(/-/g, '');
    if (F.from && F.to && F.from > F.to) [F.from, F.to] = [F.to, F.from];
    F.preset = F.from || F.to ? 'custom' : 'all';
    paintFilters(); recompute();
  };
  $('#f-from').addEventListener('change', onDate); $('#f-to').addEventListener('change', onDate);
  $('#f-reset').addEventListener('click', () => {
    F.grades = new Set(ORDER); F.from = ''; F.to = ''; F.preset = 'all';
    Q.q = ''; Q.status = 'all'; Q.hot = false; $('#q-search').value = '';
    setDong('', true);
    paintFilters(); recompute();
  });
}
function setPreset(id) {
  F.preset = id;
  if (id === 'all') { F.from = ''; F.to = ''; }
  else { const d = fromYmd(asOf); d.setDate(d.getDate() - (+id - 1)); F.from = ymd(d); F.to = asOf; }
  paintFilters(); recompute();
}
function paintFilters() {
  for (const b of $('#f-grades').children) b.setAttribute('aria-pressed', String(F.grades.has(b.dataset.k)));
  for (const b of $('#f-preset').children) b.setAttribute('aria-pressed', String(b.dataset.p === F.preset));
  const iso = (s) => (s ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : '');
  $('#f-from').value = iso(F.from); $('#f-to').value = iso(F.to);
  $('#f-dong').value = F.dong;
}
function setDong(code, moveMap) {
  F.dong = code || '';
  $('#f-dong').value = F.dong;
  if (moveMap && rmap) rmap.go(F.dong ? [...SD_CODES, F.dong] : SD_CODES);
  recompute();
}
const dongName = (code) => { const d = dongs.find((x) => x.code === code); return d ? d.name : ''; };

// ───────────── 다시 세기 ─────────────
function recompute() {
  if (!sd) return;
  D = derive(sd, F);
  placesG = D.places.filter((p) => F.grades.has(p.key));
  placesF = F.dong ? placesG.filter((p) => p.codes.dong === F.dong) : placesG;
  // 선택은 지금 자료에 있는 장소만 남긴다
  const keys = new Set(D.places.map(work.key));
  for (const k of [...Q.sel]) if (!keys.has(k)) Q.sel.delete(k);
  const parts = [];
  if (F.dong) parts.push(dongName(F.dong));
  if (F.grades.size < ORDER.length) parts.push(ORDER.filter((k) => F.grades.has(k)).map((k) => GRADES[k].name).join('·'));
  if (F.from || F.to) parts.push(`${dateText(F.from) || '처음'} ~ ${dateText(F.to) || '끝'}`);
  $('#f-sum').textContent = `장소 ${num(placesF.length)}곳` + (parts.length ? ` · ${parts.join(' · ')}` : '');
  scheduleRoute();
  renderAll();
}
function renderAll() {
  renderKpis(); renderQueue(); refreshMap(); renderAlerts(); renderRain(); renderDong(); renderAnalysis();
  if (drawer) renderDrawer();
}
function onWork() {
  scheduleRoute();
  renderKpis(); renderQueue(); renderAlerts(); renderRain(); renderDong(); placeMarks();
  if (drawer) renderDrawer();
}
work.onChange(onWork);

// ───────────── 추천 경로 (완료한 곳은 빼고, 상 먼저 · 중 다음) ─────────────
const routeTargets = () => placesF.filter((p) => isTarget(p) && work.of(p).s !== 'done');
const startPt = () => (layers ? layers.start() : DEPOT);
async function scheduleRoute() {
  const targets = routeTargets(), start = startPt();
  const key = targets.map(work.key).join('|') + '@' + start.lat + ',' + start.lng + '#' + F.from + '-' + F.to;
  if (key === routeKey) return;
  routeKey = key;
  const seq = ++routeSeq;
  routeErr = '';
  if (!targets.length) { route = { order: [], km: 0, skipped: [] }; routeBusy = false; afterRoute(); return; }
  routeBusy = true; renderKpis();
  let R = null;
  let err = '';
  try { R = await planRoute(routeStops(targets), start, { merge: false }); } catch (e) { err = String((e && e.message) || e); }
  if (seq !== routeSeq) return;
  routeErr = err;
  route = R; routeBusy = false;
  afterRoute();
}
function afterRoute() {
  visit = new Map();
  if (route) route.order.forEach((o, i) => visit.set(work.key(o.stop.items[0].rec), i + 1));
  renderKpis(); renderQueue();
  if (layers) layers.refresh();
  if (drawer) renderDrawer();
}

// ───────────── 지표 ─────────────
/** 자주 막힌 곳: 지금 동·등급 거르기에 든 장소가 속한 곳만 */
function hotSpotsF() {
  if (!D) return [];
  const inF = new Set(placesF.map((p) => p.hot).filter(Boolean));
  return D.hot.filter((h) => inF.has(h));
}
function kpi(id, tone, k, v, unit, sub, extra) {
  const b = btn(`o-kpi t-${tone}`, '', { 'data-id': id });
  b.appendChild(el('span', 'k', k));
  const vb = el('b', 'v', v); if (unit) vb.appendChild(el('em', '', unit)); b.appendChild(vb);
  if (extra) b.appendChild(extra);
  b.appendChild(el('span', 's', sub));
  return b;
}
function renderKpis() {
  const box = $('#o-kpis'); box.replaceChildren();
  const hi = placesF.filter((p) => p.key === 'high'), md = placesF.filter((p) => p.key === 'mid');
  const target = hi.length + md.length;
  const st = (p) => work.of(p).s;
  const done = [...hi, ...md].filter((p) => st(p) === 'done').length;
  const asg = [...hi, ...md].filter((p) => st(p) === 'assigned').length;
  box.appendChild(kpi('pri', 'hi', '우선 확인 지점', num(target), '곳', `상 ${hi.length} · 중 ${md.length} · 남음 ${target - done}`));

  let rv = '—', ru = '', rs = '';
  if (routeBusy) { rv = '계산 중'; rs = '도로망 경로'; }
  else if (routeErr) { rv = '—'; rs = '경로 계산 실패'; }
  else if (route) {
    rv = route.km.toFixed(1); ru = 'km';
    rs = route.order.length ? `약 ${minText(route.km / SPEED_KMH * 60)} · 방문 ${route.order.length}곳 · 시속 ${SPEED_KMH}km 가정` : '남은 방문 없음';
  }
  box.appendChild(kpi('route', 'acc', '예상 이동', rv, ru, rs));

  const hs = hotSpotsF();
  const open = hs.filter((h) => placesF.some((p) => p.hot === h && st(p) !== 'done')).length;
  box.appendChild(kpi('hot', 'warn', '자주 막히는 곳', num(hs.length), '곳', `미처리 ${open} · ${NEAR_M}m 안 2회 이상`));

  let wv = '—', wu = '', ws = '예보 없음', tone = 'none';
  if (fcBusy && !fc) { wv = '…'; ws = '불러오는 중'; }
  else if (fc) {
    const stg = rainStage(Math.max(fc.now.mm, fc.max));
    tone = stg.id;
    wv = stg.name; ws = `지난 1시간 ${mmText(fc.now.mm)} · 24시간 최대 ${mmText(fc.max)}${fc.max ? ` (${hourText(fc.maxAt)})` : ''}`;
  }
  box.appendChild(kpi('rain', 'rain-' + tone, '강수 (현재·예보)', wv, wu, ws));

  const bar = el('span', 'o-kbar'); bar.setAttribute('aria-hidden', 'true');
  const f1 = el('i', 'dn'); f1.style.width = pct(done, target, 2) + '%';
  const f2 = el('i', 'as'); f2.style.width = pct(asg, target, 2) + '%';
  bar.append(f1, f2);
  box.appendChild(kpi('prog', 'ok', '이번 주기 처리', pct(done, target), '%', `완료 ${done} / 대상 ${target} · 배정 ${asg}`, bar));
  for (const b of box.children) b.addEventListener('click', () => kpiAct(b.dataset.id));
}
function kpiAct(id) {
  if (id === 'pri') { Q.status = 'all'; Q.sort = 'pri'; $('#q-sort').value = 'pri'; renderQueue(); $('#q-search').focus(); }
  else if (id === 'route') { setLayer('route', true); Q.sort = 'route'; $('#q-sort').value = 'route'; renderQueue(); }
  else if (id === 'hot') { setLayer('hot', true); Q.hot = true; renderQueue(); }
  else if (id === 'rain') { setTab('rain'); $('#t-rain').focus(); }
  else if (id === 'prog') { setTab('dong'); $('#t-dong').focus(); }
}

// ───────────── 작업 대기열 ─────────────
function queueBase() {
  let list = placesF;
  const q = Q.q.trim().normalize('NFC');
  if (q) list = list.filter((p) => `${p.addr} ${p.dong}`.includes(q));
  if (Q.hot) list = list.filter((p) => p.hot);
  return list;
}
function sorted(list) {
  const a = list.slice();
  const byKey = (x, y) => (RANK[y.key] - RANK[x.key]) || (y.score - x.score) || x.addr.localeCompare(y.addr);
  if (Q.sort === 'grade') a.sort(byKey);
  else if (Q.sort === 'dong') a.sort((x, y) => (x.dong || '').localeCompare(y.dong || '') || byKey(x, y));
  else if (Q.sort === 'recent') a.sort((x, y) => (y.last || '').localeCompare(x.last || '') || byKey(x, y));
  else if (Q.sort === 'route') a.sort((x, y) => (visit.get(work.key(x)) || 1e9) - (visit.get(work.key(y)) || 1e9) || byKey(x, y));
  return a; // 'pri' 는 data.js 의 우선순위 순서 그대로
}
function queueList() {
  const base = queueBase();
  return Q.status === 'all' ? base : base.filter((p) => work.of(p).s === Q.status);
}
function renderQueue() {
  const base = queueBase();
  const cnt = { all: base.length, wait: 0, assigned: 0, done: 0 };
  for (const p of base) cnt[work.of(p).s]++;
  const sb = $('#q-stat'); sb.replaceChildren();
  for (const s of ['all', 'wait', 'assigned', 'done']) {
    const b = btn('', '', { 'aria-pressed': String(Q.status === s) });
    b.append(s === 'all' ? '전체' : STATUS[s]); b.appendChild(el('b', '', String(cnt[s])));
    b.addEventListener('click', () => { Q.status = s; renderQueue(); });
    sb.appendChild(b);
  }
  const hb = btn('o-hotf', '자주 막힘', { 'aria-pressed': String(Q.hot) });
  hb.addEventListener('click', () => { Q.hot = !Q.hot; renderQueue(); });
  sb.appendChild(hb);

  const list = sorted(queueList());
  $('#q-sub').textContent = `${num(placesF.length)}곳`;
  $('#q-count').textContent = list.length !== placesF.length ? `${list.length}곳 표시` : '';
  const ol = $('#q-list');
  const ae = document.activeElement;
  const focusKey = ae && ol.contains(ae) ? ae.closest('[data-key]')?.dataset.key : null;
  const focusSel = ae && ae.matches && ae.matches('input[type="checkbox"]') ? 'input[type="checkbox"]' : '.o-qmain';
  ol.replaceChildren();
  if (!list.length) ol.appendChild(el('li', 'o-empty', '해당 장소 없음'));
  list.forEach((p, i) => ol.appendChild(queueRow(p, i)));
  if (focusKey) { const f = ol.querySelector(`[data-key="${CSS.escape(focusKey)}"] ${focusSel}`); if (f) f.focus({ preventScroll: true }); }
  const visKeys = list.map(work.key);
  const nSel = visKeys.filter((k) => Q.sel.has(k)).length;
  const all = $('#q-all');
  all.checked = !!list.length && nSel === list.length;
  all.indeterminate = nSel > 0 && nSel < list.length;
  paintBulk();
}
function queueRow(p, i) {
  const key = work.key(p), w = work.of(p), v = visit.get(key);
  const li = el('li', `o-qrow s-${w.s}` + (drawer && drawer.key === key ? ' on' : '')); li.dataset.key = key;
  const lab = el('label', 'o-chk');
  const cb = el('input'); cb.type = 'checkbox'; cb.checked = Q.sel.has(key); cb.setAttribute('aria-label', `${short(p)} 선택`);
  cb.addEventListener('change', () => { if (cb.checked) Q.sel.add(key); else Q.sel.delete(key); renderQueue(); });
  lab.appendChild(cb); li.appendChild(lab);
  const b = btn('o-qmain');
  b.appendChild(el('span', 'o-rk', String(i + 1)));
  b.appendChild(chip(p.key));
  const t = el('span', 'o-qt');
  t.appendChild(el('b', '', short(p)));
  const m = el('span', 'o-qm');
  m.append(p.dong || '');
  if (p.reports > 1) m.append(` · 신고 ${p.reports}건`);
  if (v) m.appendChild(el('span', 'o-tag r', `경로 ${v}`));
  if (p.hot) m.appendChild(el('span', 'o-tag h', '자주 막힘'));
  t.appendChild(m); b.appendChild(t);
  const s = el('span', `o-st s-${w.s}`, w.s === 'assigned' ? (w.car || '배정') : STATUS[w.s]);
  b.appendChild(s);
  b.setAttribute('aria-label', `${i + 1}. ${short(p)}, ${p.dong}, ${GRADES[p.key].name} ${GRADES[p.key].plain}, 신고 ${p.reports}건, ${STATUS[w.s]}${w.car ? ' ' + w.car : ''}${v ? `, 경로 ${v}번째` : ''}`);
  b.addEventListener('click', () => openPlace(p, b));
  li.appendChild(b);
  return li;
}
$('#q-list').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const all = [...$('#q-list').querySelectorAll('.o-qmain')];
  const i = all.indexOf(document.activeElement); if (i < 0) return;
  e.preventDefault();
  const n = all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
  n.focus(); n.scrollIntoView({ block: 'nearest' });
});
$('#q-all').addEventListener('change', (e) => {
  const keys = sorted(queueList()).map(work.key);
  for (const k of keys) { if (e.target.checked) Q.sel.add(k); else Q.sel.delete(k); }
  renderQueue();
});
$('#q-search').addEventListener('input', (e) => { Q.q = e.target.value; renderQueue(); });
$('#q-sort').addEventListener('change', (e) => { Q.sort = e.target.value; renderQueue(); });
for (const c of CARS) { const o = el('option', '', c); o.value = c; $('#q-car').appendChild(o); }
const selPlaces = () => D.places.filter((p) => Q.sel.has(work.key(p)));
function paintBulk() {
  const n = D ? selPlaces().length : 0;
  $('#q-bsel').textContent = n ? `${n}곳 선택` : '선택 없음';
  for (const id of ['#q-assign', '#q-done', '#q-wait']) $(id).disabled = !n;
  $('#q-csv').textContent = n ? `CSV (${n})` : 'CSV';
  $('#q-print').textContent = n ? `작업지시서 (${n})` : '작업지시서';
}
$('#q-assign').addEventListener('click', () => { work.set(selPlaces(), 'assigned', $('#q-car').value); Q.sel.clear(); renderQueue(); });
$('#q-done').addEventListener('click', () => { work.set(selPlaces(), 'done'); Q.sel.clear(); renderQueue(); });
$('#q-wait').addEventListener('click', () => { work.set(selPlaces(), 'wait'); Q.sel.clear(); renderQueue(); });
const exportList = () => (Q.sel.size ? sorted(selPlaces()) : sorted(queueList()));
$('#q-csv').addEventListener('click', () => downloadQueueCSV(exportList()));
$('#q-print').addEventListener('click', () => printList(exportList()));

/** export.js 는 경로의 장소를 객체로 찾는다. 거르기를 바꾸면 장소 객체가 새로 생기므로 주소(work.key)로 지금 객체에 다시 잇는다 */
function routeFor(list, R = route) {
  if (!R || !Array.isArray(R.order)) return null;
  const byKey = new Map(list.map((p) => [work.key(p), p]));
  return { ...R, order: R.order.map((o) => ({ ...o, stop: { ...o.stop, items: o.stop.items.map((it) => ({ ...it, rec: byKey.get(work.key(it.rec)) || it.rec })) } })) };
}
/** export.js 의 CSV 에 작업 상태·담당 칸을 붙인다 (줄 수가 맞을 때만) */
export function queueCSV(list) {
  const base = toCSV(list, { route: routeFor(list) });
  const lines = base.replace(/\r\n$/, '').split('\r\n');
  if (lines.length !== list.length + 1) return base;
  const cell = (v) => {
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // 표 계산 프로그램이 수식으로 읽지 않게
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const out = [lines[0] + ',처리 상태,담당,상태 바꾼 시각'];
  list.forEach((p, i) => {
    const w = work.of(p);
    out.push(lines[i + 1] + ',' + [STATUS[w.s], w.car || '', w.t ? stamp(w.t) : ''].map(cell).join(','));
  });
  return out.join('\r\n') + '\r\n';
}
function downloadQueueCSV(list) {
  const name = `달빗_작업대기열_${ymd(new Date())}.csv`;
  const blob = new Blob([queueCSV(list)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = el('a'); a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
}
/** 작업지시서: 인쇄하는 장소만으로 방문 순서·거리를 다시 잡는다 (전체 경로와 같으면 그대로 쓴다) */
async function printList(list, title) {
  const cars = [...new Set(list.map((p) => work.of(p).car).filter(Boolean))];
  const targets = list.filter((p) => isTarget(p) && work.of(p).s !== 'done');
  const want = targets.map(work.key).sort().join('|');
  const have = route && route.order ? route.order.map((o) => work.key(o.stop.items[0].rec)).sort().join('|') : null;
  let R = null;
  if (targets.length) {
    if (have === want) R = route;
    else { try { R = await planRoute(routeStops(targets), startPt(), { merge: false }); } catch { R = null; } }
  }
  return printWorkOrder(list, {
    route: routeFor(list, R), km: R ? R.km : null, all: true, title: title || '빗물받이 청소 작업지시서', start: startPt().name,
    note: cars.length === 1 ? `담당 ${cars[0]}` : '지난 신고 사진 AI 판정 기준 · 현장 확인 후 처리',
  });
}

// ───────────── 지도 ─────────────
const LAYERS = [
  ['dots', '등급 점'], ['heat', '동별 막힘'], ['route', '추천 경로'], ['sweep', '청소차 동선'], ['hot', '자주 막힌 곳'], ['rain', '강수량'],
];
function buildLayerChips() {
  const box = $('#m-layers');
  for (const [id, name] of LAYERS) {
    const b = btn(`o-lchip ly-${id}`, '', { 'aria-pressed': String(L[id]), 'data-id': id });
    b.appendChild(el('i')); b.append(name);
    if (id === 'sweep') b.appendChild(el('small', '', '예시'));
    b.addEventListener('click', () => setLayer(id, !L[id]));
    box.appendChild(b);
  }
}
function setLayer(id, v) {
  L[id] = !!v;
  const b = $(`#m-layers [data-id="${id}"]`); if (b) b.setAttribute('aria-pressed', String(L[id]));
  if (['route', 'sweep', 'hot', 'rain'].includes(id) && layers) layers.set(id, L[id]);
  if (id === 'dots' || id === 'heat') refreshMap();
  renderLegend();
}
function regionInfo(lk, code) {
  if (!L.heat || lk !== 'dong') return null;
  const a = { n: 0, hm: 0, hi: 0, md: 0, judged: 0 };
  for (const p of placesG) {
    if (p.codes.dong !== code) continue;
    a.n++; if (p.key !== 'unknown') a.judged++;
    if (p.key === 'high') { a.hi++; a.hm++; } else if (p.key === 'mid') { a.md++; a.hm++; }
  }
  if (!a.n) return null;
  return { heat: heatOf(a), count: a.n, label: `장소 ${a.n}곳, 상 ${a.hi}곳·중 ${a.md}곳` };
}
function refreshMap() {
  if (!rmap) return;
  rmap.setPoints(L.dots ? placesF.slice() : []);
  rmap.paint();
  if (drawer) { const p = rmap.points.find((x) => work.key(x) === drawer.key); rmap.selectPoint(p || null, false); }
  placeMarks();
}
// 작업 표시: 완료 ✓ · 배정(차량 번호). 지도가 움직일 때마다 자리를 다시 잡는다
const markEls = new Map();
function placeMarks() {
  if (!rmap || !rmap.vb) return;
  const [W, H] = rmap.size;
  const want = new Set();
  if (L.dots) {
    for (const p of rmap.points) {
      const w = work.of(p); if (w.s === 'wait') continue;
      const k = work.key(p); want.add(k);
      let m = markEls.get(k);
      const txt = w.s === 'done' ? '✓' : (w.car ? w.car.replace('호차', '') : '배');
      if (!m) { m = el('span', 'o-wm'); m.setAttribute('aria-hidden', 'true'); rmap.marks.appendChild(m); markEls.set(k, m); }
      m.className = `o-wm s-${w.s}`; m.textContent = txt;
      const [px, py] = rmap.toPx(p.dx ?? p.x, p.dy ?? p.y);
      const out = px < -20 || py < -20 || px > W + 20 || py > H + 20;
      m.hidden = out;
      if (!out) m.style.transform = `translate(${(px + 7).toFixed(1)}px, ${(py - 16).toFixed(1)}px)`;
    }
  }
  for (const [k, m] of markEls) if (!want.has(k)) { m.remove(); markEls.delete(k); }
}
function renderLegend() {
  const ul = $('#m-leg'); ul.replaceChildren();
  if (L.dots) for (const k of ORDER) { const li = el('li', `c-${k}`); li.appendChild(el('i', 'dot')); li.append(GRADES[k].name); ul.appendChild(li); }
  if (L.dots) { const li = el('li'); li.appendChild(el('i', 'o-wm s-done', '✓')); li.append('완료'); ul.appendChild(li); }
  if (L.route) { const li = el('li'); li.appendChild(el('i', 'ln r')); li.append('추천 경로'); ul.appendChild(li); }
  if (L.hot) { const li = el('li'); li.appendChild(el('i', 'tri')); li.append('자주 막힌 곳'); ul.appendChild(li); }
  ul.hidden = !ul.children.length;
}
async function initMap() {
  rmap = new RegionMap($('#o-map'), {
    mode: 'browse', base: { codes: SD_CODES, sidoName: '서울특별시' },
    label: '관제 지도: 점을 누르면 장소 상세, 동을 누르면 그 동으로 거릅니다',
    regionInfo, heatLabel: '붉을수록 상·중 많음',
    pointTip: (p) => { const w = work.of(p); return [`${GRADES[p.key].name} · ${short(p)}`, `${p.dong} · 신고 ${p.reports}건 · ${STATUS[w.s]}${w.car ? ' ' + w.car : ''}`]; },
    onNavigate: (st) => {
      const code = st.level === 3 && st.d ? st.d.code : '';
      if (code !== F.dong) setDong(code, false);
      if (layers) layers.onNavigate();
    },
    onPoint: (p, how) => { if (p && how === 'click') openPlace(p); },
    onOverlays: () => { if (layers) layers.place(); if (live) live.place(); placeMarks(); },
  });
  layers = initLayers({
    rmap, hotSpots: () => hotSpotsF(), getStops: () => routeStops(routeTargets()),
    onStop: (p) => openPlace(p), onRoute: () => {}, onPick: () => scheduleRoute(), startMin: true,
  });
  rmap.setPoints(L.dots ? placesF.slice() : []);
  await rmap.go(F.dong ? [...SD_CODES, F.dong] : SD_CODES, { instant: true });
  for (const id of ['route', 'sweep', 'hot', 'rain']) if (L[id]) layers.set(id, true);
  renderLegend();
}

// ───────────── 상황 칸: 탭 ─────────────
const TABS = ['alert', 'rain', 'dong'];
function setTab(id) {
  tab = id;
  for (const t of TABS) {
    const b = $('#t-' + t), on = t === id;
    b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
    $('#p-' + t).hidden = !on;
  }
}
for (const t of TABS) $('#t-' + t).addEventListener('click', () => setTab(t));
$('.o-tabs').addEventListener('keydown', (e) => {
  const i = TABS.indexOf(tab);
  let n = -1;
  if (e.key === 'ArrowRight') n = (i + 1) % TABS.length; else if (e.key === 'ArrowLeft') n = (i + TABS.length - 1) % TABS.length;
  else if (e.key === 'Home') n = 0; else if (e.key === 'End') n = TABS.length - 1;
  if (n < 0) return;
  e.preventDefault(); setTab(TABS[n]); $('#t-' + TABS[n]).focus();
});

// ───────────── 알림 ─────────────
function alertsNow() {
  const A = [];
  const st = (p) => work.of(p);
  const hiOpen = placesF.filter((p) => p.key === 'high' && st(p).s !== 'done');
  const hiWait = placesF.filter((p) => p.key === 'high' && st(p).s === 'wait');
  if (fc) {
    const dz = fc.hours.filter((h) => h.mm >= TH.danger), wn = fc.hours.filter((h) => h.mm >= TH.warn && h.mm < TH.danger);
    if (dz.length) A.push({ lv: 'danger', t: `강수 위험 예보 ${dz.length}시간`, d: `시간당 ${TH.danger}mm 이상 · 처음 ${hourText(dz[0].t)} · 최대 ${mmText(fc.max)}`, act: ['강수 대응', () => setTab('rain')] });
    if (wn.length) A.push({ lv: 'warn', t: `강수 주의 예보 ${wn.length}시간`, d: `시간당 ${TH.warn}mm 이상 · 처음 ${hourText(wn[0].t)}`, act: ['강수 대응', () => setTab('rain')] });
    if (fc.max3 >= TH.h3) A.push({ lv: 'warn', t: '3시간 누적 60mm 이상 예보', d: `최대 ${mmText(fc.max3)} · ${hourText(fc.max3At)}까지`, act: ['강수 대응', () => setTab('rain')] });
    if ((dz.length || wn.length || fc.max3 >= TH.h3) && hiOpen.length) A.push({ lv: 'danger', t: `비 오기 전 상 등급 미처리 ${hiOpen.length}곳`, d: '강수 예보 시간 전 확인', act: ['목록', () => { setTab('rain'); }] });
  }
  if (hiWait.length) A.push({ lv: 'warn', t: `상 등급 미배정 ${hiWait.length}곳`, d: hiWait.slice(0, 3).map(short).join(' · ') + (hiWait.length > 3 ? ` 외 ${hiWait.length - 3}곳` : ''), act: ['대기열', () => { Q.status = 'wait'; Q.sort = 'grade'; $('#q-sort').value = 'grade'; renderQueue(); }] });
  const hs = hotSpotsF();
  const hotOpen = hs.filter((h) => placesG.some((p) => p.hot === h && st(p).s !== 'done'));
  if (hotOpen.length) A.push({ lv: 'warn', t: `자주 막히는 곳 미처리 ${hotOpen.length}곳`, d: hotOpen.slice(0, 3).map((h) => `${(h.addrs[0] || h.dong).replace(/^성동구\s*/, '')} ${h.n}회`).join(' · '), act: ['보기', () => kpiAct('hot')] });
  const asg = placesF.filter((p) => st(p).s === 'assigned');
  const late = asg.filter((p) => st(p).t && Date.now() - Date.parse(st(p).t) > 24 * 3600 * 1000);
  if (late.length) A.push({ lv: 'warn', t: `배정 후 24시간 지난 미완료 ${late.length}곳`, d: carSummary(late), act: ['대기열', () => { Q.status = 'assigned'; renderQueue(); }] });
  else if (asg.length) A.push({ lv: 'info', t: `배정 후 미완료 ${asg.length}곳`, d: carSummary(asg), act: ['대기열', () => { Q.status = 'assigned'; renderQueue(); }] });
  const unk = placesF.filter((p) => p.key === 'unknown' && st(p).s !== 'done');
  if (unk.length) A.push({ lv: 'info', t: `판단 불가 지점 ${unk.length}곳`, d: '다시 촬영 · 현장 확인', act: ['보기', () => { F.grades = new Set(['unknown']); paintFilters(); recompute(); }] });
  if (!fc) A.push({ lv: 'info', t: fcBusy ? '강수 예보 불러오는 중' : '강수 예보 없음', d: fcErr || 'Open-Meteo 응답 없음', act: fcBusy ? null : ['다시 시도', () => loadRain(true)] });
  else if (!A.some((a) => a.t.startsWith('강수'))) A.push({ lv: 'ok', t: '24시간 강수 주의 기준 미만', d: `최대 ${mmText(fc.max)}${fc.max ? ` (${hourText(fc.maxAt)})` : ''} · 합계 ${mmText(fc.sum24)}` });
  const order = { danger: 0, warn: 1, info: 2, ok: 3 };
  return A.sort((a, b) => order[a.lv] - order[b.lv]);
}
function carSummary(list) {
  const by = new Map();
  for (const p of list) { const c = work.of(p).car || '담당 없음'; by.set(c, (by.get(c) || 0) + 1); }
  return [...by.entries()].map(([c, n]) => `${c} ${n}`).join(' · ');
}
const LV = { danger: '위험', warn: '주의', info: '알림', ok: '정상' };
function renderAlerts() {
  const A = alertsNow();
  const box = $('#p-alert'); box.replaceChildren();
  const ul = el('ul', 'o-alerts');
  for (const a of A) {
    const li = el('li', `o-al lv-${a.lv}`);
    li.appendChild(el('span', 'o-lv', LV[a.lv]));
    const t = el('div', 'o-alt'); t.appendChild(el('b', '', a.t)); if (a.d) t.appendChild(el('span', '', a.d));
    li.appendChild(t);
    if (a.act) { const b = btn('o-btn o-btn-s', a.act[0]); b.addEventListener('click', a.act[1]); li.appendChild(b); }
    ul.appendChild(li);
  }
  box.appendChild(ul);
  const n = A.filter((a) => a.lv === 'danger' || a.lv === 'warn').length;
  const badge = $('#t-alert-n'); badge.textContent = n ? String(n) : ''; badge.hidden = !n;
  badge.className = 'o-badge' + (A.some((a) => a.lv === 'danger') ? ' dz' : '');
  $('#t-alert').setAttribute('aria-label', `알림${n ? ` ${n}건` : ''}`);
}

// ───────────── 강수 대응 ─────────────
async function loadRain(force) {
  fcBusy = true; if (force) { renderRain(); renderAlerts(); }
  try { fc = await fetchForecast(force); fcErr = ''; } catch (e) { fc = null; fcErr = String((e && e.message) || e).slice(0, 60); }
  fcBusy = false;
  paintRainPill(); renderKpis(); renderAlerts(); renderRain();
}
function paintRainPill() {
  const pill = $('#o-rainpill');
  if (!fc) { pill.dataset.lv = 'none'; $('#o-rainpill-t').textContent = fcBusy ? '강수 …' : '강수 예보 없음'; return; }
  const s = rainStage(Math.max(fc.now.mm, fc.max));
  pill.dataset.lv = s.id;
  $('#o-rainpill-t').textContent = `${s.name} · 지금 ${mmText(fc.now.mm)} · 24시간 최대 ${mmText(fc.max)}`;
}
function rainTop(n = 5) {
  const cand = placesF.filter((p) => work.of(p).s !== 'done' && (NEED.includes(p.key) || p.hot));
  const sc = (p) => p.score + (p.hot ? 10 + 2 * p.hot.n : 0);
  return cand.sort((a, b) => sc(b) - sc(a) || (RANK[b.key] - RANK[a.key]) || a.addr.localeCompare(b.addr)).slice(0, n);
}
function rainChart() {
  const W = 360, H = 150, L0 = 30, R0 = 6, T0 = 8, B0 = 20, MAXV = 80;
  const y = (v) => T0 + (H - T0 - B0) * (1 - Math.sqrt(Math.min(v, MAXV) / MAXV)); // √ 눈금: 적은 비도 보이고 기준선도 들어간다
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'o-rchart', role: 'img' });
  const hours = fc.hours, n = hours.length || 24, bw = (W - L0 - R0) / n;
  for (const v of [0, 5, 15]) {
    s.appendChild(svg('line', { x1: L0, x2: W - R0, y1: y(v), y2: y(v), class: 'gl' }));
    const t = svg('text', { x: L0 - 4, y: y(v) + 3.5, class: 'ax', 'text-anchor': 'end' }); t.textContent = String(v); s.appendChild(t);
  }
  for (const r of REF_LINES) {
    s.appendChild(svg('line', { x1: L0, x2: W - R0, y1: y(r.v), y2: y(r.v), class: 'ref ' + r.cls }));
    if (r.v === 55) continue; // 50 과 붙어 겹치므로 숫자는 범례에만
    const t = svg('text', { x: L0 - 4, y: y(r.v) + 3.5, class: 'ax ' + r.cls, 'text-anchor': 'end' }); t.textContent = String(r.v); s.appendChild(t);
  }
  hours.forEach((h, i) => {
    const st = rainStage(h.mm);
    const x = L0 + i * bw + 1, top = y(h.mm), bh = Math.max(h.mm > 0 ? 1.5 : 0, y(0) - top);
    const rc = svg('rect', { x: x.toFixed(1), y: (y(0) - bh).toFixed(1), width: Math.max(1, bw - 2).toFixed(1), height: bh.toFixed(1), class: 'bar b-' + st.id, rx: 1.5 });
    const ti = svg('title'); ti.textContent = `${hourText(h.t)} ${mmText(h.mm)}${h.prob != null ? ` · 확률 ${h.prob}%` : ''}`; rc.appendChild(ti);
    s.appendChild(rc);
    if (i % 3 === 0) { const t = svg('text', { x: (x + bw / 2 - 1).toFixed(1), y: H - 5, class: 'ax', 'text-anchor': 'middle' }); t.textContent = String(Number(h.t.slice(11, 13))); s.appendChild(t); }
  });
  s.setAttribute('aria-label', `다음 24시간 시간별 강수 예보. 최대 ${mmText(fc.max)}${fc.max ? ` ${hourText(fc.maxAt)}` : ''}, 합계 ${mmText(fc.sum24)}. 기준선 기상청 30mm 주의, 50mm 위험, 서울시 침수예보 55mm, 침수경보 72mm`);
  return s;
}
function renderRain() {
  const box = $('#p-rain'); box.replaceChildren();
  const head = el('div', 'o-rhead');
  if (fc) {
    const s = rainStage(Math.max(fc.now.mm, fc.max));
    const big = el('div', `o-rbig lv-${s.id}`);
    big.appendChild(el('span', 'k', '지난 1시간'));
    big.appendChild(el('b', '', mmText(fc.now.mm)));
    big.appendChild(el('span', 'o-rst', s.name));
    head.appendChild(big);
    const dl = el('dl', 'o-kv');
    const kv = (k, v) => { const d = el('div'); d.appendChild(el('dt', '', k)); d.appendChild(el('dd', '', v)); dl.appendChild(d); };
    kv(fc.max ? `24시간 최대 · ${hourText(fc.maxAt)}` : '24시간 최대', mmText(fc.max));
    kv('3시간 최대', mmText(fc.max3));
    kv('24시간 합계', mmText(fc.sum24));
    const at = new Date(fc.at);
    kv('받은 시각', `${two(at.getHours())}:${two(at.getMinutes())}`);
    head.appendChild(dl);
  } else {
    head.appendChild(el('p', 'o-none', fcBusy ? '불러오는 중' : '예보 없음'));
  }
  const rb = btn('o-btn o-btn-s o-btn-q', '새로 고침'); rb.disabled = fcBusy; rb.addEventListener('click', () => loadRain(true));
  head.appendChild(rb);
  box.appendChild(head);
  if (fc) {
    const ch = el('figure', 'o-rfig');
    ch.appendChild(rainChart());
    const cap = el('figcaption');
    const lg = el('span', 'o-rlg');
    for (const r of REF_LINES) { const i = el('span', 'r ' + r.cls); i.appendChild(el('i')); i.append(`${r.name}`); lg.appendChild(i); }
    cap.append(lg, el('span', 'src', '시간당 mm · √ 눈금 · 기상청·서울시 기준 · Open-Meteo 모델 예보'));
    ch.appendChild(cap);
    box.appendChild(ch);
  }
  const sec = el('section', 'o-rtop');
  const h = el('div', 'o-sh'); h.appendChild(el('h3', '', '비 오기 전 먼저 확인할 곳'));
  const top = rainTop(5);
  h.appendChild(el('span', '', `Top ${top.length}`));
  sec.appendChild(h);
  const ol = el('ol', 'o-mini');
  top.forEach((p, i) => {
    const li = el('li');
    const b = btn('o-mrow');
    b.appendChild(el('span', 'o-rk', String(i + 1)));
    b.appendChild(chip(p.key));
    const t = el('span', 'o-qt'); t.appendChild(el('b', '', short(p)));
    const m = el('span', 'o-qm', `${p.dong} · 점수 ${p.score}`);
    if (p.hot) m.appendChild(el('span', 'o-tag h', `자주 막힘 ${p.hot.n}회`));
    t.appendChild(m); b.appendChild(t);
    const w = work.of(p); b.appendChild(el('span', `o-st s-${w.s}`, w.s === 'assigned' ? (w.car || '배정') : STATUS[w.s]));
    b.addEventListener('click', () => openPlace(p, b));
    li.appendChild(b); ol.appendChild(li);
  });
  if (!top.length) ol.appendChild(el('li', 'o-empty', '남은 곳 없음'));
  sec.appendChild(ol);
  if (top.length) {
    const act = el('div', 'o-acts');
    const s1 = btn('o-btn o-btn-s', '대기열에서 선택');
    s1.addEventListener('click', () => { Q.sel = new Set(top.map(work.key)); Q.status = 'all'; renderQueue(); $('#q-assign').focus(); });
    const s2 = btn('o-btn o-btn-s o-btn-q', '작업지시서');
    s2.addEventListener('click', () => printList(top, '비 오기 전 점검 작업지시서'));
    act.append(s1, s2); sec.appendChild(act);
  }
  sec.appendChild(el('p', 'o-fine', '순서: 우선 점수 + 자주 막힘(10점 + 회당 2점) · 완료 제외'));
  box.appendChild(sec);
}

// ───────────── 처리 현황 (동별) ─────────────
const DS = { col: 'target', dir: -1 };
function renderDong() {
  const box = $('#p-dong'); box.replaceChildren();
  const rows = dongStats(placesG, (p) => work.of(p));
  const tot = rows.reduce((a, r) => ({ n: a.n + r.n, high: a.high + r.high, mid: a.mid + r.mid, target: a.target + r.target, done: a.done + r.done, assigned: a.assigned + r.assigned }), { n: 0, high: 0, mid: 0, target: 0, done: 0, assigned: 0 });
  const head = el('div', 'o-dhead');
  const s = work.start();
  const c = el('span', 'o-cyc'); c.append('이번 주기 '); c.appendChild(el('b', '', s ? dateText(ymd(new Date(s))) + ' 시작' : '오늘 시작'));
  head.appendChild(c);
  const nb = btn('o-btn o-btn-s o-btn-q', '새 주기');
  nb.addEventListener('click', () => { if (confirm('모든 작업 표시(배정·완료)를 지우고 새 주기를 시작합니다.')) work.newCycle(); });
  head.appendChild(nb);
  box.appendChild(head);
  const big = el('div', 'o-prog');
  const pb = el('div', 'o-pbar'); pb.setAttribute('role', 'progressbar'); pb.setAttribute('aria-valuemin', '0'); pb.setAttribute('aria-valuemax', String(tot.target)); pb.setAttribute('aria-valuenow', String(tot.done));
  pb.setAttribute('aria-label', `처리 진행률 ${pct(tot.done, tot.target)}%`);
  const i1 = el('i', 'dn'); i1.style.width = pct(tot.done, tot.target, 2) + '%';
  const i2 = el('i', 'as'); i2.style.width = pct(tot.assigned, tot.target, 2) + '%';
  pb.append(i1, i2);
  const t = el('div', 'o-pt');
  t.appendChild(el('b', '', `${pct(tot.done, tot.target)}%`));
  t.appendChild(el('span', '', `완료 ${tot.done} · 배정 ${tot.assigned} · 대기 ${tot.target - tot.done - tot.assigned} / 대상 ${tot.target} (상·중)`));
  big.append(t, pb);
  box.appendChild(big);
  // 차량별
  const cars = el('ul', 'o-cars');
  for (const car of CARS) {
    const mine = placesG.filter((p) => work.of(p).car === car);
    const li = el('li'); li.appendChild(el('b', '', car));
    li.append(`배정 ${mine.filter((p) => work.of(p).s === 'assigned').length} · 완료 ${mine.filter((p) => work.of(p).s === 'done').length}`);
    cars.appendChild(li);
  }
  box.appendChild(cars);
  // 표
  const cols = [['name', '동'], ['n', '지점'], ['high', '상'], ['mid', '중'], ['done', '완료'], ['rate', '진행률']];
  const val = (r, k) => (k === 'rate' ? (r.target ? r.done / r.target : -1) : r[k]);
  rows.sort((a, b) => {
    const x = val(a, DS.col), y = val(b, DS.col);
    const c2 = typeof x === 'string' ? x.localeCompare(y) : x - y;
    return c2 * DS.dir || b.target - a.target || a.name.localeCompare(b.name);
  });
  const tb = el('table', 'o-tbl');
  const cap = el('caption', 'visually-hidden', '동별 처리 현황 (머리 칸을 누르면 정렬)'); tb.appendChild(cap);
  const thead = el('thead'), hr = el('tr');
  for (const [k, name] of cols) {
    const th = el('th'); th.scope = 'col';
    if (k !== 'name') th.className = 'n';
    th.setAttribute('aria-sort', DS.col === k ? (DS.dir > 0 ? 'ascending' : 'descending') : 'none');
    const b = btn('o-thb', name);
    if (DS.col === k) b.appendChild(el('span', 'ar', DS.dir > 0 ? '▲' : '▼'));
    b.addEventListener('click', () => { if (DS.col === k) DS.dir = -DS.dir; else { DS.col = k; DS.dir = k === 'name' ? 1 : -1; } renderDong(); box.querySelector(`th:nth-child(${cols.findIndex((c3) => c3[0] === k) + 1}) button`).focus(); });
    th.appendChild(b); hr.appendChild(th);
  }
  thead.appendChild(hr); tb.appendChild(thead);
  const tbody = el('tbody');
  for (const r of rows) {
    const tr = el('tr', r.code === F.dong ? 'on' : '');
    const th = el('th'); th.scope = 'row';
    const b = btn('o-dlink', r.name); b.setAttribute('aria-label', `${r.name}만 보기`);
    b.addEventListener('click', () => setDong(r.code === F.dong ? '' : r.code, true));
    th.appendChild(b); tr.appendChild(th);
    for (const k of ['n', 'high', 'mid', 'done']) tr.appendChild(el('td', 'n', String(r[k])));
    const td = el('td', 'o-rate');
    const bar = el('span', 'o-mbar'); const f = el('i'); f.style.width = (r.target ? 100 * r.done / r.target : 0) + '%'; bar.appendChild(f);
    td.append(bar, el('span', 'p', r.target ? `${pct(r.done, r.target)}%` : '—'));
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
  if (!rows.length) { const tr = el('tr'); const td = el('td', 'o-empty', '해당 장소 없음'); td.colSpan = 6; tr.appendChild(td); tbody.appendChild(tr); }
  tb.appendChild(tbody);
  const wrap = el('div', 'o-tblw'); wrap.appendChild(tb);
  box.appendChild(wrap);
}

// ───────────── 차량 카메라 (시연) ─────────────
const camBtn = $('#c-tg'), camBody = $('#c-body');
camBtn.addEventListener('click', () => setCam(camBtn.getAttribute('aria-expanded') !== 'true'));
async function setCam(on) {
  camBtn.setAttribute('aria-expanded', String(on));
  camBody.hidden = !on;
  $('#o-cam').classList.toggle('open', on);
  $('.o-mapp').classList.toggle('cam-on', on);
  if (!on) { if (live) live.setActive(false); return; }
  if (!liveP) {
    camBody.replaceChildren(el('p', 'o-none', '준비 중'));
    liveP = import('./livefeed.js').then(({ createLiveFeed }) => {
      camBody.replaceChildren();
      const root = el('div', 'o-live'); camBody.appendChild(root);
      live = createLiveFeed(root, {
        getMap: () => rmap, recs: sd.recs.filter((r) => r.k === '신고당시'), feedRows: 3,
        onPick: (r) => { const p = D.places.find((x) => x.addr === r.addr); if (p) openPlace(p); },
      });
      return live;
    }).catch((e) => { liveP = null; camBody.replaceChildren(el('p', 'o-none', `불러오지 못함 (${String((e && e.message) || e)})`)); });
  }
  await liveP;
  if (live && camBtn.getAttribute('aria-expanded') === 'true') live.setActive(true);
}

// ───────────── 분석: 최근 판정 · 월별 · 전후 · 판단 불가 · AI 성능 ─────────────
const ymText = (ym) => `${ym.slice(0, 4)}.${ym.slice(4)}`;
function renderAnalysis() {
  // 동·등급을 고르면 그 장소들의 신고번호로 좁힌다 (같은 신고의 신고 당시·처리 결과 사진은 함께 남는다)
  const narrowed = !!F.dong || F.grades.size < ORDER.length;
  const rns = narrowed ? new Set(placesF.flatMap((p) => p.cases.map((c) => c.rn))) : null;
  const inScope = (r) => !rns || (r.rn && rns.has(r.rn));
  const items = narrowed ? D.items.filter(inScope) : D.items;
  const recs = narrowed ? D.recs.filter(inScope) : D.recs;
  const scope = (D.all ? '전체 기간' : '기간 적용') + (narrowed ? ' · 고른 장소' : ' · 동 전체');
  // 최근 판정
  const recent = recs.filter((r) => r.k === '신고당시' && r.thumb)
    .sort((a, b) => (b.rdate || b.d || '').localeCompare(a.rdate || a.d || '') || b.f.localeCompare(a.f)).slice(0, 14);
  $('#fd-sub').textContent = `신고 당시 사진 · ${scope}`;
  const fl = $('#fd-list'); fl.replaceChildren();
  for (const r of recent) {
    const li = el('li');
    const b = btn(`o-fitem c-${r.key}`);
    b.appendChild(photoFrame(r.thumb, { ar: r.ar, box: r.box, key: r.key, frameAr: 4 / 3, zoom: false, lazy: true, cls: 'o-fph' }));
    const cap = el('span', 'o-fcap'); cap.appendChild(chip(r.key));
    cap.appendChild(el('span', 'd', dateText(r.rdate || r.d).slice(5)));
    b.appendChild(cap);
    b.appendChild(el('span', 'o-fwh', r.located ? placeName(r, true) : '위치 미상'));
    b.setAttribute('aria-label', `${dateText(r.rdate || r.d)} ${r.located ? placeName(r, true) : '위치 미상'}, ${GRADES[r.key].name} ${GRADES[r.key].plain}`);
    b.addEventListener('click', () => {
      const p = r.located ? D.places.find((x) => x.addr === r.addr) : null;
      if (p) openPlace(p, b); else openPhoto(r.thumb, { box: r.box, key: r.key, alt: `신고 당시 사진, ${GRADES[r.key].name}`, opener: b });
    });
    li.appendChild(b); fl.appendChild(li);
  }
  if (!recent.length) fl.appendChild(el('li', 'o-empty', '사진 없음'));

  // 월별 등급 구성
  const ms = monthStats(items);
  const mb = $('#mo-body'); mb.replaceChildren();
  $('#mo-sub').textContent = ms.length ? `${ymText(ms[0].ym)}${ms.length > 1 ? '–' + ymText(ms[ms.length - 1].ym) : ''} · 사진 ${num(items.length)}장` : '';
  if (ms.length) {
    const max = Math.max(...ms.map((m) => m.n));
    const ch = el('div', 'o-mchart'); ch.style.setProperty('--n', String(ms.length));
    ch.setAttribute('role', 'img');
    ch.setAttribute('aria-label', `월별 판정 사진 수와 등급 구성 ${ms.length}개월: ` + ms.map((m) => `${ymText(m.ym)} ${m.n}장(상 ${m.c.high}, 중 ${m.c.mid})`).join(', '));
    for (const m of ms) {
      const col = el('div', 'mc');
      col.title = `${ymText(m.ym)} ${num(m.n)}장 · ` + ORDER.map((k) => `${GRADES[k].name} ${m.c[k]}`).join(' · ');
      col.appendChild(el('span', 'mt', num(m.n)));
      const well = el('div', 'mw'), bar = el('div', 'mb'); bar.style.height = Math.max(2, 100 * m.n / max) + '%';
      for (const k of ['unknown', 'capped', 'low', 'mid', 'high']) { if (!m.c[k]) continue; const sg = el('i', 'c-' + k); sg.style.flex = `${m.c[k]} 1 0`; bar.appendChild(sg); }
      well.appendChild(bar); col.appendChild(well);
      const mon = Number(m.ym.slice(4));
      const lb = el('span', 'ml', String(mon)); if (mon === 1 || m === ms[0]) lb.appendChild(el('small', '', `’${m.ym.slice(2, 4)}`));
      col.appendChild(lb);
      ch.appendChild(col);
    }
    mb.appendChild(ch);
    mb.appendChild(gradeLegend());
  } else mb.appendChild(el('p', 'o-none', '사진 없음'));

  // 신고 전후 비교 (같은 신고번호)
  const P = pairStats(items);
  const pb = $('#pr-body'); pb.replaceChildren();
  $('#pr-sub').textContent = `같은 신고 ${num(P.n)}건 · ${scope}`;
  if (P.n) {
    const row = el('div', 'o-trio');
    const tri = (cls, k, v) => { const d = el('div', 'o-tri ' + cls); d.appendChild(el('span', 'k', k)); const b = el('b', '', num(v)); b.appendChild(el('em', '', '건')); d.appendChild(b); d.appendChild(el('span', 's', `${pct(v, P.n)}%`)); row.appendChild(d); };
    tri('up', '나아짐', P.better); tri('eq', '같음', P.same); tri('dn', '나빠짐', P.worse); tri('uk', '판단 불가 포함', P.unknown);
    pb.appendChild(row);
    const bar = el('div', 'o-sbar'); bar.setAttribute('aria-hidden', 'true');
    for (const [cls, v] of [['up', P.better], ['eq', P.same], ['dn', P.worse], ['uk', P.unknown]]) { if (!v) continue; const i = el('i', cls); i.style.flex = `${v} 1 0`; bar.appendChild(i); }
    pb.appendChild(bar);
    pb.appendChild(matrix(P.m, '신고 당시', '처리 결과', '신고 당시 등급(행)과 같은 신고의 처리 결과 등급(열)'));
    pb.appendChild(el('p', 'o-fine', `신고 당시·처리 결과 사진이 한 장씩인 신고만 · 청소 필요 ${P.needAt} → ${P.needAfter}건 · 두 쪽 사진이 여러 장인 신고 ${P.multi}건 제외`));
  } else pb.appendChild(el('p', 'o-none', '비교할 신고 없음'));

  // 판단 불가 사유
  const R = reasonStats(items);
  const ub = $('#un-body'); ub.replaceChildren();
  $('#un-sub').textContent = `사진 ${num(R.n)}장 · ${scope}`;
  if (R.list.length) {
    const ul = el('ul', 'o-hbars'); const max = R.list[0][1];
    for (const [name, c] of R.list.slice(0, 7)) {
      const li = el('li'); li.appendChild(el('span', 'hl', name));
      const hb = el('span', 'hb'); const f = el('i'); f.style.width = (100 * c / max) + '%'; hb.appendChild(f); li.appendChild(hb);
      li.appendChild(el('b', 'hn', num(c)));
      ul.appendChild(li);
    }
    ub.appendChild(ul);
    const gc = gradeCount(items);
    ub.appendChild(el('p', 'o-fine', `판단 불가 ${pct(gc.unknown, items.length, 1)}% · 어둡거나 흐리면 보류`));
  } else ub.appendChild(el('p', 'o-none', '판단 불가 사진 없음'));

  // AI 성능 (기간 거르기와 상관없이 시험 사진 전체)
  const A = aiStats(sd.items);
  const ab = $('#ai-body'); ab.replaceChildren();
  $('#ai-sub').textContent = `시험 사진 ${num(A.n)}장 · 팀 판정 기준`;
  if (A.n) {
    const row = el('div', 'o-ainums');
    const n1 = el('div', 'o-ai main'); n1.appendChild(el('span', 'k', '5등급 일치'));
    const b1 = el('b', '', pct(A.same, A.n, 1)); b1.appendChild(el('em', '', '%')); n1.appendChild(b1);
    n1.appendChild(el('span', 's', `${A.same} / ${A.n}장`));
    const mt = el('span', 'o-meter'); const mi = el('i'); mi.style.width = pct(A.same, A.n, 2) + '%'; mt.appendChild(mi); n1.appendChild(mt);
    row.appendChild(n1);
    const small = (k, a, b) => { const d = el('div', 'o-ai'); d.appendChild(el('span', 'k', k)); const bb = el('b', '', pct(a, b, 1)); bb.appendChild(el('em', '', '%')); d.appendChild(bb); d.appendChild(el('span', 's', `${a} / ${b}장`)); row.appendChild(d); };
    small('청소 필요 찾음', A.needFound, A.need);
    small('청소 필요 판정 정확', A.predOk, A.pred);
    ab.appendChild(row);
    ab.appendChild(matrix(A.m, '팀 판정', 'AI 판정', '팀 판정(행)과 AI 판정(열)'));
  } else ab.appendChild(el('p', 'o-none', '시험 사진 없음'));
}
function gradeLegend() {
  const ul = el('ul', 'o-glg'); ul.setAttribute('aria-hidden', 'true');
  for (const k of ORDER) { const li = el('li', 'c-' + k); li.appendChild(el('i')); li.append(GRADES[k].name); ul.appendChild(li); }
  return ul;
}
/** 5×5 표: 행 a, 열 b. 대각선(같은 등급)은 굵게 */
function matrix(m, rowName, colName, caption) {
  const tb = el('table', 'o-mx');
  tb.appendChild(el('caption', 'visually-hidden', caption));
  const hr = el('tr'); const c0 = el('th', 'cn'); c0.appendChild(el('span', '', `${rowName} ↓ · ${colName} →`)); c0.scope = 'col'; hr.appendChild(c0);
  for (const k of ORDER) { const th = el('th'); th.scope = 'col'; th.appendChild(chip(k)); hr.appendChild(th); }
  const th0 = el('thead'); th0.appendChild(hr); tb.appendChild(th0);
  const bd = el('tbody');
  let max = 1; for (const a of ORDER) for (const b of ORDER) max = Math.max(max, m[a][b]);
  for (const a of ORDER) {
    const tr = el('tr'); const th = el('th'); th.scope = 'row'; th.appendChild(chip(a)); tr.appendChild(th);
    for (const b of ORDER) {
      const v = m[a][b];
      const td = el('td', (a === b ? 'dg' : '') + (v ? '' : ' z'), v ? String(v) : '·');
      if (v) td.style.setProperty('--a', (0.08 + 0.5 * v / max).toFixed(2));
      tr.appendChild(td);
    }
    bd.appendChild(tr);
  }
  tb.appendChild(bd);
  const w = el('div', 'o-mxw'); w.appendChild(tb);
  return w;
}

// ───────────── 장소 상세 (오른쪽 서랍) ─────────────
const drawerEl = $('#o-drawer');
// 폰에서는 서랍이 화면을 다 덮으므로 모달로: 뒤 화면을 inert 로 막아 Tab 이 보이지 않는 곳에 가지 않게 한다
const phoneMQ = window.matchMedia('(max-width: 767px)');
function syncModal() {
  const modal = !!drawer && phoneMQ.matches;
  drawerEl.setAttribute('aria-modal', String(modal));
  for (const n of document.body.children) {
    if (n === drawerEl || n.tagName === 'SCRIPT' || n.classList.contains('lbox')) continue;
    if (modal) { if (!n.inert) { n.inert = true; n.dataset.opsInert = ''; } }
    else if ('opsInert' in n.dataset) { n.inert = false; delete n.dataset.opsInert; }
  }
}
phoneMQ.addEventListener('change', syncModal);
function openPlace(p, opener) {
  drawer = { key: work.key(p), opener: opener || document.activeElement };
  renderDrawer();
  drawerEl.hidden = false;
  document.body.classList.add('drawer-open');
  syncModal();
  if (rmap) {
    const pt = rmap.points.find((x) => work.key(x) === drawer.key);
    rmap.selectPoint(pt || null, false);
    if (layers) layers.markStop(p.id);
    if (p.lat != null) { const [x, y] = project(p.lng, p.lat); rmap.centerOn(x, y); }
  }
  for (const r of $('#q-list').children) r.classList.toggle('on', r.dataset.key === drawer.key);
  $('#d-title').focus({ preventScroll: true });
}
function closeDrawer() {
  if (!drawer) return;
  const op = drawer.opener, key = drawer.key; drawer = null;
  drawerEl.hidden = true;
  document.body.classList.remove('drawer-open');
  syncModal();
  if (rmap) { rmap.selectPoint(null, false); if (layers) layers.markStop(null); }
  for (const r of $('#q-list').children) r.classList.remove('on');
  // 대기열을 다시 그려 연 단추가 사라졌으면 같은 장소의 새 단추로
  const back = op && op.isConnected ? op : $('#q-list').querySelector(`[data-key="${CSS.escape(key)}"] .o-qmain`);
  if (back) back.focus({ preventScroll: true });
}
$('#d-x').addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && drawer && !document.body.classList.contains('lb-open')) { e.preventDefault(); closeDrawer(); }
});
function photoOf(r, label) {
  const fig = el('figure', 'o-ph2');
  if (r && r.thumb) {
    fig.appendChild(photoFrame(r.thumb, { ar: r.ar, box: r.box, key: r.key, frameAr: 4 / 5, alt: `${label} 사진, ${GRADES[r.key].name}`, boxLabel: '빗물받이' }));
  } else fig.appendChild(el('span', 'o-noph', label === '처리 결과' ? '처리 결과 사진 없음' : '사진 없음'));
  const cap = el('figcaption'); cap.append(label + ' '); if (r) cap.appendChild(chip(r.key));
  fig.appendChild(cap);
  return fig;
}
function renderDrawer() {
  const p = D.places.find((x) => work.key(x) === drawer.key);
  if (!p) { closeDrawer(); return; }
  const ae = document.activeElement;
  const fid = ae && drawerEl.contains(ae) ? (ae.dataset.fid || (ae.id === 'd-title' ? 'title' : '')) : '';
  try { drawBody(p); } finally {
    if (fid) { const f = fid === 'title' ? $('#d-title') : drawerEl.querySelector(`[data-fid="${fid}"]`); if (f) f.focus({ preventScroll: true }); }
  }
}
function drawBody(p) {
  const w = work.of(p), v = visit.get(drawer.key);
  const head = $('#d-head'); head.replaceChildren();
  const title = el('h2', '', short(p)); title.id = 'd-title'; title.tabIndex = -1;
  const row = el('div', 'o-dhr'); row.appendChild(chip(p.key)); row.appendChild(title);
  head.appendChild(row);
  head.appendChild(el('span', 'o-dsub', `${p.dong} · ${GRADES[p.key].plain} · ${GRADES[p.key].action}`));

  const body = $('#d-body'); const sc = body.scrollTop; body.replaceChildren();
  // 작업 상태
  const ws = el('section', 'o-ds o-work');
  const seg = el('div', 'o-seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', '처리 상태');
  for (const s of ['wait', 'assigned', 'done']) {
    const b = btn('', STATUS[s], { 'aria-pressed': String(w.s === s), 'data-fid': 'st-' + s });
    b.addEventListener('click', () => work.set([p], s, s === 'assigned' ? (w.car || car.value || CARS[0]) : undefined));
    seg.appendChild(b);
  }
  const car = el('select', 'o-sel o-sel-s'); car.setAttribute('aria-label', '담당 차량'); car.dataset.fid = 'car';
  const o0 = el('option', '', '담당 없음'); o0.value = ''; car.appendChild(o0);
  for (const c of CARS) { const o = el('option', '', c); o.value = c; car.appendChild(o); }
  car.value = w.car || '';
  car.addEventListener('change', () => { if (car.value) work.setCar([p], car.value); else work.set([p], w.s === 'assigned' ? 'wait' : w.s, ''); });
  ws.append(seg, car);
  if (v) ws.appendChild(el('span', 'o-tag r big', `경로 ${v}번째`));
  if (w.t) ws.appendChild(el('span', 'o-wt', `${STATUS[w.s]} ${stamp(w.t).slice(5).replace('-', '.')}`));
  body.appendChild(ws);

  // 대표 신고: 신고 당시 ↔ 같은 신고번호의 처리 결과
  const rc = p.repCase;
  const ph = el('section', 'o-ds');
  const h = el('div', 'o-sh'); h.appendChild(el('h3', '', '같은 신고 전후'));
  h.appendChild(el('span', '', `신고 ${rc.rn} · ${dateText(rc.date)}`));
  ph.appendChild(h);
  const two2 = el('div', 'o-pair');
  two2.append(photoOf(p.rep, '신고 당시'), photoOf(p.repAfter, '처리 결과'));
  ph.appendChild(two2);
  body.appendChild(ph);

  // 숫자
  const facts = el('dl', 'o-facts');
  const fact = (k, val) => { const d = el('div'); d.appendChild(el('dt', '', k)); d.appendChild(el('dd', '', val)); facts.appendChild(d); };
  fact('이 주소 신고', `${p.reports}건`);
  fact(`주변 ${NEAR_M}m 신고`, `${nearCount(p, D.recs)}건`);
  fact('신고 당시 사진', `${p.photos}장`);
  fact('마지막 신고', dateText(p.last) || '—');
  if (p.hot) fact('자주 막힘', `${p.hot.n}회 · ${p.hot.first === p.hot.last ? dateText(p.hot.first) : `${dateText(p.hot.first).slice(5)}~${dateText(p.hot.last).slice(5)}`}`);
  if (p.status) fact('공개 목록 처리', p.status);
  body.appendChild(facts);

  // 우선 점수
  const why = el('section', 'o-ds');
  const wh = el('div', 'o-sh'); wh.appendChild(el('h3', '', '우선 점수')); wh.appendChild(el('b', 'o-score', String(p.score)));
  why.appendChild(wh);
  const bar = el('div', 'o-scbar'); bar.setAttribute('aria-hidden', 'true');
  const lg = el('ul', 'o-sclg');
  for (const [k, name] of SCORE_PARTS) {
    const val = p.parts[k] || 0;
    if (val) { const i = el('i', 'sp-' + k); i.style.width = val + '%'; bar.appendChild(i); }
    const li = el('li'); li.appendChild(el('i', 'sp-' + k)); li.append(name); li.appendChild(el('b', '', `+${val}`)); lg.appendChild(li);
  }
  why.append(bar, lg);
  body.appendChild(why);

  // 신고별 기록
  const cs = el('section', 'o-ds');
  const ch = el('div', 'o-sh'); ch.appendChild(el('h3', '', '이 주소 신고')); ch.appendChild(el('span', '', `${p.cases.length}건`));
  cs.appendChild(ch);
  const ul = el('ul', 'o-cases');
  for (const c of p.cases) {
    const li = el('li');
    const top = el('div', 'o-ct'); top.appendChild(chip(c.key));
    top.appendChild(el('b', '', `신고 ${c.rn}`));
    top.appendChild(el('span', '', [dateText(c.date), c.type, c.status].filter(Boolean).join(' · ')));
    li.appendChild(top);
    const th = el('div', 'o-cth');
    for (const r of c.at) th.appendChild(thumbBtn(r, '신고 당시'));
    if (c.after.length) { th.appendChild(el('span', 'o-arrow', '→')); for (const r of c.after) th.appendChild(thumbBtn(r, '처리 결과')); }
    else th.appendChild(el('span', 'o-cna', '처리 결과 사진 없음'));
    li.appendChild(th);
    ul.appendChild(li);
  }
  cs.appendChild(ul);
  body.appendChild(cs);

  // 위치
  const loc = el('section', 'o-ds o-loc');
  loc.appendChild(el('span', 'o-ll', `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`));
  const a = el('a', 'o-btn', '카카오맵 길찾기'); a.href = kakaoTo(p.lat, p.lng); a.target = '_blank'; a.rel = 'noopener noreferrer';
  loc.appendChild(a);
  body.appendChild(loc);
  body.scrollTop = sc;
}
function thumbBtn(r, label) {
  const b = btn(`o-th c-${r.key}`);
  b.setAttribute('aria-label', `${label} 사진, ${GRADES[r.key].name} · 크게 보기`);
  if (r.thumb) { const i = el('img'); i.src = r.thumb; i.alt = ''; i.loading = 'lazy'; b.appendChild(i); }
  b.appendChild(el('span', 'g', GRADES[r.key].name));
  b.addEventListener('click', () => { if (r.thumb) openPhoto(r.thumb, { box: r.box, key: r.key, alt: `${label} 사진`, opener: b }); });
  return b;
}

// ───────────── 시작 ─────────────
async function start() {
  tickClock(); setInterval(tickClock, 1000);
  applyTheme(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
  try {
    sd = await loadSd();
  } catch (e) {
    const m = $('#o-msg'); m.hidden = false; m.textContent = `자료를 불러오지 못했습니다. (${String((e && e.message) || e)})`;
    return;
  }
  asOf = asOfDate(sd.recs);
  $('#o-asof').textContent = `지난 신고 기준 ${dateText(asOf)}`;
  try {
    const dl = await loadDong(SD_SGG);
    dongs = dl.features.map((f) => ({ code: f.code, name: f.name })).sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    const m = new Map(); for (const p of sd.places) if (p.codes.dong) m.set(p.codes.dong, p.dong);
    dongs = [...m.entries()].map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name));
  }
  buildFilters(); buildLayerChips(); paintFilters();
  recompute();
  setTab('alert');
  initMap().then(() => { refreshMap(); scheduleRoute(); }).catch((e) => {
    $('#o-map').replaceChildren(el('p', 'o-none', `지도를 불러오지 못했습니다. (${String((e && e.message) || e)})`));
  });
  loadRain(false);
  setInterval(() => loadRain(false), 10 * 60 * 1000);
  setInterval(() => renderAlerts(), 60 * 1000); // 배정 후 24시간 지난 곳
}
start();
