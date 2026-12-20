// 관제 대시보드 강수 예보: Open-Meteo 시간별 강수 (키 없음). 성동구청 근처 한 점의 좌표만 보낸다.
// 값은 기상 모델 격자 예보이며 관측소 실측이 아니다. 10분 동안은 다시 묻지 않는다. 실패하면 null (화면은 '예보 없음').
// 기준선
//  - 기상청: 시간당 30mm 이상 매우 강한 비(주의), 50mm 이상 위험 (2021 보도자료의 두 범주)
//  - 서울시 침수예보: 1시간 55mm(15분 20mm와 함께) · 침수경보: 시간당 72mm
//  - 호우주의보 수준: 3시간 60mm
const API = 'https://api.open-meteo.com/v1/forecast';
export const RAIN_PT = { lat: 37.563, lng: 127.037 }; // 성동구청 부근 (소수 셋째 자리)
export const TH = { warn: 30, danger: 50, floodWatch: 55, floodWarn: 72, h3: 60 };
export const REF_LINES = [
  { v: 30, name: '30 주의', src: '기상청', cls: 'warn' },
  { v: 50, name: '50 위험', src: '기상청', cls: 'danger' },
  { v: 55, name: '55 침수예보', src: '서울시', cls: 'flood' },
  { v: 72, name: '72 침수경보', src: '서울시', cls: 'flood2' },
];
const TTL = 10 * 60 * 1000;
let memo = null;

/** 서울 시각 'YYYY-MM-DDTHH:00' (지금 시각을 시 단위로 내림) */
export function seoulHour(t = Date.now()) {
  return new Date(t + 9 * 3600 * 1000).toISOString().slice(0, 13) + ':00';
}

/**
 * → { at(받은 시각 ms), now: { t, mm, prob }, hours: [{ t, mm, prob }] (다음 24시간), max, maxAt, sum24, max3, max3At }
 * hourly 값은 '그 시각까지 1시간' 합계다. 지금 시각 칸 = 지난 1시간.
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
  if (!h || !Array.isArray(h.time)) throw new Error('강수 예보 형식이 다릅니다');
  const now = seoulHour();
  const rows = h.time.map((t, i) => ({ t, mm: Math.max(0, Number(h.precipitation && h.precipitation[i]) || 0), prob: h.precipitation_probability ? h.precipitation_probability[i] : null }));
  const past = rows.filter((r) => r.t <= now);
  const cur = past.length ? past[past.length - 1] : { t: now, mm: 0, prob: null };
  const hours = rows.filter((r) => r.t > now).slice(0, 24);
  let max = 0, maxAt = '', sum24 = 0, max3 = 0, max3At = '';
  hours.forEach((r, i) => {
    sum24 += r.mm;
    if (r.mm > max) { max = r.mm; maxAt = r.t; }
    if (i >= 2) { const s = r.mm + hours[i - 1].mm + hours[i - 2].mm; if (s > max3) { max3 = s; max3At = r.t; } }
  });
  memo = { at: Date.now(), now: cur, hours, max, maxAt, sum24, max3, max3At };
  return memo;
}

/** 시간당 mm → 단계 { id, name, tag } */
export function rainStage(mm) {
  if (mm >= TH.danger) return { id: 'danger', name: '위험', tag: '50mm 이상' };
  if (mm >= TH.warn) return { id: 'warn', name: '주의', tag: '30mm 이상' };
  if (mm >= 15) return { id: 'strong', name: '강한 비', tag: '15~30mm' };
  if (mm >= 3) return { id: 'normal', name: '보통 비', tag: '3~15mm' };
  if (mm >= 0.1) return { id: 'weak', name: '약한 비', tag: '3mm 미만' };
  return { id: 'none', name: '비 없음', tag: '' };
}
export const mmText = (v) => `${v >= 10 ? Math.round(v) : (Math.round(v * 10) / 10).toFixed(1)}mm`;
export const hourText = (t) => (t ? `${Number(t.slice(11, 13))}시` : '');
