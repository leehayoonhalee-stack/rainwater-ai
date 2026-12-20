// 관제 대시보드 작업 상태: 장소(주소)마다 미배정 → 점검 배정 → 점검 완료, 담당 차량. 이 기기(localStorage)에만 저장한다.
// 실제 출동·민원 처리 기록이 아니라 과거 신고를 바탕으로 한 예방 점검 시연의 작업 표시다.
//  - 저장 결과를 숨기지 않는다: saveState() 로 저장됨 · 저장 실패 · 저장소 사용 불가(임시 사용)를 알린다.
//  - 점검 주기: 새 주기를 시작하면 이전 주기를 지우지 않고 보관한다 (CYCLES_KEY). 미완료 배정은 골라서 이월.
//  - 실행 취소: 마지막 변경 하나를 10초 안에 되돌린다.
//  - 다른 탭에서 바꾸면 storage 이벤트로 따라온다.
// v2: 현장 메모(notes)를 더하면서 키를 바꿨다. 업데이트 전부터 열려 있던 탭(v1 코드)은 v1 키에만 쓰므로
// 새 필드를 지우지 못한다. v2 가 없으면 v1 기록을 한 번 옮겨 온다 (v1 은 그대로 둔다).
export const WORK_KEY = 'dalbit.ops.work.v2';
export const CYCLES_KEY = 'dalbit.ops.cycles.v2';
const OLD_KEYS = { [WORK_KEY]: 'dalbit.ops.work.v1', [CYCLES_KEY]: 'dalbit.ops.cycles.v1' };
export const CARS = ['1호차', '2호차', '3호차'];
export const STATUS = { wait: '미배정', assigned: '점검 배정', done: '점검 완료' };
export const UNDO_MS = 10000;
// 보관 주기는 자동으로 잘라내지 않는다. 한도(백업 파일 한도와 같은 500개)에 닿으면 새 주기를 막고 백업·정리를 안내한다
export const MAX_CYCLES = 500;
export const LOG_KEY = 'dalbit.ops.log.v1';     // 최근 변경 기록 (교대 인수인계용, 이 기기에만)
export const META_KEY = 'dalbit.ops.meta.v1';   // 마지막 JSON 백업 시각 · 그 뒤 변경 수
const MAX_LOG = 50;
export const BACKUP_NUDGE = 5;                  // 마지막 백업 뒤 이만큼 바뀌면 '백업 권장'
/** 현장 조치 사유 (정해진 것만 저장한다) */
export const REASONS = Object.freeze([
  Object.freeze({ id: 'parked', name: '주차로 작업 불가' }),
  Object.freeze({ id: 'cover', name: '덮개 목적 확인 필요' }),
  Object.freeze({ id: 'broken', name: '시설 파손·타 부서 이관' }),
  Object.freeze({ id: 'normal', name: '현장 확인 정상' }),
]);
const REASON_IDS = new Set(REASONS.map((r) => r.id));
/** 현장 결과 (보류 사유): 고르면 그 장소는 '점검 배정(보류)'로 남고, 점검 완료하면 지운다. 주기를 넘길 때 이월 대상 */
export const OUTCOMES = Object.freeze([
  Object.freeze({ id: 'revisit', name: '주차로 재방문', short: '재방문' }),
  Object.freeze({ id: 'transfer', name: '파손 이관', short: '이관' }),
  Object.freeze({ id: 'check', name: '추가 확인', short: '추가 확인' }),
]);
const OUTCOME_IDS = new Set(OUTCOMES.map((x) => x.id));
export const outcomeOf = (id) => OUTCOMES.find((x) => x.id === id) || null;
export const NOTE_MAX = 80;
/**
 * 메모 정리: 줄바꿈·제어 문자를 없애고 80자까지. 개인정보가 들어가지 않게 전화번호 모양과 이메일은 지운다.
 * 반환: 정리한 글
 */
export function cleanMemo(t) {
  let s = String(t == null ? '' : t).normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ');
  // 국내형(010-…, 02-…)과 국가번호형(+82 10-…, +82-010-…, 82 2 …) 모두
  s = s.replace(/(?:\+?82[-\s.)]*0?\d{1,2}|\(?0\d{1,2}\)?)[-\s.]?\d{3,4}[-\s.]?\d{4}/g, '[번호 지움]');
  s = s.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[메일 지움]');
  return s.replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);
}
/** 현장 메모 묶음 검사. 반환 { notes, dropped } */
export function cleanNotes(src) {
  const notes = Object.create(null); let dropped = 0;
  if (src == null) return { notes, dropped };
  if (typeof src !== 'object' || Array.isArray(src)) return { notes, dropped: 1 };
  for (const [k, n] of Object.entries(src)) {
    if (!k || k.length > 200 || !n || typeof n !== 'object' || Array.isArray(n)) { dropped++; continue; }
    const r = Array.isArray(n.r) ? [...new Set(n.r.filter((x) => REASON_IDS.has(x)))] : [];
    const m = typeof n.m === 'string' ? cleanMemo(n.m) : '';
    if ((n.r !== undefined && !Array.isArray(n.r)) || (Array.isArray(n.r) && r.length !== n.r.length) || (n.m != null && typeof n.m !== 'string')) dropped++;
    if (!r.length && !m) continue;
    notes[k] = { r, m, t: isIso(n.t) ? n.t : '' };
  }
  return { notes, dropped };
}

