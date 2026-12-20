// 관제 대시보드 작업 상태: 장소(주소)마다 대기 → 배정 → 완료, 담당 차량. 이 기기(localStorage)에만 저장한다.
// 실제 출동 기록이 아니라 이 화면에서 쓰는 작업 표시다. 다른 탭에서 바꾸면 storage 이벤트로 따라온다.
export const WORK_KEY = 'dalbit.ops.work.v1';
export const CARS = ['1호차', '2호차', '3호차'];
export const STATUS = { wait: '대기', assigned: '배정', done: '완료' };

function isIso(t) { return typeof t === 'string' && t.length <= 40 && !Number.isNaN(Date.parse(t)); }
const keyOf = (p) => (p && (p.addr || `${p.lat},${p.lng}`)) || '';
let st = load();
const subs = new Set();

/** 저장된 값을 그대로 믿지 않는다: 상태·차량·시각이 맞는 항목만 되살린다 */
function load() {
  const items = Object.create(null);
  let start = '';
  try {
    const v = JSON.parse(localStorage.getItem(WORK_KEY) || 'null');
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      if (isIso(v.start)) start = v.start;
      const src = v.items;
      if (src && typeof src === 'object' && !Array.isArray(src)) {
        for (const [k, it] of Object.entries(src)) {
          if (!k || k.length > 200 || !it || typeof it !== 'object' || Array.isArray(it)) continue;
          if (it.s !== 'assigned' && it.s !== 'done') continue;
          items[k] = { s: it.s, car: CARS.includes(it.car) ? it.car : '', t: isIso(it.t) ? it.t : '' };
        }
      }
    }
  } catch { /* 깨진 값은 버린다 */ }
  return { start, items };
}
function save() {
  if (!st.start) st.start = new Date().toISOString();
  try { localStorage.setItem(WORK_KEY, JSON.stringify(st)); } catch { /* 저장 못 해도 이번 화면에서는 쓴다 */ }
  for (const f of subs) f();
}
window.addEventListener('storage', (e) => { if (e.key === WORK_KEY) { st = load(); for (const f of subs) f(); } });

export const work = {
  key: keyOf,
  /** { s: 'wait' | 'assigned' | 'done', car, t(바뀐 시각 ISO) } */
  of(p) { const k = keyOf(p); return (k && Object.hasOwn(st.items, k) && st.items[k]) || { s: 'wait', car: '', t: '' }; },
  /** 여러 장소를 한꺼번에. car 를 주지 않으면 기존 담당을 둔다 (대기로 돌리면 담당을 지운다) */
  set(places, s, car) {
    const t = new Date().toISOString();
    for (const p of places) {
      const k = keyOf(p); if (!k) continue;
      if (s === 'wait') { delete st.items[k]; continue; }
      const cur = st.items[k] || {};
      const c = car !== undefined ? car : (cur.car || '');
      st.items[k] = { s, car: CARS.includes(c) ? c : '', t };
    }
    save();
  },
  setCar(places, car) {
    const t = new Date().toISOString();
    for (const p of places) {
      const k = keyOf(p); if (!k) continue;
      const cur = st.items[k] || { s: 'wait' };
      st.items[k] = { s: cur.s === 'wait' ? 'assigned' : cur.s, car: CARS.includes(car) ? car : '', t };
    }
    save();
  },
  /** 이번 주기 시작일 (처음 표시를 남긴 때). 없으면 '' */
  start: () => st.start,
  newCycle() { st = { start: new Date().toISOString(), items: Object.create(null) }; save(); },
  onChange(f) { subs.add(f); return () => subs.delete(f); },
};
