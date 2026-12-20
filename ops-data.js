// 관제 대시보드(ops.html) 전용 집계. data.js 를 읽기만 하고 고치지 않는다.
//  - 기간 거르기: 신고 한 건(신고번호)의 접수일로 신고 당시·처리 결과 사진을 함께 넣고 뺀다 (짝이 갈라지지 않게).
//  - 장소·자주 막힌 곳은 data.js buildPlaces · hotspots.js findHotspots 를 그대로 다시 부른다 (신고 당시 사진만 센다).
//  - 신고 전후 비교는 같은 신고번호 안에서만 짝짓는다 (data.js 의 pairsOf 와 같은 규칙. 내보내지 않아 여기서 다시 쓴다).
import { NEED, ORDER } from './ui.js';
import { buildPlaces } from './data.js';
import { findHotspots, SAME_SPOT_M } from './hotspots.js';

const zero = () => Object.fromEntries(ORDER.map((k) => [k, 0]));
const metres = (a, b) => {
  const k = Math.PI / 180, x = (b.lng - a.lng) * k * Math.cos((a.lat + b.lat) / 2 * k), y = (b.lat - a.lat) * k;
  return Math.hypot(x, y) * 6371000;
};
export const NEAR_M = SAME_SPOT_M; // 주변 신고를 셀 거리 (자주 막힌 곳과 같은 50m)

/** 신고번호 → 접수일(YYYYMMDD). 공개 목록 접수일이 있으면 그것, 없으면 신고 당시 사진 파일 날짜 중 가장 이른 날 */
const rdCache = new WeakMap();
export function reportDates(recs) {
  if (rdCache.has(recs)) return rdCache.get(recs);
  const pub = new Map(), at = new Map(), any = new Map();
  const minSet = (mp, k, d) => { if (d && (!mp.has(k) || d < mp.get(k))) mp.set(k, d); };
  for (const r of recs) {
    if (!r.rn) continue;
    if (r.rdate) pub.set(r.rn, r.rdate);
    if (r.k === '신고당시') minSet(at, r.rn, r.d);
    minSet(any, r.rn, r.d); // 처리 결과 사진만 있는 신고
  }
  const m = new Map();
  for (const k of any.keys()) m.set(k, pub.get(k) || at.get(k) || any.get(k));
  for (const [k, d] of pub) if (!m.has(k)) m.set(k, d);
  rdCache.set(recs, m);
  return m;
}
/** 자료의 마지막 접수일 (화면의 '지난 신고 기준') */
export function asOfDate(recs) {
  let max = '';
  for (const d of reportDates(recs).values()) if (d > max) max = d;
  for (const r of recs) if (!r.rn && r.d > max) max = r.d;
  return max;
}
export const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
export const fromYmd = (s) => new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8));

/**
 * 기간으로 거른 자료. F = { from: 'YYYYMMDD' | '', to: 'YYYYMMDD' | '' }
 * 반환: { recs, items, hot, places } — items[i] 는 recs[i] 와 같은 사진
 */
export function derive(sd, F) {
  if (!F.from && !F.to) return { recs: sd.recs, items: sd.items, hot: sd.hot, places: sd.places, all: true };
  const rd = reportDates(sd.recs);
  const recs = [], items = [];
  sd.recs.forEach((r, i) => {
    const d = (r.rn && rd.get(r.rn)) || r.d || '';
    if (!d || (F.from && d < F.from) || (F.to && d > F.to)) return;
    recs.push(r); items.push(sd.items[i]);
  });
  const hot = findHotspots(recs.filter((r) => r.k === '신고당시'));
  const places = buildPlaces(recs, hot);
  return { recs, items, hot, places, all: false };
}

