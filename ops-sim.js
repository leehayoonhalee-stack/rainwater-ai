// 관제 대시보드 · 가상 운행 (시연용 재생)
// 성동구 과거 신고 장소를 신고 날짜 순으로 ‘새 신고’처럼 다시 보내고, 차량이 도로망 추천 경로를 따라 가상으로 달려 청소한다.
//  - 실시간이 아니다. 시각은 ‘가상 시각’, 결과는 ‘가상 운행 결과’로 적는다. 실제 차량 위치·실제 처리 결과가 아니다.
//  - 실제 작업 기록(ops-state.js · localStorage · 백업)에는 아무것도 쓰지 않는다. 모든 상태는 이 모듈 메모리에만 있다.
//  - 끝내기를 누르면 덧붙인 화면을 모두 걷고 원래 화면(지표·목록·지도)으로 돌아간다.
//  - 시간: 1× = 실제 1초에 가상 1분. 차량 속도는 routes.js 의 SPEED_KMH(가정), 장소마다 작업 시간(건당 분, 화면 설정)만큼 머문다.
import { el, GRADES, ORDER, chip, placeName, photoFrame } from './ui.js';
import { routeStops } from './data.js';
import { loadGraph, snap, dijkstra, pathPts, planRoute, SPEED_KMH, DEPOT } from './routes.js';
import { project } from './map.js';
import { splitByArea } from './ops-extra.js';
import { CARS } from './ops-state.js';

const VSEC = 60;            // 1× 일 때 실제 1초 = 가상 60초
const SPEEDS = [1, 4, 16];
const GAP = 150;            // 신고 사이 간격 (가상 초)
const START_MIN = 9 * 60;   // 가상 시각 09:00 에 시작
const TONES = ['c1', 'c2', 'c3'];
const JUDGE_MS = 700;      // ‘판정 중…’ 보여 주는 시간 (실제 시간). 등급은 저장된 AI 판정 값을 그대로 쓴다
const MPS = SPEED_KMH / 3.6;
const ROOT = 'o-sim';
const SVGNS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const btn = (cls, text, attrs = {}) => { const b = el('button', cls, text); b.type = 'button'; for (const k in attrs) b.setAttribute(k, attrs[k]); return b; };
const short = (p) => placeName(p.rep || p, true);
const two = (n) => String(n).padStart(2, '0');
const clock = (t) => { const m = Math.floor(START_MIN + t / 60); return `${two(Math.floor(m / 60) % 24)}:${two(m % 60)}`; };
const dur = (t) => { const m = Math.round(t / 60); return `${Math.floor(m / 60)}:${two(m % 60)}`; };
const md = (s) => (/^\d{8}$/.test(s || '') ? `${+s.slice(4, 6)}.${+s.slice(6, 8)}` : '');
const metres = (a, b) => {
  const k = Math.PI / 180, x = (b[0] - a[0]) * k * Math.cos((a[1] + b[1]) / 2 * k), y = (b[1] - a[1]) * k;
  return Math.hypot(x, y) * 6371000;
};
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
const TRUCK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 6.5h11v9H2zM13 9.5h4.2l3.3 3.3v2.7H13z"/><circle cx="6.5" cy="17" r="1.9"/><circle cx="16.5" cy="17" r="1.9"/></svg>';

/**
 * ctx = { rmap, places(): 장소 목록, start(): 출발점 {lat,lng,name}, workMin(): 건당 작업 분, refresh(): 실제 지도 다시 그리기, head: 지도 칸 머리 }
 * 반환: { on (읽기 전용), stop() }
 */