const isIso = (t) => typeof t === 'string' && t.length <= 40 && !Number.isNaN(Date.parse(t));
const keyOf = (p) => (p && (p.addr || `${p.lat},${p.lng}`)) || '';
const newId = (iso) => 'c' + iso.replace(/[^0-9]/g, '').slice(0, 14);

/** 항목 묶음 검사: 상태·차량·시각이 맞는 것만 남긴다. 반환 { items, dropped } */
export function cleanItems(src) {
  const items = Object.create(null); let dropped = 0;
  if (!src || typeof src !== 'object' || Array.isArray(src)) return { items, dropped };
  for (const [k, it] of Object.entries(src)) {
    if (!k || k.length > 200 || !it || typeof it !== 'object' || Array.isArray(it) || (it.s !== 'assigned' && it.s !== 'done')) { dropped++; continue; }
    const x = keepExtra(it);
    Object.assign(x, { s: it.s, car: CARS.includes(it.car) ? it.car : '', t: isIso(it.t) ? it.t : '' });
    if (it.carried === true) x.carried = true;
    // 현장 결과: 모르는 값(더 새 버전)도 지우지 않고 둔다. 화면·집계는 아는 값만 쓴다
    if (typeof it.o === 'string' && it.o && it.o.length <= 20 && it.s === 'assigned') x.o = it.o;
    items[k] = x;
  }
  return { items, dropped };
}
// 항목 안의 모르는 칸(더 새 버전이 넣은 것)은 그대로 둔다 (상태를 바꿔도 남는다). JSON 으로 옮길 수 있는 값만, 항목당 8KB 까지
const ITEM_KNOWN = new Set(['s', 'car', 't', 'carried', 'o']);
const EXTRA_MAX = 8000;
function keepExtra(it) {
  const x = {}; let size = 0;
  if (!it) return x;
  for (const [k, v] of Object.entries(it)) {
    if (ITEM_KNOWN.has(k) || !k || k.length > 40 || k === '__proto__' || v === undefined || typeof v === 'function') continue;
    let j; try { j = JSON.stringify(v); } catch { continue; }
    if (j === undefined || size + j.length > EXTRA_MAX) continue;
    size += j.length; x[k] = JSON.parse(j);
  }
  return x;
}
const extraOf = keepExtra;
/** 상태를 바꾼 새 항목. 이월 표시는 완료 전까지, 현장 결과는 배정(보류) 동안만 남긴다 */
function nextItem(cur, s, car, t) {
  const it = keepExtra(cur);
  Object.assign(it, { s, car: CARS.includes(car) ? car : '', t });
  if (cur && cur.carried && s !== 'done') it.carried = true;
  if (cur && cur.o && s === 'assigned') it.o = cur.o;
  return it;
}
/** 지운 기록의 시각 (배정 해제·메모 지움). 합치기 때 옛 백업이 되살리지 않게 비교한다. { i: {주소: 시각}, n: {주소: 시각} } */
const GONE_MAX = 3000;
function cleanGone(v) {
  const g = { i: Object.create(null), n: Object.create(null) };
  if (!v || typeof v !== 'object' || Array.isArray(v)) return g;
  for (const w of ['i', 'n']) {
    const src = v[w];
    if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
    for (const [k, t] of Object.entries(src).slice(-GONE_MAX)) if (k && k.length <= 200 && isIso(t)) g[w][k] = t;
  }
  return g;
}
const copyGone = (g) => ({ i: Object.assign(Object.create(null), g.i), n: Object.assign(Object.create(null), g.n) });
function trimGone(m) { const ks = Object.keys(m); if (ks.length > GONE_MAX) for (const k of ks.slice(0, ks.length - GONE_MAX)) delete m[k]; }
function cleanCycle(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const start = isIso(v.start) ? v.start : '';
  const id = typeof v.id === 'string' && /^c\d{6,14}$/.test(v.id) ? v.id : (start ? newId(start) : '');
  if (!id) return null;
  return { id, start, end: isIso(v.end) ? v.end : '', items: cleanItems(v.items).items, notes: cleanNotes(v.notes).notes };
}

