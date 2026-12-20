// 성동구 신고 사진 자료: 읽기 · 집계 · 장소(주소) 묶기 · 우선순위 점수
// 화면의 숫자는 모두 data/seongdong.json · data/seongdong_loc.json 에서 그 자리에서 센다.
//  - 사진 1장 = 기록 하나(sdRecord). 신고 한 건에 신고 당시·처리 결과 사진이 여러 장 있을 수 있다.
//  - 장소 = 같은 주소의 신고를 묶은 것. 지도 점·우선 목록·추천 경로는 장소 단위이고, 신고 당시 사진만 쓴다.
//  - 신고인 이름·연락처·신고 내용은 자료에 없고 보여 주지도 않는다.
// ui.js 를 import 하지 않는다 (ui.js 가 이 파일의 ACTION 을 쓸 수 있게 순환을 만들지 않는다).
import { loadIndex } from './map.js';
import { findHotspots, addrReports, radiusReports, hotSummary } from './hotspots.js';

const NEED = ['high', 'mid', 'capped']; // 점검 필요 판정 = 상 + 중 + 덮개 (ui.js NEED 와 같은 값)

/** 등급별 표시 이름과 권장 행동 — 시민 앱·관제·작업지시서·리포트가 모두 이 표를 쓴다.
 *  덮개는 설치 목적을 사진만으로 알 수 없어 '제거'를 권하지 않는다. */
export const ACTION = Object.freeze({
  high: Object.freeze({ label: '많이 막힘', action: '우선 현장 확인' }),
  mid: Object.freeze({ label: '일부 막힘', action: '정기 점검' }),
  low: Object.freeze({ label: '막힘 적음', action: '상태 관찰' }),
  capped: Object.freeze({ label: '덮개로 가려짐', action: '설치 목적 확인' }),
  unknown: Object.freeze({ label: '사진으로 확인 어려움', action: '재촬영·현장 확인' }),
});

export const SD_SGG = '11200'; // 성동구
const KO2KEY = { '상': 'high', '중': 'mid', '하': 'low', '마개': 'capped', '판단불가': 'unknown' };
const ORDER5 = ['high', 'mid', 'low', 'capped', 'unknown'];
const zero = () => Object.fromEntries(ORDER5.map((k) => [k, 0]));
export const nfc = (t) => String(t || '').normalize('NFC');
export const dateText = (d) => (d && d.length === 8 ? `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}` : '');

function normalise(x) {
  // 값이 빈 항목은 파일 이름(날짜_신고번호_구분_순번)에서 읽는다. 자모가 풀려(NFD) 저장된 이름도 있어 먼저 합친다.
  const f = nfc(x.f);
  const m = /^(\d{8})_신고(\d+)_(신고당시|처리결과)/.exec(f);
  return {
    f, key: KO2KEY[nfc(x.g)] || 'unknown', p: x.p, dc: x.dc, box: x.box, risk: x.risk, lvl: nfc(x.lvl), why: (x.why || []).map(nfc),
    d: x.d || (m ? m[1] : ''), rn: nfc(x.rn) || (m ? m[2] : ''), k: nfc(x.k) || (m ? m[3] : ''),
    hg: x.hg ? (KO2KEY[nfc(x.hg)] || null) : null,
  };
}

/** 같은 신고의 신고 당시 → 처리 결과 비교. 두 쪽 사진이 정확히 한 장씩인 신고만 센다.
 *  막힘 단계: 상 3 · 중·덮개 2 · 하 1. 어느 한쪽이라도 판단 불가면 따로 센다. */
