// 행정구역 지도: data/map/ 의 GeoJSON 을 SVG 로 직접 그린다 (바깥 요청 없음, 라이브러리 없음).
// 전국(시·도) → 시·도를 누르면 시·군·구 → 시·군·구를 누르면 행정동 → 동을 누르면 그 동을 강조한다.
// 투영: 위도 36.5° 기준 등장방형 (경도 × cos 36.5°). 한국 정도 넓이에서는 모양이 거의 그대로다.
const SVGNS = 'http://www.w3.org/2000/svg';
const BASE = new URL('./data/map/', import.meta.url);
const S = 100, KX = Math.cos(36.5 * Math.PI / 180), LON0 = 124, LAT0 = 39;
export const project = (lng, lat) => [(lng - LON0) * S * KX, (LAT0 - lat) * S];
export const unproject = (x, y) => ({ lng: x / (S * KX) + LON0, lat: LAT0 - y / S });
const r3 = (v) => Math.round(v * 1000) / 1000;
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const numKo = (n) => Number(n).toLocaleString('ko-KR');
/** 고른 동 밖에서도 보이는 큰 길 (나머지 작은 길은 고른 동 안에서만) */
const BIG_ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary']);
let mapUid = 0;
/** 두 손가락 벌리기·오므리기 민감도: 손가락 거리 변화의 이 제곱만큼 확대·축소 */
const PINCH_GAIN = 1.8;
/** 마우스 휠인지(트랙패드 쓸기가 아닌지) 어림: 줄·쪽 단위이거나, 가로 없이 큰 정수 단위로만 온다 */
/** 대한민국 전체 범위(투영 좌표, 독도·마라도 포함). wide 지도는 이 범위까지 축소·이동할 수 있다 */
const KOREA = [...project(124.5, 38.75), ...project(132, 33)];
/** wide 지도의 확대 정도별 자세히 보기(투영 1단위 ≈ 1.1km, 보이는 가로 폭 기준):
 *  다른 시·도의 시·군·구 경계는 폭 170 아래, 그 이름은 60 아래 · 다른 시·군·구의 동 경계는 7 아래, 이름은 4 아래 · 바깥 시·도 이름은 60 이상 */
const LOD = { sgg: 170, sggName: 60, dong: 7, dongName: 4, maxDong: 8 };
const isMouseWheel = (e) => e.deltaMode !== 0 || (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50);

// ───────────── 자료 읽기 (한 번 받은 파일은 다시 받지 않는다) ─────────────
const cache = new Map();
function fetchJson(name) {
  return fetch(new URL(name, BASE)).then((r) => {
    if (!r.ok) throw new Error(`지도 자료를 받지 못했습니다 (${name}, ${r.status})`);
    return r.json();
  });
}
function cached(key, make) {
  let p = cache.get(key);
  if (!p) { p = make(); cache.set(key, p); p.catch(() => cache.delete(key)); }
  return p;
}
export const loadIndex = () => cached('index', () => fetchJson('index.json'));
export const loadSido = () => cached('sido', () => fetchJson('sido.json').then(prepare));
export const loadSgg = (sido) => cached('sgg/' + sido, () => fetchJson(`sgg/${sido}.json`).then(prepare));
export const loadDong = (sgg) => cached('dong/' + sgg, () => fetchJson(`dong/${sgg}.json`).then(prepare));
/** 시군구 도로 (OpenStreetMap). index.json 의 roads.sgg 에 없는 곳은 파일이 없으므로 받지 않고 null */
export const loadRoads = (sgg) => cached('road/' + sgg, () => loadIndex().then((ix) => {
  const list = ix && ix.roads && ix.roads.sgg;
  if (!Array.isArray(list) || !list.includes(String(sgg))) return null;
  return fetchJson(`road/${sgg}.json`).then(prepRoads);
}));
/** 도로 파일 → 종류별 path d 한 줄씩 + 이름 있는 길의 점 목록(도로 이름 자리 찾기용) */
function prepRoads(r) {
  const q = r.q || 1e5, ox = r.o[0], oy = r.o[1];
  const parts = r.cls.map(() => []), named = [];
  for (const row of r.l) {
    const c = row[0], ni = row[1];
    let X = ox + row[2], Y = oy + row[3];
    let [x, y] = project(X / q, Y / q);
    let d = 'M' + r3(x) + ' ' + r3(y);
    const pts = ni >= 0 ? [[x, y]] : null;
    for (let i = 4; i < row.length; i += 2) {
      X += row[i]; Y += row[i + 1];
      [x, y] = project(X / q, Y / q);
      d += 'L' + r3(x) + ' ' + r3(y);
      if (pts) pts.push([x, y]);
    }
    parts[c].push(d);
    if (pts) named.push({ c, n: r.names[ni], pts });
  }
  return { cls: r.cls, d: parts.map((a) => a.join('')), named };
}

function ringArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
  return a / 2;
}
function ringCentroid(pts) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const f = pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    a += f; cx += (pts[j][0] + pts[i][0]) * f; cy += (pts[j][1] + pts[i][1]) * f;
  }
  return a ? [cx / (3 * a), cy / (3 * a)] : pts[0];
}
// 가로선이 구역 내부를 지나는 구간 중 화면에 남은 가장 긴 부분을 찾는다.
function widestSpan(rings, y, left = -Infinity, right = Infinity) {
  const xs = [];
  for (const ring of rings) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y)) xs.push(xi + (y - yi) * (xj - xi) / (yj - yi));
  }
  xs.sort((a, b) => a - b);
  let best = null;
  for (let i = 0; i + 1 < xs.length; i += 2) {
    const l = Math.max(left, xs[i]), r = Math.min(right, xs[i + 1]);
    if (r > l && (!best || r - l > best.w)) best = { x: (l + r) / 2, y, w: r - l };
  }
  return best;
}

function labelPoint(f, ring) {
  if (!ring) return [(f.bbox[0] + f.bbox[2]) / 2, (f.bbox[1] + f.bbox[3]) / 2];
  const c = ringCentroid(ring);
  if (inFeature(f, c[0], c[1])) return c;
  let y0 = Infinity, y1 = -Infinity, best = null;
  for (const [, y] of ring) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  for (const t of [0.5, 0.35, 0.65]) {
    const span = widestSpan([ring], y0 + (y1 - y0) * t);
    if (span && (!best || span.w > best.w)) best = span;
  }
  return best ? [best.x, best.y] : c;
}

function prepare(fc) {
  const features = [];
  const all = [Infinity, Infinity, -Infinity, -Infinity];
  for (const f of (fc && fc.features) || []) {
    const g = f.geometry; if (!g) continue;
    const polys = g.type === 'Polygon' ? [g.coordinates] : (g.type === 'MultiPolygon' ? g.coordinates : []);
    const rings = [], bbox = [Infinity, Infinity, -Infinity, -Infinity];
    let d = '', big = null, bigA = 0;
    for (const poly of polys) {
      poly.forEach((ring, ri) => {
        if (!ring || ring.length < 3) return;
        const pts = ring.map(([lng, lat]) => project(lng, lat));
        for (const [x, y] of pts) { if (x < bbox[0]) bbox[0] = x; if (y < bbox[1]) bbox[1] = y; if (x > bbox[2]) bbox[2] = x; if (y > bbox[3]) bbox[3] = y; }
        d += 'M' + pts.map((p) => r3(p[0]) + ' ' + r3(p[1])).join('L') + 'Z';
        rings.push(pts);
        if (ri === 0) { const a = Math.abs(ringArea(pts)); if (a > bigA) { bigA = a; big = pts; } }
      });
    }
    if (!rings.length) continue;
    const p = f.properties || {};
    const feat = { code: String(p.code), name: String(p.name || ''), props: p, rings, d, bbox, area: bigA };
    feat.lp = labelPoint(feat, big);
    for (let i = 0; i < 2; i++) { if (bbox[i] < all[i]) all[i] = bbox[i]; if (bbox[i + 2] > all[i + 2]) all[i + 2] = bbox[i + 2]; }
    features.push(feat);
  }
  return { features, byCode: new Map(features.map((f) => [f.code, f])), bbox: all };
}

// ───────────── 점이 어느 구역 안에 있는지 ─────────────
export function inFeature(f, x, y) {
  const b = f.bbox;
  if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) return false;
  let inside = false;
  for (const r of f.rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}
function segDist2(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  const qx = ax + t * dx - px, qy = ay + t * dy - py;
  return qx * qx + qy * qy;
}
/** 안에 든 구역. 없으면 tol(투영 단위, 1 ≈ 1km) 안에서 가장 가까운 구역 (해안선 단순화로 살짝 바깥에 떨어진 점) */
export function findFeature(layer, x, y, tol = 0) {
  if (!layer) return null;
  for (const f of layer.features) if (inFeature(f, x, y)) return f;
  if (!tol) return null;
  let best = null, bd = tol * tol;
  for (const f of layer.features) {
    const b = f.bbox;
    if (x < b[0] - tol || x > b[2] + tol || y < b[1] - tol || y > b[3] + tol) continue;
    for (const r of f.rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const d2 = segDist2(x, y, r[j][0], r[j][1], r[i][0], r[i][1]);
      if (d2 < bd) { bd = d2; best = f; }
    }
  }
  return best;
}
// 상위 경계 파일은 단순화 정도가 다르다. 실제 그린 하위 구역에서 공유 변을 빼 외곽선만 남긴다.
function outerPath(layer) {
  if (layer.outline !== undefined) return layer.outline;
  const edges = new Set();
  for (const f of layer.features) for (const ring of f.rings) {
    let a;
    for (const [x, y] of ring) {
      const b = r3(x) + ' ' + r3(y);
      if (a && a !== b) {
        const edge = a < b ? a + 'L' + b : b + 'L' + a;
        if (!edges.delete(edge)) edges.add(edge);
      }
      a = b;
    }
  }
  layer.outline = [...edges].map((e) => 'M' + e).join('');
  return layer.outline;
}

