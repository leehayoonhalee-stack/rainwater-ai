// 성동구 길찾기: 예시 청소차 동선(미리 계산한 파일)과 추천 경로(브라우저에서 계산).
// 자료: data/route/11200_graph.json · 11200_sweep.json (tools/build_route_graph.py 가 OpenStreetMap 도로로 만든다)
//  - 그래프는 교차로를 꼭짓점으로 한 차도망이다. 일방통행은 무시하고 양방향으로 본다.
//  - 자동차전용도로(강변북로·동부간선도로 등)와 주차장 통로는 뺐다.
// 바깥 요청 없음: 같은 사이트의 파일만 읽는다.
import { project } from './map.js';

export const ROUTE_SGG = '11200';
export const SPEED_KMH = 15; // 가정: 노면청소차 평균 이동 속도 (청소하며 달리는 속도는 더 느릴 수 있다)
/** 출발점: 실제 차고지 정보가 없어 성동구청(고산자로 270)을 예시로 쓴다 */
export const DEPOT = { name: '성동구청(예시)', lat: 37.5634, lng: 127.0369 };

const BASE = new URL('./data/route/', import.meta.url);
const memo = new Map();
const getJson = (name) => {
  if (!memo.has(name)) {
    const p = fetch(new URL(name, BASE)).then((r) => { if (!r.ok) throw new Error(`경로 자료를 받지 못했습니다 (${r.status})`); return r.json(); });
    p.catch(() => memo.delete(name));
    memo.set(name, p);
  }
  return memo.get(name);
};

/** 예시 동선: 코스마다 투영 좌표 점 목록 (sgg: 시군구 코드, 기본은 성동구) */
export const loadSweep = (sgg = ROUTE_SGG) => getJson(`${sgg}_sweep.json`).then((s) => {
  if (s.ready) return s;
  const q = s.q || 1e5;
  for (const c of s.courses) {
    const pts = []; let X = 0, Y = 0;
    for (let i = 0; i < c.line.length; i += 2) {
      X = i ? X + c.line[i] : c.line[0]; Y = i ? Y + c.line[i + 1] : c.line[1];
      pts.push(project(X / q, Y / q));
    }
    c.pts = pts;
  }
  s.ready = true;
  return s;
});

/** 그래프 읽기 → 꼭짓점 좌표(경위도·투영), 이웃 목록(CSR), 길마다 모양 점 */
const graphs = new Map();
export function loadGraph(sgg = ROUTE_SGG) {
  if (graphs.has(sgg)) return graphs.get(sgg);
  const graphP = getJson(`${sgg}_graph.json`).then((g) => {
    const q = g.q || 1e5, [ox, oy] = g.o, N = g.n.length / 2;
    const lng = new Float64Array(N), lat = new Float64Array(N);
    for (let i = 0; i < N; i++) { lng[i] = (ox + g.n[2 * i]) / q; lat[i] = (oy + g.n[2 * i + 1]) / q; }
    const M = g.e.length, ea = new Int32Array(M), eb = new Int32Array(M), ew = new Float64Array(M), shape = new Array(M);
    const deg = new Int32Array(N + 1);
    g.e.forEach((row, i) => {
      ea[i] = row[0]; eb[i] = row[1]; ew[i] = row[2];
      // 사이 모양 점 (경위도)
      const mid = []; let X = Math.round(lng[row[0]] * q), Y = Math.round(lat[row[0]] * q);
      for (let k = 4; k < row.length; k += 2) { X += row[k]; Y += row[k + 1]; mid.push([X / q, Y / q]); }
      shape[i] = mid;
      deg[row[0] + 1]++; deg[row[1] + 1]++;
    });
    for (let i = 0; i < N; i++) deg[i + 1] += deg[i];
    const fill = deg.slice(0, N), nb = new Int32Array(2 * M), ne = new Int32Array(2 * M);
    for (let i = 0; i < M; i++) {
      nb[fill[ea[i]]] = eb[i]; ne[fill[ea[i]]++] = i;
      nb[fill[eb[i]]] = ea[i]; ne[fill[eb[i]]++] = i;
    }
    return { N, M, lng, lat, ea, eb, ew, shape, off: deg, nb, ne };
  });
  graphP.catch(() => graphs.delete(sgg));
  graphs.set(sgg, graphP);
  return graphP;
}