const LEVEL = { high: 3, mid: 2, capped: 2, low: 1 };
const DIRECT = { high: 3, mid: 2, low: 1 }; // 상·중·하끼리만 직접 비교 (덮개·판단 불가는 따로)
function pairsOf(items) {
  const by = new Map();
  for (const it of items) {
    if (!it.rn || (it.k !== '신고당시' && it.k !== '처리결과')) continue;
    let r = by.get(it.rn); if (!r) by.set(it.rn, (r = { at: [], after: [] }));
    (it.k === '신고당시' ? r.at : r.after).push(it);
  }
  // direct: 신고 당시·처리 결과가 모두 상·중·하인 신고만 비교. other: 덮개 또는 판단 불가가 한쪽이라도 든 신고 수
  const out = { both: 0, n: 0, better: 0, same: 0, worse: 0, unknown: 0, direct: { n: 0, better: 0, same: 0, worse: 0 }, other: 0 };
  for (const r of by.values()) {
    if (!r.at.length || !r.after.length) continue;
    out.both++;
    if (r.at.length !== 1 || r.after.length !== 1) continue;
    out.n++;
    const a = LEVEL[r.at[0].key], b = LEVEL[r.after[0].key];
    if (a == null || b == null) out.unknown++;
    else if (b < a) out.better++; else if (b > a) out.worse++; else out.same++;
    const da = DIRECT[r.at[0].key], db = DIRECT[r.after[0].key];
    if (da == null || db == null) out.other++;
    else { out.direct.n++; if (db < da) out.direct.better++; else if (db > da) out.direct.worse++; else out.direct.same++; }
  }
  return out;
}

/** 전체 사진 집계 (리포트 화면) */
function aggregate(items) {
  const n = items.length, count = zero();
  const kinds = { '신고당시': { n: 0, c: zero() }, '처리결과': { n: 0, c: zero() } };
  const months = new Map(), reasons = new Map(), reports = new Set();
  let hgN = 0, hgSame = 0, hgNeed = 0, hgNeedFound = 0, hgPred = 0, hgPredOk = 0;
  for (const it of items) {
    count[it.key]++;
    if (kinds[it.k]) { kinds[it.k].n++; kinds[it.k].c[it.key]++; }
    if (it.d) {
      const ym = it.d.slice(0, 6);
      if (!months.has(ym)) months.set(ym, { ym, n: 0, c: zero() });
      const mo = months.get(ym); mo.n++; mo.c[it.key]++;
    }
    if (it.rn) reports.add(it.rn);
    if (it.key === 'unknown') {
      const list = it.why.length ? it.why.map((w) => w.replace(/\s*\(.*?\)\s*/g, '').trim()) : ['모델이 등급을 정하지 못함'];
      for (const r of list) reasons.set(r, (reasons.get(r) || 0) + 1);
    }
    if (it.hg) {
      hgN++; if (it.hg === it.key) hgSame++;
      if (NEED.includes(it.hg)) { hgNeed++; if (NEED.includes(it.key)) hgNeedFound++; }
      if (NEED.includes(it.key)) { hgPred++; if (NEED.includes(it.hg)) hgPredOk++; }
    }
  }
  return {
    n, count, need: NEED.reduce((s, k) => s + count[k], 0), highMid: count.high + count.mid, kinds, reports: reports.size, pairs: pairsOf(items),
    months: [...months.values()].sort((a, b) => a.ym.localeCompare(b.ym)),
    reasons: [...reasons.entries()].sort((a, b) => b[1] - a[1]),
    hg: { n: hgN, same: hgSame, need: hgNeed, needFound: hgNeedFound, pred: hgPred, predOk: hgPredOk },
  };
}

/** 성동구 사진 한 장 */
function sdRecord(it, i, loc, thumb) {
  const located = !!(loc && loc.prec && loc.prec !== 'none' && loc.lat != null && loc.lng != null);
  const dcode = located && loc.dcode ? String(loc.dcode) : null;
  const sgg = dcode ? dcode.slice(0, 5) : SD_SGG;
  return {
    id: 's' + i, src: 'sd', key: it.key, risk: it.risk, lvl: it.lvl, p: it.p, d: it.d, rn: it.rn, k: it.k, why: it.why[0], whys: it.why, box: it.box, dc: it.dc, f: it.f,
    thumb: thumb ? new URL('./data/thumbs/' + thumb.t, import.meta.url).href : null, ar: thumb ? thumb.w / thumb.h : 0,
    codes: { sido: sgg.slice(0, 2), sgg, dong: dcode }, located, lat: located ? loc.lat : null, lng: located ? loc.lng : null,
    addr: located ? nfc(loc.addr) : '', dong: located ? nfc(loc.dong) : '', prec: located ? loc.prec : 'none',
    // 공개 목록의 신고 종류·처리 상태·접수일 (신고인 정보·신고 내용은 자료에 없다)
    rtype: loc && loc.type ? nfc(loc.type) : '', rstat: loc && loc.status ? nfc(loc.status) : '', rdate: loc && loc.date ? loc.date : '',
  };
}

