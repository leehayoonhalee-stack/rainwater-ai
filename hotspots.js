// 신고 집중 지역: 위치가 확인된 성동구 신고 중 같은 자리(같은 주소 또는 50m 안)에 막힘 관련 신고가 2건 이상 모인 곳.
//  - '신고 집중 지역'(HOT_LABEL)은 공간적으로 모였다는 뜻일 뿐이다. 같은 날 한꺼번에 접수된 신고도 들어간다.
//  - '여러 날 신고된 지역'(MULTI_LABEL)은 그중 서로 다른 접수일이 2일 이상인 곳(multiDay)이다.
//  - 처리 뒤 다시 막혔는지(재발)는 자료로 확인할 수 없어 말하지 않는다.
//
// 규칙
//  1) 신고 한 건을 '막힘 관련'으로 보는 경우:
//     - 공개 목록의 신고 종류가 배수불량신고 또는 악취신고(빗물받이에 쌓인 찌꺼기 냄새)이거나,
//     - 그 신고의 사진 중 하나라도 모델이 상·중·덮개(청소 필요)로 판정했을 때.
//     파손신고만 있고 사진도 하·판단 불가뿐이면 막힘으로 치지 않는다.
//  2) '같은 자리': 주소가 같거나, 서로 50m 안(이어지면 한 묶음). 주소 좌표는 건물 자리라서
//     같은 길가 빗물받이라도 이웃 번지끼리 30~50m 떨어지는 일이 많아 50m 로 잡았다.
//  3) 막힘 관련 신고가 2건 이상인 묶음만 '신고 집중 지역'으로 표시한다. days(서로 다른 접수일 수) ≥ 2 이면 multiDay.
//  4) 평균 간격 = (마지막 접수일 − 첫 접수일) ÷ (접수일 가짓수 − 1). 모두 같은 날이면 간격을 말하지 않는다.
// 한계: 주소·접수일이 있는 신고는 공개 목록에 남은 최근 신고(위치 확인 54건)뿐이라 기간이 짧고 곳도 적다.
const CLOG_TYPES = new Set(['배수불량신고', '악취신고']);
const NEED_KEYS = new Set(['high', 'mid', 'capped']);
export const SAME_SPOT_M = 50;
export const HOT_LABEL = '신고 집중 지역';
export const MULTI_LABEL = '여러 날 신고된 지역';

const metres = (a, b) => {
  const k = Math.PI / 180, x = (b.lng - a.lng) * k * Math.cos((a.lat + b.lat) / 2 * k), y = (b.lat - a.lat) * k;
  return Math.hypot(x, y) * 6371000;
};
const day = (d) => (d && d.length === 8 ? Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6)) : NaN);

/** recs: data.js 의 성동구 사진 기록(sdRecord).
 *  반환: [{ lat, lng, n(막힘 관련 신고 수), first, last, days(서로 다른 접수일 수), multiDay(days ≥ 2), avg, addrs, dong, reports: [...] }] */
export function findHotspots(recs) {
  // 사진 → 신고 한 건
  const byRn = new Map();
  for (const r of recs) {
    if (r.src !== 'sd' || !r.located || !r.rn) continue;
    let s = byRn.get(r.rn);
    if (!s) byRn.set(r.rn, (s = { rn: r.rn, lat: r.lat, lng: r.lng, addr: r.addr, dong: r.dong, type: r.rtype, date: r.rdate || r.d, keys: new Set(), recs: [] }));
    s.keys.add(r.key); s.recs.push(r);
  }
  const reps = [...byRn.values()].filter((s) => CLOG_TYPES.has(s.type) || [...s.keys].some((k) => NEED_KEYS.has(k)));
  // 묶기 (union-find)
  const par = reps.map((_, i) => i);
  const find = (i) => (par[i] === i ? i : (par[i] = find(par[i])));
  for (let i = 0; i < reps.length; i++) {
    for (let j = i + 1; j < reps.length; j++) {
      if ((reps[i].addr && reps[i].addr === reps[j].addr) || metres(reps[i], reps[j]) <= SAME_SPOT_M) par[find(i)] = find(j);
    }
  }
  const groups = new Map();
  reps.forEach((s, i) => { const g = find(i); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(s); });
  const out = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.rn.localeCompare(b.rn));
    const dates = [...new Set(list.map((s) => s.date).filter(Boolean))].sort();
    const first = dates[0] || '', last = dates[dates.length - 1] || '';
    const avg = dates.length >= 2 ? (day(last) - day(first)) / 86400000 / (dates.length - 1) : null;
    const addrs = [...new Set(list.map((s) => s.addr).filter(Boolean))];
    out.push({
      lat: list.reduce((t, s) => t + s.lat, 0) / list.length, lng: list.reduce((t, s) => t + s.lng, 0) / list.length,
      n: list.length, first, last, days: dates.length, multiDay: dates.length >= 2, avg, addrs, dong: list[0].dong, reports: list,
    });
  }
  return out.sort((a, b) => b.n - a.n || (a.avg ?? 1e9) - (b.avg ?? 1e9));
}

/** 신고 집중 지역 요약: { spots(신고 집중 지역 수), multiDay(여러 날 신고된 지역 수), addrs(묶음에 든 주소 수), reports(묶음에 든 신고 수) } */
export function hotSummary(hot) {
  const addrs = new Set();
  let reports = 0, multiDay = 0;
  for (const h of hot || []) { for (const a of h.addrs) addrs.add(a); reports += h.n; if (h.multiDay) multiDay++; }
  return { spots: (hot || []).length, multiDay, addrs: addrs.size, reports };
}

/** 이 주소 신고: 같은 주소의 서로 다른 신고번호 수 (신고 당시 사진이 있는 신고만). place = data.js buildPlaces 의 장소 */
export function addrReports(place) {
  if (!place) return 0;
  if (Array.isArray(place.cases)) return place.cases.length;
  return place.reports || 0;
}

/** 반경 m 안 신고: 장소 대표 좌표에서 실제 m(기본 50m) 안에 있는 신고 당시 신고 수 (신고번호 기준, 그 장소 자신 포함).
 *  recs: sd.recs (성동구 사진 기록 전체; 신고 당시·위치 확인 사진만 센다) */
export function radiusReports(place, recs, m = SAME_SPOT_M) {
  if (!place || place.lat == null || place.lng == null) return 0;
  const rns = new Set();
  for (const r of recs || []) {
    if (r.src !== 'sd' || !r.located || r.k !== '신고당시' || !r.rn) continue;
    if (metres(place, r) <= m) rns.add(r.rn);
  }
  return rns.size;
}
