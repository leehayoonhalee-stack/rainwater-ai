// 판정 뒤 위치 확인: "촬영 위치를 확인해 주세요" (이 위치로 저장 · 위치 수정 · 위치 없이 저장)
// 저장했다는 표시는 IndexedDB 쓰기가 실제로 끝난 뒤에만 띄운다 (onDecide 가 돌려준 결과: ok · mem · fail)
//  - 사진: 사진에 담긴 위치(EXIF) → 없으면 사용자가 누를 때만 이 기기의 현재 위치 → 없으면 지도에서 고르기
//  - 영상: 출발(영상에 담긴 위치 또는 지도에서 고름) → 도착 → 성동구 도로망으로 길을 그리고 "이 경로로 간 것이 맞습니까?"
//          빗물받이는 영상 시간에 맞춰 같은 속도로 달렸다고 보고 길 위에 놓는다 (추정 위치)
// 위치는 이 기기(IndexedDB)에만 저장한다. 바깥 요청 없음 (지도·도로 자료는 같은 사이트 파일).
import { RegionMap, locate, project, unproject, loadIndex } from './map.js';
import { loadGraph, snap, dijkstra, pathPts, ROUTE_SGG } from './routes.js';
import { el, GRADES } from './ui.js';

export const SD_CODES = ['11', '11200'];
const SVGNS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const r6 = (v) => Math.round(v * 1e6) / 1e6;
const r3 = (v) => Math.round(v * 1000) / 1000;
const metres = (a, b) => {
  const k = Math.PI / 180, x = (b.lng - a.lng) * k * Math.cos((a.lat + b.lat) / 2 * k), y = (b.lat - a.lat) * k;
  return Math.hypot(x, y) * 6371000;
};
export const clock = (t) => { const s = Math.max(0, Math.floor(t)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/** 저장 상태 표시: saving 저장 중 · ok 이 기기에 저장됨 · mem 현재 화면에서만 유지됨 · fail 실패(다시 시도) */
function saveBadge(state, retry) {
  const span = el('span', 'lc-ok s-' + (state || 'saving'));
  span.setAttribute('role', 'status');
  span.textContent = { saving: '저장 중…', ok: '이 기기에 저장됨', mem: '현재 화면에서만 유지됨', fail: '위치를 저장하지 못했어요' }[state || 'saving'];
  if (state !== 'fail' || !retry) return span;
  const w = el('span', 'lc-fail'); w.appendChild(span);
  const b = el('button', 'kbtn', '다시 시도'); b.type = 'button'; b.addEventListener('click', retry); w.appendChild(b);
  return w;
}
function button(text, cls, fn) {
  const b = el('button', 'btn ' + cls, text);
  b.type = 'button';
  b.addEventListener('click', fn);
  return b;
}

/** 위도·경도 → 저장용 위치 { lat, lng, sido, sgg, dong, codes, src, prec } (대시보드가 읽는 모양과 같다) */
export async function makeLoc(ll, src, extra = {}) {
  let r = null;
  try { r = await locate(ll.lat, ll.lng); } catch { r = null; }
  const n = (k) => (r && r[k] ? r[k].name : ''), c = (k) => (r && r[k] ? r[k].code : null);
  return {
    lat: r6(ll.lat), lng: r6(ll.lng), sido: n('sido'), sgg: n('sgg'), dong: n('dong'),
    codes: { sido: c('sido'), sgg: c('sgg'), dong: c('dong') }, src, prec: 'point', ...extra,
  };
}
/** 화면에 보일 짧은 이름: "성동구 행당1동" */
export function placeText(loc) {
  if (!loc) return '';
  return [loc.sgg, loc.dong].filter(Boolean).join(' ') || [loc.sido].filter(Boolean).join(' ') || `위도 ${loc.lat.toFixed(4)}, 경도 ${loc.lng.toFixed(4)}`;
}

// ───────────── 지도 (RegionMap 위에 핀·길·점·표식) ─────────────
export class ConfirmMap {
  constructor(box) {
    this.box = box;
    box.classList.add('lc-map');
    this.onPoint = null; this.tip = null; this.placeCb = null; this.placeMsg = '';
    this.rmap = new RegionMap(box, {
      mode: 'browse', label: '위치 확인 지도',
      onPoint: (p, how) => { if (this.onPoint) this.onPoint(p, how); },
      pointTip: (p) => (this.tip ? this.tip(p) : []),
      onNavigate: () => this.syncHint(),
    });
    this.rmap.hint.hidden = true;
    this.rmap.o.onOverlays = () => this.placeMarks();
    this.gRoute = svg('g', { class: 'lc-route' });
    this.rmap.gExtra.appendChild(this.gRoute);
    this.marks = [];
    this.banner = el('div', 'lc-banner'); this.banner.hidden = true; this.banner.setAttribute('aria-live', 'polite');
    this.rmap.stage.appendChild(this.banner);
    // 위치 고르는 중: 구 화면부터는 누른 자리가 곧 위치다 (동으로 확대하지 않는다)
    this.rmap.stage.addEventListener('click', (e) => {
      const m = this.rmap;
      if (!this.placeCb || !m.st || m.st.level < 2 || !m.vb || m.dragged || !m.svg.contains(e.target)) return;
      if (!m.size[0]) m.onResize(); // 숨겨 둔 채 만든 지도: 크기를 바로 잰다
      if (!m.size[0]) return;
      e.stopPropagation(); e.preventDefault();
      const [x, y] = m.fromClient(e.clientX, e.clientY);
      this.placeCb(unproject(x, y));
    }, true);
    // 키보드: 구역에서 Enter·Space 를 누르면 그 구역의 가운데를 위치로 쓴다
    this.rmap.svg.addEventListener('keydown', (e) => {
      const m = this.rmap;
      if ((e.key !== 'Enter' && e.key !== ' ') || !this.placeCb || !m.st || m.st.level < 2) return;
      const t = e.target.closest && e.target.closest('[data-code]'); if (!t) return;
      const f = t.dataset.layer === 'reg' ? m.listAt().features.find((x) => String(x.code) === t.dataset.code) : null;
      if (!f || !f.lp) return;
      e.stopPropagation(); e.preventDefault();
      this.placeCb(unproject(f.lp[0], f.lp[1]));
    }, true);
  }
  setPlacing(cb, msg = '') {
    this.placeCb = cb || null; this.placeMsg = msg;
    this.box.classList.toggle('placing', !!cb);
    this.syncHint();
  }
  syncHint() {
    if (!this.placeCb) { this.banner.hidden = true; return; }
    this.banner.textContent = this.rmap.level < 2 ? '구를 눌러 확대한 뒤 위치를 눌러 주세요' : (this.placeMsg || '지도를 눌러 위치를 고르세요');
    this.banner.hidden = false;
  }
  setPin(ll) { this.rmap.setPin(ll || null); }
  /** 점들이 다 보이게 옮긴다. 한 점이면 그 동으로, 여러 점이면 구 화면에서 점 범위에 맞춘다 */
  async show(lls, fallback = SD_CODES) {
    const pts = (lls || []).filter(Boolean);
    this.rmap.onResize(); // 방금 보이게 된 칸이면 크기를 먼저 잰다 (ResizeObserver 를 기다리지 않는다)
    let codes = fallback;
    const r = pts.length ? await locate(pts[0].lat, pts[0].lng).catch(() => null) : null;
    if (r && r.sido && r.sgg) codes = pts.length === 1 && r.dong ? [r.sido.code, r.sgg.code, r.dong.code] : [r.sido.code, r.sgg.code];
    await this.rmap.go(codes);
    if (pts.length > 1 && this.rmap.size[0]) {
      const xy = pts.map((p) => project(p.lng, p.lat));
      const xs = xy.map((p) => p[0]), ys = xy.map((p) => p[1]);
      const bb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      const MIN = 0.9; // 너무 크게 확대하지 않게 한 변을 최소 약 1km
      const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2, w = Math.max(bb[2] - bb[0], MIN), h = Math.max(bb[3] - bb[1], MIN);
      this.rmap.goal = this.rmap.fit([cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], 0.26);
      this.rmap.animateTo(this.rmap.goal);
    }
  }
  setRoute(pts, cls = '') {
    this.gRoute.replaceChildren();
    if (!pts || pts.length < 2) return;
    let d = '';
    pts.forEach(([lng, lat], i) => { const [x, y] = project(lng, lat); d += (i ? 'L' : 'M') + r3(x) + ' ' + r3(y); });
    this.gRoute.setAttribute('class', 'lc-route' + (cls ? ' ' + cls : ''));
    this.gRoute.append(svg('path', { class: 'case', d }), svg('path', { class: 'ln', d }));
  }
  /** 지도 위 글자 표식 (출발·도착·들른 곳) */
  setMarks(list) {
    for (const m of this.marks) m.el.remove();
    this.marks = (list || []).map((m) => {
      const node = el('span', 'lc-mk ' + (m.cls || ''), m.text);
      node.setAttribute('aria-hidden', 'true');
      this.rmap.marks.appendChild(node);
      const [x, y] = project(m.ll.lng, m.ll.lat);
      return { el: node, x, y };
    });
    this.placeMarks();
  }
  placeMarks() {
    const m = this.rmap;
    if (!m.vb || !m.size[0]) return;
    for (const k of this.marks) {
      const [px, py] = m.toPx(k.x, k.y);
      k.el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
    }
  }
  setDots(points) { this.rmap.setPoints(points || []); }
  select(p) { this.rmap.selectPoint(p || null, false); }
}

let attrP = null;
function attribution(node) {
  attrP = attrP || loadIndex().then((ix) => (ix && ix.source ? `지도: ${String(ix.source).replace(/\s*\(https?:[^)]*\)/, '')}` + (ix.license ? ` · ${ix.license}` : '')
    + (ix.roads && ix.roads.attribution ? ` · ${ix.roads.attribution}` : '') : '')).catch(() => '');
  attrP.then((t) => { node.textContent = t; });
}

/** 패널 뼈대: 제목 줄 + 질문 칸 + 지도 */
function panel(host, title) {
  const sec = el('section', 'pn lc');
  const ph = el('div', 'ph'); const h = el('h2', '', title); const step = el('span', 'lc-step');
  ph.append(h, step);
  const pb = el('div', 'pb');
  const ask = el('div', 'lc-ask'); ask.setAttribute('aria-live', 'polite');
  const mapBox = el('div');
  const attr = el('p', 'map-attr');
  pb.append(ask, mapBox, attr);
  sec.append(ph, pb);
  host.appendChild(sec);
  attribution(attr);
  return { sec, h, step, ask, mapBox };
}

// ───────────── 사진 한 장의 위치 확인 ─────────────
/**
 * new PhotoConfirm(host, { onDecide(item, loc | null) })
 *  open(item): item = { gps: {lat,lng} | null, decided: false | true, loc: 저장한 위치 | null, label }
 *  setExtra(node): 질문 아래에 덧붙일 것 (예: 여러 장일 때 ‘모두 예’)
 */
export class PhotoConfirm {
  constructor(host, { onDecide } = {}) {
    this.ui = panel(host, '위치 확인');
    this.onDecide = onDecide || (() => {});
    this.map = null; this.item = null; this.mode = 'ask'; this.cand = null; this.picked = null; this.msg = ''; this.extra = null; this.seq = 0;
  }
  get el() { return this.ui.sec; }
  ensureMap() {
    if (!this.map) this.map = new ConfirmMap(this.ui.mapBox);
    return this.map;
  }
  setExtra(node) { this.extra = node || null; this.render(); }
  /** 질문을 띄울 사진을 바꾼다 */
  open(item, label = '') {
    this.item = item; this.ui.step.textContent = label; this.msg = ''; this.picked = null; this.seq++;
    this.cand = item.gps ? { ...item.gps, src: 'exif' } : (item.geo ? { ...item.geo, src: 'geo' } : null);
    this.mode = item.decided ? 'done' : (this.cand ? 'ask' : 'pick');
    this.ui.sec.hidden = false;
    this.render();
    this.moveMap();
  }
  close() { this.seq++; this.ui.sec.hidden = true; this.item = null; if (this.map) this.map.setPlacing(null); }
  moveMap() {
    const m = this.ensureMap();
    const ll = this.mode === 'done' ? this.item.loc : (this.picked || this.cand);
    m.setPin(ll);
    m.setPlacing(this.mode === 'pick' ? (p) => this.pick(p) : null, '빗물받이가 있던 자리를 눌러 주세요');
    if (ll) m.show([ll]); else m.show([], this.home || SD_CODES);
  }
  async pick(ll) {
    const my = this.seq;
    this.picked = { lat: ll.lat, lng: ll.lng, src: 'manual' };
    this.map.setPin(this.picked);
    this.render();
    const loc = await makeLoc(ll, 'manual');
    if (my !== this.seq || !this.picked || this.picked.lat !== ll.lat) return;
    this.picked.loc = loc; this.render();
  }
  useHere() {
    if (!('geolocation' in navigator)) { this.msg = '이 브라우저에서는 현재 위치를 쓸 수 없습니다. 지도에서 골라 주세요.'; this.render(); return; }
    const my = this.seq, item = this.item;
    this.msg = '현재 위치를 찾는 중…'; this.render();
    navigator.geolocation.getCurrentPosition((pos) => {
      if (my !== this.seq) return;
      item.geo = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      this.cand = { ...item.geo, src: 'geo' }; this.mode = 'ask'; this.msg = ''; this.picked = null;
      this.render(); this.moveMap();
    }, () => {
      if (my !== this.seq) return;
      this.msg = '현재 위치를 가져오지 못했습니다. 지도에서 골라 주세요.'; this.render();
    }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  }
  async decide(ll, src) {
    const item = this.item; if (!item) return;
    const my = ++this.seq;
    const loc = ll ? (ll.loc && ll.loc.src === src ? ll.loc : await makeLoc(ll, src)) : null;
    if (my !== this.seq || this.item !== item) return;
    item.decided = true; item.loc = loc;
    if (loc && loc.codes && loc.codes.sgg) this.home = [loc.codes.sido, loc.codes.sgg];
    this.mode = 'done'; this.moveMap();
    await this.save(item, loc);
  }
  /** 실제로 저장한 뒤에만 ‘저장됨’ */
  async save(item, loc) {
    item.saveState = 'saving'; if (this.item === item) this.render();
    let st;
    try { st = await this.onDecide(item, loc); } catch { st = 'fail'; }
    item.saveState = st === 'mem' || st === 'fail' ? st : (st === undefined ? 'ok' : (st || 'fail'));
    if (this.item === item) this.render();
  }
  render() {
    const a = this.ui.ask, item = this.item;
    a.replaceChildren();
    if (!item) return;
    const q = (t) => a.appendChild(el('h3', 'lc-q', t));
    const line = (cls, t) => a.appendChild(el('p', cls, t));
    const row = el('div', 'lc-btns');
    if (this.mode === 'ask' && this.cand) {
      q('촬영 위치를 확인해 주세요');
      const p = el('p', 'lc-place');
      const name = el('strong', '', '…');
      p.append(name, el('span', '', this.cand.src === 'exif' ? ' · 사진에 담긴 위치' : ' · 지금 내 위치'));
      a.appendChild(p);
      const cand = this.cand;
      if (cand.loc) name.textContent = placeText(cand.loc);
      else makeLoc(cand, cand.src).then((loc) => { cand.loc = loc; name.textContent = placeText(loc); });
      row.classList.add('yn');
      row.append(
        button('이 위치로 저장', 'btn-primary', () => this.decide(this.cand, this.cand.src)),
        button('위치 수정', 'btn-secondary', () => { this.mode = 'pick'; this.picked = null; this.render(); this.moveMap(); }),
        button('위치 없이 저장', 'btn-quiet', () => this.decide(null)),
      );
    } else if (this.mode === 'pick') {
      q(this.cand ? '맞는 위치를 지도에서 눌러 주세요' : '어디에서 찍었나요?');
      if (this.picked) {
        const p = el('p', 'lc-place'); p.append('고른 위치: ', el('strong', '', this.picked.loc ? placeText(this.picked.loc) : '…')); a.appendChild(p);
      } else if (!this.cand) line('lc-sub', '사진에 위치 정보가 없습니다');
      const save = button('이 위치로 저장', 'btn-primary', () => this.decide(this.picked, 'manual'));
      save.disabled = !this.picked;
      row.classList.add('pick');
      row.append(save);
      if (!this.cand) row.append(button('내 위치 쓰기', 'btn-secondary', () => this.useHere()));
      else row.append(button('돌아가기', 'btn-secondary', () => { this.mode = 'ask'; this.picked = null; this.render(); this.moveMap(); }));
      row.append(button('위치 없이 저장', 'btn-quiet', () => this.decide(null)));
    } else {
      const loc = item.loc;
      const p = el('p', 'lc-done');
      if (loc) p.append('위치: ', el('strong', '', placeText(loc))); else p.append('위치 없이');
      p.appendChild(saveBadge(item.saveState, () => this.save(item, loc)));
      a.appendChild(p);
      row.append(button('위치 바꾸기', 'btn-secondary btn-small', () => { this.mode = this.cand ? 'ask' : 'pick'; this.picked = null; this.render(); this.moveMap(); }));
    }
    if (this.msg) line('lc-msg', this.msg);
    a.appendChild(row);
    if (this.extra) a.appendChild(this.extra);
  }
}

// ───────────── 영상: 지나간 길 확인 ─────────────
/** stops 를 차례로 잇는 길: 성동구 안이면 도로망 최단 경로, 아니면 곧은 선. 누적 거리(m)도 함께 */
export async function buildRoute(stops) {
  const sd = stops.every((s) => s.sgg === ROUTE_SGG);
  let G = null;
  if (sd) { try { G = await loadGraph(); } catch { G = null; } }
  const pts = []; let straight = !G;
  for (let i = 0; i + 1 < stops.length; i++) {
    const a = stops[i], b = stops[i + 1];
    let leg = null;
    if (G) {
      const sa = snap(G, a.lat, a.lng), sb = snap(G, b.lat, b.lng);
      if (sa.d < 400 && sb.d < 400) {
        if (sa.v === sb.v) leg = [[a.lng, a.lat], [b.lng, b.lat]];
        else {
          const sp = dijkstra(G, sa.v);
          if (Number.isFinite(sp.dist[sb.v])) leg = [[a.lng, a.lat], ...pathPts(G, sp, sa.v, sb.v), [b.lng, b.lat]];
        }
      }
    }
    if (!leg) { leg = [[a.lng, a.lat], [b.lng, b.lat]]; straight = true; }
    for (let k = pts.length ? 1 : 0; k < leg.length; k++) pts.push(leg[k]);
  }
  if (!pts.length && stops.length) pts.push([stops[0].lng, stops[0].lat]);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + metres({ lng: pts[i - 1][0], lat: pts[i - 1][1] }, { lng: pts[i][0], lat: pts[i][1] }));
  return { pts, cum, m: cum[cum.length - 1] || 0, straight, sd };
}
/** 길의 처음부터 f(0–1) 만큼 간 자리 */
export function pointAt(route, f) {
  const { pts, cum, m } = route;
  if (pts.length < 2 || !m) return { lng: pts[0][0], lat: pts[0][1] };
  const d = Math.max(0, Math.min(1, f)) * m;
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= d) lo = mid; else hi = mid; }
  const seg = cum[hi] - cum[lo] || 1, k = (d - cum[lo]) / seg;
  return { lng: pts[lo][0] + (pts[hi][0] - pts[lo][0]) * k, lat: pts[lo][1] + (pts[hi][1] - pts[lo][1]) * k };
}

