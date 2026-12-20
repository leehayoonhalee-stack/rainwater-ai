// 강수량: Open-Meteo (https://open-meteo.com, 키 없음, 브라우저에서 바로 부를 수 있음).
// 지금 지도에 그려진 지역(전국이면 시·도, 시·도 안이면 시·군·구, 시·군·구 안이면 동)의 이름 자리 한 점씩 좌표만 보낸다.
// 값은 기상 모델이 계산한 격자 값이며 관측소 실측이 아니다. 10분 동안은 다시 묻지 않는다.
// 기준은 rain-policy.js 하나 (관제 ops-rain.js 와 같다): 1시간 3mm 미만 약한 비 · 3~15mm 보통 비 ·
//   15~30mm 강한 비(점검 주의) · 30mm 이상 매우 강한 비(점검 위험) · 3시간 60mm 이상이면 점검 위험.
//   달빗의 점검 기준이며 기상청 특보가 아니다. 응답 값이 없으면 0mm 로 바꾸지 않고 '자료 없음'으로 둔다.
import { RAIN_STAGES, rainCheck, parseMm, swCachedAt } from './rain-policy.js';
const API = 'https://api.open-meteo.com/v1/forecast';
const TTL = 10 * 60 * 1000;
const cache = new Map();

// 범례용 (rain-policy.js 의 단계에서 '비 없음'만 뺀 것). tag: 점검 주의 · 점검 위험
export const RAIN_LEVELS = RAIN_STAGES.filter((s) => s.id !== 'none')
  .map((s) => ({ id: s.id, name: s.name, range: s.range, ...(s.check ? { tag: s.check.replace('점검 ', '') } : {}) }));
/** mm1: 지난 1시간, mm3: 지난 3시간. 비가 거의 없거나(0.1mm 미만) 값이 없으면 null */
export function classify(mm1, mm3) {
  const c = rainCheck(parseMm(mm1), parseMm(mm3));
  if (!c) return null;
  if (c.stage.id === 'none' && !c.danger3) return null;
  const lv = c.stage.id === 'none' ? 'weak' : c.stage.id;
  return { lv, warn: c.level === 'warn', danger: c.level === 'danger', danger3: c.danger3 };
}

/**
 * pts: [{ code, lat, lng }] → { time: '2026-12-19T23:00', by: Map(code → { mm1, mm3 }) }
 * 한 번에 여러 좌표를 묻는다 (너무 많으면 나눠서). 실패하면 throw
 */
export async function fetchRain(key, pts) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.data;
  const by = new Map(); let time = '', cachedAt = 0;
  const hourNow = seoulNow().slice(0, 13) + ':00';
  for (let i = 0; i < pts.length; i += 60) {
    const part = pts.slice(i, i + 60);
    const q = new URLSearchParams({
      latitude: part.map((p) => p.lat.toFixed(3)).join(','),
      longitude: part.map((p) => p.lng.toFixed(3)).join(','),
      hourly: 'precipitation', past_hours: '3', forecast_hours: '1', timezone: 'Asia/Seoul',
    });
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 12000);
    let res;
    try { res = await fetch(`${API}?${q}`, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }); }
    finally { clearTimeout(t); }
    if (!res.ok) throw new Error(`강수량 응답 오류 (${res.status})`);
    const ca = swCachedAt(res); if (ca && (!cachedAt || ca < cachedAt)) cachedAt = ca;
    let js = await res.json();
    if (!Array.isArray(js)) js = [js];
    js.forEach((r, k) => {
      const h = r && r.hourly; if (!h || !Array.isArray(h.time)) return;
      // hourly 값은 '그 시각까지 1시간' 합계. 지금 시각보다 늦은 칸(다음 시각 예보)은 뺀다
      const now = seoulNow();
      const idx = h.time.map((tm, j) => j).filter((j) => h.time[j] <= now);
      const last = idx.slice(-3);
      if (!last.length) return;
      // 저장본(sw.js)이라 지금 시각 칸이 없으면 ‘지난 1시간’이 아니다 → 이 지역은 자료 없음
      if (h.time[last[last.length - 1]] < hourNow) return;
      const v = (j) => parseMm(h.precipitation && h.precipitation[j]); // 없는 값은 null (0mm 아님)
      const mm1 = v(last[last.length - 1]);
      if (mm1 == null) return; // 지금 시각 값이 없으면 이 지역은 '자료 없음'
      const vals = last.map(v);
      const mm3 = vals.some((x) => x == null) ? null : vals.reduce((s, x) => s + x, 0);
      if (h.time[last[last.length - 1]] > time) time = h.time[last[last.length - 1]];
      by.set(part[k].code, { mm1, mm3 });
    });
  }
  const data = { time, by, at: cachedAt || Date.now(), stale: !!cachedAt };
  cache.set(key, { at: cachedAt || Date.now(), data }); // 저장본은 다음에 바로 다시 묻는다
  return data;
}
/** 서울 시각 'YYYY-MM-DDTHH:MM' */
function seoulNow() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  return d.toISOString().slice(0, 16);
}

/** 예시 비: 모양 확인용 가짜 값 (지역 코드로 정해지는 값이라 볼 때마다 같다). 실제 강수가 아니다 */
export function demoRain(pts) {
  const by = new Map();
  const hash = (s) => {
    let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; // 비슷한 코드끼리도 고르게 흩어지게
    return (h >>> 0) / 4294967296;
  };
  const ranked = pts.map((p) => ({ p, r: hash(p.code) })).sort((a, b) => b.r - a.r);
  ranked.forEach(({ p, r }, i) => {
    let mm1, mm3;
    if (i === 0) { mm1 = 34.5; mm3 = 71; } // 매우 강한 비 → 위험
    else if (i === 1) { mm1 = 12; mm3 = 63; } // 1시간은 보통이지만 3시간 누적 60mm 넘음 → 위험
    else if (i === 2) { mm1 = 21; mm3 = 38; } // 강한 비 → 주의
    else if (r > 0.55) { mm1 = Math.round((3 + r * 10) * 10) / 10; mm3 = Math.round(mm1 * 2.4); }
    else if (r > 0.25) { mm1 = Math.round(r * 9) / 10 + 0.3; mm3 = Math.round(mm1 * 2.2 * 10) / 10; }
    else { mm1 = 0; mm3 = 0; }
    by.set(p.code, { mm1, mm3 });
  });
  return { time: seoulNow().slice(0, 13) + ':00', by, demo: true };
}