/** 내가 판정한 사진(IndexedDB 기록) → 지도에 올릴 기록 */
export function myRecord(it) {
  const L = it.loc || null;
  const located = !!(L && L.lat != null && L.lng != null);
  return {
    id: 'm' + it.id, myId: it.id, src: 'my', mine: true, mock: !!it.mock, key: it.gradeKey || 'unknown', p: it.prob, ts: it.ts, box: it.bbox, thumb: it.thumb,
    codes: (L && L.codes) || {}, located, lat: located ? L.lat : null, lng: located ? L.lng : null,
    addr: L ? [L.sido, L.sgg, L.dong].filter(Boolean).join(' ') : '', dong: L ? L.dong || '' : '', loc: L, item: it,
  };
}

// ───────────── 장소: 같은 주소의 신고를 하나로 ─────────────
// 대표 등급: 상 > 중 > 덮개 > 하 > 판단 불가 (같은 자리 신고 당시 사진 중 가장 막힌 판정)
const REP = { high: 4, mid: 3, capped: 2, low: 1, unknown: 0 };
// 목록 순서: 등급 → 우선 점수 → 최근 신고일 → 주소. 판단 불가(다시 확인)는 하보다 앞
export const RANK = { high: 4, mid: 3, capped: 2, unknown: 1, low: 0 };
/** 우선순위 산정 예시 (합 100점 이내). 운영 정책으로 검증한 위험 지수가 아니라, 같은 등급 안에서 순서를 가르는 규칙이다.
 *  AI 확신은 소수점 차이로 순서가 흔들리지 않게 세 단계(90% 이상 4점 · 70% 이상 2점 · 그 밖 0점)로만 센다. */
// 같은 날 한꺼번에 들어온 신고는 1건으로만 센다: 'reports' 는 이 주소의 서로 다른 신고일 수, 'hot' 은 여러 날 신고된 지역일 때만.
export const SCORE_PARTS = [
  ['grade', '등급'], ['reports', '이 주소 신고(서로 다른 날)'], ['hot', '여러 날 신고된 지역'], ['photos', '같은 판정 사진'], ['conf', 'AI 추정'],
];
const GRADE_PTS = { high: 65, mid: 30, capped: 15, unknown: 10, low: 0 };
function scoreOf(pl) {
  const r = pl.rep;
  const same = pl.at.filter((x) => x.key === r.key).length;
  const p = r.key === 'unknown' || r.p == null ? 0 : r.p;
  const parts = {
    grade: GRADE_PTS[r.key],
    reports: Math.min(2, Math.max(1, pl.days || 1) - 1) * 6,
    hot: pl.hot && pl.hot.multiDay ? 8 : 0,
    photos: Math.min(2, same - 1) * 3,
    conf: p >= 0.9 ? 4 : (p >= 0.7 ? 2 : 0),
  };
  return { parts, total: Object.values(parts).reduce((a, b) => a + b, 0) };
}
/** 같은 점수면 최근에 신고된 곳 → 주소 순 (동점이 남지 않게 마지막은 주소) */
export const byPriority = (a, b) => (RANK[b.key] - RANK[a.key]) || (b.score - a.score) || (b.last || '').localeCompare(a.last || '') || ((b.p || 0) - (a.p || 0)) || a.addr.localeCompare(b.addr);
const byFile = (a, b) => a.f.localeCompare(b.f);