const metres = (lat1, lng1, lat2, lng2) => {
  const k = Math.PI / 180, x = (lng2 - lng1) * k * Math.cos((lat1 + lat2) / 2 * k), y = (lat2 - lat1) * k;
  return Math.hypot(x, y) * 6371000;
};
/** 가장 가까운 꼭짓점과 거리(m) */
export function snap(G, lat, lng) {
  let best = -1, bd = Infinity;
  for (let i = 0; i < G.N; i++) {
    const d = metres(lat, lng, G.lat[i], G.lng[i]);
    if (d < bd) { bd = d; best = i; }
  }
  return { v: best, d: bd };
}

/** 한 점에서 모든 꼭짓점까지 최단 거리 (다익스트라, 이진 힙) */
export function dijkstra(G, src) {
  const dist = new Float64Array(G.N).fill(Infinity), prevE = new Int32Array(G.N).fill(-1);
  const hv = [], hd = [];
  const push = (v, d) => {
    let i = hv.length; hv.push(v); hd.push(d);
    while (i) { const p = (i - 1) >> 1; if (hd[p] <= d) break; hv[i] = hv[p]; hd[i] = hd[p]; i = p; }
    hv[i] = v; hd[i] = d;
  };
  const pop = () => {
    const v = hv[0], lv = hv.pop(), ld = hd.pop();
    if (hv.length) {
      let i = 0; const n = hv.length;
      for (;;) {
        let c = 2 * i + 1; if (c >= n) break;
        if (c + 1 < n && hd[c + 1] < hd[c]) c++;
        if (hd[c] >= ld) break;
        hv[i] = hv[c]; hd[i] = hd[c]; i = c;
      }
      hv[i] = lv; hd[i] = ld;
    }
    return v;
  };
  dist[src] = 0; push(src, 0);
  while (hv.length) {
    const d0 = hd[0], u = pop();
    if (d0 > dist[u]) continue;
    for (let k = G.off[u]; k < G.off[u + 1]; k++) {
      const v = G.nb[k], e = G.ne[k], nd = d0 + G.ew[e];
      if (nd < dist[v]) { dist[v] = nd; prevE[v] = e; push(v, nd); }
    }
  }
  return { dist, prevE };
}

/** src 에서 dst 까지 지나는 점(경위도) — dijkstra(src) 결과로 거꾸로 따라간다 */
export function pathPts(G, sp, src, dst) {
  const out = [[G.lng[dst], G.lat[dst]]];
  let v = dst;
  while (v !== src) {
    const e = sp.prevE[v]; if (e < 0) break;
    const u = G.ea[e] === v ? G.eb[e] : G.ea[e];
    const mid = G.shape[e];
    // 모양 점은 ea → eb 순서. 지금은 v 에서 u 쪽으로 거꾸로 가므로 방향을 맞춘다
    if (G.ea[e] === u) for (let i = mid.length - 1; i >= 0; i--) out.push(mid[i]);
    else for (let i = 0; i < mid.length; i++) out.push(mid[i]);
    out.push([G.lng[u], G.lat[u]]);
    v = u;
  }
  return out.reverse();
}