// ── 저장소 ──
let storageOk = true;
try { const k = WORK_KEY + '.probe'; localStorage.setItem(k, '1'); localStorage.removeItem(k); } catch { storageOk = false; }
let save = { s: storageOk ? 'saved' : 'unavailable', at: 0, err: '' };

/** v2 키가 비어 있으면 v1 기록을 한 번 옮긴다 (옛 탭이 쓰는 v1 은 지우지 않는다) */
function migrate(key) {
  try {
    if (localStorage.getItem(key) != null) return;
    const old = localStorage.getItem(OLD_KEYS[key]);
    if (old != null) localStorage.setItem(key, old);
  } catch { /* 옮기지 못하면 빈 기록으로 시작 */ }
}
migrate(CYCLES_KEY); migrate(WORK_KEY);
// 작업 기록에 이 코드가 모르는 칸(더 새 버전이 넣은 것)이 있으면 쓸 때 지우지 않고 그대로 둔다
const KNOWN_WORK = new Set(['id', 'start', 'items', 'notes', 'gone']);
function workJSON() {
  const extra = {};
  try {
    const o = JSON.parse(localStorage.getItem(WORK_KEY) || 'null');
    if (o && typeof o === 'object' && !Array.isArray(o)) for (const k of Object.keys(o)) if (!KNOWN_WORK.has(k)) extra[k] = o[k];
  } catch { /* 깨진 값은 덮어쓴다 */ }
  return JSON.stringify({ ...extra, id: st.id, start: st.start, items: st.items, notes: st.notes, gone: st.gone });
}
function loadCur() {
  try {
    const v = JSON.parse(localStorage.getItem(WORK_KEY) || 'null');
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const start = isIso(v.start) ? v.start : '';
      return { id: typeof v.id === 'string' && /^c\d{6,14}$/.test(v.id) ? v.id : (start ? newId(start) : ''), start, items: cleanItems(v.items).items, notes: cleanNotes(v.notes).notes, gone: cleanGone(v.gone) };
    }
  } catch { /* 깨진 값은 버린다 */ }
  return { id: '', start: '', items: Object.create(null), notes: Object.create(null), gone: cleanGone(null) };
}
function loadCycles() {
  try {
    const v = JSON.parse(localStorage.getItem(CYCLES_KEY) || '[]');
    if (Array.isArray(v)) return v.map(cleanCycle).filter(Boolean).slice(0, MAX_CYCLES);
  } catch { /* 깨진 값은 버린다 */ }
  return [];
}
let st = loadCur();
let cycles = loadCycles();

// ── 변경 기록 · 백업 안내 (보조 기록: 저장에 실패해도 작업 기록의 '저장됨' 판정에는 넣지 않는다) ──
const readJSON = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch { return d; } };
const cleanLog = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object' && isIso(x.t) && typeof x.k === 'string' && x.k.length <= 200)
  .map((x) => ({ t: x.t, k: x.k, a: String(x.a || '').slice(0, 40), b: String(x.b || '').slice(0, 40), l: String(x.l || '').slice(0, 60) })).slice(0, MAX_LOG) : []);
let log = cleanLog(readJSON(LOG_KEY, []));
let meta = (() => { const v = readJSON(META_KEY, {}); return { backupAt: isIso(v.backupAt) ? v.backupAt : '', since: Number.isInteger(v.since) && v.since >= 0 ? v.since : 0 }; })();
function writeAux() {
  if (!storageOk) return;
  try { localStorage.setItem(LOG_KEY, JSON.stringify(log)); localStorage.setItem(META_KEY, JSON.stringify(meta)); } catch { /* 보조 기록은 건너뛴다 */ }
}
const itemText = (it) => (!it ? STATUS.wait : it.s === 'done' ? STATUS.done + (it.car ? ` (${it.car})` : '') : (it.car || STATUS.assigned) + (it.o && outcomeOf(it.o) ? ` · ${outcomeOf(it.o).short}` : ''));
function addLog(entries) {
  if (!entries.length) return;
  const n = entries.length;
  // 여러 곳을 한 번에 바꾸면 한 줄로 묶는다 (기록이 일괄 처리로 밀려나지 않게). 백업 안내는 바뀐 장소 수로 센다
  if (n > 3) {
    const most = (f) => { const m = new Map(); for (const e of entries) m.set(e[f], (m.get(e[f]) || 0) + 1); return [...m.entries()].sort((x, y) => y[1] - x[1])[0][0]; };
    const all = (f) => { const u = [...new Set(entries.map((e) => e[f]))]; return u.length <= 3 ? u.join('·') : `${most(f)} 등`; };
    entries = [{ t: entries[0].t, k: `${entries[0].k} 외 ${n - 1}곳`, a: all('a'), b: all('b'), l: entries[0].l }];
  }
  log = [...entries, ...log].slice(0, MAX_LOG);
  meta.since += n;
  writeAux();
}
let undo = null; // { prev: Map(key → item|null), at, label, n }
const subs = new Set();
const emit = () => { for (const f of subs) f(); };