export function initSim(ctx) {
  const { rmap } = ctx;
  const S = { on: false, busy: false, speed: 1, raf: 0, last: 0, run: null };

  // 스타일은 이 모듈이 직접 붙인다 (ops.html 은 건드리지 않는다)
  if (!document.querySelector('link[data-sim-css]')) {
    const ln = document.createElement('link');
    ln.rel = 'stylesheet'; ln.href = new URL('./ops-sim.css', import.meta.url).href; ln.dataset.simCss = '1';
    document.head.appendChild(ln);
  }

  // ── 단추: ▶ 가상 운행 / ■ 끝내기 · 속도 1× 4× 16× ──
  const box = el('div', 'sim-ctl'); box.setAttribute('role', 'group'); box.setAttribute('aria-label', '가상 운행');
  const go = btn('o-btn o-btn-s sim-go', '');
  const seg = el('div', 'o-seg sim-spd'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', '가상 운행 속도');
  for (const v of SPEEDS) {
    const b = btn('', `${v}×`, { 'aria-pressed': String(v === S.speed), 'data-v': String(v), title: `실제 1초에 가상 ${v}분`, 'aria-label': `속도 ${v}배 (실제 1초에 가상 ${v}분)` });
    b.addEventListener('click', () => setSpeed(v));
    seg.appendChild(b);
  }
  seg.hidden = true;
  box.append(go, seg);
  const mset = ctx.head.querySelector('.o-mset');
  ctx.head.insertBefore(box, mset && mset.parentNode === ctx.head ? mset : null);
  go.addEventListener('click', () => (S.on ? stop() : start()));
  paintGo();

  function paintGo() {
    go.replaceChildren();
    go.disabled = S.busy;
    go.setAttribute('aria-pressed', String(S.on));
    if (S.busy) { go.append(el('i', 'sim-gi'), '준비 중…'); go.setAttribute('aria-label', '가상 운행 준비 중'); }
    else if (S.on) { go.append(el('i', 'sim-gi stop'), '끝내기'); go.setAttribute('aria-label', '가상 운행 끝내기 (원래 화면으로)'); go.title = '가상 운행을 끝내고 원래 화면으로 돌아갑니다'; }
    else { go.append(el('i', 'sim-gi play'), '가상 운행'); go.setAttribute('aria-label', '가상 운행 시작 (과거 신고 재생 · 실제 기록에 쓰지 않음)'); go.title = '과거 신고를 날짜 순으로 다시 보내고 차량을 가상으로 달리게 합니다 · 실제 작업 기록에는 쓰지 않습니다'; }
    go.classList.toggle('on', S.on);
    seg.hidden = !S.on;
  }
  function setSpeed(v) {
    S.speed = v;
    for (const b of seg.children) b.setAttribute('aria-pressed', String(+b.dataset.v === v));
    if (S.run) paintChip();
  }

  // ── 준비: 차량 묶음(권역) · 차량별 추천 경로 · 신고 도착 순서 ──
  async function prepare(places) {
    const G = await loadGraph();
    const st = (ctx.start && ctx.start()) || DEPOT;
    const groups = splitByArea(places, CARS.length);
    const P = new Map();
    for (const p of places) {
      const sn = snap(G, p.lat, p.lng);
      P.set(p.id, { p, v: sn.v, status: 'wait', car: '', row: null, mk: null });
    }
    const dep = snap(G, st.lat, st.lng);
    const trucks = [];
    for (let i = 0; i < CARS.length; i++) {
      const g = groups[i] || [];
      const Rt = g.length ? await planRoute(routeStops(g, ORDER), st, { merge: false }) : { order: [], skipped: [] };
      const seq = Rt.order.map((o) => P.get(o.stop.items[0].rec.id)).filter(Boolean);
      for (const sp of seq) sp.car = CARS[i];
      trucks.push({ car: CARS[i], n: i + 1, tone: TONES[i % TONES.length], seq, v: dep.v, ll: [st.lng, st.lat], xy: project(st.lng, st.lat), state: 'idle', leg: null, target: null, workLeft: 0, m: 0, done: 0, trail: '', el: null, gTrail: null, gLeg: null });
    }
    // 경로에 못 넣은 곳(차도에서 300m 넘게 먼 곳 등): 신고로는 들어오지만 차량이 가지 않는다
    for (const sp of P.values()) if (!sp.car) sp.skip = true;
    const arr = places.slice().sort((a, b) => String(a.first || a.date || a.last || '').localeCompare(String(b.first || b.date || b.last || '')) || String(a.addr).localeCompare(String(b.addr)))
      .map((p, i) => ({ sp: P.get(p.id), at: i * GAP }));
    return { G, P, trucks, arr, st, dj: new Map() };
  }

  async function start() {
    if (S.on || S.busy) return;
    const places = (ctx.places() || []).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
    if (!places.length) return;
    S.busy = true; paintGo();
    let run;
    try { run = await prepare(places); }
    catch (e) { S.busy = false; paintGo(); flash(`가상 운행을 준비하지 못했습니다 (${String((e && e.message) || e).slice(0, 60)})`, 'dz'); return; }
    S.busy = false;
    begin(run);
  }

  // ── 화면: 지표 · 목록 · 지도 덧그림 ──
  let ui = null;
  function begin(run) {
    S.run = Object.assign(run, { t: 0, ai: 0, end: null, nNew: 0, nDone: 0, vbKey: '' });
    S.on = true;
    document.documentElement.classList.add(ROOT);
    ctx.refresh(); // 실제 점·표식은 가상 운행 동안 지도에서 뺀다 (ops.js mapPoints)
    buildUi();
    // 서울·전국 화면이면 성동구로 들어가서 보여 준다 (끝내면 원래 단계로)
    S.prevCodes = null;
    if (rmap.level < 2) { S.prevCodes = rmap.state().codes; rmap.go(['11', '11200']); }
    paintGo();
    S.last = performance.now();
    S.raf = requestAnimationFrame(frame);
    flash('가상 운행 시작');
    go.focus({ preventScroll: true });
  }

  function buildUi() {
    const run = S.run;
    // 지도 위 판
    const layer = el('div', 'sim-layer'); layer.setAttribute('aria-hidden', 'true');
    const pins = el('div', 'sim-pins'), cars = el('div', 'sim-cars');
    layer.append(pins, cars);
    const tl = el('div', 'sim-tl');
    const chipEl = el('div', 'sim-chip'); chipEl.setAttribute('role', 'status');
    const leg = el('ul', 'sim-leg'); leg.setAttribute('aria-label', '가상 운행 범례');
    const li = (cls, node, text) => { const x = el('li', cls); if (node) x.appendChild(node); x.append(text); leg.appendChild(x); };
    li('', el('i', 'sim-lnew'), '새 신고');
    li('', el('i', 'sim-ldone', '✓'), '청소 완료');
    for (const tr of run.trucks) li('sim-lcar', el('i', `sim-lcar-i ${tr.tone}`, String(tr.n)), tr.car);
    tl.append(chipEl, leg);
    const feed = el('div', 'sim-feed'); feed.setAttribute('role', 'log'); feed.setAttribute('aria-live', 'polite'); feed.setAttribute('aria-label', '가상 운행 소식');
    rmap.stage.append(layer, tl, feed);
    // 지도 선(투영 좌표 · 확대해도 굵기 그대로)
    const g = svg('g', { class: 'sim-g' });
    rmap.gExtra.appendChild(g);
    for (const tr of run.trucks) {
      tr.gTrail = svg('path', { class: `trail ${tr.tone}`, d: '' });
      tr.gLeg = svg('path', { class: `leg ${tr.tone}`, d: '' });
      g.append(tr.gTrail, tr.gLeg);
      tr.el = el('span', `sim-tr ${tr.tone}`);
      const b = el('b', 'sim-tri'); b.innerHTML = TRUCK_SVG; b.appendChild(el('span', '', String(tr.n)));
      tr.el.appendChild(b);
      cars.appendChild(tr.el);
    }
    // 지표 (실제 지표 자리 위에 겹쳐 놓는다: 실제 지표는 그대로 두고 감춘다)
    const work = document.getElementById('o-work'), kpisReal = document.getElementById('o-kpis');
    const kp = el('section', 'o-kpis sim-kpis'); kp.setAttribute('aria-label', '가상 운행 지표 (실제 기록 아님)');
    const kpi = (cls, k, kx) => { const d = el('div', `o-kpi sim-k ${cls}`); const v = el('b', 'v'); const s = el('span', 's'); const ke = el('span', 'k', k); if (kx) ke.appendChild(el('span', 'sim-kx', ` ${kx}`)); d.append(ke, v); return { d, v, s }; };
    const kIn = kpi('sim-k-in', '들어온 신고', '(재생)'), kDone = kpi('sim-k-done', '청소 완료', '(가상)'), kCar = kpi('sim-k-car', '운행 차량', '(가상)'), kClk = kpi('sim-k-clk', '가상 시각');
    const bar = el('span', 'o-kbar'); bar.setAttribute('aria-hidden', 'true'); const fill = el('i', 'dn'); bar.appendChild(fill);
    kDone.d.appendChild(bar);
    for (const k of [kIn, kDone, kCar, kClk]) { k.d.appendChild(k.s); kp.appendChild(k.d); }
    kIn.s.textContent = '과거 신고 재생';
    kClk.s.textContent = '시작 09:00';
    work.appendChild(kp);
    const syncK = () => {
      const wr = work.getBoundingClientRect(), r = kpisReal.getBoundingClientRect();
      kp.style.top = `${r.top - wr.top}px`; kp.style.left = `${r.left - wr.left}px`; kp.style.width = `${r.width}px`; kp.style.minHeight = `${r.height}px`;
    };
    const ro = new ResizeObserver(syncK); ro.observe(kpisReal); ro.observe(work);
    syncK();
    // 목록: 들어온 신고가 위로 쌓인다
    const qReal = document.getElementById('q-list');
    const note = el('p', 'sim-lnote');
    note.append(el('b', 'sim-mode', '가상 운행'));
    // 방금 들어온 신고: 사진 카드 → ‘판정 중…’ → 저장된 AI 판정 등급
    const now = el('section', 'sim-now'); now.setAttribute('aria-label', '방금 들어온 신고');
    now.hidden = true;
    const nowLive = el('p', 'visually-hidden'); nowLive.setAttribute('aria-live', 'polite');
    const rh = el('p', 'sim-rh'); rh.append(el('b', '', '판정 기록'));
    const list = el('ol', 'o-qlist sim-list'); list.setAttribute('aria-label', '판정 기록 (가상 운행 · 실제 기록 아님)');
    list.appendChild(el('li', 'o-empty sim-wait', '첫 신고를 기다리는 중…'));
    qReal.after(note, now, nowLive, rh, list);
    ui = { layer, pins, cars, chipEl, feed, g, kp, kIn, kDone, kCar, kClk, fill, ro, note, now, nowLive, rh, list, tl };
    paintChip(); paintKpis();
  }

  function teardown() {
    if (!ui) return;
    ui.ro.disconnect();
    for (const n of [ui.layer, ui.tl, ui.feed, ui.g, ui.kp, ui.note, ui.now, ui.nowLive, ui.rh, ui.list]) n.remove();
    ui = null;
  }

  function stop() {
    if (!S.on) return;
    cancelAnimationFrame(S.raf); S.raf = 0;
    S.on = false; S.run = null;
    teardown();
    document.documentElement.classList.remove(ROOT);
    ctx.refresh();
    if (S.prevCodes) { const c = S.prevCodes; S.prevCodes = null; rmap.go(c); }
    paintGo();
    go.focus({ preventScroll: true });
  }

  // ── 진행 ──
  function frame(now) {
    if (!S.on) return;
    const run = S.run;
    const dt = Math.min(0.25, Math.max(0, (now - S.last) / 1000)); S.last = now;
    if (!run.end) step(dt * VSEC * S.speed);
    draw();
    S.raf = requestAnimationFrame(frame);
  }
  function step(dtv) {
    const run = S.run;
    let left = dtv;
    while (left > 1e-9 && !run.end) {
      const h = Math.min(5, left); left -= h; run.t += h;
      while (run.ai < run.arr.length && run.arr[run.ai].at <= run.t) appear(run.arr[run.ai++].sp);
      for (const tr of run.trucks) moveTruck(tr, h);
      if (run.ai >= run.arr.length && [...run.P.values()].every((sp) => sp.skip || sp.status === 'done')) finishAll();
    }
    paintKpis();
  }
  function moveTruck(tr, h) {
    let dt = h;
    for (let guard = 0; dt > 1e-9 && guard < 50; guard++) {
      if (tr.state === 'idle') {
        const nx = tr.seq.find((sp) => sp.status === 'new');
        if (!nx) break; // 들어온 신고가 없으면 그 자리에서 기다린다
        startLeg(tr, nx);
      } else if (tr.state === 'drive') {
        const need = (tr.leg.len - tr.leg.d) / MPS;
        if (dt < need) { tr.leg.d += dt * MPS; dt = 0; } else { dt -= need; tr.leg.d = tr.leg.len; arrive(tr); }
      } else if (tr.state === 'work') {
        if (dt < tr.workLeft) { tr.workLeft -= dt; dt = 0; } else { dt -= tr.workLeft; finish(tr); }
      } else break;
    }
  }
  function startLeg(tr, sp) {
    const run = S.run, G = run.G;
    let dj = run.dj.get(tr.v);
    if (!dj) { dj = dijkstra(G, tr.v); run.dj.set(tr.v, dj); }
    const ll = [tr.ll];
    if (Number.isFinite(dj.dist[sp.v])) for (const q of pathPts(G, dj, tr.v, sp.v)) ll.push(q);
    ll.push([sp.p.lng, sp.p.lat]);
    const xy = [], cum = [];
    for (let i = 0; i < ll.length; i++) { xy.push(project(ll[i][0], ll[i][1])); cum.push(i ? cum[i - 1] + metres(ll[i - 1], ll[i]) : 0); }
    tr.leg = { xy, cum, len: cum[cum.length - 1], d: 0, k: 0 };
    tr.state = 'drive'; tr.target = sp;
    sp.status = 'go';
    tr.gLeg.setAttribute('d', pathD(xy));
    paintPlace(sp);
  }
  function arrive(tr) {
    const sp = tr.target;
    tr.m += tr.leg.len;
    tr.trail += pathD(tr.leg.xy);
    tr.gTrail.setAttribute('d', tr.trail);
    tr.gLeg.setAttribute('d', '');
    tr.xy = tr.leg.xy[tr.leg.xy.length - 1]; tr.ll = [sp.p.lng, sp.p.lat]; tr.v = sp.v;
    tr.leg = null;
    tr.state = 'work'; tr.workLeft = Math.max(0, (+ctx.workMin() || 0) * 60);
    sp.status = 'work';
    paintPlace(sp);
  }
  function finish(tr) {
    const sp = tr.target, run = S.run;
    tr.state = 'idle'; tr.target = null; tr.done++;
    sp.status = 'done'; run.nDone++;
    paintPlace(sp);
    feed(`${tr.car} · ${short(sp.p)} 청소 완료`, 'done');
  }
  function appear(sp) {
    const run = S.run;
    sp.status = 'new'; run.nNew++;
    sp.at = run.t;
    addPin(sp);
    showNow(sp, run);
    feed(`새 신고 · ${short(sp.p)} · ${GRADES[gk(sp)].name}`, 'new');
  }
  function finishAll() {
    const run = S.run;
    run.end = run.t;
    const km = run.trucks.reduce((t, tr) => t + tr.m, 0) / 1000;
    run.sum = `가상 운행 끝 · 청소 완료 ${run.nDone}곳 · 이동 ${km.toFixed(1)}km · 걸린 시간 ${dur(run.t)} (가상)`;
    const sk = [...run.P.values()].filter((sp) => sp.skip).length;
    if (sk) run.sum += ` · 차도에서 먼 ${sk}곳 제외`;
    paintChip();
  }

  // ── 그리기 ──
  const pathD = (xy) => xy.map((q, i) => (i ? 'L' : 'M') + (+q[0]).toFixed(4) + ' ' + (+q[1]).toFixed(4)).join('');
  function truckXY(tr) {
    if (tr.state !== 'drive' || !tr.leg) return tr.xy;
    const L = tr.leg;
    if (reduced.matches) return L.xy[0]; // 움직임 줄이기: 출발 자리에 있다가 도착하면 그 장소로 옮긴다
    while (L.k < L.cum.length - 2 && L.cum[L.k + 1] <= L.d) L.k++;
    const a = L.xy[L.k], b = L.xy[L.k + 1] || a, s = L.cum[L.k + 1] - L.cum[L.k];
    const f = s > 0 ? Math.min(1, (L.d - L.cum[L.k]) / s) : 1;
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  }
  function draw() {
    if (!ui || !rmap.vb || !rmap.size[0]) return;
    const run = S.run, [W, H] = rmap.size;
    const far = rmap.level < 2;
    ui.layer.classList.toggle('far', far);
    const key = rmap.vb.join(',') + '|' + W + 'x' + H + '|' + run.nNew;
    const place = (n, x, y) => {
      const [px, py] = rmap.toPx(x, y);
      const out = px < -30 || py < -30 || px > W + 30 || py > H + 30;
      n.hidden = out;
      if (!out) n.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
    };
    if (key !== run.vbKey) { run.vbKey = key; for (const sp of run.P.values()) if (sp.mk) place(sp.mk, sp.p.x ?? project(sp.p.lng, sp.p.lat)[0], sp.p.y ?? project(sp.p.lng, sp.p.lat)[1]); }
    for (const tr of run.trucks) {
      const [x, y] = truckXY(tr);
      place(tr.el, x, y);
      tr.el.dataset.s = tr.state;
    }
    paintChip();
  }
  function addPin(sp) {
    const m = el('span', `sim-pm g-${gk(sp)}`);
    m.appendChild(el('i'));
    if (!reduced.matches) { m.classList.add('pop'); setTimeout(() => m.classList.remove('pop'), 1600); }
    sp.mk = m;
    if (sp.p.x === undefined) { const [x, y] = project(sp.p.lng, sp.p.lat); sp.p.x = x; sp.p.y = y; }
    ui.pins.appendChild(m);
    paintPlace(sp);
  }
  const ST_TEXT = { new: '새 신고', work: '청소 중', done: '청소 완료' };
  function stText(sp) {
    if (sp.status === 'go') return `${sp.car} 이동 중`;
    if (sp.status === 'new' && sp.skip) return '새 신고 · 차도에서 멂';
    return ST_TEXT[sp.status] || '';
  }
  // 사진의 저장된 AI 판정 등급 (새로 판정하지 않는다)
  const gk = (sp) => (sp.p.rep && GRADES[sp.p.rep.key] ? sp.p.rep.key : sp.p.key);
  const thumbOf = (sp, cls, boxLabel) => {
    const r = sp.p.rep;
    if (!r || !r.thumb) return el('span', `sim-noph ${cls}`, '사진 없음');
    return photoFrame(r.thumb, { ar: r.ar, box: r.box, key: gk(sp), frameAr: 1, zoom: false, cls, boxLabel, alt: `${short(sp.p)} 신고 사진` });
  };
  /** 방금 들어온 신고 카드: 사진 위로 훑는 막대 + ‘판정 중…’ → 등급. 끝나면 판정 기록 맨 위에 쌓는다 */
  function showNow(sp, run) {
    const box = ui.now; box.hidden = false;
    box.replaceChildren();
    ui.nowSp = sp;
    const ph = el('div', 'sim-nph judging');
    ph.appendChild(thumbOf(sp, 'sim-nthumb', ''));
    const scan = el('span', 'sim-scan'); scan.setAttribute('aria-hidden', 'true'); ph.appendChild(scan);
    const tx = el('div', 'sim-nt');
    const head = el('span', 'sim-nk', `새 신고 · 가상 시각 ${clock(sp.at)}`);
    const res = el('span', 'sim-res');
    const wait = el('span', 'sim-judging', 'AI 판정 중…');
    res.appendChild(wait);
    const st = el('span', 'o-st sim-st');
    tx.append(head, el('b', 'sim-na', short(sp.p)), el('span', 'sim-nm', [sp.p.dong, md(sp.p.first || sp.p.date) ? `신고일 ${md(sp.p.first || sp.p.date)}` : ''].filter(Boolean).join(' · ')), res);
    box.append(ph, tx);
    sp.nowSt = st;
    const reveal = () => {
      if (!ui || S.run !== run || ui.nowSp !== sp) { addRow(sp); return; }
      ph.classList.remove('judging');
      res.replaceChildren(chip(gk(sp)), el('span', 'sim-rsrc', 'AI 판정'), st);
      paintPlace(sp);
      ui.nowLive.textContent = `새 신고 ${short(sp.p)}, AI 판정 ${GRADES[gk(sp)].name}`;
      addRow(sp);
    };
    setTimeout(() => { if (ui && S.run === run) reveal(); }, reduced.matches ? 300 : JUDGE_MS);
  }
  function addRow(sp) {
    if (!ui || sp.row) return;
    const list = ui.list;
    const w = list.querySelector('.sim-wait'); if (w) w.remove();
    const li = el('li', 'o-qrow sim-row');
    const m = el('div', 'o-qmain sim-qm');
    const t = el('span', 'o-qt');
    t.append(el('b', '', short(sp.p)), el('span', 'o-qm', [md(sp.p.first || sp.p.date) ? `신고일 ${md(sp.p.first || sp.p.date)}` : '', sp.p.dong].filter(Boolean).join(' · ')));
    t.title = `가상 시각 ${clock(sp.at)} 접수 (과거 신고 재생)`;
    const st = el('span', 'o-st sim-st');
    m.append(thumbOf(sp, 'sim-rthumb', ''), chip(gk(sp)), t, st);
    li.appendChild(m);
    if (!reduced.matches) li.classList.add('sim-in');
    sp.row = li; sp.stEl = st;
    list.prepend(li);
    paintPlace(sp);
  }
  function paintPlace(sp) {
    if (sp.mk) {
      sp.mk.dataset.s = sp.status;
      const tr = sp.status === 'go' || sp.status === 'work' ? S.run.trucks.find((x) => x.car === sp.car) : null;
      sp.mk.dataset.tone = tr ? tr.tone : '';
      const i = sp.mk.firstChild; i.textContent = sp.status === 'done' ? '✓' : '';
    }
    if (sp.nowSt && ui && ui.nowSp === sp) {
      sp.nowSt.className = `o-st sim-st st-${sp.status}`;
      sp.nowSt.textContent = stText(sp);
    }
    if (sp.stEl) {
      sp.stEl.className = `o-st sim-st st-${sp.status}`;
      sp.stEl.replaceChildren(stText(sp));
      if (sp.status === 'done') { sp.stEl.title = '가상 운행 결과'; sp.stEl.appendChild(el('span', 'visually-hidden', ' (가상 운행 결과)')); }
      else sp.stEl.removeAttribute('title');
      sp.row.classList.toggle('s-done', sp.status === 'done');
    }
  }
  let chipTxt = '';
  function paintChip() {
    if (!ui) return;
    const run = S.run;
    const txt = run.end ? run.sum : `가상 시각 ${clock(run.t)} · ${S.speed}×`;
    if (txt === chipTxt) return;
    chipTxt = txt;
    ui.chipEl.replaceChildren(el('b', 'sim-mode', '가상 운행'), el('span', 'sim-ct', txt));
    ui.chipEl.classList.toggle('end', !!run.end);
  }
  let kTxt = '';
  function paintKpis() {
    if (!ui) return;
    const run = S.run, total = run.arr.length;
    const km = (run.trucks.reduce((t, tr) => t + tr.m + (tr.leg ? tr.leg.d : 0), 0) / 1000).toFixed(1);
    const moving = run.trucks.filter((tr) => tr.state === 'drive').length, working = run.trucks.filter((tr) => tr.state === 'work').length;
    const sig = [run.nNew, run.nDone, km, moving, working, clock(run.t), !!run.end].join('|');
    if (sig === kTxt) return;
    kTxt = sig;
    const val = (k, v, unit) => { k.v.replaceChildren(v); if (unit) k.v.appendChild(el('em', '', unit)); };
    val(ui.kIn, `${run.nNew} / ${total}`, '곳');
    val(ui.kDone, `${run.nDone} / ${total}`, '곳');
    ui.fill.style.width = `${total ? (100 * run.nDone / total).toFixed(2) : 0}%`;
    val(ui.kCar, `${run.trucks.length}`, '대');
    ui.kCar.s.textContent = run.end ? `이동 ${km}km · 평균 ${SPEED_KMH}km/h 가정` : `이동 중 ${moving} · 청소 중 ${working} · ${km}km`;
    val(ui.kClk, clock(run.t), '');
    ui.kClk.s.textContent = run.end ? `끝 · 걸린 시간 ${dur(run.end)} (가상)` : '시작 09:00';
  }
  function feed(text, kind) {
    if (!ui) return;
    const it = el('div', `sim-fi k-${kind}`);
    if (kind === 'done') it.appendChild(el('i', 'sim-fic', '✓'));
    else if (kind === 'new') it.appendChild(el('i', 'sim-fic n'));
    it.append(text);
    ui.feed.appendChild(it);
    while (ui.feed.children.length > 3) ui.feed.firstChild.remove();
    if (kind !== 'end') setTimeout(() => it.remove(), 4500);
  }
  // 준비 실패 등: 지도 위에 잠깐 알림
  function flash(text, tone = '') {
    const host = ui ? ui.feed : null;
    if (host) { feed(text, tone === 'dz' ? 'dz' : 'info'); return; }
    const n = el('div', 'sim-flash' + (tone ? ' t-' + tone : ''), text); n.setAttribute('role', 'status');
    rmap.stage.appendChild(n); setTimeout(() => n.remove(), 5000);
  }

  return { get on() { return S.on; }, stop };
}