const brief = (f) => (f ? { code: f.code, name: f.name } : null);
/** 위도·경도 → { sido, sgg, dong } (각 {code, name}). 지도 범위 밖이면 null */
export async function locate(lat, lng) {
  const [x, y] = project(lng, lat);
  const sido = findFeature(await loadSido(), x, y, 3);
  if (!sido) return null;
  const sgg = findFeature(await loadSgg(sido.code), x, y, 1.5);
  const dong = sgg ? findFeature(await loadDong(sgg.code), x, y, 0.6) : null;
  return { sido: brief(sido), sgg: brief(sgg), dong: brief(dong) };
}

const SHORT = {
  서울특별시: '서울', 부산광역시: '부산', 대구광역시: '대구', 인천광역시: '인천', 광주광역시: '광주', 대전광역시: '대전', 울산광역시: '울산',
  세종특별자치시: '세종', 경기도: '경기', 강원도: '강원', 강원특별자치도: '강원', 충청북도: '충북', 충청남도: '충남', 전라북도: '전북',
  전북특별자치도: '전북', 전라남도: '전남', 경상북도: '경북', 경상남도: '경남', 제주특별자치도: '제주', 전남광주통합특별시: '전남광주',
};
export const shortSido = (name) => SHORT[name] || name;

// ───────────── 지도 화면 ─────────────
const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const LEVEL_KEY = ['sido', 'sgg', 'dong', 'dong'];
const DOT_ORDER = ['unknown', 'low', 'capped', 'mid', 'high']; // 뒤에 그린 점이 위로 온다: 상이 맨 위
/**
 * new RegionMap(root, opts)
 *  opts.mode: 'browse' | 'pick'
 *  opts.label: 지도 설명 (화면 낭독기)
 *  opts.prepare({ sido, sgg, dong, s, g, d }): 그리기 전에 부른다 (구역별 집계 준비용, async 가능)
 *  opts.regionInfo(level, code) → { count, heat, label } : 숫자(count)와 지역 색(heat 가 클수록 붉게, 0 이면 색 없음)
 *  opts.heatLabel: 지역 색 범례 이름 (예: '상·중 사진 수'). 없으면 범례를 안 그린다
 *  opts.onNavigate(state), opts.onPick({ lat, lng }), opts.onPoint(point | null, how) — how = 'click' 이면 지도에서 직접 누른 것
 *  opts.pointTip(point) → 말풍선 글 (문자열 배열)
 *  opts.base = { codes: ['11', '11200'], sidoName } : 이 지역에서 시작하고 그 위로는 가지 않는다. 구에서 시작하면 전국 시·도 파일을 받지 않는다
 *  opts.prefetchRoads = false : 시·군·구 화면에서 도로 파일을 미리 받지 않는다 (동을 눌러야 받는다)
 *  opts.inset() → { top, bottom } : 지도 위에 겹친 칸의 높이(px). 지역을 맞출 때 그 칸을 피해 가운데에 놓는다
 *  opts.wide = true : 대한민국 전체까지 축소·이동할 수 있다. 손으로 확대·축소하면 지금 단계 밖의 시·도 이름, 다른 시·도의 시·군·구,
 *                     다른 시·군·구의 동 경계를 확대 정도에 맞춰 그린다(필요한 파일만 그때 받는다). 낮은 단계(전국·시·도)에서는 점을 묶음 원으로
 */