// 보관 주기(CYCLES_KEY)가 저장소와 다르면 true. 이 동안은 모든 저장이 보관 주기까지 함께 쓰고,
// 둘 다 성공해야만 '저장됨'이 된다 (작업 기록만 저장된 것을 '저장됨'으로 보이지 않게).
let cyclesDirty = false;
const errName = (e) => String((e && e.name) || e).slice(0, 40);
function ensureStart() {
  if (!st.start) { st.start = new Date().toISOString(); st.id = newId(st.start); }
  if (!st.id) st.id = newId(st.start);
}

/** 지금 상태를 저장. 성공하면 true. 실패해도 화면은 바뀐 상태를 쓰지만 '저장 실패'를 표시한다 */
function persist(withCycles = false) {
  ensureStart();
  if (withCycles) cyclesDirty = true;
  if (!storageOk) { save = { s: 'unavailable', at: Date.now(), err: '' }; return false; }
  save = { s: 'saving', at: Date.now(), err: '' };
  // 보관 주기를 먼저 쓴다. 보관 주기를 못 써도 작업 기록은 따로 시도하지만, 둘 다 돼야 '저장됨'
  // (새 주기·복원처럼 둘이 함께 바뀌는 일은 commitWhole 이 한 덩어리로 처리한다)
  let err = null;
  if (cyclesDirty) { try { localStorage.setItem(CYCLES_KEY, JSON.stringify(cycles)); cyclesDirty = false; } catch (e) { err = e; } }
  try { localStorage.setItem(WORK_KEY, workJSON()); } catch (e) { err = err || e; }
  save = err ? { s: 'failed', at: Date.now(), err: errName(err) } : { s: 'saved', at: Date.now(), err: '' };
  return !err;
}

/**
 * 주기 전체를 바꾸는 일(새 주기·복원)은 한 덩어리로: 보관 주기 → 작업 기록 순으로 쓰고,
 * 어느 하나라도 실패하면 저장소와 화면을 모두 바꾸기 전으로 되돌린다 (이전 주기를 잃지 않는다).
 * 반환 { ok, rolledBack, err }
 */
function commitWhole(mutate) {
  const prev = { st, cycles, undo, save: { ...save }, dirty: cyclesDirty };
  mutate();
  ensureStart();
  if (!storageOk) { cyclesDirty = true; save = { s: 'unavailable', at: Date.now(), err: '' }; return { ok: false, rolledBack: false, err: '' }; }
  let oldCyc = null;
  try { oldCyc = localStorage.getItem(CYCLES_KEY); } catch { /* 읽기 실패는 아래 쓰기에서 드러난다 */ }
  try {
    localStorage.setItem(CYCLES_KEY, JSON.stringify(cycles));
    try { localStorage.setItem(WORK_KEY, workJSON()); }
    catch (e) {
      // 작업 기록을 못 썼으면 보관 주기도 원래대로
      try { if (oldCyc == null) localStorage.removeItem(CYCLES_KEY); else localStorage.setItem(CYCLES_KEY, oldCyc); prev.restored = true; } catch { prev.restored = false; }
      throw e;
    }
    cyclesDirty = false;
    save = { s: 'saved', at: Date.now(), err: '' };
    return { ok: true, rolledBack: false, err: '' };
  } catch (e) {
    st = prev.st; cycles = prev.cycles; undo = prev.undo;
    // 보관 주기를 되돌려 쓰지 못했으면 저장소가 화면과 다르다 → 다음 저장 때 다시 쓴다
    cyclesDirty = prev.dirty || prev.restored === false;
    save = cyclesDirty || prev.save.s !== 'saved' ? { s: 'failed', at: Date.now(), err: errName(e) } : prev.save;
    return { ok: false, rolledBack: true, err: errName(e) };
  }
}

