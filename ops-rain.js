// 관제 대시보드 강수 예보: Open-Meteo 시간별 강수 (키 없음). 성동구청 인근 한 점의 좌표만 보낸다.
// 값은 그 한 점의 기상 모델 격자 예보다. 성동구 전체의 실측값이 아니다. 10분 동안은 다시 묻지 않는다.
// 단계·점검 기준은 rain-policy.js (시민 앱 rain.js 와 같은 기준). 공식 특보를 받아 오지 않으므로 발령처럼 표시하지 않는다.
// 응답에 값이 없는 시간은 0mm 로 바꾸지 않고 null 로 둔다 (missing 으로 센다).
import { parseMm, swCachedAt, rainStage, rainCheck, mmText, OFFICIAL_REFS, RAIN_TH, RAIN_POLICY_NOTE } from './rain-policy.js';

export { rainStage, rainCheck, mmText, OFFICIAL_REFS, RAIN_TH, RAIN_POLICY_NOTE };
const API = 'https://api.open-meteo.com/v1/forecast';
export const RAIN_PT = { lat: 37.563, lng: 127.037, name: '성동구청 인근' }; // 소수 셋째 자리
export const RAIN_SRC = '성동구청 인근 한 지점 모델 예보 (Open-Meteo)';
const TTL = 10 * 60 * 1000;
export const STALE_MS = 70 * 60 * 1000; // 마지막으로 받은 지 70분이 넘으면 '갱신 지연'
let memo = null;

/** 서울 시각 'YYYY-MM-DDTHH:00' (지금 시각을 시 단위로 내림) */
export function seoulHour(t = Date.now()) {
  return new Date(t + 9 * 3600 * 1000).toISOString().slice(0, 13) + ':00';
}

/**
 * → { at(받은 시각 ms · 저장본이면 저장한 시각), cached(네트워크 실패로 저장본을 씀), now: { t, mm|null, prob }, hours: [{ t, mm|null, prob }] (다음 24시간),
 *     missing(값 없는 시간 수), max, maxAt, sum24(값 있는 시간만), max3, max3At, firstAt(처음 0.1mm 이상인 시각), allZero }
 * hourly 값은 '그 시각까지 1시간' 합계다. 지금 시각 칸 = 지난 1시간.
 * 실패하면 throw. 마지막으로 받은 자료는 lastForecast() 로 본다.
 */
export async function fetchForecast(force = false) {
  if (!force && memo && Date.now() - memo.at < TTL) return memo;
  const q = new URLSearchParams({
    latitude: RAIN_PT.lat.toFixed(3), longitude: RAIN_PT.lng.toFixed(3),
    hourly: 'precipitation,precipitation_probability', past_hours: '1', forecast_hours: '25', timezone: 'Asia/Seoul',
  });
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 10000);
  let res;
  try { res = await fetch(`${API}?${q}`, { signal: ctl.signal, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' }); }
  finally { clearTimeout(timer); }
  if (!res.ok) throw new Error(`강수 예보 응답 오류 (${res.status})`);
  const js = await res.json();
  const h = js && js.hourly;
  if (!h || !Array.isArray(h.time) || !Array.isArray(h.precipitation)) throw new Error('강수 예보 형식이 다릅니다');
  const cachedAt = swCachedAt(res); // 저장본: 받은 시각을 지금으로 고쳐 쓰지 않는다 → rainState 가 ‘갱신 지연’
  memo = { ...summarize(h, seoulHour()), at: cachedAt || Date.now(), cached: !!cachedAt };
  return memo;
}
export const lastForecast = () => memo;

/** Open-Meteo hourly → 요약 (시험에서도 쓴다) */
export function summarize(h, now) {
  const rows = h.time.map((t, i) => ({ t, mm: parseMm(h.precipitation[i]), prob: h.precipitation_probability ? parseMm(h.precipitation_probability[i]) : null }));
  const past = rows.filter((r) => r.t <= now);
  const cur = past.length ? past[past.length - 1] : { t: now, mm: null, prob: null };
  const hours = rows.filter((r) => r.t > now).slice(0, 24);
  let max = null, maxAt = '', sum24 = 0, max3 = null, max3At = '', firstAt = '', missing = 0, valid = 0;
  hours.forEach((r, i) => {
    if (r.mm == null) { missing++; return; }
    valid++;
    sum24 += r.mm;
    if (max == null || r.mm > max) { max = r.mm; if (r.mm > 0) maxAt = r.t; }
    if (!firstAt && r.mm >= RAIN_TH.weak) firstAt = r.t;
    if (i >= 2 && hours[i - 1].mm != null && hours[i - 2].mm != null) {
      const s = r.mm + hours[i - 1].mm + hours[i - 2].mm;
      if (max3 == null || s > max3) { max3 = s; if (s > 0) max3At = r.t; }
    }
  });
  if (hours.length < 24) missing += 24 - hours.length;
  // 비 없음은 지난 1시간과 24시간 예보가 모두 있고 모두 0.1mm 미만일 때만 (결측 ≠ 0mm)
  const allZero = missing === 0 && valid > 0 && cur.mm != null && (max == null || max < RAIN_TH.weak) && cur.mm < RAIN_TH.weak;
  return { now: cur, hours, missing, valid, noData: valid === 0, max, maxAt, sum24: valid ? sum24 : null, max3, max3At, firstAt, allZero };
}

/**
 * 화면에 쓸 상태: { id, text } — 정상 0mm 와 응답 실패·결측·지연·오프라인을 구분한다.
 *  id: 'ok' | 'none'(비 없음) | 'fail'(받을 수 없음) | 'partial'(일부 누락) | 'stale'(갱신 지연) | 'offline' | 'loading'
 */
export function rainState(fc, { err = '', busy = false, online = true } = {}) {
  const hh = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  if (!fc) {
    if (busy) return { id: 'loading', text: '강수 예보 불러오는 중' };
    if (!online) return { id: 'offline', text: '오프라인 · 받은 강수 자료 없음' };
    return { id: 'fail', text: '강수 자료를 받을 수 없음' + (err ? ` (${err})` : '') };
  }
  if (!online) return { id: 'offline', text: `오프라인 · 마지막 자료 ${hh(fc.at)} 표시` };
  if (Date.now() - fc.at > STALE_MS || err || fc.cached) return { id: 'stale', text: `마지막 수신 ${hh(fc.at)} · 갱신 지연` };
  if (fc.noData) return { id: 'nodata', text: '강수 예보 값이 비어 있음 · 자료 없음' };
  if (fc.missing) return { id: 'partial', text: `일부 예보 누락 (${fc.missing}시간)` + (fc.now && fc.now.mm == null ? ' · 지난 1시간 값 없음' : '') };
  if (fc.now && fc.now.mm == null) return { id: 'partial', text: '지난 1시간 값 없음' };
  if (fc.allZero) return { id: 'none', text: '비 없음' };
  return { id: 'ok', text: '' };
}

export const hourText = (t) => (t ? `${Number(t.slice(11, 13))}시` : '');