const MAX_VIA = 3;
/**
 * new RouteConfirm(host, { onDecide({ ok, placed:[{ drain, loc }] }), onSeek(drain), onPlaced(placed) })
 *  start({ dur, meta: {lat,lng} | null, drains: [{ t, key, ... }] })
 */
export class RouteConfirm {
  constructor(host, opts = {}) {
    this.ui = panel(host, '지나간 길');
    this.o = opts; this.map = null; this.seq = 0;
    this.reset();
  }
  get el() { return this.ui.sec; }
  reset() { this.seq++; this.S = null; this.ui.sec.hidden = true; if (this.map) { this.map.setPlacing(null); this.map.setRoute(null); this.map.setMarks([]); this.map.setDots([]); this.map.setPin(null); } }
  ensureMap() {
    if (this.map) return this.map;
    this.map = new ConfirmMap(this.ui.mapBox);
    this.map.tip = (p) => [`${clock(p.drain.t)} · ${GRADES[p.key].name} · ${GRADES[p.key].plain}`, '추정 위치'];
    this.map.onPoint = (p) => { if (p && this.o.onSeek) this.o.onSeek(p.drain); };
    return this.map;
  }
  async start({ dur, meta, drains }) {
    const my = ++this.seq;
    this.S = { dur, drains: drains || [], start: null, end: null, via: [], route: null, placed: [], mode: 'needStart', target: 'start', answer: null };
    this.ui.sec.hidden = false;
    this.ensureMap();
    if (meta) {
      const s = await this.stop(meta, 'meta');
      if (my !== this.seq || !this.S) return;
      this.S.start = s; this.S.mode = 'needEnd';
    }
    this.render(); this.redraw(true);
  }
  async stop(ll, src) {
    let r = null;
    try { r = await locate(ll.lat, ll.lng); } catch { r = null; }
    return { lat: ll.lat, lng: ll.lng, src, sgg: r && r.sgg ? r.sgg.code : null, dong: r && r.dong ? r.dong.name : '', name: r ? [r.sgg && r.sgg.name, r.dong && r.dong.name].filter(Boolean).join(' ') : '' };
  }
  stops() { const S = this.S; return S.start && S.end ? [S.start, ...S.via, S.end] : []; }
  /** 지금 출발·경유·도착으로 그린 길인지 알아보는 열쇠 (길을 다 그리기 전에는 저장하지 않는다) */
  routeKey() { return this.stops().map((s) => s.lat + ',' + s.lng).join(';'); }
  /** 지도 다시 그리기: 표식, 길, 빗물받이 추정 자리 */
  async redraw(refit) {
    const S = this.S, m = this.map; if (!S) return;
    const my = ++this.seq;
    const marks = [];
    if (S.start) marks.push({ ll: S.start, text: '출발', cls: 'st' });
    S.via.forEach((v, i) => marks.push({ ll: v, text: String(i + 1), cls: 'via' }));
    if (S.end && !(S.start && S.end.lat === S.start.lat && S.end.lng === S.start.lng)) marks.push({ ll: S.end, text: '도착', cls: 'en' });
    m.setMarks(marks);
    if (S.start && S.end) {
      const key = this.routeKey();
      const route = await buildRoute(this.stops());
      if (my !== this.seq || this.S !== S) return;
      S.route = route; S.routeKey = key;
      m.setRoute(route.pts, route.straight ? 'straight' : '');
      S.placed = S.drains.map((d, i) => {
        const ll = pointAt(route, S.dur ? d.t / S.dur : 0);
        return { id: 'v' + i, lat: ll.lat, lng: ll.lng, key: d.key, drain: d };
      });
      m.setDots(S.placed);
      if (this.o.onPlaced) this.o.onPlaced(S.placed.map((p) => ({ drain: p.drain, ll: { lat: p.lat, lng: p.lng } })));
      this.render();
    } else { m.setRoute(null); m.setDots([]); S.route = null; S.routeKey = null; S.placed = []; }
    const pl = S.mode === 'needStart' || S.mode === 'needEnd' || S.mode === 'edit';
    const msg = { start: '출발한 곳을 눌러 주세요', end: '도착한 곳을 눌러 주세요', via: '지나간 곳을 눌러 주세요' }[S.mode === 'needStart' ? 'start' : (S.mode === 'needEnd' ? 'end' : S.target)];
    m.setPlacing(pl ? (ll) => this.place(ll) : null, msg);
    if (refit) {
      const pts = S.route ? S.route.pts.map(([lng, lat]) => ({ lat, lng })) : [S.start, S.end].filter(Boolean);
      if (this.S !== S) return;
      await m.show(pts.length > 1 ? pts : (pts.length ? [pts[0], { lat: pts[0].lat + 0.004, lng: pts[0].lng + 0.005 }, { lat: pts[0].lat - 0.004, lng: pts[0].lng - 0.005 }] : []));
    }
  }
  async place(ll) {
    const S = this.S; if (!S) return;
    const s = await this.stop(ll, 'manual');
    if (this.S !== S) return;
    if (S.mode === 'needStart') { S.start = s; S.mode = 'needEnd'; this.render(); this.redraw(false); return; }
    if (S.mode === 'needEnd') { S.end = s; S.mode = 'ask'; this.render(); this.redraw(true); return; }
    if (S.mode === 'edit') {
      if (S.target === 'start') S.start = s;
      else if (S.target === 'end') S.end = s;
      else if (S.via.length < MAX_VIA) { S.via.push(s); if (S.via.length >= MAX_VIA) S.target = 'end'; }
      this.render(); this.redraw(false);
    }
  }
  select(drain) {
    const S = this.S; if (!S || !this.map) return;
    const p = S.placed.find((x) => x.drain === drain);
    this.map.select(p || null);
  }
  answer(ok) {
    const S = this.S; if (!S) return;
    S.answer = ok ? 'yes' : 'unknown'; S.mode = 'done'; S.saveState = 'saving';
    this.render(); this.redraw(false);
    const tok = S.tok = (S.tok || 0) + 1;
    const finish = (st) => { if (this.S !== S || S.tok !== tok) return; S.saveState = st === 'mem' || st === 'fail' ? st : 'ok'; this.render(); };
    if (!ok) { Promise.resolve(this.o.onDecide ? this.o.onDecide({ ok: false, placed: [] }) : 'ok').then(finish, () => finish('fail')); return; }
    Promise.all(S.placed.map(async (p) => ({ drain: p.drain, loc: await makeLoc(p, 'video', { est: true }) })))
      .then((placed) => { if (this.S === S && S.tok === tok && S.mode === 'done' && this.o.onDecide) return this.o.onDecide({ ok: true, placed, km: S.route ? S.route.m / 1000 : 0 }); return 'ok'; })
      .then(finish, () => finish('fail'));
  }
  render() {
    const S = this.S, a = this.ui.ask;
    a.replaceChildren();
    if (!S) return;
    const q = (t) => a.appendChild(el('h3', 'lc-q', t));
    const line = (cls, t) => { const p = el('p', cls, t); a.appendChild(p); return p; };
    const row = el('div', 'lc-btns');
    const nameOf = (s) => s.name || `위도 ${s.lat.toFixed(4)}, 경도 ${s.lng.toFixed(4)}`;
    const n = S.drains.length;
    this.ui.step.textContent = n ? `빗물받이 ${n}곳` : '';
    if (S.mode === 'needStart') {
      q('출발한 곳을 지도에서 눌러 주세요');
      line('lc-sub', '영상에 위치 정보가 없습니다');
      row.append(button('위치 없이 저장', 'btn-quiet', () => this.answer(false)));
    } else if (S.mode === 'needEnd') {
      q('도착한 곳을 지도에서 눌러 주세요');
      const p = line('lc-place', ''); p.append('출발: ', el('strong', '', nameOf(S.start)), el('span', '', S.start.src === 'meta' ? ' · 영상에 담긴 위치' : ''));
      row.append(
        button('출발한 곳과 같음', 'btn-secondary', () => { S.end = { ...S.start, src: 'same' }; S.mode = 'ask'; this.render(); this.redraw(true); }),
        button('출발 다시 고르기', 'btn-quiet', () => { S.start = null; S.mode = 'needStart'; this.render(); this.redraw(false); }),
        button('위치 없이 저장', 'btn-quiet', () => this.answer(false)),
      );
    } else if (S.mode === 'ask' || S.mode === 'edit') {
      q(S.mode === 'ask' ? '지나간 경로를 확인해 주세요' : '경로를 고쳐 주세요');
      const ready = !!S.route && S.routeKey === this.routeKey();
      const p = line('lc-place', '');
      const short = S.start.sgg && S.start.sgg === S.end.sgg && S.start.dong && S.end.dong; // 같은 구 안이면 동 이름만
      p.append(el('strong', '', short ? S.start.dong : nameOf(S.start)), ' → ', el('strong', '', short ? S.end.dong : nameOf(S.end)));
      if (S.route) p.append(el('span', '', ` · 약 ${(S.route.m / 1000).toFixed(1)}km`));
      if (S.route && S.route.straight) line('lc-sub', '성동구 밖은 곧은 선으로 그렸습니다');
      else if (S.route && S.route.m < 60 && n > 1) line('lc-sub', '지나간 곳을 더하면 더 정확해집니다');
      if (S.mode === 'ask') {
        row.classList.add('yn');
        const yes = button('이 경로로 저장', 'btn-primary', () => this.answer(true));
        yes.disabled = !ready;
        row.append(
          yes,
          button('경로 수정', 'btn-secondary', () => { S.mode = 'edit'; S.target = 'end'; S.backup = { start: S.start, end: S.end, via: S.via.slice() }; this.render(); this.redraw(false); }),
          button('위치 없이 저장', 'btn-quiet', () => this.answer(false)),
        );
      } else {
        const seg = el('div', 'lc-seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', '지도를 누르면 바뀌는 것');
        for (const [k, t] of [['start', '출발 옮기기'], ['end', '도착 옮기기'], ['via', `지나간 곳 더하기 (${S.via.length}/${MAX_VIA})`]]) {
          const b = button(t, 'kbtn', () => { S.target = k; this.render(); this.redraw(false); });
          b.setAttribute('aria-pressed', String(S.target === k));
          if (k === 'via' && S.via.length >= MAX_VIA) b.disabled = true;
          seg.appendChild(b);
        }
        a.appendChild(seg);
        if (S.via.length) {
          const vl = el('div', 'lc-via');
          S.via.forEach((v, i) => {
            const b = button(`${i + 1}. ${nameOf(v)} ✕`, 'kbtn', () => { S.via.splice(i, 1); this.render(); this.redraw(false); });
            b.setAttribute('aria-label', `${i + 1}번째 지나간 곳 ${nameOf(v)} 빼기`);
            vl.appendChild(b);
          });
          a.appendChild(vl);
        }
        const save = button('이 경로로 저장', 'btn-primary', () => this.answer(true));
        save.disabled = !ready;
        row.append(
          save,
          button('취소', 'btn-quiet', () => { Object.assign(S, S.backup || {}); S.mode = 'ask'; this.render(); this.redraw(true); }),
        );
      }
    } else {
      const p = el('p', 'lc-done');
      p.append(S.answer === 'yes' ? `빗물받이 ${n}곳의 추정 위치` : '위치 없이');
      p.appendChild(saveBadge(S.saveState, () => this.answer(S.answer === 'yes')));
      a.appendChild(p);
      row.append(button('경로 바꾸기', 'btn-secondary btn-small', () => {
        S.mode = S.start && S.end ? 'ask' : (S.start ? 'needEnd' : 'needStart'); this.render(); this.redraw(false);
      }));
    }
    a.appendChild(row);
    if (S.placed.length && S.mode !== 'needStart' && S.mode !== 'needEnd') {
      const lg = el('p', 'lc-legend');
      lg.append(el('i', 'lc-lg-route'), '지나간 길 ', el('i', 'lc-lg-dot'), '빗물받이 추정 위치');
      a.appendChild(lg);
    }
  }
}