window.addEventListener('storage', (e) => {
  if (e.storageArea && e.storageArea !== localStorage) return;
  // key === null: 다른 탭에서 localStorage.clear()
  if (e.key === WORK_KEY || e.key === null) { st = loadCur(); undo = null; }
  if (e.key === CYCLES_KEY || e.key === null) { cycles = loadCycles(); cyclesDirty = false; }
  if (e.key === LOG_KEY || e.key === null) log = cleanLog(readJSON(LOG_KEY, []));
  if (e.key === META_KEY || e.key === null) { const v = readJSON(META_KEY, {}); meta = { backupAt: isIso(v.backupAt) ? v.backupAt : '', since: Number.isInteger(v.since) && v.since >= 0 ? v.since : 0 }; }
  if ([WORK_KEY, CYCLES_KEY, LOG_KEY, META_KEY, null].includes(e.key)) emit();
});

/** 항목이 지워졌으면 그 시각을 남기고, 다시 생기면 지운다 */
function markGone(k, had, t) {
  if (Object.hasOwn(st.items, k)) delete st.gone.i[k];
  else if (had) { delete st.gone.i[k]; st.gone.i[k] = t; trimGone(st.gone.i); }
}
function change(places, fn, label) {
  const prev = new Map();
  const t = new Date().toISOString();
  for (const p of places) {
    const k = keyOf(p); if (!k || prev.has(k)) continue;
    const had = Object.hasOwn(st.items, k);
    prev.set(k, had ? { ...st.items[k] } : null); fn(k);
    markGone(k, had, t);
  }
  undo = prev.size ? { prev, at: Date.now(), label, n: prev.size } : null;
  const ok = persist();
  addLog([...prev].map(([k, a]) => ({ t, k, a: itemText(a), b: itemText(st.items[k]), l: String(label || '').slice(0, 60) })).filter((x) => x.a !== x.b));
  emit();
  return { ok, n: prev.size };
}