/**
 * recs → 장소 목록. 순위·신고 수·날짜·반복 신고는 신고 당시 사진만으로 센다 (처리 결과 사진은 넣지 않는다).
 * 처리 결과 사진은 같은 신고번호(rn)의 신고 당시 사진과만 짝짓는다 (p.cases[i].after, p.repAfter).
 * hot: findHotspots 결과 (신고 당시 사진만으로 계산한 것)
 */
export function buildPlaces(recs, hot = []) {
  const hotOf = new Map();
  for (const h of hot) for (const r of h.reports) hotOf.set(r.rn, h);
  const by = new Map();
  for (const r of recs) {
    if (r.src !== 'sd' || !r.located) continue;
    const key = r.addr || `${r.lat},${r.lng}`;
    let p = by.get(key);
    if (!p) by.set(key, (p = { id: 'p' + by.size, place: true, addr: r.addr, dong: r.dong, codes: r.codes, at: [], afterAll: [] }));
    if (r.k === '신고당시') p.at.push(r);
    else if (r.k === '처리결과') p.afterAll.push(r); // 신고 당시·처리 결과가 아닌(구분 없는) 사진은 넣지 않는다
  }
  const out = [];
  for (const p of by.values()) {
    if (!p.at.length) continue; // 처리 결과 사진만 있는 곳은 지도·목록에 넣지 않는다
    p.at.sort((a, b) => (REP[b.key] - REP[a.key]) || ((b.p || 0) - (a.p || 0)) || byFile(a, b));
    // 신고번호별 기록: 신고 당시 사진이 있는 신고만. 처리 결과는 같은 신고번호의 사진만 붙인다 (파일 순서 첫 장이 기본)
    const cases = new Map();
    for (const r of p.at) {
      let c = cases.get(r.rn);
      if (!c) cases.set(r.rn, (c = { rn: r.rn, at: [], after: [], date: r.rdate || r.d || '', status: r.rstat, type: r.rtype }));
      c.at.push(r);
    }
    for (const r of p.afterAll) { if (!r.rn) continue; const c = cases.get(r.rn); if (c) c.after.push(r); } // 신고번호가 없으면 짝짓지 않는다
    for (const c of cases.values()) { c.after.sort(byFile); c.key = c.at[0].key; }
    p.cases = [...cases.values()].sort((a, b) => (REP[b.key] - REP[a.key]) || b.date.localeCompare(a.date) || a.rn.localeCompare(b.rn));
    const rep = p.at[0];
    const repCase = cases.get(rep.rn);
    p.rep = rep; p.repCase = repCase; p.repAfter = repCase.after[0] || null;
    p.key = rep.key; p.p = rep.p; p.lat = rep.lat; p.lng = rep.lng; p.codes = rep.codes; p.dong = rep.dong; // 동·좌표·코드는 모두 대표 신고 하나에서
    p.reports = cases.size; p.photos = p.at.length;
    const dates = p.cases.map((c) => c.date).filter(Boolean).sort();
    p.first = dates[0] || ''; p.last = dates[dates.length - 1] || '';
    p.days = new Set(dates).size; // 이 주소의 서로 다른 신고일 수 (같은 날 여러 건은 하루)
    p.addrReports = addrReports(p); // 이 주소 신고 = p.reports
    p.near = radiusReports(p, recs); // 반경 50m 신고 (대표 좌표 기준, 신고번호 수)
    p.status = repCase.status; p.rtype = repCase.type; p.date = repCase.date;
    p.hot = p.cases.map((c) => hotOf.get(c.rn)).find(Boolean) || null;
    const s = scoreOf(p); p.score = s.total; p.parts = s.parts;
    out.push(p);
  }
  return out.sort(byPriority);
}

