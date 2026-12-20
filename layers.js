// 지도 겹쳐 보기: 추천 경로 · 청소차 평소 동선(예시) · 신고 집중 지역 · 강수량
// 지도(map.js RegionMap)의 rm-extra(SVG 선)와 rm-marks(HTML 표식)에 그린다. 선은 투영 좌표라 끌기·확대를 그대로 따라가고,
// 표식은 지도가 움직일 때마다(onOverlays → place) 화면 자리를 다시 잡는다.
// 켜고 끄기는 바깥(청소 지도의 모드·레이어 단추)에서 set(id, on) 으로 한다. 경로 목록은 바깥이 onRoute 로 받아 그린다.
// 청소차 동선·추천 경로·신고 집중 지역은 자료가 있는 성동구에서만 보인다. 다른 곳에서 켜면 성동구로 옮겨 간다.
import { el, rainSafety } from './ui.js';
import { RAIN_POLICY_NOTE } from './rain-policy.js';
import { project, unproject, inFeature } from './map.js';
import { ROUTE_SGG, SPEED_KMH, DEPOT, loadSweep, planRoute } from './routes.js';
import { RAIN_LEVELS, classify, fetchRain, demoRain } from './rain.js';
import { HOT_LABEL, MULTI_LABEL } from './hotspots.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const r3 = (v) => Math.round(v * 1000) / 1000;
const pathD = (pts) => pts.map((p, i) => (i ? 'L' : 'M') + r3(p[0]) + ' ' + r3(p[1])).join('');
const dateText = (d) => (d && d.length === 8 ? `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}` : '');
export const minText = (m) => { const t = Math.round(m); return t < 60 ? `${t}분` : `${Math.floor(t / 60)}시간 ${t % 60}분`; }; // 반올림을 먼저 해 '1시간 60분'이 안 나오게
const SD_CODES = ['11', ROUTE_SGG];
const IDS = ['sweep', 'route', 'hot', 'rain'];
const SD_ONLY = new Set(['sweep', 'route', 'hot']);
const START_KEY = 'dalbit.routeStart';

/**
 * initLayers({ rmap, getRecs, getStops, onStop, onRoute, onPick, demoRain, info, hotSpots })
 *  getStops(): 추천 경로에 넣을 지점 [{ lat, lng, rank(0 상 · 1 중), rec }] · onStop(rec): 순번 표식을 눌렀을 때
 *  onRoute(state): 경로 계산 상태가 바뀔 때 { busy, err, route, start }
 *  onPick(): 출발지 고르기가 끝났을 때 · demoRain: 처음부터 예시 비 · info: false 면 범례 칸 없음(홈 미리 보기)
 *  hotSpots(): 신고 집중 지역 목록 (data.js 의 sd.hot)
 *  declutter: true 면 경로 순번이 화면에서 겹칠 때 묶는다 ('sel' 이면 고른 순번과 출발 표식의 겹침만) (가까운 곳은 ‘6–9’·‘4곳’ 묶음 단추 → 누르면 방문 목록).
 *             고른 순번과 그 직전·직후 순번은 묶지 않고 항상 보인다. 출발 표식도 순번과 겹치면 비켜 놓는다.
 */