export const work = {
  key: keyOf,
  /** { s: 'wait' | 'assigned' | 'done', car, t(바뀐 시각 ISO) } */
  of(p) { const k = keyOf(p); return (k && Object.hasOwn(st.items, k) && st.items[k]) || { s: 'wait', car: '', t: '' }; },
  /** 여러 장소를 한꺼번에. car 를 주지 않으면 기존 담당을 둔다 (미배정으로 돌리면 담당을 지운다). 반환 { ok(저장됨), n } */
  set(places, s, car, label = '') {
    const t = new Date().toISOString();
    return change(places, (k) => {
      if (s === 'wait') { delete st.items[k]; return; }
      const cur = st.items[k] || null;
      const c = car !== undefined ? car : ((cur && cur.car) || '');
      st.items[k] = nextItem(cur, s, c, t);
    }, label || STATUS[s]);
  },
  /** 장소마다 다른 결과를 한 번의 변경으로 (한 번에 되돌린다). list: [{ place, s, car }] */
  apply(list, label = '') {
    const t = new Date().toISOString();
    const to = new Map(list.map((x) => [keyOf(x.place), x]));
    return change(list.map((x) => x.place), (k) => {
      const x = to.get(k); if (!x) return;
      if (x.s === 'wait') { delete st.items[k]; return; }
      st.items[k] = nextItem(st.items[k] || null, x.s, x.car, t);
    }, label);
  },
  setCar(places, car) {
    const t = new Date().toISOString();
    return change(places, (k) => {
      const cur = st.items[k] || null;
      st.items[k] = nextItem(cur, cur ? cur.s : 'assigned', car, t);
    }, '담당 변경');
  },
  /** 현장 결과(보류 사유) 고르기. o 가 없으면 지운다. 고르면 '점검 배정(보류)'로 둔다 (담당은 그대로) */
  setOutcome(places, o, label = '현장 결과') {
    const t = new Date().toISOString();
    const v = OUTCOME_IDS.has(o) ? o : '';
    return change(places, (k) => {
      const cur = st.items[k] || null;
      if (!v) { if (cur && cur.o) { const it = { ...cur, t }; delete it.o; st.items[k] = it; } return; }
      const it = nextItem(cur, 'assigned', cur ? cur.car : '', t);
      it.o = v;
      st.items[k] = it;
    }, label);
  },
  /** 마지막 변경을 되돌릴 수 있으면 { label, n, left(ms) } */
  canUndo() { if (!undo) return null; const left = UNDO_MS - (Date.now() - undo.at); return left > 0 ? { label: undo.label, n: undo.n, left } : null; },
  undo() {
    if (!this.canUndo()) return { ok: false, n: 0, gone: true };
    const { prev } = undo; undo = null;
    const t = new Date().toISOString(), ent = [];
    for (const [k, it] of prev) { const had = Object.hasOwn(st.items, k); ent.push({ t, k, a: itemText(st.items[k]), b: itemText(it), l: '실행 취소' }); if (it) st.items[k] = it; else delete st.items[k]; markGone(k, had, t); }
    const ok = persist(); addLog(ent.filter((x) => x.a !== x.b)); emit();
    return { ok, n: prev.size };
  },
  /** 현장 조치 메모 { r: [사유 id], m: 메모, t } (없으면 빈 것) */
  note(p) { const k = keyOf(p); return (k && Object.hasOwn(st.notes, k) && st.notes[k]) || { r: [], m: '', t: '' }; },
  /** 현장 메모 저장. 반환 { ok, memo(정리된 글) } */
  setNote(p, { r = [], m = '' } = {}) {
    const k = keyOf(p); if (!k) return { ok: false, memo: '' };
    const old = this.note(p);
    const rr = [...new Set((r || []).filter((x) => REASON_IDS.has(x)))], mm = cleanMemo(m);
    const nt = new Date().toISOString();
    if (!rr.length && !mm) { if (Object.hasOwn(st.notes, k)) { delete st.gone.n[k]; st.gone.n[k] = nt; trimGone(st.gone.n); } delete st.notes[k]; }
    else { st.notes[k] = { r: rr, m: mm, t: nt }; delete st.gone.n[k]; }
    const ok = persist();
    const txt = (n) => [...n.r.map((id) => REASONS.find((x) => x.id === id).name), n.m ? '메모' : ''].filter(Boolean).join('·') || '없음';
    const a = txt(old), b = txt({ r: rr, m: mm });
    if (a !== b || old.m !== mm) addLog([{ t: new Date().toISOString(), k, a: a.slice(0, 40), b: b.slice(0, 40), l: '현장 메모' }]);
    emit();
    return { ok, memo: mm };
  },
  noteCount: () => Object.keys(st.notes).length,
  /** 최근 변경 기록 (최근 것부터) */
  log: (n = 20) => log.slice(0, n),
  /** 마지막 JSON 백업 { at, since(그 뒤 변경 수), nudge(백업 권장) } */
  backupInfo: () => ({ at: meta.backupAt, since: meta.since, nudge: meta.since >= BACKUP_NUDGE }),
  markBackup() { meta = { backupAt: new Date().toISOString(), since: 0 }; writeAux(); emit(); },
  /** 이번 주기 { id, start } */
  start: () => st.start,
  cycleId: () => st.id,
  /** 이번 주기 항목 수 */
  counts() { let assigned = 0, done = 0; for (const it of Object.values(st.items)) { if (it.s === 'done') done++; else assigned++; } return { assigned, done }; },
  /** 미완료 배정 (이월 후보) */
  openItems() { return Object.entries(st.items).filter(([, it]) => it.s === 'assigned').map(([k, it]) => ({ key: k, ...it })); },
  /** 새 주기: 지금 주기를 보관하고 시작. carry=true 면 미완료 배정을 새 주기로 넘긴다 */
  newCycle({ carry = false } = {}) {
    const now = new Date().toISOString();
    let carried = 0;
    if (cycles.length >= MAX_CYCLES) return { ok: false, rolledBack: true, err: `보관 주기가 ${MAX_CYCLES}개로 가득 찼습니다 · JSON 백업 후 정리가 필요합니다`, carried: 0, full: true };
    const r = commitWhole(() => {
      const old = st;
      if (old.start || Object.keys(old.items).length) {
        cycles = [{ id: old.id || newId(old.start || now), start: old.start, end: now, items: { ...old.items }, notes: { ...old.notes } }, ...cycles];
      }
      const items = Object.create(null), notes = Object.create(null);
      if (carry) {
        for (const [k, it] of Object.entries(old.items)) if (it.s === 'assigned') items[k] = { ...it, carried: true };
        // 이월하면 현장 메모(주차·이관 등)도 같이 넘긴다: 재방문 때 맥락이 끊기지 않게
        for (const [k, n] of Object.entries(old.notes)) if (!old.items[k] || old.items[k].s !== 'done') notes[k] = { ...n, r: [...n.r] };
      }
      carried = Object.keys(items).length;
      st = { id: newId(now), start: now, items, notes, gone: cleanGone(null) };
      undo = null;
    });
    emit();
    return { ...r, carried: r.rolledBack ? 0 : carried };
  },
  /** 보관한 주기 (최근 것부터) */
  cycles: () => cycles.slice(),
  retry() { const ok = persist(true); emit(); return ok; },
  onChange(f) { subs.add(f); return () => subs.delete(f); },
};

/** 저장 상태: { s: 'saved' | 'saving' | 'failed' | 'unavailable', at(ms), err } */
export const saveState = () => ({ ...save });