// ───────────── 읽기 ─────────────
let sdPromise = null;
/** sd = { meta, items, recs, s(전체 집계), loc, locFailed(위치 자료를 받지 못함 → 장소 0곳은 '없음'이 아니라 '모름'), mapIndex, hot, places } */
export function loadSd() {
  if (sdPromise) return sdPromise;
  const get = async (path) => {
    const res = await fetch(new URL(path, import.meta.url));
    if (!res.ok) throw new Error(`자료를 받지 못했습니다 (${res.status})`);
    return res.json();
  };
  sdPromise = Promise.all([
    get('./data/seongdong.json'), get('./data/thumbs.json').catch(() => []),
    get('./data/seongdong_loc.json').catch(() => null), loadIndex().catch(() => null),
  ])
    .then(([raw, thumbs, loc, mapIndex]) => {
      const items = raw.items.map(normalise);
      const thumbBy = new Map(thumbs.map((t) => [nfc(t.f), t]));
      const reports = (loc && loc.reports) || {};
      const recs = items.map((it, i) => sdRecord(it, i, reports[it.rn], thumbBy.get(it.f)));
      const hot = findHotspots(recs.filter((r) => r.k === '신고당시')); // 반복 신고는 신고 당시 사진만으로 센다
      const places = buildPlaces(recs, hot);
      const counts = { photos: items.length, reports: new Set(items.map((x) => x.rn).filter(Boolean)).size, placeReports: places.reduce((t, p) => t + p.reports, 0), places: places.length, need: places.filter((p) => p.key === 'high' || p.key === 'mid').length };
      const hs = hotSummary(hot);
      counts.hotSpots = hs.spots; counts.multiDay = hs.multiDay; counts.hotAddrs = hs.addrs;
      return { meta: raw.meta || {}, items, recs, s: aggregate(items), loc: loc ? (loc.meta || {}) : null, locFailed: !loc, mapIndex, hot, places, counts, pipe: pipeline(recs, places) };
    });
  sdPromise.catch(() => { sdPromise = null; });
  // 위치 자료만 못 받았으면 다음 loadSd() 는 처음부터 다시 받는다 (‘다시 시도’)
  sdPromise.then((sd) => { if (sd.locFailed) sdPromise = null; }, () => {});
  return sdPromise;
}

/**
 * 자료 → 지도까지 단계별 수 (홈·지도 ⓘ, 관제가 같은 값을 쓴다). recs: sd.recs, places: sd.places
 * { photos(전체 사진), reports(서로 다른 신고), onsetPhotos(신고 당시 사진), locatedOnsetPhotos(위치가 확인된 신고 당시 사진),
 *   mappedReports(지도에 오른 신고), places(주소로 묶은 장소), routeTargets(추천 경로 대상: 성동구 안 상·중 장소) }
 */
export function pipeline(recs, places) {
  const sd = (recs || []).filter((r) => r.src === 'sd');
  const onset = sd.filter((r) => r.k === '신고당시');
  return {
    photos: sd.length,
    reports: new Set(sd.map((r) => r.rn).filter(Boolean)).size,
    onsetPhotos: onset.length,
    locatedOnsetPhotos: onset.filter((r) => r.located).length,
    mappedReports: (places || []).reduce((t, p) => t + p.reports, 0),
    places: (places || []).length,
    routeTargets: routeStops(places || []).length,
  };
}

/** 추천 경로에 넣을 장소: 성동구 안 상(·중). grades: ['high'] 또는 ['high', 'mid'] */
export function routeStops(places, grades = ['high', 'mid']) {
  return places.filter((p) => grades.includes(p.key) && p.codes.sgg === SD_SGG)
    .map((p) => ({ lat: p.lat, lng: p.lng, rank: p.key === 'high' ? 0 : 1, rec: p }));
}

/**
 * 지역 색의 진하기 (0~1): 상·중 비율(상은 중의 2배) × 개수 가중치(1 − e^(−n/10)).
 * a = { hm, hi, md, judged }
 */
export function heatOf(a) {
  if (!a.hm || !a.judged) return 0;
  return Math.min(1, ((2 * a.hi + a.md) / (2 * a.judged)) * (1 - Math.exp(-a.hm / 10)));
}

/** 카카오맵 길찾기 (좌표만 넣는다) */
export const kakaoTo = (lat, lng) => `https://map.kakao.com/link/to/${encodeURIComponent('빗물받이')},${(+lat).toFixed(6)},${(+lng).toFixed(6)}`;
