// 위험 지도 겹쳐 보기: 청소차 동선(예시) · 추천 경로 · 자주 막힌 곳 · 강수량
// 지도(map.js RegionMap)의 rm-extra(SVG 선)와 rm-marks(HTML 표식)에 그린다. 선은 투영 좌표라 끌기·확대를 그대로 따라가고,
// 표식은 지도가 움직일 때마다(onOverlays) 화면 자리를 다시 잡는다.
// 청소차 동선·추천 경로·자주 막힌 곳은 자료가 있는 성동구에서만 보인다. 다른 곳에서 켜면 성동구로 옮겨 간다.
import { el, GRADES, chip, num } from './ui.js';
import { project, unproject, inFeature } from './map.js';
import { ROUTE_SGG, SPEED_KMH, DEPOT, loadSweep, planRoute } from './routes.js';
import { findHotspots, SAME_SPOT_M } from './hotspots.js';
import { RAIN_LEVELS, classify, fetchRain, demoRain } from './rain.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const r3 = (v) => Math.round(v * 1000) / 1000;
const pathD = (pts) => pts.map((p, i) => (i ? 'L' : 'M') + r3(p[0]) + ' ' + r3(p[1])).join('');
const dateText = (d) => (d && d.length === 8 ? `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}` : '');
const shortDate = (d) => (d && d.length === 8 ? `${+d.slice(4, 6)}.${+d.slice(6)}` : '');
export const minText = (m) => { const t = Math.round(m); return t < 60 ? `${t}분` : `${Math.floor(t / 60)}시간 ${t % 60}분`; }; // 반올림을 먼저 해 '1시간 60분'이 안 나오게
const SD_CODES = ['11', ROUTE_SGG];
const LAYERS = [
  ['sweep', '청소차 동선', '예시'],
  ['route', '추천 경로'],
  ['hot', '자주 막힌 곳'],
  ['rain', '강수량'],
];
const SD_ONLY = new Set(['sweep', 'route', 'hot']);
const wide = window.matchMedia('(min-width: 1200px)');

/**
 * initLayers({ rmap, after, mapBox, getRecs, getStops, onStop })
 *  after: 토글 줄을 넣을 자리(이 요소 바로 뒤) · mapBox: 지도 칸(설명 칸은 그 뒤에 넣는다)
 *  getRecs(): 성동구 사진 기록 전체 · getStops(): 추천 경로에 넣을 지도 점(이미 등급 거름 적용)
 *  onStop(rec): 목록·순번을 누르면 그 점을 지도에서 보여 준다
 *  (QR 첫 화면용, 모두 선택) only: 보일 토글 id 목록 · labels: { id: [이름, 꼬리표] } · fixedStart: 출발지 고르기 없이 성동구청(예시)
 *   demoRain: 강수량은 늘 예시 비(실제 강수를 묻지 않는다) · overlay: false 면 설명 칸을 늘 지도 아래에 둔다 · collapsed: 목록·설명을 처음엔 접어 둔다 · onRoute(route): 경로를 다 계산하면
 */