// ── 백업 · 복원 (ops-backup.js 가 화면을 맡는다) ──
export const BACKUP_APP = 'dalbit-ops';
export const BACKUP_VER = 1;
export function exportData() {
  return { app: BACKUP_APP, version: BACKUP_VER, exportedAt: new Date().toISOString(), note: '과거 신고 기반 점검 시연 · 이 기기 작업 기록', current: { id: st.id, start: st.start, items: { ...st.items }, notes: { ...st.notes }, gone: copyGone(st.gone) }, cycles: cycles.slice() };
}
/** 복원 전 검사. 반환 { ok, error, data, preview: { current: {assigned, done}, cycles, dropped } } */
export function checkBackup(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: 'JSON 객체가 아닙니다' };
  if (obj.app !== BACKUP_APP) return { ok: false, error: '달빗 관제 백업 파일이 아닙니다' };
  if (obj.version !== BACKUP_VER) return { ok: false, error: `지원하지 않는 백업 버전입니다 (${String(obj.version).slice(0, 10)})` };
  const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const cur = obj.current;
  if (!isObj(cur)) return { ok: false, error: '파일에 지금 주기(current) 기록이 없거나 형식이 틀렸습니다' };
  if (!isObj(cur.items)) return { ok: false, error: '지금 주기 항목(current.items) 형식이 틀렸습니다' };
  if (cur.start !== undefined && cur.start !== '' && !isIso(cur.start)) return { ok: false, error: '지금 주기 시작 시각 형식이 틀렸습니다' };
  if (cur.notes !== undefined && !isObj(cur.notes)) return { ok: false, error: '현장 메모(current.notes) 형식이 틀렸습니다' };
  if (!Array.isArray(obj.cycles)) return { ok: false, error: '보관한 주기(cycles) 형식이 틀렸습니다' };
  if (obj.cycles.length > 500) return { ok: false, error: '보관한 주기가 너무 많습니다' };
  const ci = cleanItems(cur.items);
  const start = isIso(cur.start) ? cur.start : '';
  const cn = cleanNotes(cur.notes);
  const current = { id: typeof cur.id === 'string' && /^c\d{6,14}$/.test(cur.id) ? cur.id : (start ? newId(start) : ''), start, items: ci.items, notes: cn.notes, gone: cleanGone(cur.gone) };
  let dropped = ci.dropped + cn.dropped, droppedCycles = 0;
  const cyc = [], seenCyc = new Set();
  for (const v of obj.cycles) {
    const c = cleanCycle(v);
    if (!c || seenCyc.has(c.id)) { droppedCycles++; continue; } // 같은 주기 id 가 두 번 들면 앞의 것만
    seenCyc.add(c.id);
    dropped += cleanItems(v.items).dropped + cleanNotes(v.notes).dropped;
    cyc.push(c);
  }
  const over = Math.max(0, cyc.length - MAX_CYCLES);
  let assigned = 0, done = 0;
  for (const it of Object.values(current.items)) { if (it.s === 'done') done++; else assigned++; }
  return { ok: true, data: { current, cycles: cyc.slice(0, MAX_CYCLES) }, preview: { current: { assigned, done }, notes: Object.keys(current.notes).length, start, cycles: Math.min(cyc.length, MAX_CYCLES), dropped, droppedCycles, over, exportedAt: isIso(obj.exportedAt) ? obj.exportedAt : '' } };
}
const tms = (t) => Date.parse(t || '') || 0;
const sameItem = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** 파일 쪽이 확실히 더 최근이면 1, 이 기기가 확실히 더 최근이면 -1, 시각이 없거나 같으면 0 (충돌: 이 기기 것을 둔다) */
const newer = (ft, mt) => { const a = tms(ft), b = tms(mt); return !a || !b || a === b ? 0 : a > b ? 1 : -1; };
/**
 * 합치기 계획: 장소마다 바뀐 시각(t)이 확실히 더 최근인 쪽을 남긴다. 시각이 없거나 같으면 이 기기 것을 둔다(충돌).
 * 지운 기록(gone)도 시각으로 비교한다: 이 기기에서 해제한 뒤의 옛 배정은 되살리지 않고, 파일에서 더 늦게 해제했으면 여기서도 지운다.
 * 보관 주기는 id 로 더하고, 더해서 한도(500)를 넘으면 합치지 않는다(blocked).
 * 반환 { items, notes, gone, cycles, add, upd, del, keep, conflict, noteAdd, noteUpd, cycAdd, otherCycle, blocked }
 */