export function initLayers(o) {
  const { rmap } = o;
  const on = { sweep: false, route: false, hot: false, rain: false };
  const S = { sweep: null, route: null, routeErr: '', routeBusy: false, hot: [], rain: null, rainErr: '', rainBusy: false, demo: !!o.demoRain, pop: null, min: !!o.startMin };
  let routeSeq = 0, rainSeq = 0;
  // 추천 경로 출발지: 지도에서 고른 곳(이 기기에 저장). 없으면 성동구청(예시)
  S.start = null; S.picking = false; S.pickMsg = '';
  try { const v = JSON.parse(localStorage.getItem(START_KEY) || 'null'); if (v && isFinite(v.lat) && isFinite(v.lng)) S.start = v; } catch { /* 저장된 값이 없거나 깨짐 */ }
  const startPt = () => S.start || DEPOT;

  // ── 범례 칸 (지도 위에 겹쳐 띄움, 접기) ──
  const info = el('div', 'lyinfo'); info.hidden = true; info.setAttribute('aria-live', 'polite');
  if (o.info !== false) rmap.stage.appendChild(info);
  for (const t of ['wheel', 'pointerdown', 'gesturestart', 'gesturechange', 'gestureend']) info.addEventListener(t, (e) => e.stopPropagation());
  const banner = el('div', 'ly-banner'); banner.hidden = true; rmap.stage.appendChild(banner);

  // ── 지도 위 그림 묶음 ──
  const gSweep = svg('g', { class: 'ly-sweep' }), gRoute = svg('g', { class: 'ly-route' }), gRain = svg('g', { class: 'ly-rain' });
  rmap.gExtra.append(gRain, gSweep, gRoute);
  const marks = []; // { el, x, y, dx, dy, layer }
  const addMark = (layer, node, x, y, dx = 0, dy = 0) => { rmap.marks.appendChild(node); marks.push({ el: node, x, y, dx, dy, layer }); return node; };
  const clearMarks = (layer) => {
    for (let i = marks.length - 1; i >= 0; i--) if (marks[i].layer === layer) { marks[i].el.remove(); marks.splice(i, 1); }
  };
  const demoTag = el('div', 'ly-demotag', '예시 비'); demoTag.hidden = true;
  rmap.marks.appendChild(demoTag);

  // 성동구 전용 그림(동선·경로·집중 지역): 성동구 화면과, 성동구가 통째로 들어오는 서울특별시·대한민국 화면에서 보인다
  const inSd = () => {
    const st = rmap.st; if (!st) return false;
    if (st.level >= 2) return !!(st.g && st.g.code === ROUTE_SGG);
    return st.level === 0 || !!(st.s && st.s.code === SD_CODES[0]);
  };

  async function set(id, v) {
    v = !!v;
    if (on[id] === v) return;
    on[id] = v;
    if (v && SD_ONLY.has(id) && !inSd()) { await rmap.go(SD_CODES); return; } // onNavigate 에서 다시 그린다
    if (id === 'hot' && !v) closePop();
    if (id === 'route' && !v && S.picking) setPicking(false);
    await update(id);
  }

  // ── 그리기 ──
  async function update(id) {
    if (id === 'sweep') await drawSweep();
    else if (id === 'route') await drawRoute();
    else if (id === 'hot') drawHot();
    else if (id === 'rain') await drawRain();
    renderInfo(); place(); rmap.queueLabels();
  }
  function updateAll() { for (const id of IDS) update(id); }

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
  const emitRoute = () => { if (o.onRoute) o.onRoute({ busy: S.routeBusy, err: S.routeErr, route: S.route, start: startPt(), own: !!S.start }); };

  async function drawRoute() {
    gRoute.replaceChildren(); clearMarks('route'); clearGroups();
    if (!on.route) { if (on.sweep && inSd() && S.sweep) { clearMarks('sweep'); depotMark('sweep'); } return; }
    if (!inSd()) return;
    clearMarks('sweep');
    const seq = ++routeSeq;
    const stops = o.getStops();
    S.routeErr = '';
    if (!stops.length) { S.route = { empty: true, order: [], km: 0 }; S.routeBusy = false; routeSeq++; emitRoute(); return; } // 계산 중이던 경로는 버리고 ‘계산 중’도 끈다
    S.routeBusy = true; emitRoute();
    let R = null;
    try { R = await planRoute(stops, startPt(), { merge: false }); } // 장소마다 한 번씩 센다 (장소 수 = 방문 수)
    catch (e) { S.routeErr = '경로를 계산하지 못했습니다. ' + String((e && e.message) || e); }
    if (seq !== routeSeq) return;
    S.route = R; S.routeBusy = false;
    if (!R || !on.route || !inSd()) { emitRoute(); return; }
    gRoute.replaceChildren();
    if (R.pts.length > 1) {
      gRoute.appendChild(svg('path', { class: 'case', d: pathD(R.pts) }));
      gRoute.appendChild(svg('path', { class: 'ln', d: pathD(R.pts) }));
      gRoute.appendChild(svg('path', { class: 'flow', d: pathD(R.pts) }));
    }
    depotMark('route', startPt());
    R.order.forEach((o2, i) => {
      const s = o2.stop, it = s.items[0];
      const [x, y] = project(it.lng, it.lat);
      const b = el('button', `lym-stop c-${s.rank ? 'mid' : 'high'}` + (i === R.order.length - 1 ? ' last' : ''), String(i + 1)); b.type = 'button';
      b.setAttribute('aria-label', `${i + 1}번째 방문: ${(it.rec.addr || it.rec.dong || '').replace(/^성동구\s+/, '')}, ${s.rank ? '중' : '상'}`);
      b.dataset.id = it.rec.id;
      b.addEventListener('click', (e) => { e.stopPropagation(); o.onStop(it.rec); });
      addMark('route', b, x, y);
      Object.assign(marks[marks.length - 1], { seq: i, rec: it.rec, rank: s.rank });
    });
    emitRoute(); // 순번 표시를 다 붙인 뒤에 알린다 (받는 쪽이 markStop 으로 고른 곳을 강조할 수 있게)
  }

  function drawHot() {
    clearMarks('hot'); closePop();
    if (!on.hot || !inSd()) return;
    S.hot = o.hotSpots ? o.hotSpots() : [];
    S.hot.forEach((h, i) => {
      const [x, y] = project(h.lng, h.lat);
      const b = el('button', 'lym-hot'); b.type = 'button';
      b.innerHTML = '<svg viewBox="0 0 24 22" aria-hidden="true"><path d="M12 1.5 23 20.5H1z"/><path class="ex" d="M12 8v6.2M12 16.8v.4"/></svg>';
      b.setAttribute('aria-label', `${h.multiDay ? MULTI_LABEL : HOT_LABEL}: ${(h.addrs[0] || h.dong || '').replace(/^성동구\s+/, '')}, 막힘 관련 신고 ${h.n}건, 신고일 ${h.days || 1}일`);
      b.classList.toggle('multi', !!h.multiDay);
      b.addEventListener('click', (e) => { e.stopPropagation(); openPop(i, b); });
      h.el = b;
      addMark('hot', b, x, y, -10, -12);
    });
  }
  function openPop(i, opener) {
    closePop();
    const h = S.hot && S.hot[i]; if (!h) return;
    const [x, y] = project(h.lng, h.lat);
    const title = h.multiDay ? MULTI_LABEL : HOT_LABEL;
    const box = el('div', 'lym-pop'); box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', title);
    const head = el('div', 'lp-h'); head.appendChild(el('b', '', title));
    const x0 = el('button', 'kbtn lp-x', '닫기'); x0.type = 'button'; x0.addEventListener('click', () => { closePop(); opener && opener.focus(); });
    head.appendChild(x0); box.appendChild(head);
    box.appendChild(el('p', 'lp-a', h.addrs.map((a) => a.replace(/^성동구\s+/, '')).join(' · ') + (h.dong ? ` (${h.dong})` : '')));
    const dl = el('dl');
    const row2 = (k, v) => { dl.appendChild(el('dt', '', k)); dl.appendChild(el('dd', '', v)); };
    row2(HOT_LABEL, `막힘 관련 신고 ${h.n}건`);
    row2('신고일', h.first === h.last ? `${dateText(h.first)} 하루 (같은 날 신고)` : `${h.days}일 · ${dateText(h.first)} ~ ${dateText(h.last)}`);
    box.appendChild(dl);
    box.appendChild(el('p', 'lp-n', '서로 50m 안에 이어진 과거 막힘 신고를 한 묶음으로 센 수입니다.'));
    for (const t of ['wheel', 'pointerdown']) box.addEventListener(t, (e) => e.stopPropagation());
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closePop(); opener && opener.focus(); } });
    S.pop = addMark('pop', box, x, y, 0, 0);
    rmap.stage.appendChild(box); // 범례 칸보다 위에 오게 지도 칸에 직접 붙인다
    place();
    x0.focus({ preventScroll: true });
  }
  function closePop() { clearMarks('pop'); S.pop = null; }
  // capture: 목록 시트 등이 pointerdown 을 멈춰도(stopPropagation) 바깥 누르기로 닫히게
  document.addEventListener('pointerdown', (e) => { if (S.pop && !S.pop.contains(e.target) && !(e.target.closest && e.target.closest('.lym-hot, .lym-grp'))) closePop(); }, { capture: true });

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
      try { S.rain = await fetchRain(key, pts); } // 바깥 요청은 이것 하나: Open-Meteo 에 좌표만
      catch { S.rain = null; S.rainErr = '강수량을 불러오지 못했습니다.'; }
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
      if (c.danger) b.appendChild(el('b', '', '위험'));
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
    paintBanner();
  }
  function paintBanner() {
    banner.hidden = !S.picking;
    banner.replaceChildren(el('span', '', S.pickMsg || '출발할 곳을 누르세요'));
    const x = el('button', 'kbtn', '취소'); x.type = 'button'; x.addEventListener('click', () => setPicking(false));
    banner.appendChild(x);
  }
  for (const t of ['pointerdown', 'click']) banner.addEventListener(t, (e) => e.stopPropagation());
  rmap.stage.addEventListener('click', (e) => {
    if (!S.picking || info.contains(e.target) || banner.contains(e.target) || (e.target.closest && e.target.closest('.lf-pip'))) return;
    e.stopPropagation(); e.preventDefault(); // 지도 원래 동작(점 열기·동 확대)은 막는다
    if (rmap.dragged) { rmap.dragged = false; return; } // 끌어서 옮긴 것은 고르기가 아니다
    const [x, y] = rmap.fromClient(e.clientX, e.clientY);
    const g = rmap.st && rmap.st.g;
    if (!g || !inFeature(g, x, y)) { S.pickMsg = '성동구 안을 눌러 주세요'; paintBanner(); return; }
    const d = (rmap.st.dong && rmap.st.dong.features || []).find((f) => inFeature(f, x, y));
    const ll = unproject(x, y);
    S.start = { lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6), name: `고른 곳${d ? ` (${d.name})` : ''}` };
    try { localStorage.setItem(START_KEY, JSON.stringify(S.start)); } catch { /* 저장 못 해도 이번에는 쓴다 */ }
    setPicking(false);
    update('route');
    if (o.onPick) o.onPick();
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.picking) { e.preventDefault(); setPicking(false); } });
  function resetStart() {
    S.start = null;
    try { localStorage.removeItem(START_KEY); } catch { /* 무시 */ }
    update('route');
  }

  // ── 범례 칸: 평소 동선 · 신고 집중 지역 · 강수량 ──
  function renderInfo() {
    const ids = ['sweep', 'hot', 'rain'].filter((id) => on[id]);
    info.hidden = !ids.length;
    info.replaceChildren();
    if (!ids.length) return;
    const mini = el('button', 'ly-min'); mini.type = 'button';
    mini.append(S.min ? '범례' : '접기');
    mini.setAttribute('aria-expanded', String(!S.min));
    mini.addEventListener('click', () => { S.min = !S.min; renderInfo(); info.querySelector('.ly-min').focus(); });
    info.classList.toggle('min', S.min);
    info.appendChild(mini);
    const sec = (cls, title, sub) => {
      const s = el('section', 'lys ' + cls);
      const h = el('div', 'lys-h'); h.appendChild(el('b', '', title)); if (sub) h.appendChild(el('span', '', sub));
      s.appendChild(h); info.appendChild(s);
      return s;
    };
    if ([...SD_ONLY].some((id) => on[id]) && !inSd()) {
      const s = sec('ly-away', '성동구만 있습니다');
      const b = el('button', 'kbtn', '성동구로 가기'); b.type = 'button'; b.addEventListener('click', () => rmap.go(SD_CODES));
      s.appendChild(b);
    }
    if (on.sweep && inSd()) sweepInfo(sec('ly-sweep', '청소차 평소 동선', '예시'));
    if (on.hot && inSd()) {
      const s = sec('ly-hot', HOT_LABEL, `${S.hot.length}곳 · ${MULTI_LABEL} ${S.hot.filter((h) => h.multiDay).length}곳`);
      s.appendChild(el('p', 'lyn', '50m 안 막힘 신고 2건 이상 (과거 신고)'));
    }
    if (on.rain) rainInfo(sec('ly-rain', '강수량', S.demo ? '예시' : '지난 1시간'));
  }
  function sweepInfo(s) {
    if (!S.sweep) { s.appendChild(el('p', 'lyn', S.sweepErr ? '동선 자료를 불러오지 못했습니다.' : '불러오는 중…')); return; }
    const ul = el('ul', 'lyleg');
    S.sweep.courses.forEach((c, i) => {
      const li = el('li', `sw-${i}`); li.appendChild(el('i'));
      li.appendChild(el('b', '', c.id));
      li.append(` ${c.km}km · 약 ${minText(c.km / SPEED_KMH * 60)}`);
      ul.appendChild(li);
    });
    s.appendChild(ul);
  }
  function rainInfo(s) {
    if (S.rain && !S.rainBusy && S.rain.time) s.querySelector('.lys-h').appendChild(el('span', 'lyt', `${S.rain.time.slice(5).replace('T', ' ')} 기준`));
    if (S.rainBusy) s.appendChild(el('p', 'lyn', '불러오는 중…'));
    else if (S.rainErr) {
      const p = el('p', 'lyn err', S.rainErr + ' ');
      const b = el('button', 'kbtn', '다시 시도'); b.type = 'button'; b.addEventListener('click', () => update('rain'));
      p.appendChild(b); s.appendChild(p);
    } else if (S.rain) {
      const L = S.rain.list || [];
      const bad = L.filter((x) => x.danger || x.warn);
      const p = el('p', 'lysum');
      if (S.rain.stale) p.append('갱신 지연'); // 저장본: ‘비 없음’을 단정하지 않는다
      else if (!S.rain.by || !S.rain.by.size) p.append('자료 없음');
      else if (!L.length) p.append('비 없음');
      else {
        p.append(`비 오는 곳 ${L.length}곳`);
        if (bad.length) { p.append(' · '); p.appendChild(el('b', 'rd', bad.map((x) => `${x.name} ${x.danger ? '위험' : '주의'}`).join(', '))); }
      }
      s.appendChild(p);
    }
    // 강수량 지도를 켜면 비 올 때 안전 수칙 (홈 미리 보기 지도에는 범례 칸이 없다)
    if (!S.rainBusy) s.appendChild(rainSafety(S.demo ? '예시 비 화면입니다 · 실제 예보 아님' : RAIN_POLICY_NOTE, { compact: true }));
    const ul = el('ul', 'lyleg rain');
    for (const lv of RAIN_LEVELS) {
      const li = el('li', `r-${lv.tag === '위험' ? 'danger' : (lv.tag === '주의' ? 'warn' : lv.id)}`); li.appendChild(el('i'));
      li.append(`${lv.name} ${lv.range}`);
      ul.appendChild(li);
    }
    s.appendChild(ul);
  }

  // ── 자리 잡기 (지도가 움직일 때마다) ──
  function place() {
    if (!rmap.vb || !rmap.size[0]) return;
    const [W, H] = rmap.size;
    const showSd = inSd();
    if (!showSd || !on.route) clearGroups();
    for (const m of marks) {
      if (m.layer === 'pop' || m.layer === 'rain') continue;
      if (!showSd) { m.el.hidden = true; continue; }
      const [px, py] = rmap.toPx(m.x, m.y);
      const out = px < -20 || py < -20 || px > W + 20 || py > H + 20;
      m.el.hidden = out;
      if (!out) m.el.style.transform = `translate(${(px + m.dx).toFixed(1)}px, ${(py + m.dy).toFixed(1)}px)`;
    }
    if (o.declutter && showSd) declutter(W, H);
    // 강수량 표: 서로 겹치면 중요한 것(위험 → 주의 → 많은 비)만 남긴다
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

  // ── 경로 순번 겹침 정리 (declutter) ──
  // 화면 좌표로: ① 고른 순번·직전·직후(우선)를 먼저 놓고 서로 겹치면 비켜 놓는다 ② 나머지는 순서대로 가까운 것끼리 묶는다
  // ③ 한 곳만 남은 묶음은 그대로(우선 표식과 겹치면 비켜 놓음), 두 곳 이상은 묶음 단추(연속 번호면 ‘6–9’, 아니면 ‘4곳’)
  const grpPool = [];
  const R0 = 14, R1 = 17, GAP = 3; // 순번 원 반지름 (보통 28px · 고른 것 34px)
  // 화면 격자 색인: 가까운 칸(3×3)만 본다. 지도가 움직이는 동안 매 프레임 부르므로 모든 쌍을 비교하지 않는다
  const CELL = 40; // 두 원이 겹칠 수 있는 최대 거리(17+17+3)보다 크다
  function gridIndex() {
    const m = new Map(), key = (i, j) => i * 65536 + j;
    return {
      add(o) { const k = key(Math.floor(o.px / CELL), Math.floor(o.py / CELL)); let l = m.get(k); if (!l) m.set(k, (l = [])); l.push(o); },
      near(x, y) {
        const i = Math.floor(x / CELL), j = Math.floor(y / CELL), out = [];
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const l = m.get(key(i + a, j + b)); if (l) for (const o of l) out.push(o); }
        return out;
      },
    };
  }
  function nudge(p, fixed) {
    for (let k = 0; k < 6; k++) {
      let moved = false;
      for (const f of fixed.near(p.px, p.py)) {
        const dx = p.px - f.px, dy = p.py - f.py, d = Math.hypot(dx, dy), need = p.r + f.r + GAP;
        if (d >= need) continue;
        const ux = d > 0.01 ? dx / d : 0.7071, uy = d > 0.01 ? dy / d : -0.7071;
        p.px = f.px + ux * need; p.py = f.py + uy * need; moved = true;
      }
      if (!moved) break;
    }
  }
  function declutter(W, H) {
    // declutter: 'sel' (홈 미리 보기) — 고른 순번 하나만 보이므로 출발 표식과의 겹침만 정리한다
    const ms = marks.filter((m) => m.layer === 'route' && m.seq != null && (o.declutter !== 'sel' || m.el.classList.contains('on')));
    const depot = marks.find((m) => m.layer === 'route' && m.seq == null);
    const on = ms.find((m) => m.el.classList.contains('on'));
    const vis = [];
    for (const m of ms) {
      const [px, py] = rmap.toPx(m.x, m.y);
      m.px = px; m.py = py; m.r = m === on ? R1 : R0;
      m.out = px < -20 || py < -20 || px > W + 20 || py > H + 20;
      if (!m.out) vis.push(m);
    }
    const isPri = (m) => !!on && (m === on || Math.abs(m.seq - on.seq) === 1);
    const pri = vis.filter(isPri).sort((a, b) => (b === on) - (a === on) || a.seq - b.seq);
    const fixed = gridIndex(), fixedAll = [];
    const fix = (o) => { fixed.add(o); fixedAll.push(o); };
    for (const m of pri) { nudge(m, fixed); fix(m); }
    const groups = [], gidx = gridIndex();
    for (const m of vis.filter((x) => !isPri(x)).sort((a, b) => a.seq - b.seq)) {
      // 먼저 만든 묶음부터 (순서가 같으면 예전과 같은 결과)
      let g = null;
      for (const q of gidx.near(m.px, m.py)) if (Math.hypot(q.px - m.px, q.py - m.py) < R0 * 2 + GAP && (!g || q.i < g.i)) g = q;
      if (g) g.m.push(m); else { const q = { px: m.px, py: m.py, r: R0, m: [m], i: groups.length }; groups.push(q); gidx.add(q); }
    }
    let gi = 0;
    for (const m of ms) m.el.hidden = m.out;
    for (const g of groups) {
      if (g.m.length === 1) {
        const m = g.m[0]; nudge(m, fixed); fix(m);
        continue;
      }
      for (const m of g.m) m.el.hidden = true;
      const seqs = g.m.map((m) => m.seq).sort((a, b) => a - b);
      const run = seqs[seqs.length - 1] - seqs[0] === seqs.length - 1;
      const label = run ? `${seqs[0] + 1}–${seqs[seqs.length - 1] + 1}` : `${seqs.length}곳`;
      g.r = 16; nudge(g, fixed); fix(g);
      let b = grpPool[gi];
      if (!b) {
        b = el('button', 'lym-grp'); b.type = 'button';
        b.addEventListener('click', (e) => { e.stopPropagation(); openGroup(b); });
        rmap.marks.appendChild(b); grpPool.push(b);
      }
      gi++;
      b.hidden = false; b.members = g.m.map((m) => ({ seq: m.seq, rec: m.rec, rank: m.rank }));
      b.textContent = label;
      b.classList.toggle('hi', g.m.some((m) => !m.rank));
      b.setAttribute('aria-label', `가까운 방문지 ${seqs.length}곳 (${seqs.map((q) => q + 1).join('·')}번째). 누르면 목록`);
      b.style.transform = `translate(${g.px.toFixed(1)}px, ${g.py.toFixed(1)}px)`;
    }
    for (; gi < grpPool.length; gi++) grpPool[gi].hidden = true;
    for (const m of ms) if (!m.out && !m.el.hidden) m.el.style.transform = `translate(${m.px.toFixed(1)}px, ${m.py.toFixed(1)}px)`;
    // 출발 표식: 순번과 겹치면 위로 비켜 놓는다
    if (depot && !depot.el.hidden) {
      const [px, py] = rmap.toPx(depot.x, depot.y);
      const dw = (depot.w = depot.w || depot.el.offsetWidth || 40) / 2 + 2, dh = 13;
      let y = py;
      for (let k = 0; k < 4; k++) {
        const hit = fixedAll.find((f) => Math.abs(f.px - px) < f.r + dw && Math.abs(f.py - y) < f.r + dh);
        if (!hit) break;
        y = hit.py - hit.r - dh - 1;
      }
      depot.el.style.transform = `translate(${px.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
  }
  function clearGroups() { for (const b of grpPool) b.hidden = true; }
  function openGroup(b) {
    closePop();
    const box = el('div', 'lym-pop lym-gpop'); box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', '가까운 방문지');
    const head = el('div', 'lp-h'); head.appendChild(el('b', '', `가까운 방문지 ${b.members.length}곳`));
    const x0 = el('button', 'kbtn lp-x', '닫기'); x0.type = 'button'; x0.addEventListener('click', () => { closePop(); b.focus(); });
    head.appendChild(x0); box.appendChild(head);
    const ul = el('ul', 'lp-list');
    for (const m of b.members.slice().sort((a, c) => a.seq - c.seq)) {
      const li = el('li');
      const it = el('button', 'lp-it'); it.type = 'button';
      it.appendChild(el('span', `lym-n c-${m.rank ? 'mid' : 'high'}`, String(m.seq + 1)));
      it.appendChild(el('span', 'lp-ad', (m.rec.addr || m.rec.dong || '').replace(/^성동구\s+/, '')));
      it.setAttribute('aria-label', `${m.seq + 1}번째 방문: ${(m.rec.addr || '').replace(/^성동구\s+/, '')}, ${m.rank ? '중' : '상'}. 자세히 보기`);
      it.addEventListener('click', (e) => { e.stopPropagation(); closePop(); o.onStop(m.rec); });
      li.appendChild(it); ul.appendChild(li);
    }
    box.appendChild(ul);
    for (const t of ['wheel', 'pointerdown']) box.addEventListener(t, (e) => e.stopPropagation());
    box.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); closePop(); b.focus(); } });
    const tr = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(b.style.transform || '');
    const [ux, uy] = tr ? rmap.fromClient(rmap.stage.getBoundingClientRect().left + +tr[1], rmap.stage.getBoundingClientRect().top + +tr[2]) : [0, 0];
    S.pop = addMark('pop', box, ux, uy, 0, 0);
    rmap.stage.appendChild(box);
    place();
    const f = box.querySelector('.lp-it'); (f || x0).focus({ preventScroll: true });
  }

  return {
    place, set,
    isOn: (id) => !!on[id],
    /** 강수량: 예시 비 ↔ 실제 강수 */
    setDemo(v) { S.demo = !!v; if (on.rain) update('rain'); },
    demo: () => S.demo,
    /** 출발지 */
    setPicking, picking: () => S.picking, resetStart, start: startPt, ownStart: () => !!S.start,
    routeState: () => ({ busy: S.routeBusy, err: S.routeErr, route: S.route, start: startPt(), own: !!S.start }),
    /** 순번 표식 강조 (고른 장소) */
    markStop(id) { for (const m of marks) if (m.layer === 'route') m.el.classList.toggle('on', m.el.dataset.id === id); if (o.declutter) place(); rmap.queueLabels(); },
    /** 지도를 옮긴 뒤: 강수량은 새 지역으로 다시 묻고, 성동구 밖이면 성동구 전용 그림을 숨긴다 */
    onNavigate() { updateAll(); },
    /** 경로에 넣을 지점이 바뀌었을 때 */
    refresh() { if (on.route) update('route'); if (on.hot) update('hot'); },
  };
}