export function initLayers(o) {
  const { rmap } = o;
  const on = { sweep: false, route: false, hot: false, rain: false };
  const S = { sweep: null, route: null, routeErr: '', routeBusy: false, hot: null, rain: null, rainErr: '', rainBusy: false, demo: false, pop: null, moved: '' };
  let routeSeq = 0, rainSeq = 0;
  S.open = {};
  const uid = Math.random().toString(36).slice(2, 7);
  // 추천 경로 출발지: 지도에서 고른 곳(이 기기에 저장). 없으면 성동구청(예시)
  const START_KEY = 'dalbit.routeStart';
  S.start = null; S.picking = false; S.pickMsg = '';
  if (o.demoRain) S.demo = true;
  if (!o.fixedStart) try { const v = JSON.parse(localStorage.getItem(START_KEY) || 'null'); if (v && isFinite(v.lat) && isFinite(v.lng)) S.start = v; } catch (e) { /* 저장된 값이 없거나 깨짐 */ }
  const startPt = () => S.start || DEPOT;

  // ── 토글 줄 ──
  const row = el('div', 'lyrow');
  row.setAttribute('role', 'group'); row.setAttribute('aria-label', '지도에 겹쳐 볼 것');
  const btns = {};
  for (const [id, name0, tag0] of LAYERS) {
    if (o.only && !o.only.includes(id)) continue;
    const [name, tag] = (o.labels && o.labels[id]) || [name0, tag0];
    const b = el('button', `mchip ly ly-${id}`); b.type = 'button';
    b.setAttribute('aria-pressed', 'false');
    b.appendChild(el('i')); b.append(name);
    if (tag) b.appendChild(el('small', '', tag));
    if (SD_ONLY.has(id)) b.title = `${name}: 성동구 자료만 있습니다. 다른 곳에서 켜면 성동구로 옮겨 갑니다.`;
    b.addEventListener('click', () => toggle(id));
    btns[id] = b; row.appendChild(b);
  }
  o.after.after(row);
  const info = el('div', 'lyinfo'); info.hidden = true; info.setAttribute('aria-live', 'polite');
  // 넓은 화면(세 칸 관제 화면)에서는 지도 칸이 줄지 않게 설명 칸을 지도 오른쪽 아래에 겹쳐 띄우고(성동구 자료는 서쪽에 몰려 있다), 좁은 화면에서는 지도 밑에 둔다
  const seat = () => {
    const ov = o.overlay !== false && wide.matches;
    info.classList.toggle('ov', ov);
    if (ov) rmap.stage.appendChild(info); else o.mapBox.after(info);
  };
  seat(); wide.addEventListener('change', () => { seat(); place(); });
  for (const t of ['wheel', 'pointerdown', 'gesturestart', 'gesturechange', 'gestureend']) info.addEventListener(t, (e) => e.stopPropagation());

  // ── 지도 위 그림 묶음 ──
  const gSweep = svg('g', { class: 'ly-sweep' }), gRoute = svg('g', { class: 'ly-route' }), gRain = svg('g', { class: 'ly-rain' });
  rmap.gExtra.append(gRain, gSweep, gRoute);
  const marks = []; // { el, x, y, dx, dy, layer }
  const addMark = (layer, node, x, y, dx = 0, dy = 0) => { rmap.marks.appendChild(node); marks.push({ el: node, x, y, dx, dy, layer }); return node; };
  const clearMarks = (layer) => {
    for (let i = marks.length - 1; i >= 0; i--) if (marks[i].layer === layer) { marks[i].el.remove(); marks.splice(i, 1); }
  };
  const demoTag = el('div', 'ly-demotag', '예시 비 · 실제 강수 아님'); demoTag.hidden = true;
  rmap.marks.appendChild(demoTag);

  const inSd = () => { const st = rmap.st; return !!(st && st.level >= 2 && st.g && st.g.code === ROUTE_SGG); };

  async function toggle(id) {
    on[id] = !on[id];
    btns[id].setAttribute('aria-pressed', String(on[id]));
    if (on[id] && SD_ONLY.has(id) && !inSd()) {
      S.moved = '청소차 동선·추천 경로·자주 막힌 곳은 성동구 자료만 있어 성동구로 옮겼습니다.';
      await rmap.go(SD_CODES); // onNavigate 에서 다시 그린다
      return;
    }
    if (id !== 'rain' && !on[id]) closePop();
    update(id);
  }

  // ── 그리기 ──
  async function update(id) {
    if (id === 'sweep') await drawSweep();
    else if (id === 'route') await drawRoute();
    else if (id === 'hot') drawHot();
    else if (id === 'rain') await drawRain();
    renderInfo(); place();
  }
  function updateAll() { for (const [id] of LAYERS) update(id); }

  async function drawSweep() {
    gSweep.replaceChildren(); clearMarks('sweep');
    if (!on.sweep || !inSd()) return;
    try { S.sweep = S.sweep || await loadSweep(); } catch (e) { S.sweepErr = String(e.message || e); return; }
    if (!on.sweep || !inSd()) return;
    S.sweep.courses.forEach((c, i) => {
      gSweep.appendChild(svg('path', { class: 'case', d: pathD(c.pts) }));
      gSweep.appendChild(svg('path', { class: `ln sw-${i}`, d: pathD(c.pts) }));
    });
    if (!on.route) depotMark('sweep');
  }
  function depotMark(layer, pt = DEPOT) {
    const [x, y] = project(pt.lng, pt.lat);
    const m = el('span', 'lym-depot' + (pt === DEPOT ? '' : ' lym-own'), '출발'); m.setAttribute('aria-hidden', 'true');
    m.title = pt.name;
    addMark(layer, m, x, y);
  }

  async function drawRoute() {
    gRoute.replaceChildren(); clearMarks('route');
    if (!on.route) { if (on.sweep && inSd() && S.sweep) { clearMarks('sweep'); depotMark('sweep'); } return; }
    if (!inSd()) return;
    clearMarks('sweep');
    const seq = ++routeSeq;
    const stops = o.getStops().map((p) => ({ lat: p.lat, lng: p.lng, rank: p.key === 'high' ? 0 : 1, rec: p }));
    S.routeErr = '';
    if (!stops.length) { S.route = { empty: true }; return; }
    S.routeBusy = true; renderInfo();
    try { S.route = await planRoute(stops, startPt()); }
    catch (e) { S.route = null; S.routeErr = '경로를 계산하지 못했습니다. ' + String((e && e.message) || e); }
    S.routeBusy = false;
    if (seq !== routeSeq || !on.route || !inSd()) return;
    if (o.onRoute) o.onRoute(S.route);
    if (!S.route) return;
    gRoute.replaceChildren();
    if (S.route.pts.length > 1) {
      gRoute.appendChild(svg('path', { class: 'case', d: pathD(S.route.pts) }));
      gRoute.appendChild(svg('path', { class: 'ln', d: pathD(S.route.pts) }));
      gRoute.appendChild(svg('path', { class: 'flow', d: pathD(S.route.pts) }));
    }
    depotMark('route', startPt());
    S.route.order.forEach((o2, i) => {
      const s = o2.stop, it = s.items[0];
      const [x, y] = project(it.lng, it.lat);
      const b = el('button', `lym-stop c-${s.rank ? 'mid' : 'high'}`, String(i + 1)); b.type = 'button';
      b.setAttribute('aria-label', `추천 경로 ${i + 1}번째: ${it.rec.addr || it.rec.dong || ''}, ${s.rank ? '중' : '상'}`);
      b.title = `${i + 1}. ${it.rec.addr || ''} (${s.rank ? '중' : '상'}) · 누적 ${o2.km.toFixed(1)}km`;
      b.addEventListener('click', () => o.onStop(it.rec));
      addMark('route', b, x, y, 9, -9);
    });
  }

  function drawHot() {
    clearMarks('hot'); closePop();
    if (!on.hot || !inSd()) return;
    S.hot = findHotspots(o.getRecs());
    S.hot.forEach((h, i) => {
      const [x, y] = project(h.lng, h.lat);
      const b = el('button', 'lym-hot'); b.type = 'button';
      b.innerHTML = '<svg viewBox="0 0 24 22" aria-hidden="true"><path d="M12 1.5 23 20.5H1z"/><path class="ex" d="M12 8v6.2M12 16.8v.4"/></svg>';
      b.setAttribute('aria-label', `자주 막힌 곳: ${h.addrs[0] || h.dong}, 신고 ${h.n}회` + (h.avg != null ? `, 평균 약 ${Math.round(h.avg)}일마다` : ''));
      b.addEventListener('click', (e) => { e.stopPropagation(); openPop(i, b); });
      h.el = b;
      addMark('hot', b, x, y, -10, -12);
    });
  }
  function openPop(i, opener) {
    closePop();
    const h = S.hot && S.hot[i]; if (!h) return;
    const [x, y] = project(h.lng, h.lat);
    const box = el('div', 'lym-pop'); box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', '자주 막힌 곳');
    const head = el('div', 'lp-h'); head.appendChild(el('b', '', '⚠ 자주 막힌 곳'));
    const x0 = el('button', 'kbtn lp-x', '닫기'); x0.type = 'button'; x0.addEventListener('click', () => { closePop(); opener && opener.focus(); });
    head.appendChild(x0); box.appendChild(head);
    box.appendChild(el('p', 'lp-a', h.addrs.join(' · ') + (h.dong ? ` (${h.dong})` : '')));
    const dl = el('dl');
    const row2 = (k, v) => { dl.appendChild(el('dt', '', k)); dl.appendChild(el('dd', '', v)); };
    row2('신고', `${h.n}회 · ${h.reports.map((r) => r.rn).join(', ')}`);
    row2('기간', h.first === h.last ? `${dateText(h.first)} 하루` : `${dateText(h.first)} ~ ${dateText(h.last)}`);
    row2('간격', h.avg != null ? `평균 약 ${h.avg < 1.5 ? 1 : Math.round(h.avg)}일마다` : `같은 날 ${h.n}건 신고 · 간격은 아직 알 수 없음`);
    row2('종류', [...new Set(h.reports.map((r) => r.type).filter(Boolean))].join(', '));
    box.appendChild(dl);
    box.appendChild(el('p', 'lp-n', `위치가 확인된 신고 기준 · 같은 주소이거나 ${SAME_SPOT_M}m 안의 막힘 관련 신고를 묶음`));
    for (const t of ['wheel', 'pointerdown']) box.addEventListener(t, (e) => e.stopPropagation());
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closePop(); opener && opener.focus(); } });
    S.pop = addMark('pop', box, x, y, 0, 0);
    rmap.stage.appendChild(box); // 설명 칸(겹쳐 띄운 것)보다 위에 오게 표식 판 밖, 지도 칸에 직접 붙인다
    place();
    x0.focus({ preventScroll: true });
  }
  function closePop() { clearMarks('pop'); S.pop = null; }
  document.addEventListener('pointerdown', (e) => { if (S.pop && !S.pop.contains(e.target) && !(e.target.closest && e.target.closest('.lym-hot'))) closePop(); });

  async function drawRain() {
    gRain.replaceChildren(); clearMarks('rain'); demoTag.hidden = true;
    if (!on.rain || !rmap.st) return;
    const st = rmap.st, list = rmap.listAt().features;
    const pts = list.map((f) => { const ll = unproject(f.lp[0], f.lp[1]); return { code: f.code, lat: ll.lat, lng: ll.lng, f }; });
    const key = st.level >= 2 ? 'g' + st.g.code : (st.s ? 's' + st.s.code : 'all'); // 동 화면도 시·군·구 화면과 같은 동 목록
    const seq = ++rainSeq;
    S.rainErr = '';
    if (S.demo) S.rain = demoRain(pts);
    else {
      S.rainBusy = true; renderInfo();
      try { S.rain = await fetchRain(key, pts); }
      catch (e) { S.rain = null; S.rainErr = '강수량 정보를 불러오지 못했습니다.'; }
      S.rainBusy = false;
    }
    if (seq !== rainSeq || !on.rain) return;
    if (!S.rain) return;
    S.rain.list = [];
    for (const p of pts) {
      const v = S.rain.by.get(p.code); if (!v) continue;
      const c = classify(v.mm1, v.mm3);
      if (!c) continue;
      S.rain.list.push({ name: p.f.name, ...v, ...c });
      const lvl = c.danger ? 'danger' : (c.warn ? 'warn' : c.lv);
      if (c.danger || c.warn) gRain.appendChild(svg('path', { class: c.danger ? 'danger' : 'warn', d: p.f.d }));
      const b = el('span', `lym-rain r-${lvl}`);
      b.setAttribute('aria-hidden', 'true');
      if (c.danger) b.appendChild(el('b', '', '⚠ 위험'));
      else if (c.warn) b.appendChild(el('b', '', '주의'));
      const mm = (x) => `${x >= 10 ? Math.round(x) : x.toFixed(1)}mm`;
      // 1시간 값은 위험이 아닌데 3시간 누적 때문에 위험이면 3시간 값을 같이 적는다
      b.append(c.danger3 && v.mm1 < 30 ? `${mm(v.mm1)} · 3시간 ${mm(v.mm3)}` : mm(v.mm1));
      addMark('rain', b, p.f.lp[0], p.f.lp[1], 0, 17);
      marks[marks.length - 1].pri = (c.danger ? 2000 : (c.warn ? 1000 : 0)) + v.mm1; // 겹치면 위험·주의·많은 비를 남긴다
    }
    S.rain.list.sort((a, b) => b.danger - a.danger || b.warn - a.warn || b.mm1 - a.mm1);
    demoTag.hidden = !S.demo;
  }

  // ── 출발지 고르기: 켜져 있는 동안 지도를 한 번 누르면 그 자리가 출발지가 된다 (끌기·확대는 그대로 된다) ──
  function setPicking(v) {
    S.picking = v; S.pickMsg = '';
    rmap.stage.classList.toggle('ly-picking', v);
    renderInfo(); place();
    const b = info.querySelector('.ly-pick'); if (b) b.focus({ preventScroll: true });
  }
  rmap.stage.addEventListener('click', (e) => {
    if (!S.picking || info.contains(e.target)) return;
    e.stopPropagation(); e.preventDefault(); // 지도 원래 동작(점 열기·동 확대)은 막는다
    if (rmap.dragged) { rmap.dragged = false; return; } // 끌어서 옮긴 것은 고르기가 아니다
    const [x, y] = rmap.fromClient(e.clientX, e.clientY);
    const g = rmap.st && rmap.st.g;
    if (!g || !inFeature(g, x, y)) { S.pickMsg = '성동구 안을 눌러 주세요.'; renderInfo(); return; }
    const d = (rmap.st.dong && rmap.st.dong.features || []).find((f) => inFeature(f, x, y));
    const ll = unproject(x, y);
    S.start = { lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6), name: `고른 곳${d ? ` (${d.name})` : ''}` };
    try { localStorage.setItem(START_KEY, JSON.stringify(S.start)); } catch (err) { /* 저장 못 해도 이번에는 쓴다 */ }
    S.picking = false; rmap.stage.classList.remove('ly-picking');
    update('route');
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.picking) { e.preventDefault(); setPicking(false); } });
  function resetStart() {
    S.start = null;
    try { localStorage.removeItem(START_KEY); } catch (err) { /* 무시 */ }
    update('route');
  }

  // ── 설명 칸 ──
  function renderInfo() {
    const any = Object.values(on).some(Boolean);
    info.hidden = !any;
    info.replaceChildren();
    if (!any) return;
    // 지도 위에 겹쳐 띄울 때는 통째로 접을 수 있다 (지도 아래쪽을 가리지 않게)
    const mini = el('button', 'ly-min', S.min ? '설명 보기' : '설명 접기'); mini.type = 'button';
    mini.setAttribute('aria-expanded', String(!S.min));
    mini.addEventListener('click', () => { S.min = !S.min; renderInfo(); place(); info.querySelector('.ly-min').focus(); });
    info.classList.toggle('min', !!S.min);
    info.appendChild(mini);
    // 칸마다 요약은 늘 보이고, 목록·설명(s.more)은 '자세히'로 펼친다. 넓은 화면에서는 지도가 작아지지 않게 처음엔 접어 둔다
    const sec = (cls, title, sub, id) => {
      const s = el('section', 'lys ' + cls);
      const h = el('div', 'lys-h'); h.appendChild(el('b', '', title)); if (sub) h.appendChild(el('span', '', sub));
      s.appendChild(h); info.appendChild(s);
      if (id) {
        if (S.open[id] === undefined) S.open[id] = !wide.matches && !o.collapsed; // collapsed: 처음엔 요약만 (QR 첫 화면)
        const more = el('div', 'lys-more'); more.id = `lys-more-${id}-${uid}`; more.hidden = !S.open[id];
        const t = el('button', 'lys-t', S.open[id] ? '접기' : '자세히'); t.type = 'button';
        t.setAttribute('aria-expanded', String(S.open[id])); t.setAttribute('aria-controls', more.id);
        t.addEventListener('click', () => {
          S.open[id] = !S.open[id]; more.hidden = !S.open[id];
          t.textContent = S.open[id] ? '접기' : '자세히'; t.setAttribute('aria-expanded', String(S.open[id]));
        });
        h.appendChild(t);
        s.more = more;
        queueMicrotask(() => { if (more.firstChild) s.appendChild(more); else t.remove(); }); // 요약을 다 넣은 뒤 맨 아래에 붙인다 (펼칠 것이 없으면 단추도 뺀다)
      } else s.more = s;
      return s;
    };
    const sdNeed = [...SD_ONLY].some((id) => on[id]) && !inSd();
    if (sdNeed) {
      const s = sec('ly-away', '성동구 자료만 있습니다');
      const p = el('p', 'lyn', '청소차 동선·추천 경로·자주 막힌 곳은 성동구에서만 보입니다. ');
      const b = el('button', 'kbtn', '성동구로 가기'); b.type = 'button'; b.addEventListener('click', () => rmap.go(SD_CODES));
      p.appendChild(b); s.appendChild(p);
    } else if (S.moved) {
      info.appendChild(el('p', 'lyn moved', S.moved));
    }
    if (on.route && inSd()) routeInfo(sec('ly-route', '추천 경로', `출발: ${startPt().name}`, 'route'));
    if (on.sweep && inSd()) sweepInfo(sec('ly-sweep', '청소차 동선', '예시 동선 (실제 운행 기록 아님)', 'sweep'));
    if (on.hot && inSd()) hotInfo(sec('ly-hot', '자주 막힌 곳', '위치가 확인된 신고 기준', 'hot'));
    if (on.rain) rainInfo(sec('ly-rain', '강수량', S.demo ? '예시 값 (실제 강수 아님)' : '지난 1시간', 'rain'));
  }
  function routeInfo(s) {
    // 출발지 단추: 늘 요약 줄에 보인다 (fixedStart 면 없음)
    if (!o.fixedStart) pickRow(s);
    routeBody(s);
  }
  function pickRow(s) {
    const pr = el('p', 'lypick');
    const pb = el('button', 'kbtn ly-pick' + (S.picking ? ' on' : ''), S.picking ? '고르기 취소' : '지도에서 출발지 고르기'); pb.type = 'button';
    pb.setAttribute('aria-pressed', String(S.picking));
    pb.addEventListener('click', () => setPicking(!S.picking));
    pr.appendChild(pb);
    if (S.start && !S.picking) {
      const rb = el('button', 'kbtn', '성동구청으로 되돌리기'); rb.type = 'button';
      rb.addEventListener('click', resetStart); pr.appendChild(rb);
    }
    s.appendChild(pr);
    if (S.picking) s.appendChild(el('p', 'lyn pickhint', S.pickMsg || '지도에서 출발할 곳을 누르세요. 끌어서 옮기거나 확대해도 됩니다. (Esc: 취소)'));
  }
  function routeBody(s) {
    const R = S.route;
    if (S.routeBusy) { s.appendChild(el('p', 'lyn', '경로를 계산하는 중…')); return; }
    if (S.routeErr) { s.appendChild(el('p', 'lyn err', S.routeErr)); return; }
    if (!R || R.empty || !R.order.length) {
      s.appendChild(el('p', 'lyn', '지금 보이는 점 중 상·중 등급이 없습니다. 위 등급 단추에서 상·중을 켜 주세요.'));
      return;
    }
    const nh = R.order.filter((x) => !x.stop.rank).length, nm = R.order.length - nh;
    const sum = el('p', 'lysum');
    sum.append([nh ? `상 ${nh}곳` : '', nm ? `중 ${nm}곳` : ''].filter(Boolean).join(' → ') + ' · 총 '); sum.appendChild(el('b', '', `${R.km.toFixed(1)}km`));
    sum.append(' · 약 '); sum.appendChild(el('b', '', minText(R.km / SPEED_KMH * 60)));
    s.appendChild(sum);
    const ol = el('ol', 'lylist');
    const head = el('li', 'lyl-h'); head.setAttribute('aria-hidden', 'true');
    for (const t of ['순서', '위치', '등급', '누적', '시간']) head.appendChild(el('span', '', t));
    ol.appendChild(head);
    R.order.forEach((x, i) => {
      const it = x.stop.items[0], rec = it.rec, li = el('li');
      const b = el('button', 'lyl-r'); b.type = 'button';
      b.appendChild(el('span', 'n', String(i + 1)));
      const w = el('span', 'w'); w.appendChild(el('b', '', rec.addr || rec.dong || '위치'));
      // 같은 교차로에 붙은 다른 신고(같은 신고의 사진 여러 장은 한 건으로 센다)
      const others = new Set(x.stop.items.map((y) => y.rec.rn || y.rec.id)).size - 1;
      const more = others > 0 ? ` · 신고 ${others}건 더` : '';
      w.appendChild(el('small', '', (rec.dong || '') + more)); b.appendChild(w);
      b.appendChild(chip(x.stop.rank ? 'mid' : 'high'));
      b.appendChild(el('span', 'k', `${x.km.toFixed(1)}km`));
      b.appendChild(el('span', 'm', minText(x.min)));
      b.setAttribute('aria-label', `${i + 1}번째, ${rec.addr || rec.dong}, 등급 ${x.stop.rank ? '중' : '상'}, 누적 ${x.km.toFixed(1)}킬로미터, 약 ${minText(x.min)}`);
      b.addEventListener('click', () => o.onStop(rec));
      li.appendChild(b); ol.appendChild(li);
    });
    s.more.appendChild(ol);
    const notes = [`상 지점을 먼저 모두 들르고 중 지점을 돕니다(가까운 곳부터 + 2-opt 로 다듬음). 거리는 OpenStreetMap 도로를 따라 잰 값, 시간은 시속 ${SPEED_KMH}km 가정입니다.`,
      '일방통행·회전 제한은 고려하지 않았고, 마지막 지점에서 끝납니다(복귀 제외). 출발지는 고른 곳에서 가장 가까운 차도 교차로로 잡습니다. 기본 출발지(성동구청)는 실제 차고지가 아니라 예시입니다.'];
    if (R.skipped.length) notes.push(`차도에서 300m 넘게 떨어진 ${R.skipped.length}곳은 넣지 않았습니다.`);
    s.more.appendChild(el('p', 'lyn', notes.join(' ')));
  }
  function sweepInfo(s) {
    if (!S.sweep) { s.appendChild(el('p', 'lyn', S.sweepErr ? '동선 자료를 불러오지 못했습니다.' : '불러오는 중…')); return; }
    const ul = el('ul', 'lyleg');
    S.sweep.courses.forEach((c, i) => {
      const li = el('li', `sw-${i}`); li.appendChild(el('i'));
      li.appendChild(el('b', '', `${c.id} ${c.name}`));
      li.append(` ${c.km}km · 약 ${minText(c.km / SPEED_KMH * 60)}`);
      ul.appendChild(li);
    });
    s.appendChild(ul);
    s.more.appendChild(el('p', 'lyn', S.sweep.how + ` 시간은 시속 ${SPEED_KMH}km 가정, 일방통행 무시.`));
  }
  function hotInfo(s) {
    const H = S.hot || [];
    if (!H.length) { s.appendChild(el('p', 'lyn', '같은 자리에서 막힘 신고가 2번 이상 들어온 곳이 없습니다.')); }
    else {
      const sum = el('p', 'lysum'); sum.append('막힘 신고가 2번 이상 들어온 곳 '); sum.appendChild(el('b', '', `${H.length}곳`));
      const withGap = H.filter((h) => h.avg != null);
      if (withGap.length) sum.append(` · 날짜가 다른 곳 ${withGap.length}곳 (평균 ${withGap.map((h) => Math.max(1, Math.round(h.avg))).join('·')}일마다)`);
      s.appendChild(sum);
      const ol = el('ol', 'lyhot');
      H.forEach((h, i) => {
        const li = el('li'); const b = el('button', 'lyh-r'); b.type = 'button';
        b.appendChild(el('span', 'ic', '⚠'));
        const w = el('span', 'w'); w.appendChild(el('b', '', h.addrs[0] + (h.addrs.length > 1 ? ` 외 ${h.addrs.length - 1}` : '')));
        w.appendChild(el('small', '', `${h.dong} · ${shortDate(h.first)}${h.last !== h.first ? '~' + shortDate(h.last) : ''}`));
        b.appendChild(w);
        b.appendChild(el('span', 'c', `${h.n}회`));
        b.appendChild(el('span', 'v', h.avg != null ? `평균 ${h.avg < 1.5 ? 1 : Math.round(h.avg)}일마다` : '같은 날'));
        b.addEventListener('click', () => openPop(i, h.el));
        li.appendChild(b); ol.appendChild(li);
      });
      s.more.appendChild(ol);
    }
    const recs = o.getRecs().filter((r) => r.src === 'sd' && r.located);
    const ds = recs.map((r) => r.rdate || r.d).filter(Boolean).sort();
    const span = ds.length ? `${dateText(ds[0])}~${dateText(ds[ds.length - 1])}` : '';
    s.more.appendChild(el('p', 'lyn', `주소·접수일이 공개된 최근 신고 ${num(new Set(recs.map((r) => r.rn)).size)}건(${span})만으로 셉니다. 기간이 짧아 횟수·간격은 참고용입니다. `
      + `배수불량·악취 신고이거나 사진이 상·중·덮개로 판정된 신고를 막힘으로 보고, 같은 주소이거나 ${SAME_SPOT_M}m 안이면 같은 자리로 묶었습니다.`));
  }
  function rainInfo(s) {
    const top = el('div', 'lyrain-top');
    if (!o.demoRain) { // demoRain 이면 늘 예시라 바꾸는 단추가 없다
      const demo = el('button', 'mchip lydemo'); demo.type = 'button';
      demo.setAttribute('aria-pressed', String(S.demo)); demo.appendChild(el('i')); demo.append('예시 비 보기');
      demo.addEventListener('click', () => { S.demo = !S.demo; update('rain'); });
      top.appendChild(demo);
    }
    if (S.rain && !S.rainBusy) top.appendChild(el('span', 'lyt', `${S.rain.time ? S.rain.time.replace('T', ' ') : ''} 기준` + (S.demo ? ' · 예시' : '')));
    s.appendChild(top);
    if (S.rainBusy) s.appendChild(el('p', 'lyn', '강수량을 불러오는 중…'));
    else if (S.rainErr) {
      const p = el('p', 'lyn err', S.rainErr + ' ');
      const b = el('button', 'kbtn', '다시 시도'); b.type = 'button'; b.addEventListener('click', () => update('rain'));
      p.appendChild(b); s.appendChild(p);
    } else if (S.rain) {
      const L = S.rain.list || [];
      const bad = L.filter((x) => x.danger || x.warn);
      if (!L.length) s.appendChild(el('p', 'lysum', '지금 지도에 보이는 지역에는 비가 오지 않습니다.'));
      else {
        const p = el('p', 'lysum');
        p.append(`비 오는 지역 ${L.length}곳`);
        if (bad.length) { p.append(' · '); p.appendChild(el('b', 'rd', bad.map((x) => `${x.name} ${x.danger ? '위험' : '주의'}`).join(', '))); }
        s.appendChild(p);
      }
    }
    const ul = el('ul', 'lyleg rain');
    for (const lv of RAIN_LEVELS) {
      const li = el('li', `r-${lv.tag === '위험' ? 'danger' : (lv.tag === '주의' ? 'warn' : lv.id)}`); li.appendChild(el('i'));
      li.append(`${lv.name} ${lv.range}` + (lv.tag ? ` (${lv.tag})` : ''));
      ul.appendChild(li);
    }
    const li = el('li', 'r-danger'); li.appendChild(el('i')); li.append('3시간 60mm 이상도 위험 (호우주의보 기준)'); ul.appendChild(li);
    s.appendChild(ul);
    if (o.demoRain) { s.more.appendChild(el('p', 'lyn', '예시 비는 위험 표시가 어떻게 보이는지 보여 주려고 동마다 정해 둔 가짜 값이며 실제 강수가 아닙니다. 실제 강수량(Open-Meteo 기상 모델 값)은 전체 대시보드의 ‘강수량’에서 볼 수 있습니다. 지역 색(붉은색)은 그대로 상·중 사진을 뜻합니다.')); return; }
    s.more.appendChild(el('p', 'lyn', '숫자는 지난 1시간 강수량이며 지역 이름 자리 한 점의 값입니다. 자료: Open-Meteo 기상 모델 값(관측소 실측 아님) · 기준: 기상청 비의 강도 표현. 지역 색(붉은색)은 그대로 상·중 사진을 뜻합니다.'));
  }

  // ── 자리 잡기 (지도가 움직일 때마다) ──
  function place() {
    if (!rmap.vb || !rmap.size[0]) return;
    const [W, H] = rmap.size;
    const showSd = inSd();
    for (const m of marks) {
      if (m.layer === 'pop' || m.layer === 'rain') continue;
      if (!showSd) { m.el.hidden = true; continue; }
      const [px, py] = rmap.toPx(m.x, m.y);
      const out = px < -20 || py < -20 || px > W + 20 || py > H + 20;
      m.el.hidden = out;
      if (!out) m.el.style.transform = `translate(${(px + m.dx).toFixed(1)}px, ${(py + m.dy).toFixed(1)}px)`;
    }
    // 강수량 표: 서로 겹치면 중요한 것(위험 → 주의 → 많은 비)만 남긴다. 숨긴 곳도 설명 칸 요약에는 나온다
    const placed = [];
    for (const m of marks.filter((x) => x.layer === 'rain').sort((a, b) => b.pri - a.pri)) {
      const [px, py] = rmap.toPx(m.x, m.y);
      if (px < -20 || py < -20 || px > W + 20 || py > H + 20) { m.el.hidden = true; continue; }
      if (!m.w) { m.el.hidden = false; m.w = m.el.offsetWidth; m.h = m.el.offsetHeight; }
      const bx = [px - m.w / 2 - 2, py + m.dy - 1, px + m.w / 2 + 2, py + m.dy + m.h + 1];
      const hit = placed.some((q) => bx[0] < q[2] && bx[2] > q[0] && bx[1] < q[3] && bx[3] > q[1]);
      m.el.hidden = hit;
      if (hit) continue;
      placed.push(bx);
      m.el.style.transform = `translate(${(px + m.dx).toFixed(1)}px, ${(py + m.dy).toFixed(1)}px)`;
    }
    const pop = marks.find((m) => m.layer === 'pop');
    if (pop) {
      const [px, py] = rmap.toPx(pop.x, pop.y);
      const w = pop.el.offsetWidth, h = pop.el.offsetHeight, g = 18;
      // 표식 오른쪽 → 왼쪽 → 아래·위 순서로 자리가 있는 곳에 놓는다
      let left, top;
      if (px + g + w <= W - 6 || px - g - w >= 6) {
        left = px + g + w <= W - 6 ? px + g : px - g - w;
        top = Math.max(6, Math.min(H - h - 6, py - h / 2));
      } else {
        left = Math.max(6, Math.min(W - w - 6, px - w / 2));
        top = py + g + h <= H - 6 ? py + g : Math.max(6, py - g - h);
      }
      pop.el.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
      pop.el.classList.toggle('off', px < 0 || py < 0 || px > W || py > H);
    }
  }

  return {
    place,
    /** 바깥 단추로 켜고 끄기 (QR 첫 화면: 지도가 뜬 뒤 추천 경로를 켠다) */
    set(id, v) { if (btns[id] && on[id] !== !!v) return toggle(id); return Promise.resolve(); },
    isOn: (id) => !!on[id],
    /** 지도를 옮긴 뒤: 강수량은 새 지역으로 다시 묻고, 성동구 밖이면 성동구 전용 그림을 숨긴다 */
    onNavigate() {
      if (S.moved && !inSd()) S.moved = '';
      if (!inSd() && [...SD_ONLY].some((id) => on[id])) S.min = false; // '성동구 자료만 있습니다' 안내가 접힌 채 숨지 않게
      updateAll();
      setTimeout(() => { S.moved = ''; const m = info.querySelector('.moved'); if (m) m.remove(); }, 6000);
    },
    /** 등급 거름·자료가 바뀌었을 때 */
    refresh() { if (on.route) update('route'); if (on.hot) update('hot'); },
  };
}