/** 같은 신고의 신고 당시 → 처리 결과. 두 쪽 사진이 한 장씩인 신고만 비교한다. 막힘 단계: 상 3 · 중·덮개 2 · 하 1 */
const LEVEL = { high: 3, mid: 2, capped: 2, low: 1 };
export function pairStats(items) {
  const by = new Map();
  for (const it of items) {
    if (!it.rn || (it.k !== '신고당시' && it.k !== '처리결과')) continue;
    let r = by.get(it.rn); if (!r) by.set(it.rn, (r = { at: [], after: [] }));
    (it.k === '신고당시' ? r.at : r.after).push(it);
  }
  const out = { reports: by.size, both: 0, multi: 0, n: 0, better: 0, same: 0, worse: 0, unknown: 0, m: {}, needAt: 0, needAfter: 0 };
  for (const k of ORDER) out.m[k] = zero();
  for (const r of by.values()) {
    if (!r.at.length || !r.after.length) continue;
    out.both++;
    if (r.at.length !== 1 || r.after.length !== 1) { out.multi++; continue; }
    out.n++;
    const a = r.at[0].key, b = r.after[0].key;
    out.m[a][b]++;
    if (NEED.includes(a)) out.needAt++;
    if (NEED.includes(b)) out.needAfter++;
    const la = LEVEL[a], lb = LEVEL[b];
    if (la == null || lb == null) out.unknown++;
    else if (lb < la) out.better++; else if (lb > la) out.worse++; else out.same++;
  }
  return out;
}

/** 팀이 눈으로 매긴 시험 사진(hg)과 모델 판정 비교 */
export function aiStats(items) {
  let n = 0, same = 0, need = 0, needFound = 0, pred = 0, predOk = 0;
  const m = {}; for (const k of ORDER) m[k] = zero();
  for (const it of items) {
    if (!it.hg) continue;
    n++; if (it.hg === it.key) same++;
    m[it.hg][it.key]++;
    if (NEED.includes(it.hg)) { need++; if (NEED.includes(it.key)) needFound++; }
    if (NEED.includes(it.key)) { pred++; if (NEED.includes(it.hg)) predOk++; }
  }
  return { n, same, need, needFound, pred, predOk, m };
}

/** 월별 등급 구성 (사진 기준) */
export function monthStats(items) {
  const months = new Map();
  for (const it of items) {
    if (!it.d) continue;
    const ym = it.d.slice(0, 6);
    if (!months.has(ym)) months.set(ym, { ym, n: 0, c: zero() });
    const mo = months.get(ym); mo.n++; mo.c[it.key]++;
  }
  return [...months.values()].sort((a, b) => a.ym.localeCompare(b.ym));
}

/** 판단 불가 사유 (사진 기준) */
export function reasonStats(items) {
  const reasons = new Map(); let n = 0;
  for (const it of items) {
    if (it.key !== 'unknown') continue;
    n++;
    const list = it.why && it.why.length ? it.why.map((w) => w.replace(/\s*\(.*?\)\s*/g, '').trim()) : ['모델이 등급을 정하지 못함'];
    for (const r of list) reasons.set(r, (reasons.get(r) || 0) + 1);
  }
  return { n, list: [...reasons.entries()].sort((a, b) => b[1] - a[1]) };
}

/** 등급별 사진 수 */
export function gradeCount(items) {
  const c = zero();
  for (const it of items) c[it.key]++;
  return c;
}

/** 장소 둘레 NEAR_M 안의 신고 당시 신고 수 (신고번호 기준, 그 장소 자신 포함) */
export function nearCount(place, recs) {
  const rns = new Set();
  for (const r of recs) {
    if (r.src !== 'sd' || !r.located || r.k !== '신고당시' || !r.rn) continue;
    if (metres(place, r) <= NEAR_M) rns.add(r.rn);
  }
  return rns.size;
}

/** 동별 집계: [{ code, name, n, high, mid, target, done, assigned }] (target = 상·중) */
export function dongStats(places, statusOf) {
  const by = new Map();
  for (const p of places) {
    const code = p.codes && p.codes.dong; if (!code) continue;
    let a = by.get(code); if (!a) by.set(code, (a = { code, name: p.dong, n: 0, high: 0, mid: 0, target: 0, done: 0, assigned: 0 }));
    a.n++;
    if (p.key === 'high') a.high++;
    if (p.key === 'mid') a.mid++;
    if (p.key === 'high' || p.key === 'mid') {
      a.target++;
      const s = statusOf(p).s;
      if (s === 'done') a.done++; else if (s === 'assigned') a.assigned++;
    }
  }
  return [...by.values()];
}