export function mergePlan(checked) {
  const f = checked.data.current, fg = f.gone || cleanGone(null);
  const items = Object.assign(Object.create(null), st.items), notes = Object.assign(Object.create(null), st.notes);
  const gone = copyGone(st.gone || cleanGone(null));
  let add = 0, upd = 0, del = 0, keep = 0, conflict = 0, noteAdd = 0, noteUpd = 0;
  for (const [k, it] of Object.entries(f.items)) {
    const mine = st.items[k];
    if (!mine) {
      const g = gone.i[k];
      if (g) { const c = newer(it.t, g); if (c > 0) { items[k] = it; delete gone.i[k]; add++; } else if (c < 0) keep++; else conflict++; }
      else { items[k] = it; add++; }
      continue;
    }
    if (sameItem(mine, it)) continue;
    const c = newer(it.t, mine.t);
    if (c > 0) { items[k] = { ...extraOf(mine), ...it }; upd++; } // 이 기기에만 있는 확장 칸은 남긴다
    else if (c < 0) keep++; else conflict++;
  }
  // 파일에서 더 늦게 해제한 곳은 여기서도 해제
  for (const [k, t] of Object.entries(fg.i)) {
    const mine = items[k];
    if (mine && mine === st.items[k] && newer(t, mine.t) > 0) { delete items[k]; gone.i[k] = t; del++; }
    else if (!mine && newer(t, gone.i[k]) > 0) gone.i[k] = t;
  }
  for (const [k, n] of Object.entries(f.notes || {})) {
    const mine = st.notes[k];
    if (!mine) {
      const g = gone.n[k];
      if (!g || newer(n.t, g) > 0) { notes[k] = n; delete gone.n[k]; noteAdd++; }
    } else if (!sameItem(mine, n) && newer(n.t, mine.t) > 0) { notes[k] = n; noteUpd++; }
  }
  for (const [k, t] of Object.entries(fg.n)) {
    const mine = notes[k];
    if (mine && mine === st.notes[k] && newer(t, mine.t) > 0) { delete notes[k]; gone.n[k] = t; noteUpd++; }
  }
  trimGone(gone.i); trimGone(gone.n);
  const have = new Set(cycles.map((c) => c.id));
  if (st.id) have.add(st.id);
  const extra = [];
  for (const c of checked.data.cycles) if (!have.has(c.id)) { have.add(c.id); extra.push(c); }
  const blocked = cycles.length + extra.length > MAX_CYCLES;
  const all = blocked ? cycles.slice() : [...cycles, ...extra].sort((a, b) => tms(b.end || b.start) - tms(a.end || a.start));
  return { items, notes, gone, cycles: all, add, upd, del, keep, conflict, noteAdd, noteUpd, cycAdd: extra.length, otherCycle: !!(f.id && st.id && f.id !== st.id), blocked, over: blocked ? cycles.length + extra.length - MAX_CYCLES : 0 };
}
/** 합치기 실행 (한 덩어리로 저장, 실패하면 그대로). 반환 { ok, rolledBack, err, add, upd } */
export function mergeBackup(checked) {
  if (!checked || !checked.ok) return { ok: false, rolledBack: true, err: '' };
  const m = mergePlan(checked);
  if (m.blocked) return { ok: false, rolledBack: true, err: `보관 주기가 ${MAX_CYCLES}개를 넘습니다`, blocked: true, add: 0, upd: 0 };
  const before = st.items;
  const r = commitWhole(() => {
    // 지금 기록이 비어 있으면 파일의 주기 시작을 따른다
    const empty = !st.start && !Object.keys(st.items).length;
    st = { id: empty ? checked.data.current.id : st.id, start: empty ? checked.data.current.start : st.start, items: m.items, notes: m.notes, gone: m.gone };
    cycles = m.cycles;
    undo = null;
  });
  if (r.ok || !r.rolledBack) {
    const t = new Date().toISOString();
    const keys = new Set([...Object.keys(m.items), ...Object.keys(before)]);
    addLog([...keys].filter((k) => m.items[k] !== before[k]).map((k) => ({ t, k, a: itemText(before[k]), b: itemText(m.items[k]), l: '백업 합치기' })).filter((x) => x.a !== x.b));
  }
  emit();
  return { ...r, add: m.add, upd: m.upd, del: m.del };
}
/** checkBackup 결과로 덮어쓴다. 저장에 실패하면 아무것도 바꾸지 않는다. 반환 { ok, rolledBack, err } */
export function applyBackup(checked) {
  if (!checked || !checked.ok) return { ok: false, rolledBack: true, err: '' };
  const r = commitWhole(() => {
    st = { id: checked.data.current.id, start: checked.data.current.start, items: Object.assign(Object.create(null), checked.data.current.items), notes: Object.assign(Object.create(null), checked.data.current.notes || {}), gone: copyGone(checked.data.current.gone || cleanGone(null)) };
    cycles = checked.data.cycles.slice();
    undo = null;
  });
  emit();
  return r;
}
