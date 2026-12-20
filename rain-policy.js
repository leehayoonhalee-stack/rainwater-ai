// 강수 표시·점검 기준 (시민 앱 rain.js 와 관제 ops-rain.js 가 같이 쓴다).
// 이 단계는 달빗의 '점검 준비 기준'이다. 기상청 특보·서울시 침수 예·경보를 받아 오지 않으므로 공식 발령처럼 쓰지 않는다.
//  - 비의 세기 표현은 기상청 '비의 강도' 구간(3 · 15 · 30mm/h)을 따른다.
//  - 점검 단계: 15mm/h 이상 '점검 주의', 30mm/h 이상 또는 3시간 60mm 이상 '점검 위험'.
//  - 값이 없거나 숫자가 아니면 0mm 로 바꾸지 않는다 (결측 ≠ 비 없음).

export const RAIN_POLICY_NOTE = '달빗 점검 기준 · 공식 특보 아님';
/** 시간당 mm 경계 */
export const RAIN_TH = Object.freeze({ weak: 0.1, normal: 3, strong: 15, heavy: 30, h3: 60 });

/** 세기 단계. tone 은 화면 색 (none · info · warn · danger) */
export const RAIN_STAGES = Object.freeze([
  Object.freeze({ id: 'none', name: '비 없음', range: '0.1mm 미만', tone: 'none', check: '' }),
  Object.freeze({ id: 'weak', name: '약한 비', range: '1시간 3mm 미만', tone: 'info', check: '' }),
  Object.freeze({ id: 'normal', name: '보통 비', range: '3~15mm', tone: 'info', check: '' }),
  Object.freeze({ id: 'strong', name: '강한 비', range: '15~30mm', tone: 'warn', check: '점검 주의' }),
  Object.freeze({ id: 'heavy', name: '매우 강한 비', range: '30mm 이상', tone: 'danger', check: '점검 위험' }),
]);
const BY_ID = Object.fromEntries(RAIN_STAGES.map((s) => [s.id, s]));

/** 응답 값 → mm 숫자 또는 null (없음·숫자 아님·음수). 0 은 0 그대로 */
export function parseMm(v) {
  let n;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string' && /^\s*\d+(\.\d+)?\s*$/.test(v)) n = Number(v); // 빈 칸·공백·true·[] 는 0 이 아니라 '없음'
  else return null;
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

/** 시간당 mm → 세기 단계. mm 이 null 이면 null (자료 없음) */
export function rainStage(mm) {
  if (mm == null || !Number.isFinite(mm)) return null;
  if (mm >= RAIN_TH.heavy) return BY_ID.heavy;
  if (mm >= RAIN_TH.strong) return BY_ID.strong;
  if (mm >= RAIN_TH.normal) return BY_ID.normal;
  if (mm >= RAIN_TH.weak) return BY_ID.weak;
  return BY_ID.none;
}

/**
 * 점검 단계: mm1(1시간), mm3(3시간 합, 없으면 null)
 * → { stage, level: 'none' | 'watch' | 'warn' | 'danger', name, danger3 }
 *   watch = 비는 오지만 점검 기준 아래, warn = 점검 주의, danger = 점검 위험
 */
export function rainCheck(mm1, mm3 = null) {
  const stage = rainStage(mm1);
  if (!stage) return null;
  const danger3 = mm3 != null && mm3 >= RAIN_TH.h3;
  let level = 'none';
  if (stage.id === 'heavy' || danger3) level = 'danger';
  else if (stage.id === 'strong') level = 'warn';
  else if (stage.id !== 'none') level = 'watch';
  const name = level === 'danger' ? '점검 위험' : level === 'warn' ? '점검 주의' : stage.name;
  return { stage, level, name, danger3 };
}

/** 참고선: 공식 기준 (이 서비스가 발령하지 않는다). 그래프에는 예보 범위 안의 선만 그린다 */
export const OFFICIAL_REFS = Object.freeze([
  Object.freeze({ v: 30, name: '30 매우 강한 비', src: '기상청 비의 강도', cls: 'warn' }),
  Object.freeze({ v: 55, name: '55 침수예보', src: '서울시 (참고)', cls: 'flood' }),
  Object.freeze({ v: 72, name: '72 침수경보', src: '서울시 (참고)', cls: 'flood2' }),
]);

export const mmText = (v) => (v == null || !Number.isFinite(v) ? '자료 없음' : `${v >= 10 ? Math.round(v) : (Math.round(v * 10) / 10).toFixed(1)}mm`);

/** sw.js 가 네트워크 실패 때 돌려준 강수 저장본이면 그 저장 시각(ms), 아니면 0. 받은 시각을 지금으로 고쳐 쓰지 않는다 */
export const swCachedAt = (res) => { const v = Number(res && res.headers && res.headers.get('x-sw-cached-at')); return Number.isFinite(v) && v > 0 ? v : 0; };