/** 순서 정하기: 가장 가까운 곳부터(최근접 이웃) → 2-opt 로 꼬인 구간 풀기. start 는 고정, 끝은 열린 경로 */
function orderStops(D, start, ids) {
  const left = new Set(ids), seq = [];
  let cur = start;
  while (left.size) {
    let best = -1, bd = Infinity;
    for (const j of left) if (D[cur][j] < bd) { bd = D[cur][j]; best = j; }
    seq.push(best); left.delete(best); cur = best;
  }
  // 2-opt: seq[i..k] 를 뒤집어 짧아지면 바꾼다 (앞 점은 start 또는 seq[i-1])
  const at = (i) => (i < 0 ? start : seq[i]);
  for (let pass = 0, improved = true; improved && pass < 40; pass++) {
    improved = false;
    for (let i = 0; i < seq.length - 1; i++) {
      for (let k = i + 1; k < seq.length; k++) {
        const a = at(i - 1), b = seq[i], c = seq[k], d = k + 1 < seq.length ? seq[k + 1] : -1;
        const before = D[a][b] + (d >= 0 ? D[c][d] : 0);
        const after = D[a][c] + (d >= 0 ? D[b][d] : 0);
        if (after + 1e-6 < before) {
          for (let x = i, y = k; x < y; x++, y--) { const t = seq[x]; seq[x] = seq[y]; seq[y] = t; }
          improved = true;
        }
      }
    }
  }
  return seq;
}

/**
 * 추천 경로: stops = [{ lat, lng, rank(0 = 상, 1 = 중), ... }]
 * 상 지점을 모두 먼저 돌고, 그다음 중 지점을 돈다. 각 묶음 안에서는 최근접 이웃 + 2-opt.
 * opt.merge(기본 true): 같은 교차로로 붙는 지점을 한 번에 들른다. false 면 지점마다 따로 센다 (장소 수 = 방문 수)
 * 반환: { order: [{ stop, km(누적), min(누적) }], pts: [[x,y] 투영], km, skipped: [멀리 떨어져 못 잇는 지점] }
 */
export async function planRoute(stops, start = DEPOT, opt = {}) {
  const merge = opt.merge !== false;
  const G = await loadGraph();
  const depot = snap(G, start.lat, start.lng); // 출발점: 사용자가 지도에서 고른 곳, 없으면 성동구청(예시)
  // 같은 교차로로 붙는 지점은 한 번만 들른다 (등급은 높은 쪽)
  const byV = new Map(), skipped = [];
  for (const s of stops) {
    const sn = snap(G, s.lat, s.lng);
    if (sn.d > 300) { skipped.push(s); continue; } // 차도에서 300m 넘게 떨어진 점은 잇지 않는다
    const cur = merge ? byV.get(sn.v) : null;
    if (!cur) byV.set(merge ? sn.v : byV.size, { v: sn.v, rank: s.rank, items: [s] });
    else { cur.items.push(s); cur.rank = Math.min(cur.rank, s.rank); }
  }
  for (const n of byV.values()) n.items.sort((a, b) => a.rank - b.rank); // 대표(목록·순번에 보일 사진)는 등급이 높은 것
  const nodes = [{ v: depot.v, depot: true }, ...byV.values()];
  const sps = nodes.map((n) => dijkstra(G, n.v));
  const D = nodes.map((_, i) => nodes.map((m) => sps[i].dist[m.v]));
  const idsOf = (r) => nodes.map((n, i) => i).filter((i) => i && nodes[i].rank === r && Number.isFinite(D[0][i]));
  const hi = orderStops(D, 0, idsOf(0));
  const md = orderStops(D, hi.length ? hi[hi.length - 1] : 0, idsOf(1));
  const seq = [...hi, ...md];
  let m = 0, prev = 0;
  const pts = [], order = [];
  for (const j of seq) {
    m += D[prev][j];
    const leg = pathPts(G, sps[prev], nodes[prev].v, nodes[j].v);
    for (let i = pts.length ? 1 : 0; i < leg.length; i++) pts.push(project(leg[i][0], leg[i][1]));
    order.push({ stop: nodes[j], km: m / 1000, min: (m / 1000) / SPEED_KMH * 60 });
    prev = j;
  }
  const dp = project(G.lng[depot.v], G.lat[depot.v]);
  return { order, pts, km: m / 1000, skipped, depot: { x: dp[0], y: dp[1] } };
}
