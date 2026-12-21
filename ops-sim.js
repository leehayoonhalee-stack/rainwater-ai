// 관제 대시보드 · 가상 운행 (가상의 하루 00:00 → 24:00)
// 구청이 이미 굴리는 차량(노면 청소차 · 포트홀 AI 탐지 차량)이 강서구 도로를 달리며 빗물받이 사진을 찍으면
// → AI 판정 → 점검 목록에 한 줄 → 몇 시간마다(또는 쌓이면) 청소 차량에 묶어서 배정 → 차량이 배정받은 곳을 한 번에 쭉 돌며 청소.
//  - 모두 가상이다. 시각은 ‘가상 시각’, 결과는 ‘가상 운행 결과’로 적는다. 실제 차량 위치·실제 처리 결과가 아니다.
//  - 사진은 data/seongdong.json 의 실제 신고 사진을 다시 쓰고, 등급·상자는 저장된 AI 판정 그대로다 (새로 판정하지 않는다).
//  - 탐지 위치는 가상이다: 탐지 차량이 지나는 실제 도로(예시 동선) 위의 점이고, 주소 대신 ‘가상 위치 · ○○동 부근’으로만 적는다.
//  - 무대는 강서구다 (차량 노선 자료를 강서구청에서 받았기 때문). 실제 관제 화면(성동구 신고 자료)은 그대로 두고, 가상 운행 동안만 지도를 강서구로 옮긴다.
//  - 탐지 차량 동선: data/route/11500_sweep.json
//      · 노면 청소차: 강서구청 자원순환과가 준 작업노선도(2026.4.27 기준) 그림의 색 선(빨강·파랑·남색·보라·점선)을 OSM 도로에 맞춰 옮긴 것. 색마다 차량 한 대, 하루 3회(구청 자료의 운행 횟수).
//        어느 색이 몇 번 차량인지·출발 시각은 자료에 없어 가정이다.
//      · 포트홀 AI 차량: 강서구 마을버스 7개 노선(강서01~07 · OSM 노선 정보). 노선마다 세 대(BUS_N)가 하루 세 번씩 오간다고 가정.
//  - 청소 차량 길: 강서구 도로망(data/route/11500_graph.json)의 최단 경로. 출발점은 강서구청(예시 · 실제 차고지 아님).
//  - 실제 작업 기록(ops-state.js · localStorage · 백업)에는 아무것도 쓰지 않는다. 모든 상태는 이 모듈 메모리에만 있다.
//  - 끝내기를 누르면 덧붙인 화면을 모두 걷고 원래 화면(지표·목록·지도)으로 돌아간다.
//  - 시간: 1× = 실제 1초에 가상 6분 (하루 = 실제 4분). 차량 속도는 routes.js 의 SPEED_KMH(가정), 장소마다 작업 시간(건당 분, 화면 설정)만큼 머문다.
import { el, GRADES, chip, photoFrame } from './ui.js';
import { loadSd } from './data.js';
import { loadGraph, loadSweep, snap, dijkstra, pathPts, SPEED_KMH, DEPOT } from './routes.js';
import { project, unproject, loadDong, findFeature } from './map.js';
import { splitByArea } from './ops-extra.js';
import { CARS } from './ops-state.js';