export class RegionMap {
  constructor(root, opts = {}) {
    this.o = { mode: 'browse', ...opts };
    this.root = root; this.st = null; this.vb = null; this.goal = null; this.seq = 0; this.raf = 0;
    this.points = []; this.sel = null; this.pin = null; this.lastPointer = 'mouse';
    root.classList.add('rmap', 'rm-' + this.o.mode);
    root.replaceChildren();

    const bar = el('div', 'rm-bar');
    this.upBtn = el('button', 'kbtn rm-up');
    this.upBtn.type = 'button';
    this.upBtn.setAttribute('aria-label', '한 단계 위로');
    this.upBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg><span>위로</span>';
    this.upBtn.addEventListener('click', () => this.up());
    const nav = el('nav', 'rm-nav'); nav.setAttribute('aria-label', '지도 위치');
    this.crumbs = el('ol', 'rm-crumbs'); nav.appendChild(this.crumbs);
    bar.append(this.upBtn, nav);

    this.stage = el('div', 'rm-stage');
    this.svg = svg('svg', { class: 'rm-svg', role: 'group', 'aria-label': this.o.label || '행정구역 지도' });
    this.gCtx = svg('g', { class: 'rm-ctx' });
    this.gReg = svg('g', { class: 'rm-reg' });
    this.gRoads = svg('g', { class: 'rm-roads', 'aria-hidden': 'true' }); // 구역 색 위, 경계선·점 아래. 누르기는 아래 구역으로 통과
    this.roadCode = null; this.roads = null;
    this.gOut = svg('g', { class: 'rm-out', 'aria-hidden': 'true' });
    this.gDots = svg('g', { class: 'rm-dots', 'aria-hidden': 'true' });
    this.gSel = svg('g', { class: 'rm-hl', 'aria-hidden': 'true' });
    // 덧그림(청소차 동선·추천 경로·비 경계선, layers.js): 경계선 위·점 아래. 누르기는 아래로 통과
    this.gExtra = svg('g', { class: 'rm-extra', 'aria-hidden': 'true' });
    // wide: 손으로 확대·축소했을 때 덧그리는 다른 지역의 하위 경계 (누르면 그 지역으로 들어간다)
    this.gLod = svg('g', { class: 'rm-lod', fill: 'transparent', stroke: '#8193a6', 'stroke-width': '1', 'vector-effect': 'non-scaling-stroke' }); // 속성: CSS가 늦게 와도 검게 칠해지지 않게
    this.lod = null; this.lodKey = ''; this.lodSeq = 0; this.lodUser = false;
    this.hov = svg('path', { class: 'rm-hov' });
    this.gOut.appendChild(this.hov);
    // 고른 동 모양으로 자르는 틀: 작은 길은 이 틀 안(고른 동)에서만 보인다
    this.clipId = 'rm-dclip-' + (++mapUid);
    const defs = svg('defs'), clip = svg('clipPath', { id: this.clipId });
    this.clipShape = svg('path', { d: '' });
    clip.appendChild(this.clipShape); defs.appendChild(clip);
    this.svg.append(defs, this.gCtx, this.gReg, this.gLod, this.gRoads, this.gOut, this.gExtra, this.gDots, this.gSel);
    this.labels = el('div', 'rm-labels'); this.labels.setAttribute('aria-hidden', 'true');
    // 지도 위 표식(경로 순번·주의 표시·강수량, layers.js). 판 자체는 누르기를 통과시키고 표식 단추만 받는다
    this.marks = el('div', 'rm-marks');
    this.pinEl = el('div', 'rm-pin'); this.pinEl.hidden = true;
    this.pinEl.innerHTML = '<svg viewBox="0 0 24 32" aria-hidden="true"><path d="M12 31s10-11.2 10-18.6A10 10 0 0 0 2 12.4C2 19.8 12 31 12 31z"/><circle cx="12" cy="12" r="3.6"/></svg>';
    this.tip = el('div', 'rm-tip'); this.tip.hidden = true; this.tip.setAttribute('role', 'status');
    this.hint = el('div', 'rm-hint'); this.hint.hidden = true; // 위치 확인 지도와의 호환용
    this.msg = el('div', 'rm-msg'); this.msg.hidden = true;
    this.legend = el('div', 'rm-legend'); this.legend.hidden = true; this.legend.setAttribute('aria-hidden', 'true');
    // 묶음 점(opts.cluster)의 개수 글자: 점 그림 위, 표식 아래. 누르기는 지도(svg)가 받는다
    this.cluLayer = el('div', 'rm-clu'); this.cluLayer.setAttribute('aria-hidden', 'true'); this.clusters = [];
    this.stage.append(this.svg, this.cluLayer, this.marks, this.labels, this.pinEl, this.tip, this.hint, this.legend, this.msg);
    root.append(bar, this.stage);

    // 끌어서 옮기기(마우스·한 손가락), 두 손가락 벌리기·휠로 확대. 6px 넘게 움직이면 누르기로 치지 않는다
    this.ptrs = new Map(); this.gest = null; this.dragged = false; this.wheelT = 0;
    this.stage.addEventListener('pointerdown', (e) => { this.lastPointer = e.pointerType || 'mouse'; this.onDown(e); });
    window.addEventListener('pointermove', (e) => this.onMove(e));
    window.addEventListener('pointerup', (e) => this.onUp(e));
    window.addEventListener('pointercancel', (e) => this.onUp(e));
    this.stage.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    for (const t of ['gesturestart', 'gesturechange', 'gestureend']) this.stage.addEventListener(t, (e) => this.onGesture(e), { passive: false });
    this.svg.addEventListener('click', (e) => this.onClick(e));
    this.svg.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const t = e.target.closest && e.target.closest('[data-code]'); if (!t) return;
      e.preventDefault(); this.activate(t.dataset.layer, t.dataset.code, null, t);
    });
    this.svg.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') this.onHover(e); });
    this.svg.addEventListener('pointerleave', () => { this.hov.removeAttribute('d'); if (!this.sel) this.tip.hidden = true; });
    this.size = [0, 0];
    this.ro = new ResizeObserver(() => this.onResize());
    this.ro.observe(this.stage);
  }

  // ── 상태 ──
  get level() { return this.st ? this.st.level : 0; }
  state() {
    const st = this.st || { level: 0 };
    const chain = [st.s, st.g, st.d].filter(Boolean);
    return { level: st.level, codes: chain.map((f) => f.code), names: chain.map((f) => f.name), s: st.s || null, g: st.g || null, d: st.d || null, layers: st };
  }

  /** codes = [시도, 시군구, 동] 중 앞에서부터 아는 만큼. 지도를 그 자리로 옮긴다. */
  async go(codes = [], opt = {}) {
    const seq = ++this.seq;
    const slow = setTimeout(() => { if (seq === this.seq) this.showMsg('지도를 불러오는 중…', false); }, 250);
    try {
      const B = this.o.base;
      if (B && codes.length < B.codes.length) codes = B.codes; // 바닥 지역보다 위로는 가지 않는다
      const sido = B ? this.baseSido() : await loadSido();
      const s = codes[0] ? sido.byCode.get(String(codes[0])) || null : null;
      const sgg = s ? await loadSgg(s.code) : null;
      const g = sgg && codes[1] ? sgg.byCode.get(String(codes[1])) || null : null;
      if (g && this.o.prefetchRoads !== false) loadRoads(g.code).catch(() => null); // 동 경계와 함께 미리 받기 시작한다 (지도 그리기는 기다리지 않는다)
      const dong = g ? await loadDong(g.code) : null;
      const d = dong && codes[2] ? dong.byCode.get(String(codes[2])) || null : null;
      const st = { sido, sgg, dong, s, g, d, level: d ? 3 : (g ? 2 : (s ? 1 : 0)) };
      if (this.o.prepare) await this.o.prepare(st);
      if (seq !== this.seq) return;
      clearTimeout(slow); this.msg.hidden = true;
      const sameLayer = this.st && this.st.level >= 2 && st.level >= 2 && this.st.g === st.g;
      this.st = st;
      if (!opt.keepView) this.lodUser = false; // 새 단계로 옮기면 그 단계의 맞춘 화면부터 (덧그림은 다시 손으로 확대·축소할 때)
      if (!sameLayer || !this.gReg.firstChild) this.draw(); else this.markSel();
      this.syncRoads();
      this.paint();
      this.drawCrumbs();
      this.renderDots();
      this.goal = this.target();
      if (opt.keepView) { if (!this.gesturing) this.settle(); } // 줌아웃으로 단계가 올라갈 때: 보던 화면 그대로
      else this.animateTo(this.goal, opt.instant);
      if (this.o.onNavigate) this.o.onNavigate({ ...this.state(), auto: !!opt.auto });
    } catch (e) {
      clearTimeout(slow);
      if (seq !== this.seq) return;
      // 화면에는 짧은 한국어만 (자료 받기 실패 문구는 그대로, 그 밖의 오류는 콘솔에만 자세히)
      const m = String((e && e.message) || e);
      if (!/^지도 자료/.test(m)) console.error(e);
      this.showMsg(/^지도 자료/.test(m) ? m : '지도를 그리지 못했습니다.', true, () => this.go(codes, opt));
    }
  }
  up() {
    if (!this.st || !this.st.level) return;
    if (this.o.base && this.st.level <= this.o.base.codes.length) return;
    const c = this.state().codes; c.pop(); this.go(c);
  }
  /** base 모드: 전국 시·도 파일(sido.json) 대신 바닥 시·도 하나만 든 빈 목록 (그 시·도의 모양은 그리지 않는다) */
  baseSido() {
    if (!this._baseSido) {
      const B = this.o.base, s = { code: String(B.codes[0]), name: B.sidoName || '', props: {}, rings: [], d: '', bbox: [0, 0, 0, 0], area: 0, lp: [0, 0] };
      this._baseSido = { features: [], byCode: new Map([[s.code, s]]), bbox: [0, 0, 0, 0] };
    }
    return this._baseSido;
  }

  showMsg(text, isErr, retry) {
    this.msg.replaceChildren(el('span', '', text));
    this.msg.classList.toggle('err', !!isErr);
    if (retry) { const b = el('button', 'kbtn', '다시 시도'); b.type = 'button'; b.addEventListener('click', retry); this.msg.appendChild(b); }
    this.msg.hidden = false;
  }

  // ── 그리기 ──
  regionPath(f, layer, cls) {
    const p = svg('path', { d: f.d, 'data-code': f.code, 'data-layer': layer });
    if (cls) p.setAttribute('class', cls);
    return p;
  }
  draw() {
    const { level, sido, sgg, dong, s, g } = this.st;
    this.gCtx.replaceChildren(); this.gReg.replaceChildren();
    // 구 화면은 이미 받은 시·군·구에서 이웃을 그린다. 시·도 화면에서만 바깥 배경을 추가로 받는다.
    const drawFar = (layer) => {
      // 범위가 고정된 지도는 주변 시·도만 SVG에 넣는다.
      const [x0, y0, x1, y1] = sgg.bbox;
      const pad = Math.max(x1 - x0, y1 - y0);
      const paths = layer.features.filter((f) => {
        if (f.code === s.code) return false;
        const [l, t, r, b] = f.bbox;
        return !this.o.base || (l <= x1 + pad && r >= x0 - pad && t <= y1 + pad && b >= y0 - pad);
      }).map((f) => this.regionPath(f, 'up0', 'far'));
      this.gCtx.prepend(...paths);
    };
    if (level && sido.features.length) drawFar(sido);
    else if (level && this.farLayer) drawFar(this.farLayer);
    else if (level === 1) {
      const current = this.st;
      loadSido().then((layer) => {
        this.farLayer = layer;
        if (current === this.st) drawFar(layer);
      }).catch(() => {});
    }
    this.gCtx.classList.toggle('locked', this.o.base?.codes.length >= 2);
    this.gCtx.classList.toggle('local', !!this.o.base);
    if (level >= 2) for (const f of sgg.features) if (f !== g) this.gCtx.appendChild(this.regionPath(f, 'up1', 'near'));
    const list = level === 0 ? sido.features : (level === 1 ? sgg.features : dong.features);
    for (const f of list) {
      const p = this.regionPath(f, 'reg');
      p.setAttribute('tabindex', '0'); p.setAttribute('role', 'button');
      this.gReg.appendChild(p);
    }
    this.markSel();
  }
  markSel() {
    const { level, d } = this.st;
    for (const p of this.gReg.children) p.classList.toggle('on', !!d && p.dataset.code === d.code);
    this.svg.classList.toggle('has-sel', level === 3);
    this.svg.dataset.level = String(level);
    for (const o of [...this.gOut.querySelectorAll('.rm-line')]) o.remove();
    const line = (path, cls) => this.gOut.insertBefore(svg('path', { d: path, class: 'rm-line ' + cls }), this.hov);
    if (level) line(outerPath(this.listAt()), level === 3 ? 'mid' : 'big');
    if (d) line(d.d, 'big');
    this.clipShape.setAttribute('d', level === 3 && d ? d.d : '');
    this.hov.removeAttribute('d');
  }
  /** 동을 눌렀을 때만 그 시·군·구의 도로를 그린다 (파일이 없는 곳은 조용히 건너뛴다) */
  syncRoads() {
    const g = this.st && this.st.level === 3 ? this.st.g : null;
    const code = g ? g.code : null;
    if (code === this.roadCode) return;
    this.roadCode = code; this.roads = null;
    this.gRoads.replaceChildren();
    if (!code) return;
    loadRoads(code).then((r) => {
      if (!r || this.roadCode !== code) return;
      this.roads = r;
      // 큰 길은 시·군·구 전체에, 작은 길(골목 등)은 고른 동 안에서만 보이게 자른다
      const inner = svg('g', { class: 'rm-roads-in', 'clip-path': `url(#${this.clipId})` });
      const outer = document.createDocumentFragment();
      for (let c = r.cls.length - 1; c >= 0; c--) {
        if (!r.d[c]) continue;
        const path = svg('path', { class: 'rd rd-' + r.cls[c], d: r.d[c] }); // 작은 길부터 깔고 큰 길을 위에
        if (BIG_ROADS.has(r.cls[c])) outer.appendChild(path); else inner.appendChild(path);
      }
      // 큰길이 동 경계를 따라가는 곳에서도 경계선은 도로 위에 보인다.
      const borders = svg('path', { class: 'rm-divisions', d: this.st.dong.features.map((f) => f.d).join('') });
      this.gRoads.replaceChildren(inner, outer, borders);
      this.queueLabels();
    }).catch(() => {});
  }
  /** 지역 색·숫자를 다시 칠한다 (거름 조건이 바뀌었을 때도 부른다) */
  paint() {
    if (!this.st) return;
    const lk = LEVEL_KEY[this.st.level];
    const list = this.listAt();
    const infos = new Map();
    for (const f of list.features) infos.set(f.code, (this.o.regionInfo && this.o.regionInfo(lk, f.code)) || {});
    this.regionInfos = infos;
    // 지역 색: heat 는 0~1 진하기(data.js heatOf 가 상·중 비율과 개수로 계산). 그 값 그대로 칠해 1장뿐인 곳은 아주 옅다
    let max = 0;
    for (const i of infos.values()) if (i.heat > max) max = i.heat;
    for (const p of this.gReg.children) {
      const f = list.byCode.get(p.dataset.code); if (!f) continue;
      const info = infos.get(f.code) || {};
      if (info.heat > 0) p.style.setProperty('--heat', Math.round(3 + 87 * Math.min(1, info.heat)) + '%');
      else p.style.removeProperty('--heat');
      p.classList.toggle('heat', info.heat > 0);
      p.classList.toggle('data', !!info.count);
      p.setAttribute('aria-label', f.name + (info.label ? `, ${info.label}` : ''));
    }
    this.legend.hidden = !(max && this.o.heatLabel);
    if (!this.legend.hidden) {
      const bar = el('i', 'rl-bar');
      this.legend.replaceChildren(el('span', 'rl-t', this.o.heatLabel), el('span', 'rl-n', '적음'), bar, el('span', 'rl-n', '많음'));
    }
    this.queueLabels();
  }
  listAt() { const { level, sido, sgg, dong } = this.st; return level === 0 ? sido : (level === 1 ? sgg : dong); }
  drawCrumbs() {
    const { s, g, d } = this.st;
    const items = [['대한민국', []]];
    if (s) items.push([s.name, [s.code]]);
    if (g) items.push([g.name, [s.code, g.code]]);
    if (d) items.push([d.name, [s.code, g.code, d.code]]);
    if (this.o.base) items.splice(0, this.o.base.codes.length); // 바닥 지역부터만 보인다
    this.crumbs.replaceChildren();
    items.forEach(([name, codes], i) => {
      const li = el('li');
      if (i === items.length - 1) { const c = el('span', 'cur', name); c.setAttribute('aria-current', 'location'); li.appendChild(c); }
      else { const b = el('button', '', name); b.type = 'button'; b.addEventListener('click', () => this.go(codes)); li.appendChild(b); }
      this.crumbs.appendChild(li);
    });
    this.upBtn.disabled = items.length === 1;
  }
  target() {
    const { level, sido, s, g, d } = this.st;
    if (level === 2 && this.focusBox) return this.fit(this.focusBox, 0.1); // 미리 보기: 시·군·구 전체 대신 이 범위(예: 경로)에 맞춘다
    if (level === 0) return this.fit(sido.bbox, 0.03);
    if (level === 1) return this.fit(this.st.sgg && this.st.sgg.bbox && this.o.base ? this.st.sgg.bbox : s.bbox, 0.06); // base 모드: 시·도 모양을 받지 않으므로 그 안 시·군·구 전체 범위
    if (level === 2) return this.fit(g.bbox, this.size[0] < 460 ? 0.11 : 0.16);
    // 동: 같은 구의 이웃 동 경계와 이름이 들어갈 여백을 둔다.
    // 아주 작은 동은 너무 크게 확대되지 않게 한 변을 최소 약 600m 로 둔다 (투영 1단위 ≈ 1.11km)
    const b = d.bbox, MIN = 0.54;
    const w = Math.max(b[2] - b[0], MIN), h = Math.max(b[3] - b[1], MIN);
    const cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
    return this.fit([cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], 0.24);
  }
  /** 지도 위에 겹친 칸(위쪽 단추 줄·아래 목록·옆의 카메라 창)을 뺀, 실제로 보이는 범위 (px): 세로 t·hv, 가로 l·wv */
  inset() {
    const [W, H] = this.size, o = (this.o.inset && this.o.inset()) || {};
    const t = Math.max(0, o.top || 0), b = Math.max(0, o.bottom || 0), l = Math.max(0, o.left || 0), r = Math.max(0, o.right || 0);
    const v = H - t - b < 80 ? { t: 0, hv: H } : { t, hv: H - t - b };
    const h = W - l - r < 160 ? { l: 0, wv: W } : { l, wv: W - l - r };
    return { ...v, ...h };
  }
  fit(bb, pad) {
    const [W, H] = this.size;
    let w = (bb[2] - bb[0]) * (1 + 2 * pad), h = (bb[3] - bb[1]) * (1 + 2 * pad);
    const { t, hv, l, wv } = this.inset();
    const A = wv && hv ? wv / hv : 1.2;
    if (w / h > A) h = w / A; else w = h * A;
    const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
    if (!W || !H) return [cx - w / 2, cy - h / 2, w, h];
    const k = wv / w; // 화면 px / 투영 단위. 보이는 범위의 가운데에 놓는다
    return [cx - (l + wv / 2) / k, cy - (t + hv / 2) / k, W / k, H / k];
  }
  /** 시·군·구 화면에서 맞출 범위를 바꾼다 (null 이면 시·군·구 전체) */
  setFocus(bb) {
    this.focusBox = bb || null;
    if (!this.st || !this.size[0]) return;
    this.goal = this.target(); this.animateTo(this.goal, true);
  }
  /** 지금 확대 정도 그대로, 투영 좌표 (x, y) 를 보이는 범위의 가운데로 옮긴다 */
  centerOn(x, y, dur = 280) {
    if (!this.vb || !this.size[0]) return;
    const [W, H] = this.size, { t, hv, l, wv } = this.inset();
    const k = Math.min(W / this.vb[2], H / this.vb[3]);
    this.animateTo([x - (l + wv / 2) / k, y - (t + hv / 2) / k, W / k, H / k], false, dur);
  }
  /** 확대 정도는 그대로 두고 화면을 dy px 만큼 옮긴다 (양수: 지도 내용이 위로). 바닥 시트가 올라오고 내려갈 때 쓴다 */
  panBy(dx, dy, dur = 260) {
    if (!this.vb || !this.size[0] || (!dx && !dy)) return;
    const [W, H] = this.size, base = this.moving && this.target0 ? this.target0 : this.vb;
    const k = Math.min(W / base[2], H / base[3]);
    this.animateTo([base[0] + dx / k, base[1] + dy / k, base[2], base[3]], false, dur);
  }
  animateTo(vb, instant, dur = 420) {
    this.target0 = vb;
    cancelAnimationFrame(this.raf);
    const from = this.vb;
    if (!from || instant || !(dur > 0) || reduceMotion.matches || !this.size[0]) { this.setVb(vb); this.settle(); return; } // dur 0: 0/0 = NaN 이 되지 않게 바로
    const t0 = performance.now(), D = dur;
    const lw0 = Math.log(from[2]), lw1 = Math.log(vb[2]);
    const c0 = [from[0] + from[2] / 2, from[1] + from[3] / 2], c1 = [vb[0] + vb[2] / 2, vb[1] + vb[3] / 2];
    const ratio = vb[3] / vb[2];
    this.moving = true; this.labels.classList.add('moving'); this.svg.classList.add('moving');
    const step = (now) => {
      const t = Math.max(0, Math.min(1, (now - t0) / D));
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const w = Math.exp(lw0 + (lw1 - lw0) * e), h = w * ratio;
      const cx = c0[0] + (c1[0] - c0[0]) * e, cy = c0[1] + (c1[1] - c0[1]) * e;
      this.setVb([cx - w / 2, cy - h / 2, w, h]);
      if (t < 1) this.raf = requestAnimationFrame(step); else { this.setVb(vb); this.settle(); }
    };
    this.raf = requestAnimationFrame(step);
  }
  settle() {
    this.moving = false;
    this.labels.classList.remove('moving'); this.svg.classList.remove('moving');
    if (this.points.length) this.renderDots();
    this.renderLabels();
    if (this.o.wide) this.renderLod();
  }
  // ── wide: 확대 정도별 자세히 보기 ──
  /** 보이는 범위에 걸친 다른 지역의 하위 경계를 정한다. 받을 파일은 그때만 받고(한 번 받은 파일은 다시 받지 않는다) 모두 준비되면 한 번에 그린다 */
  renderLod() {
    const st = this.st, vb = this.vb;
    if (!st || !vb || !this.size[0]) return;
    const w = vb[2], view = [vb[0], vb[1], vb[0] + vb[2], vb[1] + vb[3]];
    const hit = (b) => b[0] < view[2] && b[2] > view[0] && b[1] < view[3] && b[3] > view[1];
    const on = this.lodUser;
    const sidos = on && w < LOD.sgg ? st.sido.features.filter((f) => (!st.s || f !== st.s) && hit(f.bbox)).map((f) => f.code) : [];
    const seq = ++this.lodSeq;
    Promise.all(sidos.map((c) => loadSgg(c).then((l) => [c, l]))).then(async (sl) => {
      if (seq !== this.lodSeq) return;
      let dongs = [];
      if (on && w < LOD.dong) {
        const cand = [];
        for (const [sc, l] of sl) for (const f of l.features) if (hit(f.bbox)) cand.push([sc, f]);
        if (st.level >= 1 && st.sgg) for (const f of st.sgg.features) if (f !== st.g && hit(f.bbox)) cand.push([st.s.code, f]);
        const cx = view[0] + w / 2, cy = view[1] + vb[3] / 2;
        const dist = (f) => Math.hypot((f.bbox[0] + f.bbox[2]) / 2 - cx, (f.bbox[1] + f.bbox[3]) / 2 - cy);
        dongs = cand.sort((a, b) => dist(a[1]) - dist(b[1])).slice(0, LOD.maxDong);
      }
      const dl = await Promise.all(dongs.map(([sc, f]) => loadDong(f.code).then((l) => [sc, f, l])));
      if (seq !== this.lodSeq) return;
      const key = sl.map((x) => x[0]).join() + '|' + dl.map((x) => x[1].code).join();
      if (key === this.lodKey) { this.queueLabels(); return; }
      this.lodKey = key;
      const sggF = [], dongF = [], frag = document.createDocumentFragment();
      for (const [sc, l] of sl) for (const f of l.features) {
        sggF.push(f);
        const p = this.regionPath(f, 'lodg', 'lod-g'); p.dataset.sido = sc; frag.appendChild(p);
      }
      for (const [sc, g, l] of dl) for (const f of l.features) {
        dongF.push(f);
        const p = this.regionPath(f, 'lodd', 'lod-d'); p.dataset.sido = sc; p.dataset.sgg = g.code; frag.appendChild(p);
      }
      this.gLod.replaceChildren(frag);
      this.lod = { sgg: sggF, dong: dongF };
      this.queueLabels();
    }).catch(() => {});
  }
  setVb(vb) {
    this.vb = vb;
    this.svg.setAttribute('viewBox', vb.map((v) => Math.round(v * 10000) / 10000).join(' '));
    this.placeOverlays();
  }
  /** 투영 좌표 → 지도 칸 안의 화면 좌표(px) */
  toPx(x, y) {
    const [W, H] = this.size, vb = this.vb;
    const k = Math.min(W / vb[2], H / vb[3]);
    return [(x - vb[0]) * k + (W - vb[2] * k) / 2, (y - vb[1]) * k + (H - vb[3] * k) / 2, k];
  }
  fromClient(cx, cy) {
    const r = this.svg.getBoundingClientRect(), [W, H] = this.size, vb = this.vb;
    const k = Math.min(W / vb[2], H / vb[3]);
    return [vb[0] + (cx - r.left - (W - vb[2] * k) / 2) / k, vb[1] + (cy - r.top - (H - vb[3] * k) / 2) / k];
  }
  onResize() {
    const r = this.stage.getBoundingClientRect();
    const sz = [Math.round(r.width), Math.round(r.height)];
    if (sz[0] === this.size[0] && sz[1] === this.size[1]) return;
    this.size = sz;
    if (!sz[0] || !sz[1] || !this.st) return;
    cancelAnimationFrame(this.raf);
    this.goal = this.target(); this.setVb(this.goal); this.settle();
  }

  // 한 번의 필터·경로 갱신에서 면, 점, 표식이 바뀌어도 마지막 배치만 측정한다.
  queueLabels() {
    if (!this.st || this.moving || this.labelFrame) return;
    this.labelFrame = requestAnimationFrame(() => {
      this.labelFrame = 0;
      if (!this.moving) this.renderLabels();
    });
  }

  markerBoxes() {
    const boxes = [];
    const dot = parseFloat(getComputedStyle(this.svg).getPropertyValue('--dot')) || 12;
    const add = (x, y, r) => {
      const [px, py] = this.toPx(x, y);
      boxes.push([px - r, py - r, px + r, py + r]);
    };
    for (const p of this.points) if (!p.clu) add(p.dx, p.dy, p === this.sel ? 16 : dot / 2 + 2);
    for (const c of this.clusters) add(c.cx, c.cy, 21); // 묶음 원(바깥 테 36px) + 여백 3px
    const origin = this.stage.getBoundingClientRect();
    const controls = this.root.parentElement?.querySelectorAll(':scope > .o-mleg, :scope > .mv-top .mv-side button') || [];
    for (const node of [...this.marks.children, this.legend, this.pinEl, ...this.stage.querySelectorAll('.lyinfo'), ...controls]) {
      if (node.hidden) continue;
      const r = node.getBoundingClientRect();
      if (r.width && r.height) boxes.push([r.left - origin.left, r.top - origin.top, r.right - origin.left, r.bottom - origin.top]);
    }
    return boxes;
  }

  renderLabels() {
    if (this.labelFrame) { cancelAnimationFrame(this.labelFrame); this.labelFrame = 0; }
    this.labels.replaceChildren();
    if (!this.st || !this.vb || !this.size[0] || !this.size[1]) return;
    const { level, g, d, sgg } = this.st;
    const { l, t, wv, hv } = this.inset();
    const [ox, oy, k] = this.toPx(0, 0);
    const left = (l - ox) / k, top = (t - oy) / k, right = left + wv / k, bottom = top + hv / k;
    const placed = [], markers = this.markerBoxes();
    const items = [];
    const add = (features, near, short = level === 0) => {
      // 고른 동, 면적이 큰 구역, 주변 구 순서. 보이는 조각이 없는 구역은 측정하지 않는다.
      for (const f of features.slice().sort((a, b) => (b === d) - (a === d) || b.area - a.area)) {
        const [x0, y0, x1, y1] = f.bbox;
        if (f === g || x1 <= left || x0 >= right || y1 <= top || y0 >= bottom) continue;
        const lab = el('span', 'rm-lab' + (near ? ' near' : f === d ? ' on' : ''));
        const name = short ? shortSido(f.name) : f.name;
        const nm = el('span', 'nm', name);
        lab.appendChild(nm);
        const count = !near && this.regionInfos?.get(f.code)?.count;
        if (count > 0) lab.appendChild(el('b', 'ct', numKo(count)));
        this.labels.appendChild(lab);
        items.push({ f, near, lab, nm });
      }
    };
    add(this.listAt().features, false);
    if (g) add(sgg.features, true);
    if (this.o.wide && this.lodUser) {
      const w = this.vb[2];
      if (this.st.s && w >= LOD.sggName) add(this.st.sido.features.filter((f) => f !== this.st.s), true, true); // 바깥 시·도 이름
      if (this.lod && w < LOD.sggName) add(this.lod.sgg, true, false);
      if (this.lod && w < LOD.dongName) add(this.lod.dong, true, false);
    }
    // 읽기와 쓰기를 분리해 라벨마다 레이아웃을 다시 계산하지 않는다.
    for (const item of items) {
      item.w = item.lab.offsetWidth; item.h = item.lab.offsetHeight;
      item.nameW = item.nm.offsetWidth; item.nameH = item.nm.offsetHeight;
    }
    for (const { f, near, lab, nm, w, h, nameW, nameH } of items) {
      const [cx, cy] = this.toPx(...f.lp);
      const y0 = Math.max(top, f.bbox[1]), y1 = Math.min(bottom, f.bbox[3]);
      const inside = cx >= l && cx <= l + wv && cy >= t && cy <= t + hv;
      const spots = [];
      if (inside && !near) spots.push([cx, cy]);
      // 중심이 화면 밖인 이웃도 지도 안에 남은 부분에 이름을 놓는다.
      const scan = () => {
        const spans = [];
        for (const v of [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9]) {
          const span = widestSpan(f.rings, y0 + (y1 - y0) * v, left, right);
          // 이웃 구는 가장자리의 긴 가로선보다 화면에 남은 면의 중앙을 우선한다.
          if (span) spans.push({ ...span, score: span.w * (1 - Math.abs(v - 0.5) * 1.6) });
        }
        spans.sort((a, b) => b.score - a.score);
        for (const span of spans) {
          if ((near || !inside) && f !== d && (span.w * k < nameW * 0.7 || (y1 - y0) * k < nameH)) continue;
          const [x, y] = this.toPx(span.x, span.y);
          spots.push([x, y], [x - span.w * k * 0.24, y], [x + span.w * k * 0.24, y]);
        }
      };
      let best = null;
      const trySpot = ([x, y], width, height, compact) => {
        const bx = [x - width / 2 - 2, y - height / 2 - 2, x + width / 2 + 2, y + height / 2 + 2];
        if (bx[0] < l || bx[1] < t || bx[2] > l + wv || bx[3] > t + hv) return;
        const hit = (q) => bx[0] < q[2] && bx[2] > q[0] && bx[1] < q[3] && bx[3] > q[1];
        if (placed.some(hit)) return;
        // 좁은 동에서는 완전히 피할 수 없어도 묶음 숫자가 있는 중심부를 최대한 비운다.
        let overlap = 0;
        for (const q of markers) if (hit(q)) {
          overlap += (Math.min(q[2], bx[2]) - Math.max(q[0], bx[0])) * (Math.min(q[3], bx[3]) - Math.max(q[1], bx[1]));
        }
        if (!best || overlap < best.overlap) best = { x, y, bx, overlap, compact };
      };
      if (spots.length) trySpot(spots[0], w, h, false);
      // 중심이 묶음 원·점에 가리면 먼저 바로 위·아래·옆으로 비켜 본다 (동 안에서 가까운 자리)
      if (best?.overlap && inside && !near) {
        for (const [dx, dy] of [[0, -(h + 6)], [0, h + 6], [-(w * 0.6 + 6), 0], [w * 0.6 + 6, 0], [0, -(h * 2 + 8)], [0, h * 2 + 8]]) {
          const q = [cx + dx, cy + dy];
          if (inFeature(f, (q[0] - ox) / k, (q[1] - oy) / k)) trySpot(q, w, h, false);
          if (best?.overlap === 0) break;
        }
      }
      if (best?.overlap !== 0) {
        scan();
        for (const spot of spots) { trySpot(spot, w, h, false); if (best?.overlap === 0) break; }
        if (lab.lastChild !== nm && best?.overlap !== 0) {
          for (const spot of spots) { trySpot(spot, nameW, nameH, true); if (best?.overlap === 0) break; }
        }
      }
      if (!best || (near && best.overlap)) { lab.remove(); continue; }
      // 그래도 묶음 원·점·표식이 이름을 많이 가리면(고른 동 제외) 이름을 뺀다: 숫자·점이 먼저 읽히게
      if (best.overlap && f !== d && best.overlap > 0.15 * (best.bx[2] - best.bx[0]) * (best.bx[3] - best.bx[1])) { lab.remove(); continue; }
      if (best.compact) lab.lastChild.remove();
      lab.style.left = best.x + 'px'; lab.style.top = best.y + 'px';
      placed.push(best.bx);
    }
    this.roadNames(placed.concat(markers));
  }
  /** 동까지 확대했을 때 큰길(+ 자리가 남으면 이름 있는 작은 길) 이름을 길 방향으로 눕혀 적는다. 지역 이름과 겹치면 뺀다 */
  roadNames(placed) {
    const r = this.roads;
    if (!r || this.st.level < 3) return;
    const [W, H] = this.size, M = 6;
    const fs = Math.max(11, (parseFloat(getComputedStyle(this.labels).fontSize) || 12.5) * 0.84);
    const best = new Map();
    const dSel = this.st.d;
    for (const ln of r.named) {
      // 작은 길 이름은 고른 동 안을 지나는 길만 적는다
      if (!BIG_ROADS.has(r.cls[ln.c]) && dSel && !ln.pts.some((p) => inFeature(dSel, p[0], p[1]))) continue;
      const need = ln.n.length * fs * 1.02 + 18; // 이름이 들어갈 만큼 곧게 뻗은 구간이 있어야 적는다
      let run = [];
      const flush = () => {
        if (run.length < 2) { run = []; return; }
        const cum = [0];
        for (let i = 1; i < run.length; i++) cum.push(cum[i - 1] + Math.hypot(run[i][0] - run[i - 1][0], run[i][1] - run[i - 1][1]));
        const L = cum[cum.length - 1];
        if (L >= need) {
          const at = (s) => {
            let i = 1; while (i < cum.length - 1 && cum[i] < s) i++;
            const t = (s - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
            return [run[i - 1][0] + (run[i][0] - run[i - 1][0]) * t, run[i - 1][1] + (run[i][1] - run[i - 1][1]) * t];
          };
          const a = at(L / 2 - need / 2), b = at(L / 2 + need / 2), m = at(L / 2);
          const chord = Math.hypot(b[0] - a[0], b[1] - a[1]);
          const prev = best.get(ln.n);
          if (chord >= need * 0.9 && (!prev || ln.c < prev.c || (ln.c === prev.c && L > prev.L))) {
            let ang = Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI;
            if (ang > 90) ang -= 180; else if (ang < -90) ang += 180;
            best.set(ln.n, { n: ln.n, c: ln.c, L, x: m[0], y: m[1], ang });
          }
        }
        run = [];
      };
      for (const p of ln.pts) {
        const [px, py] = this.toPx(p[0], p[1]);
        if (px < M || py < M || px > W - M || py > H - M) flush(); else run.push([px, py]);
      }
      flush();
    }
    const list = [...best.values()].sort((a, b) => a.c - b.c || b.L - a.L);
    const max = Math.max(4, Math.round((W * H) / 26000));
    let n = 0;
    for (const q of list) {
      if (n >= max) break;
      const lab = el('span', 'rm-rlab' + (q.c <= 2 ? ' big' : ''), q.n);
      lab.style.left = q.x + 'px'; lab.style.top = q.y + 'px';
      lab.style.transform = `translate(-50%, -50%) rotate(${q.ang.toFixed(1)}deg)`;
      this.labels.appendChild(lab);
      const w = lab.offsetWidth, h = lab.offsetHeight, t = q.ang * Math.PI / 180;
      const bw = Math.abs(w * Math.cos(t)) + Math.abs(h * Math.sin(t)), bh = Math.abs(w * Math.sin(t)) + Math.abs(h * Math.cos(t));
      const bx = [q.x - bw / 2 - 2, q.y - bh / 2 - 2, q.x + bw / 2 + 2, q.y + bh / 2 + 2];
      if (placed.some((o) => bx[0] < o[2] && bx[2] > o[0] && bx[1] < o[3] && bx[3] > o[1])) { lab.remove(); continue; }
      placed.push(bx); n++;
    }
  }

  // ── 점 ──
  /** points: [{ id, lat, lng, key(등급), ... }] — 이미 거른 목록을 준다 */
  setPoints(points) {
    for (const p of points) if (p.x === undefined) { const [x, y] = project(p.lng, p.lat); p.x = x; p.y = y; }
    this.points = points;
    if (this.sel && !points.includes(this.sel)) this.selectPoint(null);
    this.renderDots();
  }
  /** 화면에서 겹치는 점(같은 자리이거나 점 크기보다 가까운 곳)은 묶음 가운데를 둘러 고리 모양으로 벌려 놓는다.
   *  opts.cluster 면 화면에서 26px 보다 가까운 점들을 32px 묶음 원(개수 표시)으로 바꾼다. 고른 점은 묶지 않는다 */
  layoutDots() {
    const k = this.vb && this.size[0] ? this.toPx(0, 0)[2] : 1;
    const dot = [5, 6, 14, 22][this.level] || 8; // 점 지름(px) — styles.css 의 --dot 와 같게
    const rank = { high: 4, mid: 3, capped: 2, low: 1, unknown: 0 };
    const list = this.points.slice().sort((a, b) => (rank[b.key] || 0) - (rank[a.key] || 0));
    this.clusters = [];
    // wide: 전국·시·도 단계이거나, 지금 단계의 맞춘 화면보다 크게 줌아웃했으면 고리로 펼치지 않고 묶음 원으로 (화면 기준 26px)
    const zoomedOut = !!(this.vb && this.goal && this.vb[2] > this.goal[2] * 1.6);
    if (this.st && ((this.o.cluster && this.st.level >= 2) || (this.o.wide && (this.st.level < 2 || zoomedOut || this.cluForce)))) {
      const near = 26 / k;
      for (const p of list) {
        p.clu = null;
        if (p === this.sel || p.mine) { p.dx = p.x; p.dy = p.y; continue; } // 내 사진은 묶음 개수·색에 넣지 않고 따로 점으로
        let g = null;
        for (const q of this.clusters) { if (Math.hypot(q.ax - p.x, q.ay - p.y) < near) { g = q; break; } }
        if (!g) this.clusters.push((g = { ax: p.x, ay: p.y, m: [] }));
        g.m.push(p);
      }
      this.clusters = this.clusters.filter((g) => {
        if (g.m.length === 1) { const p = g.m[0]; p.dx = p.x; p.dy = p.y; return false; }
        g.cx = g.m.reduce((t, x) => t + x.x, 0) / g.m.length; g.cy = g.m.reduce((t, x) => t + x.y, 0) / g.m.length;
        g.key = g.m[0].key; // 가장 막힌 등급의 색
        // 고른 점(24px)과 묶음 원(32px)이 겹치면 묶음 원을 고른 점 반대쪽으로 비켜 놓는다 (고른 점이 이긴다)
        const s = this.sel;
        if (s && s.x != null) {
          const ddx = g.cx - s.x, ddy = g.cy - s.y, d = Math.hypot(ddx, ddy), min = 36 / k;
          if (d < min) { const ux = d > 1e-9 ? ddx / d : 0, uy = d > 1e-9 ? ddy / d : -1; g.cx = s.x + ux * min; g.cy = s.y + uy * min; }
        }
        for (const p of g.m) { p.clu = g; p.dx = g.cx; p.dy = g.cy; }
        return true;
      });
      return;
    }
    const near = (dot + 4) / k; // 이보다 가까우면 겹친다
    const groups = [];
    for (const p of list) {
      p.clu = null;
      let g = null;
      for (const q of groups) { if (Math.hypot(q.cx - p.x, q.cy - p.y) < near) { g = q; break; } }
      if (!g) groups.push((g = { cx: p.x, cy: p.y, m: [] }));
      g.m.push(p);
      g.cx = g.m.reduce((t, x) => t + x.x, 0) / g.m.length; g.cy = g.m.reduce((t, x) => t + x.y, 0) / g.m.length;
    }
    // wide: 한 자리에 9곳 넘게 겹치면 큰 고리로 펼치지 않고 묶음 원(개수)으로 (예: 다른 구 화면 옆에 몰린 성동구 점)
    if (this.o.wide && !this.cluForce && groups.some((g) => g.m.length > 8)) { this.cluForce = true; try { this.layoutDots(); } finally { this.cluForce = false; } return; }
    for (const g of groups) {
      const n = g.m.length;
      if (n === 1) { const p = g.m[0]; p.dx = p.x; p.dy = p.y; continue; }
      const r = Math.max(dot * 0.62, (dot + 3) / (2 * Math.sin(Math.PI / n))) / k; // 이웃 점이 닿지 않는 반지름
      g.m.forEach((p, i) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n; p.dx = g.cx + Math.cos(a) * r; p.dy = g.cy + Math.sin(a) * r; });
    }
  }
  /** 묶음 원을 누르면: 그 묶음 범위로 확대한다 (한 변 약 250m 까지). 더 확대해도 벌어지지 않으면 opts.onCluster(목록), 없으면 가장 막힌 곳을 고른다 */
  openCluster(g) {
    if (!g || !this.vb) return;
    const xs = g.m.map((p) => p.x), ys = g.m.map((p) => p.y);
    let bb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const MIN = 0.22; // 투영 1단위 ≈ 1.1km → 약 250m
    const [W, H] = this.size, k = Math.min(W / this.vb[2], H / this.vb[3]);
    const spread = Math.max(bb[2] - bb[0], bb[3] - bb[1]) * k; // 지금 화면에서 묶음이 퍼진 정도(px)
    const zoomable = Math.min(this.vb[2], this.vb[3] * (W / H)) > MIN * 1.15 && spread * (this.vb[2] / MIN) > 26;
    if (!zoomable) { if (this.o.onCluster) this.o.onCluster(g.m.slice()); else this.selectPoint(g.m[0], true, 'click'); return; }
    const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2, w = Math.max(bb[2] - bb[0], MIN / 2), h = Math.max(bb[3] - bb[1], MIN / 2);
    bb = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
    this.animateTo(this.fit(bb, 0.6), false);
  }
  nearestCluster(cx, cy, radiusPx) {
    if (!this.clusters.length || !this.vb) return null;
    const [x, y] = this.fromClient(cx, cy), k = this.toPx(0, 0)[2], r = radiusPx / k;
    let best = null, bd = r * r;
    for (const g of this.clusters) { const d2 = (g.cx - x) ** 2 + (g.cy - y) ** 2; if (d2 < bd) { bd = d2; best = g; } }
    return best;
  }
  /** 목록에서 마우스를 올리거나 초점이 간 장소를 지도에서 살짝 밝힌다 */
  highlight(p) {
    if (!this.gHi) { this.gHi = svg('g', { class: 'rm-hi', 'aria-hidden': 'true' }); this.svg.insertBefore(this.gHi, this.gSel); }
    this.gHi.replaceChildren();
    const q = p && this.points.find((x) => x.id === p.id);
    if (!q || q.dx == null) return;
    const s = `M${r3(q.dx)} ${r3(q.dy)}h.0001`;
    this.gHi.append(svg('path', { class: 'ring', d: s }), svg('path', { class: 'dot c-' + q.key, d: s }));
  }
  renderDots() {
    this.layoutDots();
    const by = {}; let all = '', core = '';
    for (const p of this.points) {
      if (p.clu) continue;
      const s = `M${r3(p.dx)} ${r3(p.dy)}h.0001`;
      (by[p.key] || (by[p.key] = [])).push(s); all += s;
      if (p.mine) core += s; // 내 사진: 가운데에 흰 점
    }
    this.gDots.replaceChildren();
    if (all) {
      this.gDots.appendChild(svg('path', { class: 'halo', d: all }));
      for (const k of DOT_ORDER) if (by[k]) this.gDots.appendChild(svg('path', { class: 'dot c-' + k, d: by[k].join('') }));
      if (core) this.gDots.appendChild(svg('path', { class: 'core', d: core }));
    }
    // 묶음 원 (32px) + 개수
    this.cluLayer.replaceChildren();
    for (const g of this.clusters) {
      const s = `M${r3(g.cx)} ${r3(g.cy)}h.0001`;
      this.gDots.append(svg('path', { class: 'clu-halo', d: s }), svg('path', { class: 'clu c-' + g.key, d: s }));
      g.el = el('span', 'rm-cn c-' + g.key, String(g.m.length));
      this.cluLayer.appendChild(g.el);
    }
    this.placeClusters();
    this.drawSel();
    this.queueLabels();
  }
  nearestPoint(cx, cy, radiusPx) {
    if (!this.vb || !this.points.length) return null;
    const [x, y] = this.fromClient(cx, cy);
    const k = this.toPx(0, 0)[2], r = radiusPx / k;
    let best = null, bd = r * r;
    const rank = { high: 4, mid: 3, capped: 2, low: 1, unknown: 0 };
    for (const p of this.points) {
      if (p.clu) continue; // 묶음 원 안의 점은 묶음을 눌러 확대한 뒤 고른다
      const dx = p.dx - x, dy = p.dy - y, d2 = dx * dx + dy * dy;
      if (d2 < bd || (best && d2 === bd && rank[p.key] > rank[best.key])) { bd = d2; best = p; }
    }
    return best;
  }
  selectPoint(p, emit = true, how = '') {
    const was = this.sel;
    this.sel = p || null;
    if (this.o.cluster && was !== this.sel && this.points.length) this.renderDots(); else this.drawSel(); // 고른 점은 묶음에서 뺀다
    this.placeOverlays();
    if (was !== this.sel) this.queueLabels();
    if (emit && this.o.onPoint) this.o.onPoint(this.sel, how);
  }
  drawSel() {
    this.gSel.replaceChildren();
    if (!this.sel) { this.tip.hidden = true; return; }
    const s = `M${r3(this.sel.dx)} ${r3(this.sel.dy)}h.0001`;
    this.gSel.append(svg('path', { class: 'ring', d: s }), svg('path', { class: 'halo', d: s }), svg('path', { class: 'dot c-' + this.sel.key, d: s }));
    this.showTip(this.sel);
  }
  showTip(p) {
    const lines = this.o.pointTip ? this.o.pointTip(p) : [];
    if (!lines.length) { this.tip.hidden = true; return; }
    this.tip.replaceChildren(...lines.map((t, i) => el(i ? 'span' : 'b', '', t)));
    this.tip.hidden = false; this.tipFor = p;
    this.placeOverlays();
  }
  placeClusters() {
    if (!this.vb || !this.size[0]) return;
    for (const g of this.clusters) { if (!g.el) continue; const [px, py] = this.toPx(g.cx, g.cy); g.el.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`; }
  }
  placeOverlays() {
    if (!this.vb || !this.size[0]) return;
    const [W] = this.size;
    this.placeClusters();
    if (this.pin) {
      const [px, py] = this.toPx(this.pin[0], this.pin[1]);
      this.pinEl.style.transform = `translate(${px}px, ${py}px)`;
      this.pinEl.hidden = false;
    } else this.pinEl.hidden = true;
    const tp = this.tipFor;
    if (!this.tip.hidden && tp) {
      const [px, py] = this.toPx(tp.dx ?? tp.x, tp.dy ?? tp.y);
      const tw = this.tip.offsetWidth, th = this.tip.offsetHeight;
      const left = Math.max(4, Math.min(W - tw - 4, px - tw / 2));
      const top = py - th - 14 < 4 ? py + 14 : py - th - 14;
      this.tip.style.transform = `translate(${left}px, ${top}px)`;
    }
    if (this.o.onOverlays) this.o.onOverlays();
  }
  /** 점이 지도 칸 안에서 놓인 화면 위치(px). 지도 위에 띄우는 창의 자리를 잡을 때 쓴다 */
  pointPx(p) {
    if (!p || !this.vb || !this.size[0]) return null;
    const [px, py] = this.toPx(p.dx ?? p.x, p.dy ?? p.y);
    return [px, py];
  }

  // ── 핀 (판정 화면에서 고른 위치) ──
  setPin(ll) {
    this.pin = ll ? project(ll.lng, ll.lat) : null;
    this.placeOverlays(); this.queueLabels();
  }

  // ── 끌기·확대 ──
  /** 지금 보는 범위를 맞춘 화면(goal) 근처로 묶는다: 너무 멀리 가거나 너무 크게·작게 되지 않게 */
  clampVb(vb) {
    const g = this.goal || vb, ratio = vb[3] / vb[2];
    // wide: 가장 넓게는 대한민국 전체가 들어오는 폭, 가장 좁게는 약 130m. 가운데는 대한민국 범위 안(맞춘 화면 근처도 허용)
    const wide = this.o.wide, [W, H] = this.size, A = W && H ? W / H : 1;
    const minW = wide ? Math.max(Math.min(g[2] / 10, 0.12), 0.06) : Math.max(g[2] / 10, 0.06);
    const maxW = wide ? Math.max(KOREA[2] - KOREA[0], (KOREA[3] - KOREA[1]) * A) * 1.15 : g[2] * 2.2;
    let w = Math.min(Math.max(vb[2], minW), maxW);
    const h = w * ratio;
    const gcx = g[0] + g[2] / 2, gcy = g[1] + g[3] / 2, rx = g[2] * 0.75, ry = g[3] * 0.75;
    // wide: 화면이 대한민국 범위를 벗어나는 만큼은 화면의 20%까지만 (넓게 줄이면 대한민국이 가운데로 모인다)
    const span = (lo, hi, half, m) => { const a = lo + half - m, b = hi - half + m; return a <= b ? [a, b] : [(a + b) / 2, (a + b) / 2]; };
    const [x0, x1] = wide ? span(KOREA[0], KOREA[2], w / 2, w * 0.2) : [gcx - rx, gcx + rx];
    const [y0, y1] = wide ? span(KOREA[1], KOREA[3], h / 2, h * 0.2) : [gcy - ry, gcy + ry];
    const cx = Math.min(Math.max(vb[0] + vb[2] / 2, x0), x1), cy = Math.min(Math.max(vb[1] + vb[3] / 2, y0), y1);
    return [cx - w / 2, cy - h / 2, w, h];
  }
  /** 화면 좌표(cx, cy)에 있는 지점을 고정한 채 s 배로 범위를 바꾼다 (s < 1 이면 확대) */
  zoomAt(vb, cx, cy, s, mx = cx, my = cy) {
    const r = this.svg.getBoundingClientRect(), [W, H] = this.size;
    const k = Math.min(W / vb[2], H / vb[3]), ox = (W - vb[2] * k) / 2, oy = (H - vb[3] * k) / 2;
    const ux = vb[0] + (cx - r.left - ox) / k, uy = vb[1] + (cy - r.top - oy) / k;
    const k1 = k / s;
    return [ux - (mx - r.left - ox) / k1, uy - (my - r.top - oy) / k1, vb[2] * s, vb[3] * s];
  }
  gestureStart() {
    if (this.moving && !this.gesturing) { cancelAnimationFrame(this.raf); this.svg.classList.remove('moving'); }
    this.gesturing = true; this.moving = true; this.lodUser = true;
    this.labels.classList.add('moving'); this.stage.classList.add('dragging');
    this.hov.removeAttribute('d');
  }
  gestureEnd() {
    if (!this.gesturing) return;
    this.gesturing = false; this.stage.classList.remove('dragging');
    this.settle();
    this.autoUp();
  }
  /** wide: 손으로 줌아웃해 윗단계 지역이 화면에 거의 다 들어올 만큼 넓어지면 그 단계로 올라간다 (동 → 구 → 시·도 → 대한민국).
   *  고른 동·도로는 풀리고, 화면은 보던 그대로. 내려가는 것은 누를 때만이라 경계에서 오락가락하지 않는다 */
  autoUp() {
    const st = this.st;
    if (!this.o.wide || !st || !st.level || !this.vb || !this.size[0]) return;
    const w = this.vb[2], fw = (bb) => this.fit(bb, 0.06)[2];
    const box = (lv) => (lv === 3 ? st.g.bbox : lv === 2 ? (st.s.bbox[2] > st.s.bbox[0] ? st.s.bbox : st.sgg.bbox) : st.sido.bbox);
    const own = (lv) => (lv === 3 ? st.d.bbox : lv === 2 ? st.g.bbox : st.s.bbox);
    // 윗단계가 거의 다 들어오거나, 지금 지역보다 3.5배 넘게 넓게 보면 올라간다 (큰 도 안의 작은 구에서도 바로 풀리게)
    let n = st.level;
    while (n > 0 && (w > 0.75 * fw(box(n)) || w > 3.5 * (n === st.level && this.goal ? this.goal[2] : fw(own(n))))) n--;
    if (n < st.level) this.go(this.state().codes.slice(0, n), { keepView: true, auto: true });
  }
  onDown(e) {
    if (!this.vb || !this.size[0] || !this.svg.contains(e.target) || (e.pointerType === 'mouse' && e.button !== 0)) return;
    this.ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    if (this.ptrs.size === 1) { this.dragged = false; this.gest = { mode: 'pan', p0: [e.clientX, e.clientY], vb0: this.vb.slice(), on: false }; }
    else if (this.ptrs.size === 2) this.pinchBase();
  }
  pinchBase() {
    const [a, b] = [...this.ptrs.values()];
    this.gest = { mode: 'pinch', d0: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, m0: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], vb0: this.vb.slice(), on: true };
    this.dragged = true; this.gestureStart();
  }
  onMove(e) {
    if (!this.gest || !this.ptrs.has(e.pointerId)) return;
    this.ptrs.set(e.pointerId, [e.clientX, e.clientY]);
    const g = this.gest, [W, H] = this.size;
    if (g.mode === 'pan') {
      const dx = e.clientX - g.p0[0], dy = e.clientY - g.p0[1];
      if (!g.on) { if (Math.hypot(dx, dy) < 6) return; g.on = true; this.dragged = true; this.gestureStart(); }
      const k = Math.min(W / g.vb0[2], H / g.vb0[3]);
      this.setVb(this.clampVb([g.vb0[0] - dx / k, g.vb0[1] - dy / k, g.vb0[2], g.vb0[3]]));
    } else {
      const [a, b] = [...this.ptrs.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      // 두 손가락: 가운데 점을 따라 옮기고, 벌리기·오므리기는 실제 거리 변화보다 더 크게 반영한다(민감도 1.8 제곱)
      this.setVb(this.clampVb(this.zoomAt(g.vb0, g.m0[0], g.m0[1], Math.pow(g.d0 / d, PINCH_GAIN), m[0], m[1])));
    }
    e.preventDefault();
  }
  onUp(e) {
    if (!this.ptrs.delete(e.pointerId)) return;
    if (this.ptrs.size === 1 && this.gest && this.gest.mode === 'pinch') {
      const [p] = [...this.ptrs.values()];
      this.gest = { mode: 'pan', p0: p, vb0: this.vb.slice(), on: true }; // 한 손가락을 떼면 남은 손가락으로 계속 옮긴다
      return;
    }
    if (!this.ptrs.size) { this.gest = null; this.gestureEnd(); }
  }
  /**
   * 휠·트랙패드:
   * - 트랙패드 두 손가락 벌리기·오므리기(브라우저가 ctrlKey 를 붙여 보냄) → 확대·축소 (민감하게)
   * - 트랙패드 두 손가락 쓸기 → 옆·위아래로 이동
   * - 마우스 휠(줄 단위이거나 큰 정수 단위로 세로만 옴) → 확대·축소
   */
  onWheel(e) {
    if (!this.vb || !this.size[0] || !this.st) return;
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 33 : (e.deltaMode === 2 ? 400 : 1);
    const dx = e.deltaX * unit, dy = e.deltaY * unit;
    this.gestureStart();
    if (e.ctrlKey) {
      const s = Math.exp(Math.max(-1, Math.min(1, dy * 0.012)));
      this.setVb(this.clampVb(this.zoomAt(this.vb, e.clientX, e.clientY, s)));
    } else if (isMouseWheel(e)) {
      const s = Math.exp(Math.max(-1, Math.min(1, dy * 0.0025)));
      this.setVb(this.clampVb(this.zoomAt(this.vb, e.clientX, e.clientY, s)));
    } else {
      const [W, H] = this.size, k = Math.min(W / this.vb[2], H / this.vb[3]);
      this.setVb(this.clampVb([this.vb[0] + dx / k, this.vb[1] + dy / k, this.vb[2], this.vb[3]]));
    }
    clearTimeout(this.wheelT);
    this.wheelT = setTimeout(() => this.gestureEnd(), 160);
  }
  /** Safari(맥) 트랙패드 벌리기·오므리기는 wheel 대신 gesture 이벤트로 온다 */
  onGesture(e) {
    if (!this.vb || !this.size[0] || !this.st) return;
    e.preventDefault();
    if (e.type === 'gesturestart') { this.gestureStart(); this.gvb = this.vb.slice(); this.gxy = [e.clientX, e.clientY]; return; }
    if (e.type === 'gesturechange' && this.gvb) {
      this.setVb(this.clampVb(this.zoomAt(this.gvb, this.gxy[0], this.gxy[1], Math.pow(1 / (e.scale || 1), PINCH_GAIN))));
      return;
    }
    this.gvb = null; this.gestureEnd();
  }

  // ── 누르기 ──
  onHover(e) {
    if (this.moving) return;
    const p = this.st && this.st.level >= 2 ? (this.nearestCluster(e.clientX, e.clientY, 16) ? { clu: true } : this.nearestPoint(e.clientX, e.clientY, 12)) : null;
    if (p && p.clu === true) { this.svg.style.cursor = 'zoom-in'; this.hov.removeAttribute('d'); return; }
    if (p) { this.svg.style.cursor = 'pointer'; this.hov.removeAttribute('d'); if (!this.sel) this.showTip(p); return; }
    this.svg.style.cursor = '';
    if (!this.sel) this.tip.hidden = true;
    const t = e.target.closest && e.target.closest('[data-code]');
    if (t && t.getAttribute('d')) this.hov.setAttribute('d', t.getAttribute('d')); else this.hov.removeAttribute('d');
  }
  onClick(e) {
    if (this.dragged) { this.dragged = false; return; } // 끌어서 옮긴 뒤 손을 뗀 것은 누르기가 아니다
    if (!this.st) return;
    const touch = this.lastPointer !== 'mouse';
    const pickHere = this.o.mode === 'pick' && this.st.level === 3;
    // 전국·시도 화면에서는 점이 몰려 있어 누르면 확대가 먼저다. 점 고르기는 시·군·구부터
    if (!pickHere && this.points.length && this.st.level >= 2) {
      const g = this.nearestCluster(e.clientX, e.clientY, touch ? 22 : 16);
      if (g) { this.openCluster(g); return; }
      const p = this.nearestPoint(e.clientX, e.clientY, touch ? 22 : 12); // 손가락은 44px 안을 누르면 된다
      if (p) { this.selectPoint(p, true, 'click'); return; } // 같은 점을 다시 눌러도 그 점의 사진을 다시 연다
    }
    const t = e.target.closest && e.target.closest('[data-code]');
    if (!t) { if (this.sel) this.selectPoint(null); return; }
    this.activate(t.dataset.layer, t.dataset.code, e, t);
  }
  /** wide: 지금 보는 지역 밖을 눌렀을 때는 '시' 단위로 옮긴다.
   *  다른 시·도: 특별시·광역시·세종은 그 시·도(구 목록), 도는 누른 자리의 시·군 · 같은 도의 다른 시·군: 그 시·군 (동·읍·면으로 바로 가지 않는다)
   *  같은 특별시·광역시 안의 이웃 구·동: 지금과 같은 단계로 */
  crossGo(sc, gc, dc, e) {
    const { level, s, sido } = this.st;
    if (!sc) return;
    const f = sido.byCode.get(String(sc));
    const metro = !!f && /^(서울특별시|.+광역시|세종특별자치시)$/.test(f.name);
    if (metro) {
      if (s && s.code === String(sc) && gc) { this.go(level === 3 && dc ? [sc, gc, dc] : [sc, gc]); return; }
      this.go([sc]); return;
    }
    if (gc) { this.go([sc, gc]); return; }
    // 도 모양만 눌렀으면 누른 자리의 시·군을 찾아 그리로 (못 찾으면 그 도)
    const pt = e && e.clientX != null && (e.clientX || e.clientY) ? this.fromClient(e.clientX, e.clientY) : null;
    if (!pt) { this.go([sc]); return; }
    loadSgg(sc).then((l) => { const hit = findFeature(l, pt[0], pt[1], 1); this.go(hit ? [sc, hit.code] : [sc]); }).catch(() => this.go([sc]));
  }
  activate(layer, code, e, t) {
    const { level, s, g, d } = this.st;
    if (this.sel) this.selectPoint(null);
    if (this.o.base && (layer === 'up0' || (layer === 'up1' && this.o.base.codes.length >= 2))) return; // 바닥 지역 밖(이웃 구)으로는 옮겨 가지 않는다
    if (this.o.wide && (layer === 'up0' || layer === 'lodg' || layer === 'lodd')) {
      const sc = layer === 'up0' ? code : t && t.dataset.sido, gc = layer === 'lodg' ? code : (layer === 'lodd' && t ? t.dataset.sgg : null);
      this.crossGo(sc, gc, layer === 'lodd' ? code : null, e);
      return;
    }
    if (layer === 'up0') { this.go([code]); return; }
    if (layer === 'lodg' && t) { this.go([t.dataset.sido, code]); return; } // 덧그린 다른 시·도의 시·군·구
    if (layer === 'lodd' && t) { this.go([t.dataset.sido, t.dataset.sgg, code]); return; } // 덧그린 다른 시·군·구의 동
    if (layer === 'up1') { this.go([s.code, code]); return; }
    if (level === 0) this.go([code]);
    else if (level === 1) this.go([s.code, code]);
    else if (level === 3 && d && d.code === code && this.o.mode === 'pick') {
      if (!e) return;
      const [x, y] = this.fromClient(e.clientX, e.clientY);
      this.pin = [x, y]; this.placeOverlays();
      if (this.o.onPick) this.o.onPick(unproject(x, y));
    } else this.go([s.code, g.code, code]);
  }
}
