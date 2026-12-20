// 자주 막힌 곳: 위치가 확인된 성동구 신고 중 같은 자리에서 막힘 신고가 되풀이된 곳을 찾는다.
//
// 규칙
//  1) 신고 한 건을 '막힘 관련'으로 보는 경우:
//     - 공개 목록의 신고 종류가 배수불량신고 또는 악취신고(빗물받이에 쌓인 찌꺼기 냄새)이거나,
//     - 그 신고의 사진 중 하나라도 모델이 상·중·덮개(청소 필요)로 판정했을 때.
//     파손신고만 있고 사진도 하·판단 불가뿐이면 막힘으로 치지 않는다.
//  2) '같은 자리': 주소가 같거나, 서로 50m 안(이어지면 한 묶음). 주소 좌표는 건물 자리라서
//     같은 길가 빗물받이라도 이웃 번지끼리 30~50m 떨어지는 일이 많아 50m 로 잡았다.
//  3) 막힘 관련 신고가 2건 이상인 묶음만 '자주 막힌 곳'으로 표시한다.
//  4) 평균 간격 = (마지막 접수일 − 첫 접수일) ÷ (접수일 가짓수 − 1). 모두 같은 날이면 간격을 말하지 않는다.
// 한계: 주소·접수일이 있는 신고는 공개 목록에 남은 최근 신고(위치 확인 54건)뿐이라 기간이 짧고 곳도 적다.
const CLOG_TYPES = new Set(['배수불량신고', '악취신고']);
const NEED_KEYS = new Set(['high', 'mid', 'capped']);
export const SAME_SPOT_M = 50;

const metres = (a, b) => {
  const k = Math.PI / 180, x = (b.lng - a.lng) * k * Math.cos((a.lat + b.lat) / 2 * k), y = (b.lat - a.lat) * k;
  return Math.hypot(x, y) * 6371000;
};
const day = (d) => (d && d.length === 8 ? Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6)) : NaN);

/** recs: dash.js 의 성동구 사진 기록(sdRecord). 반환: [{ lat, lng, n, first, last, days, avg, reports: [...] }] */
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
      n: list.length, first, last, days: dates.length, avg, addrs, dong: list[0].dong, reports: list,
    });
  }
  return out.sort((a, b) => b.n - a.n || (a.avg ?? 1e9) - (b.avg ?? 1e9));
}