const DAY = 24 * 3600;      // 가상 하루 (초)
const VSEC = 360;           // 1× 일 때 실제 1초 = 가상 6분 → 하루 = 실제 4분
const SPEEDS = [1, 3, 6];
const BATCH_EVERY = 2 * 3600; // 2시간마다 배정
const BATCH_N = 6;          // 또는 배정 대기가 6곳 쌓이면 바로
const LAST_BATCH = 23 * 3600; // 23시 넘어 들어온 곳은 다음 날로 넘긴다
const GAP_M = 8500;         // 탐지 사이 평균 간격 (m, 가정)
const DEDUP_M = 60;         // 오늘 이미 찍은 곳에서 이만큼 안이면 다시 올리지 않는다
const CLEAN = ['high', 'mid']; // 청소 배정: 상 · 중 (관제 추천 경로와 같은 기준)
const TONES = ['c1', 'c2', 'c3'];
const JUDGE_MS = 700;       // ‘판정 중…’ 보여 주는 시간 (실제 시간)
const CARD_MS = 1300;       // 카드 하나를 이만큼은 보여 준다. 그 사이 들어온 탐지는 바로 목록으로
const MPS = SPEED_KMH / 3.6;
const ROOT = 'o-sim';
const SEED = 20261219;
// 무대: 강서구
const SIM_SGG = '11500', SIM_SIDO = '11', SIM_NAME = '강서구';
// 탐지 차량 (가상): 구청이 굴리는 차량에 카메라가 달렸다고 가정. 차량·근무는 동선 파일의 코스에서 만든다 (prepare)
const SWEEP_AT = [5, 10, 15];        // 노면 청소차: 하루 3회 (출발 시각은 가정)
const BUS_N = 3;                     // 마을버스 노선마다 탐지 차량 3대 (가정)
const BUS_AT = [6.5, 11.5, 16.5];    // 마을버스: 하루 세 번 오간다고 가정 (갔다가 바로 돌아온다)
const SVGNS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const btn = (cls, text, attrs = {}) => { const b = el('button', cls, text); b.type = 'button'; for (const k in attrs) b.setAttribute(k, attrs[k]); return b; };
const two = (n) => String(n).padStart(2, '0');
const clock = (t) => { const m = Math.min(1440, Math.floor(t / 60)); return `${two(Math.floor(m / 60))}:${two(m % 60)}`; };
const metres = (a, b) => {
  const k = Math.PI / 180, x = (b[0] - a[0]) * k * Math.cos((a[1] + b[1]) / 2 * k), y = (b[1] - a[1]) * k;
  return Math.hypot(x, y) * 6371000;
};
const rngOf = (s) => () => { s |= 0; s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
const TRUCK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 6.5h11v9H2zM13 9.5h4.2l3.3 3.3v2.7H13z"/><circle cx="6.5" cy="17" r="1.9"/><circle cx="16.5" cy="17" r="1.9"/></svg>';
const CAM_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7.5h3.2L8.8 5h6.4l1.6 2.5H20a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.4"/></svg>';

/** 등급별 배정 안 하는 까닭 (상·중이 아닌 곳) */
const SKIP_TXT = { low: '배정 없음', capped: '현장 확인', unknown: '다시 찍기' };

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

  // ── 단추: ▶ 가상 운행 / ■ 끝내기 · 속도 1× 3× 6× ──
  const box = el('div', 'sim-ctl'); box.setAttribute('role', 'group'); box.setAttribute('aria-label', '가상 운행');
  const go = btn('o-btn o-btn-s sim-go', '');
  const seg = el('div', 'o-seg sim-spd'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', '가상 운행 속도');
  for (const v of SPEEDS) {
    const vm = (VSEC / 60) * v, txt = vm >= 60 ? `${Math.floor(vm / 60)}시간${vm % 60 ? ` ${vm % 60}분` : ''}` : `${vm}분`;
    const b = btn('', `${v}×`, { 'aria-pressed': String(v === S.speed), 'data-v': String(v), title: `실제 1초에 가상 ${txt}`, 'aria-label': `속도 ${v}배 (실제 1초에 가상 ${txt})` });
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
    else { go.append(el('i', 'sim-gi play'), '가상 운행'); go.setAttribute('aria-label', '가상 운행 시작 (가상의 하루 · 실제 기록에 쓰지 않음)'); go.title = '가상의 하루(00:00→24:00): 탐지 차량이 찍은 사진 → AI 판정 → 목록 → 묶어서 배정 → 청소 · 실제 작업 기록에는 쓰지 않습니다'; }
    go.classList.toggle('on', S.on);
    seg.hidden = !S.on;
  }
  function setSpeed(v) {
    S.speed = v;
    for (const b of seg.children) b.setAttribute('aria-pressed', String(+b.dataset.v === v));
    if (S.run) paintChip();
  }

  // ── 준비: 도로망 · 탐지 차량 코스 · 사진 묶음 · 동 경계 ──
  async function prepare() {
    const [G, sw, sd, dl] = await Promise.all([loadGraph(SIM_SGG), loadSweep(SIM_SGG), loadSd(), loadDong(SIM_SGG).catch(() => null)]);
    const st = sw.depot || DEPOT; // 강서구청(예시). 관제 화면에서 고른 출발점(성동구)은 쓰지 않는다
    const rnd = rngOf(SEED);
    // 사진: 실제 신고 당시 사진 + 저장된 판정 (섞어서 차례로, 다 쓰면 다시 섞는다)
    const pool = sd.recs.filter((r) => r.src === 'sd' && r.k === '신고당시' && r.thumb && GRADES[r.key]);
    if (!pool.length) throw new Error('신고 사진이 없습니다');
    // 코스: 투영 점 → 경위도 · 누적 거리. 코스마다 탐지 차량 한 대
    const DETS = [], SHIFTS = [];
    const course = new Map();
    let ns = 0;
    for (const c of sw.courses) {
      const ll = c.pts.map(([x, y]) => { const q = unproject(x, y); return [q.lng, q.lat]; });
      const cum = [0];
      for (let i = 1; i < ll.length; i++) cum.push(cum[i - 1] + metres(ll[i - 1], ll[i]));
      const len = cum[cum.length - 1];
      course.set(c.id, { id: c.id, name: c.name, xy: c.pts, ll, cum, len, kind: c.kind });
      let vi = DETS.length; const hrs = len / MPS / 3600;
      if (c.kind === 'bus') {
        // 노선마다 BUS_N 대(가정): 2호차부터는 반대쪽 끝에서 30분씩 늦게 출발해 서로 엇갈려 다닌다
        for (let n = 0; n < BUS_N; n++) {
          vi = DETS.length;
          const no = BUS_N > 1 ? ` · ${n + 1}호차` : '', num = c.ref.replace('강서', '');
          DETS.push({ id: n ? `${c.id}-${n + 1}` : c.id, name: `포트홀 AI 차량 (마을버스 ${c.ref}${no})`, tag: n ? `${num}-${n + 1}` : num, short: `포트홀 AI ${c.ref}${no}`, kind: 'pot' });
          const rev = n % 2 === 1, off = n * 0.5;
          for (const h of BUS_AT) { SHIFTS.push([vi, c.id, h + off, rev, '']); SHIFTS.push([vi, c.id, h + off + hrs + 0.1, !rev, ' (돌아오는 길)']); }
        }
      } else {
        ns++;
        DETS.push({ id: c.id, name: `노면 청소차 ${ns}`, tag: `청소${ns}`, short: `노면 청소차 ${ns}`, kind: 'sweep' });
        // 같은 차량의 다음 회차는 앞 회차가 끝난 뒤에만 (긴 노선은 조금 밀린다). 차량마다 20분씩 어긋나게 출발
        let free = 0;
        SWEEP_AT.forEach((h, k) => { const at = Math.max(h + (ns - 1) / 3, free); free = at + hrs + 0.25; SHIFTS.push([vi, c.id, at, k % 2 === 1, ` (${k + 1}회차)`]); });
      }
    }
    const shifts = [];
    for (const [vi, cid, h, rev, note] of SHIFTS) {
      const c0 = course.get(cid); if (!c0) continue;
      const c = rev ? { ...c0, xy: c0.xy.slice().reverse(), ll: c0.ll.slice().reverse(), cum: c0.cum.map((d) => c0.len - d).reverse() } : c0;
      // 찍을 자리: 출발 뒤 0.4~0.9km 에 첫 장, 그다음은 평균 GAP_M 간격 (고정 씨앗 → 매번 같은 하루)
      const caps = [];
      for (let d = 400 + rnd() * 500; d < c.len - 150; d += GAP_M * (0.35 + rnd() * 1.3)) caps.push(d);
      if (h * 3600 + c.len / MPS > DAY) continue; // 자정을 넘기는 근무는 뺀다
      shifts.push({ vi, c, at: h * 3600, end: h * 3600 + c.len / MPS, caps, ci: 0, rev, note });
    }
    const dep = snap(G, st.lat, st.lng);
    const trucks = CARS.map((car, i) => ({ car, n: i + 1, tone: TONES[i % TONES.length], queue: [], v: dep.v, ll: [st.lng, st.lat], xy: project(st.lng, st.lat), state: 'idle', leg: null, target: null, workLeft: 0, m: 0, done: 0, trail: '', el: null, gTrail: null, gLeg: null, gPlan: null }));
    const dets = DETS.map((d) => ({ ...d, sh: null, k: 0, str: '', el: null, gTrail: null, xy: null }));
    return { G, pool, pi: 0, order: [], rnd, shifts, trucks, dets, st, dong: dl, dj: new Map(), items: [], courses: [...course.values()], src: sw };
  }

  async function start() {
    if (S.on || S.busy) return;
    S.busy = true; paintGo();
    let run;
    try { run = await prepare(); }
    catch (e) { S.busy = false; paintGo(); flash(`가상 운행을 준비하지 못했습니다 (${String((e && e.message) || e).slice(0, 60)})`, 'dz'); return; }
    S.busy = false;
    begin(run);
  }

  // ── 화면: 지표 · 목록 · 지도 덧그림 ──
  let ui = null;
  function begin(run) {
    // 누르면 거의 바로 일이 시작되게: 가상 시각을 첫 차량이 출발하기 1분 전으로 맞추고(그 전의 빈 새벽은 건너뛴다), 첫 배정은 40분(가상) 뒤에 한다
    const t0 = Math.max(0, Math.min(...run.shifts.map((sh) => sh.at)) - 60);
    S.run = Object.assign(run, { t: Number.isFinite(t0) ? t0 : 0, t0: Number.isFinite(t0) ? t0 : 0, end: null, nDet: 0, nNeed: 0, nDone: 0, nBatch: 0, nextBatch: (Number.isFinite(t0) ? t0 : 0) + 2400, vbKey: '' });
    S.on = true;
    document.documentElement.classList.add(ROOT);
    ctx.refresh(); // 실제 점·표식은 가상 운행 동안 지도에서 뺀다 (ops.js mapPoints)
    buildUi();
    // 지도를 강서구로 옮겨서 보여 준다 (끝내면 원래 보던 자리로)
    S.prevCodes = null;
    { const c = rmap.state().codes; if (c[1] !== SIM_SGG) { S.prevCodes = c; rmap.go([SIM_SIDO, SIM_SGG]); } }
    paintGo();
    S.last = performance.now();
    S.raf = requestAnimationFrame(frame);
    flash(`가상의 하루 시작 · ${clock(S.run.t0)} · ${SIM_NAME}`);
    go.focus({ preventScroll: true });
  }

  function buildUi() {
    const run = S.run;
    // 지도 위 판
    const layer = el('div', 'sim-layer'); layer.setAttribute('aria-hidden', 'true');
    const pins = el('div', 'sim-pins'), dvs = el('div', 'sim-dvs'), cars = el('div', 'sim-cars');
    layer.append(pins, dvs, cars);
    const tl = el('div', 'sim-tl');
    const chipEl = el('div', 'sim-chip'); chipEl.setAttribute('role', 'status');
    const leg = el('ul', 'sim-leg'); leg.setAttribute('aria-label', '가상 운행 범례');
    const li = (cls, node, text) => { const x = el('li', cls); if (node) x.appendChild(node); x.append(text); leg.appendChild(x); };
    const cam = el('i', 'sim-ldv'); cam.innerHTML = CAM_SVG;
    li('', cam, '탐지 차량');
    li('', el('i', 'sim-lrt k-sweep'), '청소차 노선');
    li('', el('i', 'sim-lrt k-pot'), '마을버스 노선');
    li('', el('i', 'sim-lnew'), '새 탐지');
    li('', el('i', 'sim-ldone', '✓'), '청소 완료');
    for (const tr of run.trucks) li('sim-lcar', el('i', `sim-lcar-i ${tr.tone}`, String(tr.n)), tr.car);
    tl.append(chipEl, leg);
    const feed = el('div', 'sim-feed'); feed.setAttribute('role', 'log'); feed.setAttribute('aria-live', 'polite'); feed.setAttribute('aria-label', '가상 운행 소식');
    rmap.stage.append(layer, tl, feed);
    // 지도 선(투영 좌표 · 확대해도 굵기 그대로)
    const g = svg('g', { class: 'sim-g' });
    rmap.gExtra.appendChild(g);
    // 받은 자료의 노선을 옅게 깔아 둔다 (청소차: 강서구청 작업노선도 · 마을버스: 7개 노선)
    for (const c of run.courses) g.appendChild(svg('path', { class: `droute k-${c.kind === 'bus' ? 'pot' : 'sweep'}`, d: pathD(c.xy) }));
    for (const d of run.dets) {
      d.gTrail = svg('path', { class: `dtrail k-${d.kind}`, d: '' });
      g.appendChild(d.gTrail);
      d.el = el('span', `sim-dv k-${d.kind}`); d.el.hidden = true;
      const b = el('b', 'sim-dvi'); b.innerHTML = CAM_SVG; b.appendChild(el('span', '', d.tag));
      d.el.appendChild(b);
      dvs.appendChild(d.el);
    }
    for (const tr of run.trucks) {
      tr.gTrail = svg('path', { class: `trail ${tr.tone}`, d: '' });
      tr.gPlan = svg('path', { class: `plan ${tr.tone}`, d: '' });
      tr.gLeg = svg('path', { class: `leg ${tr.tone}`, d: '' });
      g.append(tr.gTrail, tr.gPlan, tr.gLeg);
      tr.el = el('span', `sim-tr ${tr.tone}`);
      const b = el('b', 'sim-tri'); b.innerHTML = TRUCK_SVG; b.appendChild(el('span', '', String(tr.n)));
      tr.el.appendChild(b);
      cars.appendChild(tr.el);
    }
    // 지표 (실제 지표 자리 위에 겹쳐 놓는다: 실제 지표는 그대로 두고 감춘다)
    const work = document.getElementById('o-work'), kpisReal = document.getElementById('o-kpis');
    const kp = el('section', 'o-kpis sim-kpis'); kp.setAttribute('aria-label', '가상 운행 지표 (실제 기록 아님)');
    const kpi = (cls, k, kx) => { const d = el('div', `o-kpi sim-k ${cls}`); const v = el('b', 'v'); const s = el('span', 's'); const ke = el('span', 'k', k); if (kx) ke.appendChild(el('span', 'sim-kx', ` ${kx}`)); d.append(ke, v); return { d, v, s }; };
    const kIn = kpi('sim-k-in', '탐지', '(가상)'), kDone = kpi('sim-k-done', '청소 완료', '(가상)'), kCar = kpi('sim-k-car', '청소 차량', '(가상)'), kClk = kpi('sim-k-clk', '가상 시각');
    const bar = el('span', 'o-kbar'); bar.setAttribute('aria-hidden', 'true'); const fill = el('i', 'dn'); bar.appendChild(fill);
    kDone.d.appendChild(bar);
    const dbar = el('span', 'o-kbar sim-day'); dbar.setAttribute('aria-hidden', 'true'); const dfill = el('i'); dbar.appendChild(dfill);
    kClk.d.appendChild(dbar);
    for (const k of [kIn, kDone, kCar, kClk]) { k.d.appendChild(k.s); kp.appendChild(k.d); }
    work.appendChild(kp);
    const syncK = () => {
      const wr = work.getBoundingClientRect(), r = kpisReal.getBoundingClientRect();
      kp.style.top = `${r.top - wr.top}px`; kp.style.left = `${r.left - wr.left}px`; kp.style.width = `${r.width}px`; kp.style.minHeight = `${r.height}px`;
    };
    const ro = new ResizeObserver(syncK); ro.observe(kpisReal); ro.observe(work);
    syncK();
    // 목록: 탐지된 곳이 위로 쌓인다
    const qReal = document.getElementById('q-list');
    const note = el('p', 'sim-lnote');
    note.append(el('b', 'sim-mode', '가상 운행'), el('span', 'sim-lsub', `${SIM_NAME} · 노선: 강서구청 작업노선도(2026.4.27)·마을버스 7개 노선 · 사진·판정: 성동구 신고 사진과 저장된 AI 판정 재사용 · 위치·시각: 가상`));
    // 방금 찍은 사진: 사진 카드 → ‘판정 중…’ → 저장된 AI 판정 등급
    const now = el('section', 'sim-now'); now.setAttribute('aria-label', '방금 탐지한 곳');
    now.hidden = true;
    const nowLive = el('p', 'visually-hidden'); nowLive.setAttribute('aria-live', 'polite');
    const rh = el('p', 'sim-rh'); const rhN = el('span', 'sim-rhn');
    rh.append(el('b', '', '점검 목록'), rhN);
    const list = el('ol', 'o-qlist sim-list'); list.setAttribute('aria-label', '점검 목록 (가상 운행 · 실제 기록 아님)');
    list.appendChild(el('li', 'o-empty sim-wait', '탐지 차량이 첫 사진을 찍기를 기다리는 중…'));
    qReal.after(note, now, nowLive, rh, list);
    ui = { layer, pins, dvs, cars, chipEl, feed, g, kp, kIn, kDone, kCar, kClk, fill, dfill, ro, note, now, nowLive, rh, rhN, list, tl, cardUntil: 0 };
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
      const h = Math.min(10, left, DAY - run.t); left -= h; run.t += h;
      for (const sh of run.shifts) scanShift(sh);
      if (run.t <= LAST_BATCH && (run.t >= run.nextBatch || waiting().length >= BATCH_N)) dispatch();
      for (const tr of run.trucks) moveTruck(tr, h);
      if (run.t >= DAY - 1e-6) finishAll();
    }
    paintKpis();
  }
  const waiting = () => S.run.items.filter((it) => it.status === 'wait');

  // 탐지 차량: 근무 시간에 코스를 따라 달리며 정해 둔 자리에서 사진을 찍는다
  const posAt = (c, d) => {
    let lo = 0, hi = c.cum.length - 1;
    while (lo < hi - 1) { const m = (lo + hi) >> 1; if (c.cum[m] <= d) lo = m; else hi = m; }
    const s = c.cum[hi] - c.cum[lo], f = s > 0 ? Math.max(0, Math.min(1, (d - c.cum[lo]) / s)) : 0;
    const a = c.ll[lo], b = c.ll[hi] || a, A = c.xy[lo], B = c.xy[hi] || A;
    return { k: lo, ll: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f], xy: [A[0] + (B[0] - A[0]) * f, A[1] + (B[1] - A[1]) * f] };
  };
  function scanShift(sh) {
    const run = S.run, t = run.t;
    if (t < sh.at || sh.done) return;
    const d = Math.min(sh.c.len, (t - sh.at) * MPS);
    const dv = run.dets[sh.vi];
    if (dv.sh !== sh) { dv.sh = sh; dv.k = 0; dv.str = ''; feed(`${dv.name} 출발${sh.c.kind === 'bus' ? '' : ` · ${sh.c.name}`}${sh.note || ''}`, 'det'); }
    while (sh.ci < sh.caps.length && sh.caps[sh.ci] <= d) capture(dv, sh, sh.caps[sh.ci++]);
    if (d >= sh.c.len) { sh.done = true; dv.sh = null; dv.done = sh; }
  }
  function nextPhoto(run) {
    if (!run.order.length || run.pi >= run.order.length) {
      const o = run.pool.map((_, i) => i);
      for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(run.rnd() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
      if (run.order.length && o[0] === run.order[run.order.length - 1] && o.length > 1) [o[0], o[1]] = [o[1], o[0]];
      run.order = o; run.pi = 0;
    }
    return run.pool[run.order[run.pi++]];
  }
  function capture(dv, sh, dist) {
    const run = S.run;
    const p = posAt(sh.c, dist);
    if (run.items.some((it) => metres(it.ll, p.ll) < DEDUP_M)) return; // 오늘 이미 찍은 곳
    const f = run.dong ? findFeature(run.dong, p.xy[0], p.xy[1], 0.03) : null;
    if (run.dong && !f) return; // 강서구 밖 (경계 도로)
    const r = nextPhoto(run);
    const sn = snap(run.G, p.ll[1], p.ll[0]);
    const it = {
      id: `v${run.items.length + 1}`, n: run.items.length + 1, ll: p.ll, xy: p.xy, lat: p.ll[1], lng: p.ll[0], v: sn.v,
      dong: f ? f.name : SIM_NAME, r, key: r.key, by: dv, at: run.t, status: 'judge', car: '', ord: 0, batch: 0,
    };
    it.addr = it.id; // splitByArea 정렬용
    run.items.push(it); run.nDet++;
    addPin(it);
    if (dv.el) { dv.el.classList.remove('snap'); void dv.el.offsetWidth; if (!reduced.matches) dv.el.classList.add('snap'); }
    showNow(it);
  }
  /** 판정 끝: 저장된 등급을 보이고 상·중이면 배정 대기로 */
  function judged(it) {
    if (it.status !== 'judge') return;
    if (CLEAN.includes(it.key)) { it.status = 'wait'; S.run.nNeed++; } else it.status = 'skip';
    paintItem(it);
  }

  // 배정: 기다리는 곳을 권역으로 셋으로 나눠 차량마다 붙이고, 차량별로 이어서 돌 순서를 정한다 (상 먼저 → 가까운 곳부터 + 2-opt)
  const djOf = (v) => { const run = S.run; let d = run.dj.get(v); if (!d) { d = dijkstra(run.G, v); run.dj.set(v, d); } return d; };
  const tailOf = (tr) => (tr.queue.length ? tr.queue[tr.queue.length - 1] : tr.target);
  function dispatch() {
    const run = S.run;
    run.nextBatch = (Math.floor(run.t / BATCH_EVERY) + 1) * BATCH_EVERY;
    const items = waiting();
    if (!items.length) return;
    run.nBatch++;
    const groups = splitByArea(items, run.trucks.length);
    // 묶음 ↔ 차량: 묶음 중심과 차량의 마지막 자리 거리 + 남은 일 합이 가장 작은 짝
    const tailLL = (tr) => { const t = tailOf(tr); return t ? t.ll : tr.ll; };
    const cen = groups.map((g) => (g.length ? [g.reduce((s, q) => s + q.lng, 0) / g.length, g.reduce((s, q) => s + q.lat, 0) / g.length] : null));
    const perms = (a) => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p])));
    let best = null, bc = Infinity;
    for (const pm of perms(run.trucks.map((_, i) => i))) {
      let c = 0;
      pm.forEach((ti, gi) => { if (cen[gi]) { const tr = run.trucks[ti]; c += metres(cen[gi], tailLL(tr)) + 600 * (tr.queue.length + (tr.target ? 1 : 0)); } });
      if (c < bc) { bc = c; best = pm; }
    }
    const parts = [];
    groups.forEach((g, gi) => {
      if (!g.length) return;
      const tr = run.trucks[best[gi]];
      const from = tailOf(tr), seq = orderSeq(from ? from.v : tr.v, g);
      const base = tr.queue.length + (tr.target ? 1 : 0);
      seq.forEach((it, i) => { it.status = 'asg'; it.car = tr.car; it.tone = tr.tone; it.ord = i + 1; it.batch = run.nBatch; it.qpos = base + i + 1; tr.queue.push(it); paintItem(it); });
      paintPlan(tr);
      parts.push(`${tr.car} ${seq.length}곳`);
    });
    feed(`배정 ${run.nBatch}차 · ${clock(run.t)} · ${parts.join(' · ')}`, 'asg');
  }
  function orderSeq(fromV, its) {
    const nodes = [fromV, ...its.map((it) => it.v)];
    const D = nodes.map((v) => { const dj = djOf(v); return nodes.map((w) => dj.dist[w]); });
    const pick = (start, ids) => {
      const left = new Set(ids), seq = []; let cur = start;
      while (left.size) { let b = -1, bd = Infinity; for (const j of left) if (D[cur][j] < bd || b < 0) { bd = D[cur][j]; b = j; } seq.push(b); left.delete(b); cur = b; }
      const at = (i, s0) => (i < 0 ? s0 : seq[i]);
      for (let pass = 0, imp = true; imp && pass < 30; pass++) {
        imp = false;
        for (let i = 0; i < seq.length - 1; i++) for (let k = i + 1; k < seq.length; k++) {
          const a = at(i - 1, start), b = seq[i], c = seq[k], d = k + 1 < seq.length ? seq[k + 1] : -1;
          if (D[a][c] + (d >= 0 ? D[b][d] : 0) + 1e-6 < D[a][b] + (d >= 0 ? D[c][d] : 0)) { for (let x = i, y = k; x < y; x++, y--) [seq[x], seq[y]] = [seq[y], seq[x]]; imp = true; }
        }
      }
      return seq;
    };
    const ids = (k) => its.map((_, i) => i + 1).filter((i) => its[i - 1].key === k);
    const hi = pick(0, ids('high'));
    const md = pick(hi.length ? hi[hi.length - 1] : 0, ids('mid'));
    return [...hi, ...md].map((i) => its[i - 1]);
  }
  /** 차량이 앞으로 돌 길 (지금 가는 곳 다음부터 배정받은 곳 끝까지) */
  function paintPlan(tr) {
    const run = S.run, G = run.G;
    let from = tr.target || null, fv = from ? from.v : tr.v;
    const xy = [];
    for (const it of tr.queue) {
      const dj = djOf(fv);
      if (Number.isFinite(dj.dist[it.v])) for (const q of pathPts(G, dj, fv, it.v)) xy.push(project(q[0], q[1]));
      xy.push(it.xy);
      fv = it.v;
    }
    tr.gPlan.setAttribute('d', xy.length ? pathD(xy) : '');
  }

  function moveTruck(tr, h) {
    let dt = h;
    for (let guard = 0; dt > 1e-9 && guard < 50; guard++) {
      if (tr.state === 'idle') {
        if (!tr.queue.length) break; // 배정받은 곳이 없으면 그 자리에서 기다린다
        startLeg(tr, tr.queue.shift());
      } else if (tr.state === 'drive') {
        const need = (tr.leg.len - tr.leg.d) / MPS;
        if (dt < need) { tr.leg.d += dt * MPS; dt = 0; } else { dt -= need; tr.leg.d = tr.leg.len; arrive(tr); }
      } else if (tr.state === 'work') {
        if (dt < tr.workLeft) { tr.workLeft -= dt; dt = 0; } else { dt -= tr.workLeft; finish(tr); }
      } else break;
    }
  }
  function startLeg(tr, it) {
    const run = S.run, G = run.G;
    const dj = djOf(tr.v);
    const ll = [tr.ll];
    if (Number.isFinite(dj.dist[it.v])) for (const q of pathPts(G, dj, tr.v, it.v)) ll.push(q);
    ll.push(it.ll);
    const xy = [], cum = [];
    for (let i = 0; i < ll.length; i++) { xy.push(project(ll[i][0], ll[i][1])); cum.push(i ? cum[i - 1] + metres(ll[i - 1], ll[i]) : 0); }
    tr.leg = { xy, cum, len: cum[cum.length - 1], d: 0, k: 0 };
    tr.state = 'drive'; tr.target = it;
    it.status = 'go';
    tr.gLeg.setAttribute('d', pathD(xy));
    paintPlan(tr);
    paintItem(it);
  }
  function arrive(tr) {
    const it = tr.target;
    tr.m += tr.leg.len;
    tr.trail += pathD(tr.leg.xy);
    tr.gTrail.setAttribute('d', tr.trail);
    tr.gLeg.setAttribute('d', '');
    tr.xy = it.xy; tr.ll = it.ll; tr.v = it.v;
    tr.leg = null;
    tr.state = 'work'; tr.workLeft = Math.max(0, (+ctx.workMin() || 0) * 60);
    it.status = 'work';
    paintItem(it);
  }
  function finish(tr) {
    const it = tr.target, run = S.run;
    tr.state = 'idle'; tr.target = null; tr.done++;
    it.status = 'done'; it.doneAt = run.t; run.nDone++;
    paintItem(it);
    if (!tr.queue.length) paintPlan(tr);
    feed(`${tr.car} · ${it.dong} 부근 청소 완료 (${it.ord}/${run.items.filter((x) => x.batch === it.batch && x.car === tr.car).length})`, 'done');
  }
  function finishAll() {
    const run = S.run;
    run.t = DAY; run.end = DAY;
    for (const it of run.items) if (it.status === 'judge') judged(it);
    const km = run.trucks.reduce((t, tr) => t + tr.m + (tr.leg ? tr.leg.d : 0), 0) / 1000;
    const left = run.items.filter((it) => ['wait', 'asg', 'go', 'work'].includes(it.status)).length;
    run.sum = `가상의 하루 끝 · 탐지 ${run.nDet}곳 · 청소 완료 ${run.nDone}곳 · 이동 ${km.toFixed(1)}km${left ? ` · 다음 날로 ${left}곳` : ''} · 가상`;
    for (const d of run.dets) if (d.el) d.el.hidden = true;
    feed(run.sum, 'end');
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
    const key = rmap.vb.join(',') + '|' + W + 'x' + H + '|' + run.nDet;
    const place = (n, x, y) => {
      const [px, py] = rmap.toPx(x, y);
      const out = px < -30 || py < -30 || px > W + 30 || py > H + 30;
      n.hidden = out;
      if (!out) n.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
    };
    if (key !== run.vbKey) { run.vbKey = key; for (const it of run.items) if (it.mk) place(it.mk, it.xy[0], it.xy[1]); }
    // 탐지 차량: 근무 중일 때만 · 지나온 길(이번 근무) 점선
    for (const d of run.dets) {
      const sh = d.sh;
      if (!sh || run.end) { if (!d.el.hidden) d.el.hidden = true; if (d.str && (!sh || run.end)) { d.str = ''; d.gTrail.setAttribute('d', ''); } continue; }
      const p = posAt(sh.c, Math.min(sh.c.len, (run.t - sh.at) * MPS));
      const xy = reduced.matches ? sh.c.xy[p.k] : p.xy;
      place(d.el, xy[0], xy[1]);
      if (!d.str) { d.str = `M${sh.c.xy[0][0].toFixed(4)} ${sh.c.xy[0][1].toFixed(4)}`; d.k = 0; }
      while (d.k < p.k) { d.k++; const q = sh.c.xy[d.k]; d.str += `L${q[0].toFixed(4)} ${q[1].toFixed(4)}`; }
      d.gTrail.setAttribute('d', `${d.str}L${xy[0].toFixed(4)} ${xy[1].toFixed(4)}`);
    }
    for (const tr of run.trucks) {
      const [x, y] = truckXY(tr);
      place(tr.el, x, y);
      tr.el.dataset.s = tr.state;
    }
    paintChip();
  }
  function addPin(it) {
    const m = el('span', `sim-pm g-${it.key}`);
    m.appendChild(el('i'));
    if (!reduced.matches) { m.classList.add('pop'); setTimeout(() => m.classList.remove('pop'), 1600); }
    it.mk = m;
    ui.pins.appendChild(m);
    paintItem(it);
  }
  function stText(it) {
    switch (it.status) {
      case 'judge': return 'AI 판정 중';
      case 'wait': return '배정 대기';
      case 'asg': return `${it.car} ${it.ord}번째`;
      case 'go': return `${it.car} 이동 중`;
      case 'work': return `${it.car} 청소 중`;
      case 'done': return '청소 완료';
      case 'skip': return SKIP_TXT[it.key] || '배정 없음';
      default: return '';
    }
  }
  const where = (it) => `가상 위치 · ${it.dong} 부근`;
  const thumbOf = (it, cls) => photoFrame(it.r.thumb, { ar: it.r.ar, box: it.r.box, key: it.key, frameAr: 1, zoom: false, cls, boxLabel: '', alt: '실제 신고 사진 (다시 씀)' });
  /** 방금 찍은 사진 카드: 사진 위로 훑는 막대 + ‘판정 중…’ → 저장된 등급. 카드가 바쁘면 바로 목록으로 */
  function showNow(it) {
    const run = S.run, nowMs = performance.now();
    if (nowMs < ui.cardUntil) { judged(it); addRow(it); return; }
    ui.cardUntil = nowMs + (reduced.matches ? 400 : CARD_MS) / Math.max(1, Math.sqrt(S.speed) / 2);
    const prev = ui.nowIt; if (prev && prev !== it) { judged(prev); addRow(prev); }
    const box = ui.now; box.hidden = false;
    box.replaceChildren();
    ui.nowIt = it;
    const ph = el('div', 'sim-nph judging');
    ph.appendChild(thumbOf(it, 'sim-nthumb'));
    const scan = el('span', 'sim-scan'); scan.setAttribute('aria-hidden', 'true'); ph.appendChild(scan);
    const tx = el('div', 'sim-nt');
    const head = el('span', 'sim-nk', `새 탐지 · 가상 시각 ${clock(it.at)}`);
    const res = el('span', 'sim-res');
    res.appendChild(el('span', 'sim-judging', 'AI 판정 중…'));
    const st = el('span', 'o-st sim-st');
    tx.append(head, el('b', 'sim-na', where(it)), el('span', 'sim-nm', `${it.by.name} 촬영 · 실제 신고 사진`), res);
    box.append(ph, tx);
    it.nowSt = st;
    const reveal = () => {
      if (!ui || S.run !== run) return;
      judged(it);
      if (ui.nowIt !== it) { addRow(it); return; }
      ph.classList.remove('judging');
      res.replaceChildren(chip(it.key), el('span', 'sim-rsrc', '저장된 AI 판정'), st);
      paintItem(it);
      ui.nowLive.textContent = `새 탐지 ${where(it)}, AI 판정 ${GRADES[it.key].name}`;
      addRow(it);
    };
    setTimeout(reveal, reduced.matches ? 300 : JUDGE_MS);
  }
  function addRow(it) {
    if (!ui || it.row) return;
    const list = ui.list;
    const w = list.querySelector('.sim-wait'); if (w) w.remove();
    const li = el('li', 'o-qrow sim-row');
    li.dataset.id = it.id;
    const m = el('div', 'o-qmain sim-qm');
    const t = el('span', 'o-qt');
    t.append(el('b', '', `${it.dong} 부근`), el('span', 'o-qm', `가상 위치 · ${clock(it.at)} · ${it.by.short}`));
    t.title = `가상 시각 ${clock(it.at)} · ${it.by.name}이(가) 찍은 것으로 가정 · 사진은 실제 신고 사진을 다시 씀 (등급은 저장된 AI 판정) · 위치는 가상`;
    const st = el('span', 'o-st sim-st');
    m.append(thumbOf(it, 'sim-rthumb'), chip(it.key), t, st);
    li.appendChild(m);
    if (!reduced.matches) li.classList.add('sim-in');
    it.row = li; it.stEl = st;
    list.prepend(li);
    paintItem(it);
  }
  function paintItem(it) {
    if (it.mk) {
      it.mk.dataset.s = it.status;
      const on = ['asg', 'go', 'work'].includes(it.status);
      it.mk.dataset.tone = on ? it.tone : '';
      it.mk.firstChild.textContent = it.status === 'done' ? '✓' : on ? String(it.ord) : '';
    }
    if (it.nowSt && ui && ui.nowIt === it) {
      it.nowSt.className = `o-st sim-st st-${it.status}`;
      it.nowSt.textContent = stText(it);
    }
    if (it.stEl) {
      it.stEl.className = `o-st sim-st st-${it.status}`;
      it.stEl.replaceChildren(stText(it));
      if (it.status === 'done') { it.stEl.title = '가상 운행 결과'; it.stEl.appendChild(el('span', 'visually-hidden', ' (가상 운행 결과)')); }
      else it.stEl.removeAttribute('title');
      it.row.classList.toggle('s-done', it.status === 'done');
      it.row.classList.toggle('s-skip', it.status === 'skip');
      const ds = it.row.dataset;
      ds.s = it.status;
      if (it.car) { ds.car = it.car; ds.batch = String(it.batch); ds.ord = String(it.ord); }
      if (it.doneAt != null) ds.doneAt = String(Math.round(it.doneAt));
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
    const run = S.run;
    const km = (run.trucks.reduce((t, tr) => t + tr.m + (tr.leg ? tr.leg.d : 0), 0) / 1000).toFixed(1);
    const moving = run.trucks.filter((tr) => tr.state === 'drive').length, working = run.trucks.filter((tr) => tr.state === 'work').length;
    const wait = run.items.filter((it) => it.status === 'wait').length;
    const sig = [run.nDet, run.nNeed, run.nDone, run.nBatch, wait, km, moving, working, clock(run.t), !!run.end].join('|');
    if (sig === kTxt) return;
    kTxt = sig;
    const val = (k, v, unit) => { k.v.replaceChildren(v); if (unit) k.v.appendChild(el('em', '', unit)); };
    val(ui.kIn, `${run.nDet}`, '곳');
    ui.kIn.s.textContent = `청소 필요(상·중) ${run.nNeed} · 그 밖 ${run.items.filter((it) => it.status === 'skip').length}`;
    val(ui.kDone, `${run.nDone} / ${run.nNeed}`, '곳');
    ui.fill.style.width = `${run.nNeed ? (100 * run.nDone / run.nNeed).toFixed(2) : 0}%`;
    ui.kDone.s.textContent = `배정 ${run.nBatch}회 · 대기 ${wait}곳`;
    val(ui.kCar, `${run.trucks.length}`, '대');
    ui.kCar.s.textContent = run.end ? `이동 ${km}km · 평균 ${SPEED_KMH}km/h 가정` : `이동 중 ${moving} · 청소 중 ${working} · ${km}km`;
    val(ui.kClk, clock(run.t), '');
    ui.dfill.style.width = `${(100 * Math.min(1, run.t / DAY)).toFixed(2)}%`;
    ui.kClk.s.textContent = run.end ? '하루 끝 (가상)' : `하루 ${clock(run.t0 || 0)} → 24:00`;
    ui.rhN.textContent = `${run.nDet}곳 · 가상`;
  }
  function feed(text, kind) {
    if (!ui) return;
    const it = el('div', `sim-fi k-${kind}`);
    if (kind === 'done') it.appendChild(el('i', 'sim-fic', '✓'));
    else if (kind === 'asg') it.appendChild(el('i', 'sim-fic a'));
    else if (kind === 'det') { const c = el('i', 'sim-fic d'); c.innerHTML = CAM_SVG; it.appendChild(c); }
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
