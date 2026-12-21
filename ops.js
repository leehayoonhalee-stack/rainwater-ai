// 달빗 관제 대시보드 (ops.html) — 과거 신고 기반 예방 점검 시연. 구청 담당자용 한 화면.
// 숫자는 모두 data/ 의 자료(성동구 과거 신고 사진의 AI 판정)와 이 기기의 작업 기록(localStorage)에서 그 자리에서 센다.
//  - '미배정'은 실제 미처리 민원 수가 아니라, 이 화면에서 아직 점검을 배정하지 않은 예방 점검 후보(주소) 수다.
//  - 장소·우선순위·추천 경로·신고 집중 지역은 신고 당시 사진만 쓴다. 처리 결과 사진은 같은 신고번호의 비교에만 쓴다.
//  - 일괄 처리는 지금 보이는 목록에서 고른 곳만, 미리보기로 확인한 뒤 실행하고 10초 동안 되돌릴 수 있다.
//  - 추천 경로 하나(차량 범위별)를 지도·목록 방문 번호·CSV·작업지시서가 같이 쓴다.
//  - 바깥 요청: Open-Meteo 강수(좌표만). 녹화 영상 시연은 실제 차량 영상이 아니다.
//  - 신고인 이름·연락처·신고 내용은 자료에 없고 보여 주지도 않는다.
import { $, el, GRADES, ORDER, NEED, chip, num, photoFrame, openPhoto, placeName, hubBack } from './ui.js';
import { loadSd, routeStops, heatOf, kakaoTo, dateText, SCORE_PARTS, SD_SGG, RANK, ACTION } from './data.js';
import { HOT_LABEL, MULTI_LABEL, addrReports, radiusReports } from './hotspots.js';
import { RegionMap, loadDong, project } from './map.js';
import { initLayers, minText } from './layers.js';
import { planRoute, SPEED_KMH, DEPOT } from './routes.js';
import { toCSV, printWorkOrder, printHTML, ROUTE_ASSUMPTIONS, csvCell } from './export.js';
import { downloadXlsx, csvTable } from './xlsx.js';
import { derive, pairStats, aiStats, monthStats, reasonStats, gradeCount, dongStats, asOfDate, ymd, fromYmd, NEAR_M } from './ops-data.js';
import { work, CARS, STATUS, saveState, UNDO_MS, REASONS, NOTE_MAX, cleanMemo, OUTCOMES, outcomeOf } from './ops-state.js';
import { splitByArea, mockForecast, MOCK, MOCK_NOTE, DRILL_STEPS, reportHTML, reportText } from './ops-extra.js';
import { fetchForecast, lastForecast, rainStage, rainCheck, rainState, mmText, hourText, OFFICIAL_REFS, RAIN_SRC, RAIN_POLICY_NOTE } from './ops-rain.js';
import { modal, toast } from './ops-ui.js';
import { downloadBackup, restoreBackup } from './ops-backup.js';
import { mountViewToggle } from './viewmode.js';
import { createJudge } from './ops-judge.js';
import { regionPanel, monthChart, monthLine, aiPanel, donutPanel } from './ops-insights.js';

hubBack(document.getElementById('hub-back')); // 머리 맨 왼쪽 ‘← 달빗 홈’ (따로 된 창이면 ‘닫기’)

const stamp = (iso) => { const d = new Date(iso); if (isNaN(d)) return ''; const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`; };
const hm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const SD_CODES = ['11', SD_SGG];
const MAP_HOME = ['11']; // 점검 지도 처음 화면: 서울특별시 (성동구 점·경로는 그 위에). 줌아웃하면 대한민국 전체
const SVGNS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const short = (p) => placeName(p.rep || p, true);
const pct = (a, b, d = 0) => (b ? (100 * a / b).toFixed(d) : (0).toFixed(d));
const two = (n) => String(n).padStart(2, '0');
const isTarget = (p) => p.key === 'high' || p.key === 'mid';
const btn = (cls, text, attrs = {}) => { const b = el('button', cls, text); b.type = 'button'; for (const k in attrs) b.setAttribute(k, attrs[k]); return b; };
const nfc = (t) => String(t || '').normalize('NFC');
const normQ = (t) => nfc(t).toLowerCase().replace(/[\s\-·‧ㆍ・.,]/g, '');
const stText = (w) => (w.s === 'assigned' ? (w.car || '점검 배정') : STATUS[w.s]);
// 현장 결과: 재방문(주차·추가 확인)은 다시 가야 하는 곳, 파손 이관은 다른 부서로 넘길 곳
const isFollow = (p) => { const o = work.of(p).o; return o === 'revisit' || o === 'check'; };
const isCarried = (p) => { const w = work.of(p); return !!w.carried && w.s !== 'done'; };
const ocName = (w) => (w.o && outcomeOf(w.o) ? outcomeOf(w.o).name : '');

// ───────────── 상태 ─────────────
const F = { dong: '', grades: new Set(ORDER), from: '', to: '', preset: 'all' };
// 지도 보기 4가지. 레이어는 보기마다 정해지고, '지도 설정'에서 직접 바꿀 수 있다
const MODES = {
  status: { name: '점검 현황', L: { dots: true, heat: true, route: false, sweep: false, hot: false, rain: false } },
  route: { name: '차량별 경로', L: { dots: false, heat: false, route: true, sweep: false, hot: false, rain: false } },
  rain: { name: '강수 대응', L: { dots: true, heat: false, route: false, sweep: false, hot: false, rain: true } },
  region: { name: '지역 분석', L: { dots: true, heat: true, route: false, sweep: false, hot: true, rain: false } },
};
let mode = 'status';
const L = { ...MODES.status.L };
const R = { car: '' }; // 추천 경로의 범위: '' = 모든 점검 전 상·중 · '1호차'… = 그 차량에 배정된 점검 전 장소
const Q = { sort: 'pri', q: '', status: 'all', car: '', cond: null, sel: new Set() };
let sd = null, D = null, placesG = [], placesF = [], asOf = '', dongs = [];
let locFail = false; // 위치 자료(seongdong_loc.json)를 못 받음: 0곳이 아니라 '모름' → 숫자 '—', 경로·일괄 처리·내보내기 멈춤
const LOC_FAIL = '위치 자료를 불러오지 못했습니다';
const retryBtn = (cls = 'o-btn o-btn-s') => { const b = btn(cls, '다시 시도'); b.addEventListener('click', () => location.reload()); return b; };
let rmap = null, layers = null;
let route = null, routeBusy = false, routeErr = '', routeKey = '', routeSeq = 0, visit = new Map(), routeTargetsAt = [];
let fc = null, fcErr = '', fcBusy = false;
// fc = 화면에 보이는 강수(실제 또는 도상훈련 가상) · fcReal = 실제 예보만 (보고서는 이것만 쓴다. 가상 값은 저장·내보내기 안 함)
let fcReal = null, rainMock = '';
const drill = new Set(); // 도상훈련 체크 (화면에만)
// 현장 작업시간 (건당 분): 소요 시간 추정에 쓰는 화면 설정
const WORKMIN_KEY = 'dalbit.ops.workmin';
let workMin = (() => { try { const v = +localStorage.getItem(WORKMIN_KEY); return v >= 0 && v <= 60 ? (v || 5) : 5; } catch { return 5; } })();
const setWorkMin = (v) => { workMin = Math.max(0, Math.min(60, Math.round(+v || 0))); try { localStorage.setItem(WORKMIN_KEY, String(workMin)); } catch { /* 화면 설정 */ } };
const tripMin = (km, n) => km / SPEED_KMH * 60 + n * workMin;
// 차량 출발 시각 (예상 종료 계산용, 화면 설정) · 하루 8시간 넘으면 과부하
const SHIFT_KEY = 'dalbit.ops.shift';
let shiftStart = (() => { try { const v = localStorage.getItem(SHIFT_KEY) || ''; return /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : '09:00'; } catch { return '09:00'; } })();
const OVER_MIN = 8 * 60;
const endAt = (min) => { const [h, m] = shiftStart.split(':').map(Number); const t = h * 60 + m + Math.round(min); const d = Math.floor(t / 1440); return `${two(Math.floor(t / 60) % 24)}:${two(t % 60)}${d ? ` (+${d}일)` : ''}`; };
// 차량 3대 경로 비교
const CMP = { on: false, seq: 0, routes: null, busy: false };
const CAR_TONE = { '1호차': 'c1', '2호차': 'c2', '3호차': 'c3' };
let drawer = null; // { key, opener }
let tab = 'alert', mtab = 'queue';
let searchFn = null; // search.js searchPlaces (있으면)
let sim = null; // 가상 운행 (ops-sim.js): 화면에만 · 작업 기록에 쓰지 않는다. 켜져 있으면 실제 점은 지도에서 뺀다

// ───────────── 머리: 시각 · 보기 전환 · 저장 상태 ─────────────
function tickClock() { const d = new Date(); $('#o-clock').textContent = `${two(d.getHours())}:${two(d.getMinutes())}`; }
$('#o-rainpill').addEventListener('click', () => { showSide('rain'); $('#t-rain').focus(); });

// ───────────── 데스크톱 보기 (휴대폰·태블릿에서 1440 배치를 축소해 본다) ─────────────
// 처음 적용은 ops.html 머리 스크립트가 한다(깜빡임 없이). 여기서는 단추로 켜고 끄고, 바뀐 폭에 맞춰 다시 그린다.
const DESK_K = 'dalbit.ops.desk';
const VP_MOBILE = 'width=device-width, initial-scale=1, minimum-scale=1, viewport-fit=cover';
const DESK_SC = Math.min(1, Math.round((Math.min(screen.width, screen.height) || 375) / 1440 * 1000) / 1000);
const VP_DESK = `width=1440, initial-scale=${DESK_SC}, minimum-scale=${DESK_SC}, viewport-fit=cover`; // 처음부터 화면 전체가 한눈에 들어오게
let deskTimer = 0;
function setDesk(on) {
  const d = document.documentElement;
  d.classList.toggle('desk', on);
  let stored = true;
  try { localStorage.setItem(DESK_K, on ? '1' : '0'); } catch { stored = false; }
  document.querySelector('meta[name="viewport"]').setAttribute('content', on ? VP_DESK : VP_MOBILE);
  window.scrollTo(0, 0);
  // 확대해 둔 배율이 남으면 글자·단추가 커지고 비율이 깨진다 → 저장이 되면 바로 새로고침해 배율을 처음(틀에 맞춤)으로 되돌린다
  if (stored && saveState().s !== 'unavailable') { location.reload(); return; }
  // 배치 폭이 바뀐 뒤: 폰 탭 역할 · 저장 글 · 지도 · 칸 높이를 새 폭에 맞춘다
  requestAnimationFrame(() => requestAnimationFrame(() => {
    window.dispatchEvent(new Event('resize'));
    paintMTabRoles(); paintSave();
  }));
  // 브라우저가 새 폭을 바로 반영하지 않으면(배율이 그대로 남는 기기) 새로고침해 처음부터 맞춘다.
  // 단, 저장소를 못 쓰면(임시 작업 기록이 사라지고 설정도 남지 않는다) 새로고침하지 않고 안내만 한다. 연속으로 누르면 앞 확인은 취소.
  clearTimeout(deskTimer);
  deskTimer = setTimeout(() => {
    deskTimer = 0;
    const w = document.documentElement.clientWidth;
    if (!(on ? w < 1300 : w > Math.max(1023, screen.width + 20))) return;
    if (stored && saveState().s !== 'unavailable') location.reload();
    else toast(on ? '이 브라우저는 데스크톱 보기를 바로 적용하지 못했습니다 · 두 손가락으로 축소해 보세요' : '화면 폭이 바로 돌아오지 않았습니다 · 작업 기록을 JSON 으로 내보낸 뒤 새로고침하세요', { tone: 'dz' });
  }, 400);
}
// 단추 하나(viewmode.js): 휴대폰·태블릿은 위 setDesk 로 데스크톱 ⇄ 휴대폰 배치, 컴퓨터는 휴대폰 미리보기 틀
mountViewToggle($('#o-view'), { isDesk: () => document.documentElement.classList.contains('desk'), onSwitch: setDesk });

/** 저장 상태 단추: 저장됨 · 저장 중 · 저장 실패(다시 시도) · 임시 사용 */
const saveMQ = window.matchMedia('(max-width: 767px)');
const narrowSave = () => saveMQ.matches;
saveMQ.addEventListener('change', () => paintSave());
function paintSave() {
  const s = saveState(), b = $('#o-save');
  b.dataset.s = s.s;
  let t = '', label = '';
  let sh = ''; // 좁은 화면용 짧은 글 ('이 기기에만 저장'은 머리 줄 맥락 문구에 이미 있다)
  if (s.s === 'saved') { t = s.at ? `이 기기에 저장됨 · ${hm(s.at)}` : '이 기기에 저장 · 기록 없음'; sh = s.at ? `저장됨 · ${hm(s.at)}` : '저장 기록 없음'; label = t + '. 누르면 백업 메뉴'; }
  else if (s.s === 'saving') { t = '저장 중'; sh = t; label = t; }
  else if (s.s === 'failed') { t = '저장 실패 · 다시 시도'; sh = narrowSave() ? '저장 실패' : t; label = '작업 기록을 이 기기에 저장하지 못했습니다. 누르면 다시 시도하거나 JSON 으로 내보냅니다'; }
  else { t = '임시 사용 중 · 창을 닫으면 기록이 사라집니다'; sh = narrowSave() ? '임시 사용' : '임시 사용 · 창 닫으면 사라짐'; label = '이 브라우저는 저장소를 쓸 수 없습니다. 누르면 JSON 으로 내보냅니다'; }
  const bi = work.backupInfo();
  b.classList.toggle('nudge', bi.nudge && s.s === 'saved');
  if (bi.nudge && s.s === 'saved') { sh += ' · 백업 권장'; label += `. 마지막 백업 뒤 ${bi.since}건 바뀜, JSON 백업 권장`; }
  $('#o-save-t').textContent = t;
  $('#o-save-s').textContent = sh;
  b.title = t + (bi.nudge ? ` · 마지막 백업 뒤 ${bi.since}건 바뀜` : '');
  b.setAttribute('aria-label', label);
}
$('#o-save').addEventListener('click', async () => {
  const s = saveState();
  const actions = [{ label: '닫기', kind: 'quiet', value: null }];
  const body = [];
  if (s.s === 'failed') { body.push(el('p', 'o-dlg-warn', `마지막 변경을 이 기기에 저장하지 못했습니다${s.err ? ` (${s.err})` : ''}. 화면의 진행률은 저장된 값이 아닙니다.`)); actions.push({ label: '다시 시도', kind: 'primary', value: 'retry' }); }
  else if (s.s === 'unavailable') body.push(el('p', 'o-dlg-warn', '이 브라우저(개인 정보 보호 모드 등)는 저장소를 쓸 수 없습니다. 창을 닫으면 작업 기록이 사라지니 JSON 으로 내보내 두세요.'));
  else body.push(el('p', '', '작업 기록(배정·완료·차량·시각·현장 메모)은 이 기기의 브라우저에만 저장됩니다. 다른 기기와 자동으로 맞춰지지 않습니다.'));
  // 백업 안내 + 최근 변경 기록 (교대 인수인계)
  const bi = work.backupInfo();
  body.push(el('p', bi.nudge ? 'o-dlg-warn' : 'o-fine', `마지막 JSON 백업: ${bi.at ? stamp(bi.at) : '없음'} · 그 뒤 변경 ${bi.since}건${bi.nudge ? ' · 교대 전 백업을 권장합니다' : ''}`));
  const lg = work.log(20);
  const lw = el('div', 'o-dlg-scroll o-log');
  lw.appendChild(el('h3', 'o-log-h', `최근 변경 ${lg.length}건 (이 기기)`));
  if (lg.length) {
    const tb = el('table', 'o-dlg-tbl');
    const hr = el('tr'); for (const x of ['시각', '장소', '이전', '이후', '작업']) hr.appendChild(el('th', '', x)); tb.appendChild(hr);
    for (const x of lg) {
      const tr = el('tr');
      tr.appendChild(el('td', 'n', stamp(x.t).slice(5))); tr.appendChild(el('td', 'a', x.k.replace(/^성동구\s+/, '')));
      tr.appendChild(el('td', '', x.a)); tr.appendChild(el('td', 'to', x.b)); tr.appendChild(el('td', '', x.l));
      tb.appendChild(tr);
    }
    lw.appendChild(tb);
  } else lw.appendChild(el('p', 'o-fine', '아직 바뀐 것이 없습니다.'));
  body.push(lw);
  actions.push({ label: 'JSON 내보내기', kind: s.s === 'saved' ? 'primary' : 'quiet', value: 'export' }, { label: 'JSON 복원…', kind: 'quiet', value: 'restore' });
  const v = await modal({ title: '작업 기록 저장', body, actions, wide: true });
  if (v === 'retry') { const ok = work.retry(); toast(ok ? '저장했습니다' : '다시 저장하지 못했습니다 · JSON 으로 내보내 두세요', { tone: ok ? '' : 'dz' }); }
  else if (v === 'export') downloadBackup();
  else if (v === 'restore') restoreBackup();
});

// 지도·목록 칸 높이: 머리·거르기·지표 줄을 뺀 화면 높이 (줄이 접혀 높이가 바뀌어도 맞춘다)
const CHROME = ['.o-top', '.o-bar', '#o-mockbar', '#o-kpis', '#o-mtabs'];
const chromeRO = new ResizeObserver(() => {
  const h = CHROME.reduce((t, s) => { const n = $(s); return t + (n && n.offsetParent !== null ? n.offsetHeight + (s === '#o-mockbar' ? parseFloat(getComputedStyle(n).marginBottom) || 0 : 0) : 0); }, 0);
  document.documentElement.style.setProperty('--chrome', h + 'px');
  // 머리 줄이 두 줄로 접혀도 거르기 줄·상세 칸이 겹치지 않게 실제 높이를 쓴다
  const top = $('.o-top'); if (top) document.documentElement.style.setProperty('--top-real', top.offsetHeight + 'px');
});
for (const s of CHROME) chromeRO.observe($(s));

// ───────────── 분석: 점검 업무 아래 칸 (머리 줄 ‘분석 ↓’로 바로 간다) ─────────────
$('#o-anago')?.addEventListener('click', () => {
  const sec = $('#o-ana');
  // 위에 붙어 있는 머리 줄·거르기 줄 높이만큼 띄워서 쪽 전체를 옮긴다 (scrollIntoView 의 부드러운 이동은 일부 화면에서 멈춘다)
  let off = 8;
  for (const q of ['.o-top', '.o-bar']) { const n = $(q); const pos = n && getComputedStyle(n).position; if (pos === 'sticky' || pos === 'fixed') off += n.offsetHeight; }
  const top = Math.max(0, sec.getBoundingClientRect().top + window.scrollY - off);
  sec.focus({ preventScroll: true });
  window.scrollTo({ top, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
});
// 폰: 점검 목록 · 지도 · 알림 중 하나만
const MT = ['queue', 'map', 'side'];
function setMTab(id) {
  mtab = id;
  $('.o-grid').dataset.m = id;
  for (const t of MT) { const b = $('#mt-' + t), on = t === id; b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }
}
for (const t of MT) $('#mt-' + t).addEventListener('click', () => setMTab(t));
$('#o-mtabs').addEventListener('keydown', (e) => {
  const i = MT.indexOf(mtab); let n = -1;
  if (e.key === 'ArrowRight') n = (i + 1) % MT.length; else if (e.key === 'ArrowLeft') n = (i + MT.length - 1) % MT.length;
  if (n < 0) return; e.preventDefault(); setMTab(MT[n]); $('#mt-' + MT[n]).focus();
});
const phoneMQ = window.matchMedia('(max-width: 767px)');
const sheetMQ = window.matchMedia('(max-width: 1023px)');
// 폰에서만 세 칸이 탭 내용이다: role="tabpanel" + 그 탭 이름. 데스크톱은 원래 제목(aria-labelledby)으로 되돌린다
const MT_PANEL = { queue: '#o-queue', map: '#o-mapp', side: '#o-side' };
const mtOrig = Object.fromEntries(MT.map((t) => [t, $(MT_PANEL[t]).getAttribute('aria-labelledby')]));
function paintMTabRoles() {
  for (const t of MT) {
    const p = $(MT_PANEL[t]);
    if (phoneMQ.matches) { p.setAttribute('role', 'tabpanel'); p.setAttribute('aria-labelledby', 'mt-' + t); }
    else { p.removeAttribute('role'); if (mtOrig[t]) p.setAttribute('aria-labelledby', mtOrig[t]); else p.removeAttribute('aria-labelledby'); }
  }
}
paintMTabRoles();
phoneMQ.addEventListener('change', paintMTabRoles);
/** 상황 칸의 탭 열기 (폰이면 '알림' 칸으로 옮긴다) */
function showSide(t) { setTab(t); if (phoneMQ.matches) setMTab('side'); }
function showQueue() { if (phoneMQ.matches) setMTab('queue'); }
function showMap() { if (phoneMQ.matches) setMTab('map'); }

// ───────────── 거르기 ─────────────
function buildFilters() {
  const sel = $('#f-dong');
  for (const d of dongs) {
    const n = sd.places.filter((p) => p.codes.dong === d.code).length;
    const o = el('option', '', n ? `${d.name} (${n})` : d.name); o.value = d.code;
    sel.appendChild(o);
  }
  sel.addEventListener('change', () => setDong(sel.value, true));
  const gbox = $('#f-grades');
  for (const k of ORDER) {
    const b = btn(`o-gchip c-${k}`, '', { 'aria-pressed': 'true', 'data-k': k });
    b.appendChild(el('i')); b.append(GRADES[k].name);
    b.title = `${GRADES[k].name} · ${ACTION[k].label} · ${ACTION[k].action}`;
    b.addEventListener('click', () => {
      if (F.grades.has(k)) { if (F.grades.size > 1) F.grades.delete(k); } else F.grades.add(k);
      paintFilters(); recompute();
    });
    gbox.appendChild(b);
  }
  const pre = $('#f-preset');
  for (const [id, name] of [['all', '전체'], ['30', '30일'], ['90', '90일'], ['365', '1년']]) {
    const b = btn('', name, { 'aria-pressed': String(id === 'all'), 'data-p': id });
    b.addEventListener('click', () => setPreset(id));
    pre.appendChild(b);
  }
  const lo = sd.recs.reduce((m, r) => (r.d && (!m || r.d < m) ? r.d : m), '');
  const iso = (s) => (s ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : '');
  for (const id of ['#f-from', '#f-to']) { $(id).min = iso(lo); $(id).max = iso(asOf); }
  const onDate = () => {
    F.from = ($('#f-from').value || '').replace(/-/g, ''); F.to = ($('#f-to').value || '').replace(/-/g, '');
    if (F.from && F.to && F.from > F.to) [F.from, F.to] = [F.to, F.from];
    F.preset = F.from || F.to ? 'custom' : 'all';
    paintFilters(); recompute();
  };
  $('#f-from').addEventListener('change', onDate); $('#f-to').addEventListener('change', onDate);
  $('#f-reset').addEventListener('click', () => {
    F.grades = new Set(ORDER); F.from = ''; F.to = ''; F.preset = 'all';
    Q.q = ''; Q.status = 'all'; Q.cond = null; $('#q-search').value = '';
    setRouteCar('');
    setDong('', true);
    paintFilters(); recompute();
  });
  // 폰: 필터 시트
  const tg = $('#f-toggle');
  // 시트가 열린 동안 뒤 화면은 inert (키보드 초점이 시트 밖으로 새지 않게), 바깥을 누르면 닫는다
  const bg = el('div', 'o-sheetbg'); bg.hidden = true; bg.setAttribute('aria-hidden', 'true');
  $('.o-bar').appendChild(bg);
  bg.addEventListener('click', () => openSheet(false));
  function openSheet(on) {
    const bar = $('.o-bar');
    bar.classList.toggle('sheet', on); bg.hidden = !on;
    tg.setAttribute('aria-expanded', String(on));
    const behind = [$('.o-top'), $('#o-main'), $('.o-foot'), ...[...bar.children].filter((x) => x !== $('#f-body') && x !== bg)];
    for (const x of behind) if (x) x.inert = on;
    if (on) $('#f-close').focus(); else tg.focus();
  }
  // 필터 시트는 1023px 이하(폰·태블릿)에서 쓴다. 넓어지면 닫는다
  sheetMQ.addEventListener('change', () => { if (!sheetMQ.matches && $('.o-bar').classList.contains('sheet')) openSheet(false); });
  tg.addEventListener('click', () => openSheet(tg.getAttribute('aria-expanded') !== 'true'));
  $('#f-close').addEventListener('click', () => openSheet(false));
  $('#f-body').addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('.o-bar').classList.contains('sheet')) { e.stopPropagation(); openSheet(false); } });
  $('#f-search').addEventListener('click', () => { setMTab('queue'); $('#q-search').focus(); });
}
function setPreset(id) {
  F.preset = id;
  if (id === 'all') { F.from = ''; F.to = ''; }
  else { const d = fromYmd(asOf); d.setDate(d.getDate() - (+id - 1)); F.from = ymd(d); F.to = asOf; }
  paintFilters(); recompute();
}
function paintFilters() {
  for (const b of $('#f-grades').children) b.setAttribute('aria-pressed', String(F.grades.has(b.dataset.k)));
  for (const b of $('#f-preset').children) b.setAttribute('aria-pressed', String(b.dataset.p === F.preset));
  const iso = (s) => (s ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : '');
  $('#f-from').value = iso(F.from); $('#f-to').value = iso(F.to);
  $('#f-dong').value = F.dong;
  const n = (F.grades.size < ORDER.length ? 1 : 0) + (F.from || F.to ? 1 : 0);
  $('#f-n').textContent = String(n);
  $('#f-toggle').classList.toggle('on', n > 0);
}
function setDong(code, moveMap) {
  F.dong = code || '';
  $('#f-dong').value = F.dong;
  if (moveMap && rmap) rmap.go(F.dong ? [...SD_CODES, F.dong] : SD_CODES);
  recompute();
}
const dongName = (code) => { const d = dongs.find((x) => x.code === code); return d ? d.name : ''; };

// ───────────── 다시 세기 ─────────────
function recompute() {
  if (!sd) return;
  D = derive(sd, F);
  placesG = D.places.filter((p) => F.grades.has(p.key));
  placesF = F.dong ? placesG.filter((p) => p.codes.dong === F.dong) : placesG;
  const parts = [];
  if (F.dong) parts.push(dongName(F.dong));
  if (F.grades.size < ORDER.length) parts.push(ORDER.filter((k) => F.grades.has(k)).map((k) => GRADES[k].name).join('·'));
  if (F.from || F.to) parts.push(`${dateText(F.from) || '처음'} ~ ${dateText(F.to) || '끝'}`);
  $('#f-sum').textContent = locFail ? '점검 후보 —' : `점검 후보 ${num(placesF.length)}곳` + (parts.length ? ` · ${parts.join(' · ')}` : '');
  scheduleRoute();
  if (CMP.on) setCmp(true); // 3대 비교도 지금 거르기로 다시 계산
  renderAll();
}
function renderAll() {
  renderKpis(); renderQueue(); refreshMap(); renderAlerts(); renderRain(); renderDong();
  renderAnalysis(); renderRegion(); renderJudge();
  if (drawer) renderDrawer();
  paintSave();
}
function onWork() {
  scheduleRoute();
  if (CMP.on) setCmp(true);
  renderKpis(); renderQueue(); renderAlerts(); renderRain(); renderDong(); refreshMap();
  if (drawer && !noteSelf) renderDrawer();
  paintSave();
}
work.onChange(onWork);

// ───────────── 추천 경로 (범위: 모든 점검 전 상·중 또는 한 차량) ─────────────
/** 경로에 넣을 곳: 지금 거르기 안의 상·중, 점검 완료 제외.
 *  차량을 고르면 그 차량에 배정된 곳 전부 (덮개·하·판단 불가도 배정했으면 들어간다: 차량·주기 표의 배정 수와 같게) */
const routeScope = () => placesF.filter((p) => (R.car ? work.of(p).car === R.car : isTarget(p)));
const stopsOf = (list) => routeStops(list, R.car ? ORDER : ['high', 'mid']);
const routeTargets = () => routeScope().filter((p) => work.of(p).s !== 'done');
const startPt = () => (layers ? layers.start() : DEPOT);
const scopeName = () => (R.car ? `${R.car} 배정분 (모든 등급)` : '모든 점검 전 상·중');
/** 경로 차량을 바꾸면 목록 차량 거르기도 같이 (지도 번호 = 목록 번호 = CSV·작업지시서) */
function setRouteCar(car, { list = true } = {}) {
  R.car = CARS.includes(car) ? car : '';
  if (CMP.on && R.car) setCmp(false);
  $('#m-car').value = CMP.on ? 'cmp' : R.car;
  if (list) { Q.car = R.car; $('#q-carf').value = R.car; }
  scheduleRoute(); paintMapNote();
}
async function scheduleRoute() {
  if (locFail) { route = null; routeErr = LOC_FAIL; routeBusy = false; routeKey = ''; paintExport(); paintMapNote(); return; }
  const targets = routeTargets(), start = startPt();
  const key = targets.map(work.key).join('|') + '@' + start.lat + ',' + start.lng + '#' + R.car;
  if (key === routeKey) return;
  routeKey = key;
  const seq = ++routeSeq;
  routeErr = '';
  routeTargetsAt = targets;
  if (!targets.length) { route = { order: [], km: 0, skipped: [], pts: [] }; routeBusy = false; afterRoute(); return; }
  routeBusy = true; renderKpis(); paintExport(); paintMapNote();
  let Rt = null, err = '';
  try { Rt = await planRoute(stopsOf(targets), start, { merge: false }); } catch (e) { err = String((e && e.message) || e); }
  if (seq !== routeSeq) return;
  routeErr = err; route = Rt; routeBusy = false;
  afterRoute();
}
function afterRoute() {
  visit = new Map();
  if (route) route.order.forEach((o, i) => visit.set(work.key(o.stop.items[0].rec), i + 1));
  renderKpis(); renderQueue(); paintExport(); paintMapNote();
  if (layers) layers.refresh();
  if (drawer) renderDrawer();
}
/** 지금 추천 경로의 장소(방문 순서대로) */
function routePlaces() {
  if (!route || !route.order) return [];
  const byKey = new Map(D.places.map((p) => [work.key(p), p]));
  return route.order.map((o) => byKey.get(work.key(o.stop.items[0].rec)) || o.stop.items[0].rec);
}
/** 경로 제외 장소: 범위 안인데 경로에 없는 곳과 이유 */
function routeExcluded() {
  const inRoute = new Set(routePlaces().map(work.key));
  const skipped = new Set(((route && route.skipped) || []).map((s) => work.key(s.rec)));
  const out = [];
  for (const p of routeScope()) {
    const k = work.key(p); if (inRoute.has(k)) continue;
    const w = work.of(p);
    out.push({ place: p, reason: w.s === 'done' ? `점검 완료${w.t ? ' ' + stamp(w.t).slice(5) : ''}` : skipped.has(k) ? '차도에서 300m 넘게 떨어짐' : p.codes.sgg !== SD_SGG ? '성동구 밖' : '경로 계산 대상 아님' });
  }
  // 차량 경로: 이 차량에 배정했지만 지금 거르기(동·등급) 밖이라 빠진 곳도 알린다
  if (R.car) {
    const inScope = new Set(routeScope().map(work.key));
    for (const p of D.places) {
      const w = work.of(p);
      if (w.car !== R.car || inScope.has(work.key(p))) continue;
      out.push({ place: p, reason: w.s === 'done' ? '점검 완료' : '지금 거르기(동·등급) 밖' });
    }
  }
  return out;
}
/** export.js 는 경로의 장소를 객체로 찾는다. 장소 객체가 새로 생겼을 수 있으므로 주소(work.key)로 지금 객체에 다시 잇는다 */
function routeFor(list, Rt = route) {
  if (!Rt || !Array.isArray(Rt.order)) return null;
  const byKey = new Map(list.map((p) => [work.key(p), p]));
  return { ...Rt, order: Rt.order.map((o) => ({ ...o, stop: { ...o.stop, items: o.stop.items.map((it) => ({ ...it, rec: byKey.get(work.key(it.rec)) || it.rec })) } })) };
}

// ───────────── 지표 4개 ─────────────
function kpi(id, tone, k, v, unit, sub, extra, label) {
  const b = btn(`o-kpi t-${tone}`, '', { 'data-id': id });
  b.appendChild(el('span', 'k', k));
  const vb = el('b', 'v', v); if (unit) vb.appendChild(el('em', '', unit)); b.appendChild(vb);
  if (extra) b.appendChild(extra);
  b.appendChild(el('span', 's', sub));
  if (label) b.setAttribute('aria-label', label);
  return b;
}
function counts() {
  const tg = placesF.filter(isTarget);
  const st = (p) => work.of(p).s;
  const done = tg.filter((p) => st(p) === 'done').length, asg = tg.filter((p) => st(p) === 'assigned').length;
  const hiWait = placesF.filter((p) => p.key === 'high' && st(p) === 'wait').length;
  return { target: tg.length, done, asg, wait: tg.length - done - asg, hiWait };
}
function renderKpis() {
  const box = $('#o-kpis'); box.replaceChildren();
  if (locFail) {
    for (const [id, k] of [['pri', '우선 미배정'], ['prog', '이번 점검 진행률'], ['route', '남은 점검 경로']]) box.appendChild(kpi(id, 'none', k, '—', '', LOC_FAIL));
    rainKpi(box);
    return;
  }
  const c = counts();
  const saved = saveState().s === 'saved';
  box.appendChild(kpi('pri', c.hiWait ? 'hi' : 'none', '우선 미배정', num(c.hiWait), '곳', `전체 미배정 ${c.wait}곳`, null,
    `우선 미배정 상 등급 ${c.hiWait}곳, 전체 미배정 점검 후보 ${c.wait}곳. 누르면 이 목록만 봅니다`));

  const bar = el('span', 'o-kbar'); bar.setAttribute('aria-hidden', 'true');
  const f1 = el('i', 'dn'); f1.style.width = pct(c.done, c.target, 2) + '%';
  const f2 = el('i', 'as'); f2.style.width = pct(c.asg, c.target, 2) + '%';
  bar.append(f1, f2);
  const pk = kpi('prog', 'none', '이번 점검 진행률', `${c.done} / ${c.target}`, '곳', saved ? `완료 ${pct(c.done, c.target)}% · 배정 ${c.asg}곳` : '저장 안 됨', bar);
  if (!saved) pk.classList.add('unsaved');
  box.appendChild(pk);

  let rv = '—', ru = '', rs = '';
  if (routeBusy) { rv = '계산 중'; rs = scopeName(); }
  else if (routeErr) { rv = '—'; rs = '경로 계산 실패'; }
  else if (route) {
    const doneIn = routeScope().filter((p) => work.of(p).s === 'done').length;
    rv = num(route.order.length); ru = '곳';
    rs = route.order.length ? `${route.km.toFixed(1)}km · 약 ${minText(tripMin(route.km, route.order.length))}${doneIn ? ` · 완료 ${doneIn}곳 제외` : ''}` : '남은 방문 없음';
    if (R.car) rs = `${R.car} · ` + rs;
  }
  box.appendChild(kpi('route', 'none', '남은 점검 경로', rv, ru, rs, null, `남은 점검 경로 ${rv}${ru}, ${rs}. 누르면 지도에서 경로를 봅니다`));
  rainKpi(box);
  for (const b of box.children) b.addEventListener('click', () => kpiAct(b.dataset.id));
}
function rainKpi(box) {
  let wv = '—', ws = '', tone = 'none';
  const rs2 = rainState(fc, { err: fcErr, busy: fcBusy, online: navigator.onLine });
  if (!fc) { wv = fcBusy ? '…' : '자료 없음'; ws = rs2.text; }
  else {
    const hd = rainHeadText(rs2);
    wv = hd.text; tone = hd.lv;
    ws = wv === '갱신 지연' ? `마지막 수신 ${hm(fc.at)} · 최대 ${mmText(fc.max)}`
      : `24시간 최대 ${mmText(fc.max)} · ${hm(fc.at)}` + (rs2.id !== 'ok' && rs2.id !== 'none' ? ` · ${rs2.text}` : '');
    if (fc.mock) { wv = `모의 · ${wv}`; ws = `${MOCK_NOTE} · 최대 ${mmText(fc.max)}`; }
  }
  box.appendChild(kpi('rain', 'rain-' + tone, '강수 전망', wv, '', ws));
}
const maxOf = (a, b) => (a == null ? b : b == null ? a : Math.max(a, b));
/** KPI·배지·알림·강수 칸이 같이 쓰는 점검 단계. 예보 값이 전부 비면 null (자료 없음) */
const fcCheck = () => (!fc || fc.noData ? null : rainCheck(maxOf(fc.now.mm, fc.max), fc.max3));
/** 강수 대표 문구. 갱신이 늦은(저장본·오프라인) 실제 자료는 점검 주의·위험이 아니면 ‘갱신 지연’ (오래된 ‘비 없음’을 단정하지 않는다) */
function rainHeadText(rs) {
  const ck = fcCheck();
  const lvl = ck && (ck.level === 'warn' || ck.level === 'danger');
  if (fc && !fc.mock && !lvl && (rs.id === 'stale' || rs.id === 'offline')) return { text: '갱신 지연', lv: 'none' };
  return { text: ck ? (lvl ? ck.name : ck.stage.name) : '자료 없음', lv: ck ? ck.level : 'none' };
}
function kpiAct(id) {
  if (id === 'pri') applyCond(COND.hiWait());
  else if (id === 'route') { setMode('route'); showMap(); }
  else if (id === 'rain') { showSide('rain'); $('#t-rain').focus(); }
  else if (id === 'prog') { showSide('dong'); $('#t-dong').focus(); }
}

// ───────────── 알림 → 정확히 같은 집합 (조건 칩) ─────────────
const late24 = (p) => { const w = work.of(p); return w.s === 'assigned' && w.t && Date.now() - Date.parse(w.t) > 24 * 3600 * 1000; };
const COND = {
  hiWait: () => ({ id: 'hiWait', chips: ['상', '미배정'], test: (p) => p.key === 'high' && work.of(p).s === 'wait' }),
  hiOpen: () => ({ id: 'hiOpen', chips: ['상', '점검 전'], test: (p) => p.key === 'high' && work.of(p).s !== 'done' }),
  multi: () => ({ id: 'multi', chips: [MULTI_LABEL, '점검 전'], test: (p) => !!(p.hot && p.hot.multiDay) && work.of(p).s !== 'done' }),
  late: () => ({ id: 'late', chips: ['점검 배정', '24시간 지남'], test: late24 }),
  assigned: () => ({ id: 'assigned', chips: ['점검 배정', '완료 전'], test: (p) => work.of(p).s === 'assigned' }),
  unknown: () => ({ id: 'unknown', chips: ['판단 불가', '점검 전'], test: (p) => p.key === 'unknown' && work.of(p).s !== 'done' }),
  capped: () => ({ id: 'capped', chips: ['덮개', '점검 전'], test: (p) => p.key === 'capped' && work.of(p).s !== 'done' }),
  keys: (keys, label) => ({ id: 'keys', chips: [label], test: (p) => keys.has(work.key(p)) }),
  follow: () => ({ id: 'follow', chips: ['재방문', '주차·추가 확인'], test: isFollow }),
  transfer: () => ({ id: 'transfer', chips: ['파손 이관'], test: (p) => work.of(p).o === 'transfer' }),
  carried: () => ({ id: 'carried', chips: ['이월', '완료 전'], test: isCarried }),
};
/** 조건을 걸면 검색·상태·차량 거르기를 풀어, 알림과 같은 집합(placesF 중 조건에 맞는 곳)만 보이게 한다 */
function applyCond(c) {
  Q.cond = c; Q.q = ''; Q.status = 'all';
  $('#q-search').value = '';
  setRouteCar('');
  showQueue();
  renderQueue();
  const first = $('#q-list .o-qmain'); if (first) first.focus({ preventScroll: true });
}

// ───────────── 점검 목록 ─────────────
function searchList(list, q) {
  if (!q) return list;
  if (searchFn) {
    try {
      const res = searchFn(list, q);
      if (Array.isArray(res)) {
        const keys = new Set();
        for (const r of res) {
          const p = r && (r.place || r.p || (r.addr ? r : null));
          if (p) keys.add(work.key(p));
          else if (r && (r.dong || r.code)) for (const x of list) if (x.dong === r.dong || x.codes.dong === r.code) keys.add(work.key(x));
        }
        return list.filter((p) => keys.has(work.key(p)));
      }
    } catch { /* 아래 기본 검색 */ }
  }
  const nq = normQ(q);
  return list.filter((p) => normQ(`${p.addr} ${p.dong}`).includes(nq));
}
function queueBase() {
  let list = placesF;
  if (Q.cond) list = list.filter(Q.cond.test);
  list = searchList(list, Q.q.trim());
  if (Q.car) list = list.filter((p) => (Q.car === '-' ? !work.of(p).car : work.of(p).car === Q.car));
  return list;
}
const routeView = () => Q.sort === 'route' || mode === 'route';
function setSort(s) { Q.sort = s; $('#q-sort').value = s; renderQueue(); }
function sorted(list) {
  const a = list.slice();
  const byKey = (x, y) => (RANK[y.key] - RANK[x.key]) || (y.score - x.score) || x.addr.localeCompare(y.addr);
  if (Q.sort === 'dong') a.sort((x, y) => (x.dong || '').localeCompare(y.dong || '') || byKey(x, y));
  else if (Q.sort === 'recent') a.sort((x, y) => (y.last || '').localeCompare(x.last || '') || byKey(x, y));
  else if (Q.sort === 'route') a.sort((x, y) => (visit.get(work.key(x)) || 1e9) - (visit.get(work.key(y)) || 1e9) || byKey(x, y));
  return a; // 'pri' 는 data.js 의 우선순위 순서 그대로
}
function queueList() { const base = queueBase(); return Q.status === 'all' ? base : Q.status === 'fu' ? base.filter(isFollow) : base.filter((p) => work.of(p).s === Q.status); }
function renderQueue() {
  const base = queueBase();
  const cnt = { all: base.length, wait: 0, assigned: 0, done: 0, fu: 0 };
  for (const p of base) { cnt[work.of(p).s]++; if (isFollow(p)) cnt.fu++; }
  const sb = $('#q-stat'); sb.replaceChildren();
  for (const s of ['all', 'wait', 'assigned', 'done', 'fu']) {
    if (s === 'fu' && !cnt.fu && Q.status !== 'fu') continue; // 재방문은 있을 때만
    const b = btn(s === 'fu' ? 'fu' : '', '', { 'aria-pressed': String(Q.status === s) });
    b.append(s === 'all' ? '전체' : s === 'fu' ? '재방문' : STATUS[s]); b.appendChild(el('b', '', String(cnt[s])));
    b.addEventListener('click', () => { Q.status = s; renderQueue(); });
    sb.appendChild(b);
  }
  // 조건 칩 (알림에서 온 집합)
  const cb = $('#q-cond'); cb.replaceChildren();
  cb.hidden = !Q.cond;
  const list = sorted(queueList());
  if (Q.cond) {
    for (const c of Q.cond.chips) cb.appendChild(el('span', 'o-cchip', c));
    cb.appendChild(el('span', 'o-cchip n', `${list.length}곳`));
    const x = btn('o-btn o-btn-q o-btn-s', '조건 해제'); x.addEventListener('click', () => { Q.cond = null; renderQueue(); $('#q-search').focus(); });
    cb.appendChild(x);
  }
  // 숨은 선택은 남기지 않는다: 지금 보이는 목록 밖의 선택은 푼다
  const visKeys = new Set(list.map(work.key));
  let pruned = 0;
  for (const k of [...Q.sel]) if (!visKeys.has(k)) { Q.sel.delete(k); pruned++; }
  if (pruned) toast(`목록 밖으로 나간 선택 ${pruned}곳을 해제했습니다 (숨은 장소는 일괄 처리하지 않습니다)`);

  $('#q-sub').textContent = locFail ? '—' : `${num(placesF.length)}곳`;
  if (locFail) for (const b of sb.querySelectorAll('b')) b.textContent = '—';
  const qc = $('#q-count');
  qc.textContent = list.length !== placesF.length ? `${list.length}곳 표시` : '';
  const ol = $('#q-list');
  const ae = document.activeElement;
  const focusKey = ae && ol.contains(ae) ? ae.closest('[data-key]')?.dataset.key : null;
  const focusSel = ae && ae.matches && ae.matches('input[type="checkbox"]') ? 'input[type="checkbox"]' : '.o-qmain';
  ol.replaceChildren();
  if (locFail) { const li = el('li', 'o-empty o-fail', LOC_FAIL + ' '); li.appendChild(retryBtn()); ol.appendChild(li); }
  else if (!list.length) ol.appendChild(el('li', 'o-empty', '조건에 맞는 장소가 없습니다'));
  const rv = routeView();
  ol.classList.toggle('rv', rv);
  list.forEach((p) => ol.appendChild(queueRow(p, rv)));
  if (focusKey) { const f = ol.querySelector(`[data-key="${CSS.escape(focusKey)}"] ${focusSel}`); if (f) f.focus({ preventScroll: true }); }
  const nSel = list.filter((p) => Q.sel.has(work.key(p))).length;
  const all = $('#q-all');
  all.checked = !!list.length && nSel === list.length;
  all.indeterminate = nSel > 0 && nSel < list.length;
  paintBulk(list);
}
function queueRow(p, rv) {
  const key = work.key(p), w = work.of(p), v = visit.get(key);
  const li = el('li', `o-qrow s-${w.s}` + (drawer && drawer.key === key ? ' on' : '') + (Q.sel.has(key) ? ' sel' : '')); li.dataset.key = key;
  const lab = el('label', 'o-chk');
  const cb = el('input'); cb.type = 'checkbox'; cb.checked = Q.sel.has(key); cb.setAttribute('aria-label', `${short(p)} 선택`);
  cb.addEventListener('change', () => { if (cb.checked) Q.sel.add(key); else Q.sel.delete(key); renderQueue(); });
  lab.appendChild(cb); li.appendChild(lab);
  const b = btn('o-qmain');
  if (rv) b.appendChild(el('span', 'o-vn' + (v ? '' : ' z'), v ? String(v) : '–'));
  // 작은 사진 (신고 당시 사진 · 상세 칸과 같은 파일). 글자만 있는 목록이 되지 않게
  if (p.rep && p.rep.thumb) { b.classList.add('th'); b.appendChild(photoFrame(p.rep.thumb, { ar: p.rep.ar, box: p.rep.box, key: p.rep.key, frameAr: 1, zoom: false, lazy: true, cls: 'o-qth' })); }
  b.appendChild(chip(p.key));
  const t = el('span', 'o-qt');
  t.appendChild(el('b', '', short(p)));
  const bits = [p.dong || ''];
  if (v && !rv) bits.push(`방문 ${v}번째`);
  const tags = []; // 둘째 줄은 ‘동 · 방문 순서’ 한 줄, 덧붙임은 작은 표로 (칸이 좁으면 표가 먼저 줄어든다)
  if (p.reports > 1) tags.push(`신고 ${p.reports}건`);
  if (p.hot) tags.push(p.hot.multiDay ? '여러 날 신고' : '신고 집중');
  const nt = work.note(p); if (nt.r.length || nt.m) tags.push('현장 메모');
  const qm = el('span', 'o-qm');
  const oc = w.o && outcomeOf(w.o);
  if (oc) qm.appendChild(el('span', `o-otag oc-${w.o}`, oc.short));
  if (w.carried && w.s !== 'done') qm.appendChild(el('span', 'o-otag oc-carry', '이월'));
  qm.appendChild(el('span', 'o-qmt', bits.filter(Boolean).join(' · ')));
  for (const x of tags) qm.appendChild(el('span', 'o-qx', x));
  t.appendChild(qm);
  b.appendChild(t);
  b.appendChild(el('span', `o-st s-${w.s}`, stText(w)));
  b.setAttribute('aria-label', `${v ? `방문 ${v}번째, ` : ''}${short(p)}, ${p.dong}, ${GRADES[p.key].name} ${ACTION[p.key].label}, ${p.hot ? (p.hot.multiDay ? MULTI_LABEL + ', ' : HOT_LABEL + ', ') : ''}${STATUS[w.s]}${w.car ? ' ' + w.car : ''}${oc ? ', 현장 결과 ' + oc.name : ''}${w.carried && w.s !== 'done' ? ', 이전 주기 이월' : ''}`);
  b.addEventListener('click', () => openPlace(p, b));
  li.appendChild(b);
  return li;
}
$('#q-list').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const all = [...$('#q-list').querySelectorAll('.o-qmain')];
  const i = all.indexOf(document.activeElement); if (i < 0) return;
  e.preventDefault(); e.stopPropagation();
  const n = all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
  n.focus(); n.scrollIntoView({ block: 'nearest' });
});
$('#q-all').addEventListener('change', (e) => {
  for (const k of sorted(queueList()).map(work.key)) { if (e.target.checked) Q.sel.add(k); else Q.sel.delete(k); }
  renderQueue();
});
$('#q-search').addEventListener('input', (e) => { Q.q = e.target.value; renderQueue(); });
$('#q-sort').addEventListener('change', (e) => setSort(e.target.value));
for (const c of CARS) { const o = el('option', '', c); o.value = c; $('#q-car').appendChild(o); }
{ const f = $('#q-carf'); for (const c of CARS) { const o = el('option', '', c); o.value = c; f.appendChild(o); } const o = el('option', '', '담당 없음'); o.value = '-'; f.appendChild(o); }
$('#q-carf').addEventListener('change', (e) => {
  Q.car = e.target.value;
  // 차량을 고르면 추천 경로도 그 차량으로. '담당 없음'·'모든 차량'은 전체 경로
  setRouteCar(CARS.includes(Q.car) ? Q.car : '', { list: false });
  renderQueue();
});
/** 일괄 처리 대상: 지금 보이는 목록에서 고른 곳만 */
const selVisible = () => sorted(queueList()).filter((p) => Q.sel.has(work.key(p)));
function paintBulk(list) {
  const sel = (list || sorted(queueList())).filter((p) => Q.sel.has(work.key(p)));
  const n = sel.length;
  for (const id of ['#q-assign', '#q-done', '#q-unassign', '#q-undone']) $(id).disabled = locFail;
  $('#q-bulk').hidden = !n;
  $('.o-queue').classList.toggle('has-sel', !!n);
  if (!n) return;
  const by = { wait: 0, assigned: 0, done: 0 }; for (const p of sel) by[work.of(p).s]++;
  $('#q-bsel').textContent = `${n}곳 선택 (보이는 목록)`;
  $('#q-unassign').hidden = !by.assigned;
  $('#q-undone').hidden = !by.done;
  $('#q-done').disabled = locFail || by.done === n;
}
$('#q-clear').addEventListener('click', () => { Q.sel.clear(); renderQueue(); });

/** 일괄 처리: 미리보기(주소·차량·변경 전 → 후) → 확인 → 실행 → 10초 실행 취소 */
async function bulk(kind) {
  if (locFail) return;
  const sel = selVisible(); if (!sel.length) return;
  const car = $('#q-car').value;
  const plan = sel.map((p) => {
    const w = work.of(p);
    let to = null;
    if (kind === 'assign') to = { s: w.s === 'done' ? 'done' : 'assigned', car };
    else if (kind === 'done') to = { s: 'done', car: w.car };
    else if (kind === 'unassign') to = w.s === 'assigned' ? { s: 'wait', car: '' } : null;
    else if (kind === 'undone') to = w.s === 'done' ? { s: w.car ? 'assigned' : 'wait', car: w.car } : null;
    if (kind === 'assign' && w.s === 'done') to = null; // 완료한 곳은 다시 배정하지 않는다 (먼저 완료 취소)
    const same = to && to.s === w.s && (to.car || '') === (w.car || '');
    return { p, w, to: same ? null : to };
  });
  const act = plan.filter((x) => x.to);
  const skip = plan.length - act.length;
  const NAME = { assign: `${car} 점검 배정`, done: '점검 완료', unassign: '배정 해제', undone: '완료 취소' };
  if (!act.length) { toast('바뀌는 장소가 없습니다'); return; }
  const tb = el('table', 'o-dlg-tbl');
  const hr = el('tr'); for (const t of ['주소', '동', '지금', '바뀜']) hr.appendChild(el('th', '', t)); tb.appendChild(hr);
  for (const x of act) {
    const tr = el('tr');
    tr.appendChild(el('td', 'a', short(x.p))); tr.appendChild(el('td', '', x.p.dong || ''));
    tr.appendChild(el('td', '', stText(x.w))); tr.appendChild(el('td', 'to', x.to.s === 'assigned' ? `${x.to.car || '점검 배정'}` : STATUS[x.to.s]));
    tb.appendChild(tr);
  }
  const wrap = el('div', 'o-dlg-scroll'); wrap.appendChild(tb);
  const body = [el('p', '', `지금 보이는 목록에서 고른 ${act.length}곳을 바꿉니다.`), wrap];
  if (skip) body.push(el('p', 'o-fine', `그대로인 곳 ${skip}곳은 빼고 처리합니다${kind === 'assign' ? ' (점검 완료한 곳은 먼저 완료 취소)' : ''}.`));
  body.push(el('p', 'o-fine', '실행 뒤 10초 동안 되돌릴 수 있습니다.'));
  const ok = await modal({ title: `${NAME[kind]} 미리보기`, body, actions: [{ label: '취소', kind: 'quiet', value: false }, { label: `${act.length}곳 ${NAME[kind]}`, kind: kind === 'done' ? 'ok' : 'primary', value: true }], wide: true });
  if (!ok) return;
  // 미리보기를 보는 사이 다른 탭·거르기로 바뀌었으면 옛 계획을 덮어쓰지 않는다
  const visNow = new Set(selVisible().map(work.key));
  const changed = act.filter((x) => { const w = work.of(x.p); return !visNow.has(work.key(x.p)) || w.s !== x.w.s || (w.car || '') !== (x.w.car || ''); });
  if (changed.length) { renderQueue(); toast(`미리보기 뒤 ${changed.length}곳의 상태나 목록이 바뀌어 처리하지 않았습니다 · 다시 확인해 주세요`, { tone: 'dz', ms: 8000 }); return; }
  const res = work.apply(act.map((x) => ({ place: x.p, s: x.to.s, car: x.to.car || '' })), NAME[kind]);
  Q.sel.clear(); renderQueue();
  afterChange(res, `${act.length}곳 ${NAME[kind]}`);
}
function afterChange(res, text) {
  if (!res.ok) { toast(`${text} · 이 기기에 저장하지 못했습니다 (저장 실패)`, { tone: 'dz', ms: 8000, action: { label: '다시 시도', fn: () => work.retry() } }); return; }
  toast(text, {
    ms: UNDO_MS,
    action: { label: '실행 취소', fn: () => { const r = work.undo(); toast(r.gone ? '실행 취소할 수 없습니다 (10초가 지났거나 다른 변경이 있었습니다)' : r.ok ? '되돌렸습니다' : '되돌렸지만 저장하지 못했습니다', { tone: r.ok ? '' : 'dz' }); } },
  });
}
$('#q-assign').addEventListener('click', () => bulk('assign'));
$('#q-done').addEventListener('click', () => bulk('done'));
$('#q-unassign').addEventListener('click', () => bulk('unassign'));
$('#q-undone').addEventListener('click', () => bulk('undone'));

// ───────────── 내보내기: 추천 경로 하나를 CSV·작업지시서가 같이 쓴다 ─────────────
function paintExport() {
  const n = route && route.order ? route.order.length : 0;
  $('#q-export-n').textContent = locFail ? '위치 자료 없음 · 내보낼 수 없음' : CMP.on ? '차량 3대 비교 중 · 경로 내보내기는 차량 하나를 고른 뒤' : routeBusy ? '경로 계산 중' : `추천 방문 순서: ${scopeName()} · 방문 ${n}곳${route && route.km ? ` · ${route.km.toFixed(1)}km` : ''}`;
  $('#q-route-csv').disabled = locFail || !n || routeBusy || CMP.on; $('#q-route-print').disabled = locFail || !n || routeBusy || CMP.on;
  $('#q-list-csv').disabled = locFail; $('#q-xlsx').disabled = locFail; $('#q-report-print').disabled = locFail; $('#q-report-copy').disabled = locFail;
}
/** export.js 의 CSV 에 점검 상태·담당 칸을 붙인다 (방문 순서는 추천 경로) */
export function queueCSV(list) {
  const base = toCSV(list, { route: routeFor(list) });
  const lines = base.replace(/\r\n$/, '').split('\r\n');
  if (lines.length !== list.length + 1) return base;
  const out = [lines[0] + ',점검 상태,담당,상태 바꾼 시각,경로 범위,현장 결과,이월,현장 사유,현장 메모'];
  list.forEach((p, i) => { const w = work.of(p), n = work.note(p); out.push(lines[i + 1] + ',' + [STATUS[w.s], w.car || '', w.t ? stamp(w.t) : '', scopeName(), ocName(w), w.carried && w.s !== 'done' ? '이월' : '', reasonText(n), n.m].map(csvCell).join(',')); });
  return out.join('\r\n') + '\r\n';
}
const reasonText = (n) => n.r.map((id) => (REASONS.find((x) => x.id === id) || { name: '' }).name).filter(Boolean).join(' / ');
const noteText = (p) => { const n = work.note(p), w = work.of(p); return [ocName(w) ? `[${ocName(w)}]` : '', w.carried && w.s !== 'done' ? '[이월]' : '', reasonText(n), n.m].filter(Boolean).join(' · '); };
// 작업지시서 선택 (현장 사진 · 길찾기 QR): 화면 설정
const WOOPT_KEY = 'dalbit.ops.woopt';
const woOpt = (() => { try { const v = JSON.parse(localStorage.getItem(WOOPT_KEY) || '{}'); return { photo: v.photo === true, qr: v.qr === true }; } catch { return { photo: false, qr: false }; } })();
for (const k of ['photo', 'qr']) {
  const c = $(`#q-opt-${k}`); c.checked = woOpt[k];
  c.addEventListener('change', () => { woOpt[k] = c.checked; try { localStorage.setItem(WOOPT_KEY, JSON.stringify(woOpt)); } catch { /* 화면 설정 */ } });
}
const photoForPrint = (p) => { const r = p.rep; return r && r.thumb ? { src: new URL(r.thumb, location.href).href, box: r.box, ar: r.ar } : null; };
function download(name, text) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = el('a'); a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
}
const closeMenu = () => { $('#q-export').open = false; };
// 내보내기 메뉴: 목록 칸(overflow: hidden) 안에서 잘리지 않게, 남은 높이만큼만 쓰고 안에서 스크롤
$('#q-export').addEventListener('toggle', () => {
  const m = $('#q-export'), b = m.querySelector('.o-menu-b');
  if (!m.open) { b.style.maxHeight = ''; return; }
  const top = m.querySelector('summary').getBoundingClientRect().bottom + 4;
  const bottom = Math.min($('#o-queue').getBoundingClientRect().bottom, window.innerHeight) - 8;
  b.style.maxHeight = Math.max(140, Math.floor(bottom - top)) + 'px';
});
$('#q-route-csv').addEventListener('click', () => { closeMenu(); download(`달빗_점검경로_${R.car || '전체'}_${ymd(new Date())}.csv`, queueCSV(routePlaces())); toast(`경로 CSV · 방문 ${routePlaces().length}곳`); });
$('#q-list-csv').addEventListener('click', () => { closeMenu(); const l = sorted(queueList()); download(`달빗_점검목록_${ymd(new Date())}.csv`, queueCSV(l)); toast(`목록 CSV · ${l.length}곳 (방문 순서는 추천 경로 기준)`); });
// 엑셀: 위 두 CSV 와 같은 내용 (시트 '점검목록' + 추천 경로가 있으면 '점검경로')
$('#q-xlsx').addEventListener('click', () => {
  closeMenu(); if (locFail) return;
  const l = sorted(queueList()), rp = !routeBusy && !CMP.on ? routePlaces() : [];
  const sheets = [{ name: '점검목록', ...csvTable(queueCSV(l)) }];
  if (rp.length) sheets.push({ name: `점검경로 ${R.car || '전체'}`, ...csvTable(queueCSV(rp)) });
  downloadXlsx(`달빗_점검_${ymd(new Date())}.xlsx`, sheets);
  toast(`엑셀 · 목록 ${l.length}곳${rp.length ? ` · 경로 ${rp.length}곳` : ''}`);
});
$('#q-route-print').addEventListener('click', () => { closeMenu(); printRoute(); });
/** 작업지시서: 추천 경로 그대로 (다시 계산하지 않는다) */
function printRoute() {
  if (locFail) return null;
  const list = routePlaces();
  if (!list.length) return null;
  const s = work.start();
  return printWorkOrder(list, {
    route: routeFor(list), km: route.km, all: false, title: '빗물받이 예방 점검 작업지시서', start: startPt().name,
    car: R.car || '전체 (차량 지정 없음)', cycle: s ? `${dateText(ymd(new Date(s)))} 시작 주기` : '이번 주기',
    created: new Date(), excluded: routeExcluded(), assumptions: ROUTE_ASSUMPTIONS,
    note: '과거 신고 사진 AI 판정 기반 · 현장 확인 후 처리',
    notes: noteText, photo: woOpt.photo ? photoForPrint : null, qr: woOpt.qr,
  });
}

// ───────────── 지도 ─────────────
const LAYERS = [
  ['dots', '장소 점'], ['heat', '상·중 분포 지수'], ['route', '추천 경로'], ['sweep', '가상 주행'], ['hot', HOT_LABEL], ['rain', '강수량'],
];
const NOTES = {
  status: '',
  route: '',
  rain: '동별 지난 1시간 (모델)',
  region: '동별 상·중 분포 지수',
};
function buildMapControls() {
  const mb = $('#m-mode');
  for (const id of Object.keys(MODES)) {
    const b = btn('', MODES[id].name, { 'aria-pressed': String(id === mode), 'data-id': id });
    b.addEventListener('click', () => setMode(id));
    if (locFail && id === 'route') b.disabled = true; // 위치 자료 없이 경로를 보이지 않는다
    mb.appendChild(b);
  }
  const box = $('#m-layers');
  for (const [id, name] of LAYERS) {
    const b = btn(`o-lchip ly-${id}`, '', { 'aria-pressed': String(L[id]), 'data-id': id });
    b.appendChild(el('i')); b.append(name);
    if (id === 'sweep') b.appendChild(el('small', '', '예시'));
    b.addEventListener('click', () => setLayer(id, !L[id]));
    if (locFail && id === 'route') b.disabled = true;
    box.appendChild(b);
  }
  const mc = $('#m-car');
  for (const [v, t] of [['', '모든 점검 전 상·중'], ...CARS.map((c) => [c, `${c} 배정분`]), ['cmp', '배정 차량 3대 비교']]) { const o = el('option', '', t); o.value = v; mc.appendChild(o); }
  // 경로 차량을 고르면 점검 목록도 같은 차량으로 (지도 번호와 목록 번호가 같은 집합)
  mc.addEventListener('change', () => {
    const v = mc.value;
    if (v === 'cmp') { setCmp(true); return; }
    if (CMP.on) setCmp(false);
    Q.cond = null; setRouteCar(v); renderQueue();
  });
}
function setMode(id) {
  if (locFail && id === 'route') { toast(LOC_FAIL, { tone: 'dz' }); return; }
  if (id !== 'route' && CMP.on) setCmp(false);
  mode = id;
  for (const b of $('#m-mode').children) b.setAttribute('aria-pressed', String(b.dataset.id === id));
  $('#m-car').hidden = id !== 'route';
  for (const k of Object.keys(L)) setLayer(k, MODES[id].L[k], true);
  if (id === 'route') Q.sort = 'route'; else if (Q.sort === 'route') Q.sort = 'pri';
  $('#q-sort').value = Q.sort;
  // 오른쪽 칸도 같이: 강수 대응 → 강수 대응 · 차량별 경로 → 차량·주기 (지도 때문에 바꾼 칸은 다른 보기로 가면 알림으로 돌린다)
  const want = id === 'rain' ? 'rain' : id === 'route' ? 'dong' : id === 'region' ? 'region' : '';
  if (want && tab !== want) { setTab(want, { from: 'map' }); tabAuto = true; }
  else if (!want && tabAuto) { if (tab === 'rain' || tab === 'dong' || tab === 'region') setTab('alert', { from: 'map' }); tabAuto = false; }
  refreshMap(); renderLegend(); paintMapNote(); renderQueue(); paintRainChip();
}
/** 강수 대응 지도 위 상태 칩: 비가 없으면 ‘비 없음 · 24h 0mm’ (기본 지도와 똑같아 보이지 않게) */
function paintRainChip() {
  if (!rmap) return; // 지도가 준비되면 setMode 가 다시 부른다
  let c = $('#m-rchip');
  if (!c) { c = el('div', 'o-rchip2'); c.id = 'm-rchip'; c.setAttribute('role', 'status'); rmap.stage.appendChild(c); }
  c.hidden = mode !== 'rain';
  if (c.hidden) return;
  c.replaceChildren(el('i'));
  const mm0 = (v) => (v === 0 ? '0mm' : mmText(v));
  if (!fc) { c.dataset.lv = 'none'; c.append(fcBusy ? '강수 받는 중' : '강수 자료 없음'); return; }
  const hd = rainHeadText(rainState(fc, { err: fcErr, busy: fcBusy, online: navigator.onLine }));
  c.dataset.lv = hd.lv;
  c.classList.toggle('mock', !!fc.mock);
  c.append(`${fc.mock ? '모의 · ' : ''}${hd.text} · 24h ${fc.allZero ? mm0(fc.sum24 ?? 0) : '최대 ' + mm0(fc.max)}`);
}
function paintMapNote() {
  let t = NOTES[mode];
  if (mode === 'route' && CMP.on) t = '배정 차량 3대 경로 비교';
  else if (mode === 'route') {
    const n = route && route.order ? route.order.length : 0;
    t = `추천 방문 순서 · ${scopeName()} · 방문 ${n}곳${route && route.km ? ` · ${route.km.toFixed(1)}km` : ''}`;
    // 경로는 도로를 양방향으로 보고 계산한다 (routes.js): 짧은 꼬리표 하나로만 알린다
    $('#m-note').replaceChildren(t, el('span', 'o-mtag', '일방통행·교통 미반영'));
    return;
  }
  $('#m-note').textContent = t;
}
function setLayer(id, v, quiet) {
  const was = L[id]; L[id] = !!v;
  const b = $(`#m-layers [data-id="${id}"]`); if (b) b.setAttribute('aria-pressed', String(L[id]));
  if (['route', 'sweep', 'hot', 'rain'].includes(id) && layers && was !== L[id] && !(id === 'route' && CMP.on)) layers.set(id, L[id]);
  if (!quiet) { if (id === 'dots' || id === 'heat') refreshMap(); renderLegend(); }
}
function regionInfo(lk, code) {
  if (sim && sim.on) return null; // 가상 운행 동안 동 색·장소 수(전체 자료)는 감춘다
  if (!L.heat || lk !== 'dong') return null;
  const a = { n: 0, hm: 0, hi: 0, md: 0, judged: 0 };
  for (const p of placesG) {
    if (p.codes.dong !== code) continue;
    a.n++; if (p.key !== 'unknown') a.judged++;
    if (p.key === 'high') { a.hi++; a.hm++; } else if (p.key === 'mid') { a.md++; a.hm++; }
  }
  if (!a.n) return null;
  return { heat: heatOf(a) * (mode === 'region' ? 1 : 0.45), count: a.n, label: `장소 ${a.n}곳, 상 ${a.hi}곳·중 ${a.md}곳${a.n < 3 ? ' (자료 적음)' : ''}` };
}
function mapPoints() {
  if (sim && sim.on) return [];
  if (!L.dots) return [];
  if (mode === 'rain') return placesF.filter((p) => work.of(p).s !== 'done' && (NEED.includes(p.key) || p.hot));
  return placesF.slice();
}
function refreshMap() {
  if (!rmap) return;
  rmap.setPoints(mapPoints());
  rmap.paint();
  if (drawer) { const p = rmap.points.find((x) => work.key(x) === drawer.key); rmap.selectPoint(p || null, false); }
  placeMarks();
  paintMapNote();
}
// 작업 표시: 완료 = 흐린 체크 · 배정 = 차량 번호(외곽선). 점검 현황 보기에서만. 지도가 움직일 때마다 자리를 다시 잡는다
const markEls = new Map();
function placeMarks() {
  if (!rmap || !rmap.vb) return;
  const [W, H] = rmap.size;
  const want = new Set();
  if (L.dots && mode !== 'route') {
    for (const p of rmap.points) {
      if (p.clu) continue; // 묶음 원(서울특별시·대한민국 화면) 안의 점에는 작업 표시를 달지 않는다
      const w = work.of(p); if (w.s === 'wait') continue;
      if (drawer && drawer.key === work.key(p)) continue; // 고른 지점 둘레에는 다른 표식을 두지 않는다
      const k = work.key(p); want.add(k);
      let m = markEls.get(k);
      const txt = w.s === 'done' ? '✓' : (w.car ? w.car.replace('호차', '') : '배');
      if (!m) { m = el('span', 'o-wm'); m.setAttribute('aria-hidden', 'true'); rmap.marks.appendChild(m); markEls.set(k, m); }
      m.className = `o-wm s-${w.s}`; m.textContent = txt;
      const [px, py] = rmap.toPx(p.dx ?? p.x, p.dy ?? p.y);
      const out = px < -20 || py < -20 || px > W + 20 || py > H + 20;
      m.hidden = out;
      if (!out) m.style.transform = `translate(${(px + 7).toFixed(1)}px, ${(py - 16).toFixed(1)}px)`;
    }
  }
  for (const [k, m] of markEls) if (!want.has(k)) { m.remove(); markEls.delete(k); }
}
function renderLegend() {
  const ul = $('#m-leg'); ul.replaceChildren();
  const li = (cls, node, text) => { const x = el('li', cls); if (node) x.appendChild(node); x.append(text); ul.appendChild(x); };
  if (L.dots) {
    for (const k of ORDER) li(`c-${k}`, el('i', 'dot'), GRADES[k].name);
    if (mode !== 'route') { li('', el('i', 'o-wm s-assigned', '1'), '배정(차량)'); li('', el('i', 'o-wm s-done', '✓'), '완료'); }
  }
  if (CMP.on) for (const c of CARS) li('', el('i', `ln o-csw ${CAR_TONE[c]}`), c);
  else if (L.route) li('', el('i', 'ln r'), '추천 경로');
  if (L.hot) li('', el('i', 'tri'), HOT_LABEL);
  if (L.heat) li('', el('i', 'heat'), '상·중 분포 지수');
  ul.hidden = !ul.children.length;
}
// 지도 단계(성동구 → 동)를 브라우저 기록에 남긴다: 뒤로 가기 = 한 단계 위로 (페이지를 떠나지 않는다).
// 주소(?place= · ?dong=)는 그대로 두고 history.state 만 쓴다. 뒤로 가기로 온 단계는 새 기록을 쌓지 않는다.
let navReplace = false; // ?dong= 로 처음 들어간 동은 새 기록이 아니라 지금 기록을 바꾼다
function navRecord(st) {
  const key = st.codes.join('/');
  const hs = history.state && typeof history.state === 'object' ? history.state : {};
  if (hs.om === undefined || navReplace) { navReplace = false; history.replaceState({ ...hs, om: key }, ''); }
  else if (hs.om !== key) { if (st.auto) history.replaceState({ ...hs, om: key }, ''); else history.pushState({ om: key }, ''); } // 줌아웃으로 오른 단계는 기록을 쌓지 않는다
}
window.addEventListener('popstate', (e) => {
  const key = e.state && e.state.om;
  if (!rmap || typeof key !== 'string') return;
  if (rmap.state().codes.join('/') !== key) rmap.go(key.split('/'));
});
async function initMap() {
  rmap = new RegionMap($('#o-map'), {
    mode: 'browse', wide: true,
    label: '점검 지도: 점을 누르면 장소 상세, 동을 누르면 그 동으로 거릅니다',
    regionInfo, heatLabel: '상·중 등급 분포 지수 (상·중 비율 × 표본 수 가중)',
    pointTip: (p) => { const w = work.of(p); return [`${GRADES[p.key].name} · ${short(p)}`, `${p.dong} · ${stText(w)}`]; },
    onNavigate: (st) => {
      const code = st.level === 3 && st.d ? st.d.code : '';
      if (code !== F.dong) setDong(code, false);
      if (layers) layers.onNavigate();
      navRecord(st);
    },
    onPoint: (p, how) => { if (p && how === 'click') openPlace(p); },
    onOverlays: () => { if (layers) layers.place(); placeMarks(); },
  });
  layers = initLayers({
    rmap, hotSpots: () => hotSpotsF(), getStops: () => stopsOf(routeTargets()),
    onStop: (p) => openPlace(p), onRoute: () => {}, onPick: () => { scheduleRoute(); if (CMP.on) setCmp(true); }, startMin: true,
    declutter: true, // 경로 순번이 겹치면 묶음(‘6–9’)으로 · 고른 곳과 앞뒤 순번은 따로
  });
  rmap.setPoints(mapPoints());
  // 새로고침·뒤로 가기로 다시 온 경우: 남아 있는 지도 단계(history.state.om)로 시작하고, 첫 이동은 기록을 바꾸기만 한다
  const om = history.state && typeof history.state.om === 'string' ? history.state.om.split('/') : null;
  // 처음 화면은 서울특별시. 남아 있는 지도 단계는 대한민국·다른 시·도·구도 그대로 (성동구 동이면 목록도 그 동으로 거른다)
  const okOm = om && om.length <= 3 && om.every((c) => /^\d*$/.test(c)) && (om.length < 3 || om.slice(0, 2).join('/') !== SD_CODES.join('/') || dongs.some((d) => d.code === om[2]));
  const sdDong = okOm && om.length === 3 && om.slice(0, 2).join('/') === SD_CODES.join('/');
  if (sdDong && !F.dong) setDong(om[2], false);
  navReplace = true;
  await rmap.go(F.dong ? [...SD_CODES, F.dong] : (okOm ? om : MAP_HOME), { instant: true });
  for (const id of ['route', 'sweep', 'hot', 'rain']) if (L[id]) layers.set(id, true);
  renderLegend();
}
/** 신고 집중 지역: 지금 거르기에 든 장소가 속한 곳만 */
function hotSpotsF() {
  if (!D) return [];
  const inF = new Set(placesF.map((p) => p.hot).filter(Boolean));
  return D.hot.filter((h) => inF.has(h));
}

// ───────────── 상황 칸: 탭 ─────────────
const TABS = ['alert', 'rain', 'dong', 'region'];
let tabAuto = false; // 지도 보기 때문에 오른쪽 칸을 바꿨으면 true
/** o.from === 'map': 지도 보기에서 부른 것 (다시 지도를 바꾸지 않는다) */
function setTab(id, o = {}) {
  tab = id;
  if (!o.from) {
    tabAuto = false;
    // 오른쪽 ‘강수 대응’을 고르면 지도도 강수 대응으로
    if (id === 'rain' && mode !== 'rain' && rmap) setMode('rain');
    if (id === 'region' && mode !== 'region' && rmap) setMode('region'); // 오른쪽 ‘지역 분석’ ↔ 지도 ‘지역 분석’
  }
  for (const t of TABS) {
    const b = $('#t-' + t), on = t === id;
    b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
    $('#p-' + t).hidden = !on;
  }
}
for (const t of TABS) $('#t-' + t).addEventListener('click', () => setTab(t));
$('.o-tabs').addEventListener('keydown', (e) => {
  const i = TABS.indexOf(tab);
  let n = -1;
  if (e.key === 'ArrowRight') n = (i + 1) % TABS.length; else if (e.key === 'ArrowLeft') n = (i + TABS.length - 1) % TABS.length;
  else if (e.key === 'Home') n = 0; else if (e.key === 'End') n = TABS.length - 1;
  if (n < 0) return;
  e.preventDefault(); setTab(TABS[n]); $('#t-' + TABS[n]).focus();
});

// ───────────── 알림 ─────────────
function alertsNow() {
  const A = [];
  if (locFail) A.push({ lv: 'danger', t: LOC_FAIL, d: '장소 수·경로를 셀 수 없습니다', act: ['다시 시도', () => location.reload()] });
  const hit = (c) => placesF.filter(c.test);
  const listText = (l) => l.slice(0, 3).map(short).join(' · ') + (l.length > 3 ? ` 외 ${l.length - 3}곳` : '');
  const condAct = (c, label = '목록') => [label, () => applyCond(c)];
  const rs = rainState(fc, { err: fcErr, busy: fcBusy, online: navigator.onLine });
  const A0 = A.length;
  if (fc) {
    const hrs = fc.hours.filter((h) => h.mm != null);
    const dz = hrs.filter((h) => h.mm >= 30), wn = hrs.filter((h) => h.mm >= 15 && h.mm < 30);
    if (dz.length) A.push({ lv: 'danger', t: `점검 위험 강수 예보 ${dz.length}시간`, d: `시간당 30mm 이상 · 처음 ${hourText(dz[0].t)} · ${RAIN_POLICY_NOTE}`, act: ['강수 대응', () => { setTab('rain'); setMode('rain'); }] });
    if (wn.length) A.push({ lv: 'warn', t: `점검 주의 강수 예보 ${wn.length}시간`, d: `시간당 15mm 이상 · 처음 ${hourText(wn[0].t)} · ${RAIN_POLICY_NOTE}`, act: ['강수 대응', () => { setTab('rain'); setMode('rain'); }] });
    if (fc.max3 != null && fc.max3 >= 60) A.push({ lv: 'danger', t: '3시간 60mm 이상 예보', d: `최대 ${mmText(fc.max3)} · ${hourText(fc.max3At)}까지`, act: ['강수 대응', () => setTab('rain')] });
    // 지난 1시간 값도 KPI·배지와 같은 기준으로 (예보만 보면 '정상'과 '점검 위험'이 함께 뜰 수 있다)
    const nowMm = fc.now.mm;
    const nowHit = nowMm != null && nowMm >= 15;
    if (nowHit) A.push({ lv: nowMm >= 30 ? 'danger' : 'warn', t: `지난 1시간 강수 ${mmText(nowMm)} · ${nowMm >= 30 ? '점검 위험' : '점검 주의'}`, d: `시간당 ${nowMm >= 30 ? 30 : 15}mm 이상 · ${RAIN_POLICY_NOTE}`, act: ['강수 대응', () => { setTab('rain'); setMode('rain'); }] });
    if (dz.length || wn.length || nowHit || (fc.max3 != null && fc.max3 >= 60)) {
      const c = COND.hiOpen(), l = hit(c);
      if (l.length) A.push({ lv: 'danger', t: `비 오기 전 상 등급 점검 전 ${l.length}곳`, d: listText(l), act: condAct(c) });
    }
    // 도상훈련 가상 강수에서 나온 알림은 '모의'로 표시한다
    if (fc.mock) for (let i = A0; i < A.length; i++) { A[i].t = '모의 · ' + A[i].t; A[i].d = (A[i].d ? A[i].d + ' · ' : '') + MOCK_NOTE; }
  }
  { const c = COND.hiWait(), l = hit(c); if (l.length) A.push({ lv: 'warn', t: `상 등급 미배정 ${l.length}곳`, d: listText(l), act: condAct(c) }); }
  {
    const c = COND.multi(), l = hit(c);
    const spots = new Set(l.map((p) => p.hot)).size;
    if (l.length) A.push({ lv: 'warn', t: `${MULTI_LABEL} 점검 전 ${l.length}곳`, d: `지역 ${spots}곳 · 서로 다른 날 신고 · ${listText(l)}`, act: condAct(c) });
  }
  {
    const c1 = COND.late(), l1 = hit(c1);
    if (l1.length) A.push({ lv: 'warn', t: `배정 후 24시간 지난 완료 전 ${l1.length}곳`, d: carSummary(l1), act: condAct(c1) });
    else { const c2 = COND.assigned(), l2 = hit(c2); if (l2.length) A.push({ lv: 'info', t: `점검 배정 · 완료 전 ${l2.length}곳`, d: carSummary(l2), act: condAct(c2) }); }
  }
  {
    const c = COND.follow(), l = hit(c);
    if (l.length) { const pk = l.filter((p) => work.of(p).o === 'revisit').length; A.push({ lv: 'warn', t: `재방문 ${l.length}곳`, d: `주차 ${pk} · 추가 확인 ${l.length - pk} · ${listText(l)}`, act: condAct(c) }); }
  }
  { const c = COND.transfer(), l = hit(c); if (l.length) A.push({ lv: 'info', t: `파손 이관 ${l.length}곳`, d: listText(l), act: condAct(c) }); }
  { const c = COND.carried(), l = hit(c); if (l.length) A.push({ lv: 'warn', t: `이전 주기 이월 ${l.length}곳`, d: carSummary(l), act: condAct(c) }); }
  { const c = COND.unknown(), l = hit(c); if (l.length) A.push({ lv: 'info', t: `판단 불가 ${l.length}곳`, d: ACTION.unknown.action, act: condAct(c) }); }
  { const c = COND.capped(), l = hit(c); if (l.length) A.push({ lv: 'info', t: `덮개(설치 목적 확인) 점검 전 ${l.length}곳`, d: `${ACTION.capped.action} · 강수 전 개방 여부 확인 · ${listText(l)}`, act: condAct(c) }); }
  if (work.backupInfo().nudge) { const bi = work.backupInfo(); A.push({ lv: 'info', t: `백업 권장 · 마지막 백업 뒤 ${bi.since}건 바뀜`, d: bi.at ? `마지막 JSON 백업 ${stamp(bi.at)}` : 'JSON 백업 기록 없음 · 이 기기에만 저장', act: ['백업', () => $('#o-save').click()] }); }
  if (saveState().s === 'failed') A.push({ lv: 'danger', t: '작업 기록 저장 실패', d: '진행률은 저장된 값이 아닙니다', act: ['다시 시도', () => { work.retry(); }] });
  if (!fc || rs.id === 'stale' || rs.id === 'offline' || rs.id === 'partial' || rs.id === 'nodata') A.push({ lv: 'info', t: rs.text, d: fc ? RAIN_SRC : (fcErr || RAIN_SRC), act: fcBusy ? null : ['다시 받기', () => loadRain(true)] });
  else if (!fc.mock && !A.some((a) => a.t.includes('강수') || a.t.includes('3시간'))) A.push({ lv: 'ok', t: '24시간 점검 주의 기준(15mm/h) 미만', d: `최대 ${mmText(fc.max)}${fc.maxAt ? ` (${hourText(fc.maxAt)})` : ''} · 합계 ${mmText(fc.sum24)}` });
  const order = { danger: 0, warn: 1, info: 2, ok: 3 };
  return A.sort((a, b) => order[a.lv] - order[b.lv]);
}
function carSummary(list) {
  const by = new Map();
  for (const p of list) { const c = work.of(p).car || '담당 없음'; by.set(c, (by.get(c) || 0) + 1); }
  return [...by.entries()].map(([c, n]) => `${c} ${n}`).join(' · ');
}
const LV = { danger: '위험', warn: '주의', info: '알림', ok: '정상' };
function renderAlerts() {
  const A = alertsNow();
  const box = $('#p-alert'); box.replaceChildren();
  const ul = el('ul', 'o-alerts');
  for (const a of A) {
    const li = el('li', `o-al lv-${a.lv}`);
    li.appendChild(el('span', 'o-lv', LV[a.lv]));
    const t = el('div', 'o-alt'); t.appendChild(el('b', '', a.t)); if (a.d) t.appendChild(el('span', '', a.d));
    li.appendChild(t);
    if (a.act) { const b = btn('o-btn o-btn-s o-btn-q', a.act[0]); b.addEventListener('click', a.act[1]); li.appendChild(b); }
    ul.appendChild(li);
  }
  box.appendChild(ul);
  const n = A.filter((a) => a.lv === 'danger' || a.lv === 'warn').length;
  for (const id of ['#t-alert-n', '#mt-side-n']) {
    const badge = $(id); badge.textContent = n ? String(n) : ''; badge.hidden = !n;
    badge.className = 'o-badge' + (A.some((a) => a.lv === 'danger') ? ' dz' : '');
  }
  $('#t-alert').setAttribute('aria-label', `알림${n ? ` ${n}건` : ''}`);
}

// ───────────── 강수 대응 ─────────────
async function loadRain(force) {
  fcBusy = true; paintRainPill(); renderKpis(); renderRain(); renderAlerts();
  try { fcReal = await fetchForecast(force); fcErr = ''; } catch (e) { fcReal = lastForecast(); fcErr = String((e && e.message) || e).slice(0, 60); }
  fc = rainMock ? mockForecast(rainMock) : fcReal;
  fcBusy = false;
  paintRainPill(); renderKpis(); renderAlerts(); renderRain();
}
window.addEventListener('online', () => loadRain(true));
window.addEventListener('offline', () => { paintRainPill(); renderKpis(); renderAlerts(); renderRain(); });
/** 도상훈련 가상 강수 켜고 끄기 ('' = 실제 예보). 가상 값은 저장·보고서·내보내기에 쓰지 않는다 */
function setRainMock(level) {
  rainMock = MOCK[level] ? level : '';
  drill.clear();
  fc = rainMock ? mockForecast(rainMock) : fcReal;
  document.body.classList.toggle('mock-rain', !!rainMock);
  const bar = $('#o-mockbar'); bar.hidden = !rainMock;
  $('#o-mockbar-t').textContent = rainMock ? `${MOCK[rainMock].name} · ${MOCK_NOTE}` : MOCK_NOTE;
  paintRainPill(); renderKpis(); renderAlerts(); renderRain();
}
$('#o-mockbar-x').addEventListener('click', () => { setRainMock(''); toast('실제 예보로 돌아왔습니다'); });
function paintRainPill() {
  const pill = $('#o-rainpill');
  const rs = rainState(fc, { err: fcErr, busy: fcBusy, online: navigator.onLine });
  if (!fc) { pill.dataset.lv = 'none'; $('#o-rainpill-t').textContent = rs.text; return; }
  const hd = rainHeadText(rs);
  pill.dataset.lv = hd.lv;
  $('#o-rainpill-t').textContent = (fc.mock ? '모의 · ' : '') + (hd.text === '갱신 지연' ? rs.text : `${hd.text} · 24시간 최대 ${mmText(fc.max)}` + (rs.id !== 'ok' && rs.id !== 'none' ? ` · ${rs.text}` : ''));
  pill.classList.toggle('mock', !!fc.mock);
}
function rainTop(n = 5) {
  const cand = placesF.filter((p) => work.of(p).s !== 'done' && (NEED.includes(p.key) || p.hot));
  const sc = (p) => p.score + (p.hot && p.hot.multiDay ? 10 : 0);
  return cand.sort((a, b) => sc(b) - sc(a) || (RANK[b.key] - RANK[a.key]) || a.addr.localeCompare(b.addr)).slice(0, n);
}
function rainChart() {
  const W = 360, H = 180, L0 = 30, R0 = 6, T0 = 10, B0 = 20;
  const vals = fc.hours.map((h) => h.mm).filter((v) => v != null);
  const top = Math.max(5, Math.ceil(Math.max(...vals, fc.now.mm || 0) * 1.25 / 5) * 5); // 예보량에 맞춘 눈금
  const y = (v) => T0 + (H - T0 - B0) * (1 - Math.min(v, top) / top);
  const s = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'o-rchart', role: 'img' });
  const ticks = [0, top / 2, top];
  for (const v of ticks) {
    s.appendChild(svg('line', { x1: L0, x2: W - R0, y1: y(v), y2: y(v), class: 'gl' }));
    const t = svg('text', { x: L0 - 4, y: y(v) + 3.5, class: 'ax', 'text-anchor': 'end' }); t.textContent = String(Math.round(v)); s.appendChild(t);
  }
  const refs = OFFICIAL_REFS.filter((r) => r.v <= top); // 지금 범위 안의 기준선만
  for (const r of refs) s.appendChild(svg('line', { x1: L0, x2: W - R0, y1: y(r.v), y2: y(r.v), class: 'ref ' + r.cls }));
  const hours = fc.hours, n = hours.length || 24, bw = (W - L0 - R0) / n;
  hours.forEach((h, i) => {
    const x = L0 + i * bw + 1;
    if (h.mm == null) { // 결측: 빗금 칸 (0mm 로 그리지 않는다)
      const rc = svg('rect', { x: x.toFixed(1), y: T0, width: Math.max(1, bw - 2).toFixed(1), height: H - T0 - B0, class: 'miss' });
      const ti = svg('title'); ti.textContent = `${hourText(h.t)} 예보 누락`; rc.appendChild(ti); s.appendChild(rc);
    } else {
      const st = rainStage(h.mm);
      const bh = Math.max(h.mm > 0 ? 1.5 : 0, y(0) - y(h.mm));
      const rc = svg('rect', { x: x.toFixed(1), y: (y(0) - bh).toFixed(1), width: Math.max(1, bw - 2).toFixed(1), height: bh.toFixed(1), class: 'bar b-' + st.tone, rx: 1.5 });
      const ti = svg('title'); ti.textContent = `${hourText(h.t)} ${mmText(h.mm)}${h.prob != null ? ` · 확률 ${h.prob}%` : ''}`; rc.appendChild(ti);
      s.appendChild(rc);
    }
    if (i % 3 === 0) { const t = svg('text', { x: (x + bw / 2 - 1).toFixed(1), y: H - 5, class: 'ax', 'text-anchor': 'middle' }); t.textContent = String(Number(h.t.slice(11, 13))); s.appendChild(t); }
  });
  s.setAttribute('aria-label', `다음 24시간 시간별 강수 예보. 최대 ${mmText(fc.max)}${fc.maxAt ? ` ${hourText(fc.maxAt)}` : ''}, 합계 ${mmText(fc.sum24)}${fc.missing ? `, 누락 ${fc.missing}시간` : ''}`);
  return { s, refs };
}
function renderRain() {
  paintRainChip();
  const box = $('#p-rain');
  const ae = document.activeElement, fid = ae && box.contains(ae) ? ae.dataset.fid || '' : '';
  try { drawRain(box); } finally {
    if (fid) { const f = box.querySelector(`[data-fid="${fid}"]`); if (f) f.focus({ preventScroll: true }); }
  }
}
function drawRain(box) {
  box.replaceChildren();
  const rs = rainState(fc, { err: fcErr, busy: fcBusy, online: navigator.onLine });
  // 도상훈련: 실제 예보 / 모의 주의 / 모의 위험
  const ms = el('div', 'o-seg o-mockseg'); ms.setAttribute('role', 'group'); ms.setAttribute('aria-label', '강수 자료 (도상훈련)');
  for (const [id, name] of [['', '실제 예보'], ['warn', '모의 주의 20mm/h'], ['danger', '모의 위험 35mm/h']]) {
    const b = btn('', name, { 'aria-pressed': String(rainMock === id), 'data-fid': 'mock-' + (id || 'real') });
    b.addEventListener('click', () => { if (rainMock !== id) setRainMock(id); });
    ms.appendChild(b);
  }
  box.appendChild(ms);
  if (fc && fc.mock) box.appendChild(el('p', 'o-mockwarn', `${MOCK[fc.mock].name} · ${MOCK_NOTE} · 저장·보고서·내보내기에 쓰지 않습니다`));
  box.appendChild(el('p', 'o-rsrc', fc && fc.mock ? `가상 값 · ${MOCK[fc.mock].desc} · ${RAIN_POLICY_NOTE}` : `${RAIN_SRC} · ${RAIN_POLICY_NOTE}`));
  if (fc && fc.mock) box.appendChild(drillBox(fc.mock));
  const head = el('div', 'o-rhead');
  if (fc) {
    const hd = rainHeadText(rs);
    const big = el('div', `o-rbig lv-${hd.lv}`);
    big.appendChild(el('span', 'k', '지난 1시간'));
    big.appendChild(el('b', '', mmText(fc.now.mm)));
    big.appendChild(el('span', 'o-rst', hd.text));
    head.appendChild(big);
    const dl = el('dl', 'o-kv');
    const kv = (k, v) => { const d = el('div'); d.appendChild(el('dt', '', k)); d.appendChild(el('dd', '', v)); dl.appendChild(d); };
    kv('24시간 최대', mmText(fc.max) + (fc.maxAt ? ` · ${hourText(fc.maxAt)}` : ''));
    kv('처음 비', fc.firstAt ? hourText(fc.firstAt) : fc.noData ? '자료 없음' : fc.missing ? '없음 (누락 제외)' : '없음');
    kv('3시간 최대', mmText(fc.max3));
    kv('받은 시각', fc.mock ? '가상 값 (받지 않음)' : hm(fc.at));
    head.appendChild(dl);
  } else head.appendChild(el('p', 'o-none', rs.text));
  const rb = btn('o-btn o-btn-s o-btn-q', '다시 받기'); rb.disabled = fcBusy; rb.addEventListener('click', () => loadRain(true));
  head.appendChild(rb);
  box.appendChild(head);
  if (fc && rs.id !== 'ok' && rs.id !== 'none') box.appendChild(el('p', `o-rstate s-${rs.id}`, rs.text));
  if (fc && fc.allZero && (fc.mock || rs.id === 'none')) {
    box.appendChild(el('p', 'o-rzero', `향후 24시간 비 없음 · 최대 ${mmText(fc.max)} · 그래프 생략`));
  } else if (fc) {
    const ch = el('figure', 'o-rfig');
    const { s, refs } = rainChart();
    ch.appendChild(s);
    const cap = el('figcaption');
    if (refs.length) {
      const lg = el('span', 'o-rlg');
      for (const r of refs) { const i = el('span', 'r ' + r.cls); i.appendChild(el('i')); i.append(`${r.name} (${r.src})`); lg.appendChild(i); }
      cap.appendChild(lg);
    }
    cap.appendChild(el('span', 'src', `시간당 mm${fc.missing ? ` · 빗금 = 예보 누락 ${fc.missing}시간` : ''}`));
    ch.appendChild(cap);
    box.appendChild(ch);
  }
  const sec = el('section', 'o-rtop');
  const h = el('div', 'o-sh'); h.appendChild(el('h3', '', '비 오기 전 먼저 확인할 곳'));
  const top = rainTop(5);
  h.appendChild(el('span', '', `${top.length}곳`));
  sec.appendChild(h);
  const ol = el('ol', 'o-mini');
  top.forEach((p) => {
    const li = el('li');
    const b = btn('o-mrow');
    b.appendChild(chip(p.key));
    const t = el('span', 'o-qt'); t.appendChild(el('b', '', short(p)));
    t.appendChild(el('span', 'o-qm', [p.dong, p.hot ? (p.hot.multiDay ? '여러 날 신고' : '신고 집중') : ''].filter(Boolean).join(' · ')));
    b.appendChild(t);
    const w = work.of(p); b.appendChild(el('span', `o-st s-${w.s}`, stText(w)));
    b.addEventListener('click', () => openPlace(p, b));
    li.appendChild(b); ol.appendChild(li);
  });
  if (!top.length) ol.appendChild(el('li', 'o-empty', '남은 곳 없음'));
  sec.appendChild(ol);
  if (top.length) {
    const act = el('div', 'o-acts');
    const s1 = btn('o-btn o-btn-s o-btn-q', '점검 목록에서 보기');
    s1.addEventListener('click', () => applyCond(COND.keys(new Set(top.map(work.key)), '비 오기 전 확인')));
    act.append(s1); sec.appendChild(act);
  }
  box.appendChild(sec);
  // 덮개 별도 큐: 덮개는 막힘 판정이 아니라 설치 목적 확인 대상 (비 오기 전 개방 여부)
  const capL = placesF.filter(COND.capped().test);
  const cs = el('section', 'o-rtop o-capq');
  const chh = el('div', 'o-sh'); chh.appendChild(el('h3', '', '덮개(설치 목적 확인) 점검 전')); chh.appendChild(el('span', '', `${capL.length}곳`));
  cs.appendChild(chh);
  cs.appendChild(el('p', 'o-fine', ACTION.capped.action));
  if (capL.length) {
    const act = el('div', 'o-acts');
    const b = btn('o-btn o-btn-s o-btn-q', `덮개 ${capL.length}곳 목록에서 보기`);
    b.addEventListener('click', () => applyCond(COND.capped()));
    act.appendChild(b); cs.appendChild(act);
  }
  box.appendChild(cs);
}
/** 도상훈련 단계별 행동 (체크는 화면에만, 저장하지 않는다) */
function drillBox(level) {
  const sec = el('section', 'o-drill');
  const h = el('div', 'o-sh'); h.appendChild(el('h3', '', `${MOCK[level].name} · 상황실 행동`));
  const steps = DRILL_STEPS[level];
  h.appendChild(el('span', '', `${steps.filter((x) => drill.has(x.id)).length}/${steps.length}`));
  sec.appendChild(h);
  const ol = el('ol', 'o-drl');
  steps.forEach((x, i) => {
    const li = el('li', drill.has(x.id) ? 'ok' : '');
    const lab = el('label', 'o-chk');
    const cb = el('input'); cb.type = 'checkbox'; cb.checked = drill.has(x.id); cb.dataset.fid = 'drill-' + x.id;
    cb.addEventListener('change', () => { if (cb.checked) drill.add(x.id); else drill.delete(x.id); renderRain(); });
    const n = x.cond ? placesF.filter(COND[x.cond]().test).length : null;
    lab.append(cb, el('span', '', `${'①②③④⑤⑥'[i]} ${x.t}${n != null ? ` · ${n}곳` : ''}`));
    li.appendChild(lab);
    if (x.cond && n) { const b = btn('o-btn o-btn-s o-btn-q', '목록'); b.setAttribute('aria-label', `${x.t} 목록 보기`); b.addEventListener('click', () => applyCond(COND[x.cond]())); li.appendChild(b); }
    else if (x.act === 'route') { const b = btn('o-btn o-btn-s o-btn-q', '경로'); b.addEventListener('click', () => { setMode('route'); showMap(); }); li.appendChild(b); }
    else if (x.act === 'compare') { const b = btn('o-btn o-btn-s o-btn-q', '3대 비교'); b.addEventListener('click', () => { setMode('route'); setCmp(true); showMap(); }); li.appendChild(b); }
    ol.appendChild(li);
  });
  sec.appendChild(ol);
  const hw = placesF.filter(COND.hiWait().test).length;
  const act = el('div', 'o-acts');
  const b = btn('o-btn o-btn-s', `상 등급 미배정 목록 열기 (${hw}곳)`, { 'data-fid': 'drill-open' }); b.disabled = !hw;
  b.addEventListener('click', () => applyCond(COND.hiWait()));
  act.appendChild(b); sec.appendChild(act);
  sec.appendChild(el('p', 'o-fine', '체크는 저장 안 됨 · 배정·완료는 저장됨'));
  return sec;
}

// ───────────── 차량·주기 ─────────────
const DS = { col: 'target', dir: -1 };
// 차량별 업무량: 차량마다 배정(완료 전) 장소로 추천 경로를 계산해 이동 거리 · 작업 포함 시간 · 예상 종료
const LOAD = { key: '', seq: 0, busy: false, res: null };
async function scheduleCarLoad() {
  if (locFail || !D) return;
  const start = startPt();
  const lists = CARS.map((car) => placesG.filter((p) => { const w = work.of(p); return w.car === car && w.s === 'assigned' && p.lat != null; }));
  const key = lists.map((l) => l.map(work.key).join('|')).join('#') + '@' + start.lat + ',' + start.lng;
  if (key === LOAD.key) return;
  LOAD.key = key; const seq = ++LOAD.seq;
  const res = new Map();
  // 배정이 하나도 없으면 계산할 것이 없다: 바로 채우고 다시 그리지 않는다 (그리는 중에 부르므로)
  if (lists.every((l) => !l.length)) { for (const car of CARS) res.set(car, { n: 0, visits: 0, km: 0, out: 0 }); LOAD.res = res; LOAD.busy = false; return; }
  LOAD.busy = true;
  for (let i = 0; i < CARS.length; i++) {
    const list = lists[i];
    try {
      const Rt = list.length ? await planRoute(routeStops(list, ORDER), start, { merge: false }) : { order: [], km: 0, skipped: [] };
      res.set(CARS[i], { n: list.length, visits: Rt.order.length, km: Rt.km || 0, out: list.length - Rt.order.length });
    } catch { res.set(CARS[i], { n: list.length, err: true }); }
    if (seq !== LOAD.seq) return;
  }
  LOAD.res = res; LOAD.busy = false;
  renderDong();
}
/** 오른쪽 ‘지역 분석’: 누적 요약 + 동별 순위 (ops-insights.js). 예전 예상 대시보드와 같은 기준 (위치 확인된 신고 당시 사진, 내 사진 제외) */
function renderRegion() {
  const box = $('#p-region'); if (!box || !sd || !D) return;
  regionPanel(box, {
    recs: D.recs, sgg: SD_SGG, dongs, grades: F.grades, dong: F.dong, dongName,
    scope: (D.all ? '전체 기간' : '기간 적용') + (F.grades.size < ORDER.length ? ' · 선택 등급' : '') + ' · 성동구',
    onDong: (code) => setDong(code, true),
  });
}
function renderDong() {
  const box = $('#p-dong');
  const ae = document.activeElement, fid = ae && box.contains(ae) ? ae.dataset.fid || '' : '';
  try { drawDong(box); } finally {
    if (fid) { const f = box.querySelector(`[data-fid="${fid}"]`); if (f) f.focus({ preventScroll: true }); }
  }
}
function drawDong(box) {
  box.replaceChildren();
  if (locFail) { // 진행률·차량별 수치를 0% 로 보이지 않는다
    const p = el('p', 'o-empty o-fail', LOC_FAIL + ' '); p.appendChild(retryBtn()); box.appendChild(p);
    return;
  }
  const rows = dongStats(placesG, (p) => work.of(p));
  const tot = rows.reduce((a, r) => ({ n: a.n + r.n, target: a.target + r.target, done: a.done + r.done, assigned: a.assigned + r.assigned }), { n: 0, target: 0, done: 0, assigned: 0 });
  // 주기
  const head = el('div', 'o-dhead');
  const s = work.start();
  const c = el('span', 'o-cyc'); c.append('이번 점검 주기 '); c.appendChild(el('b', '', s ? dateText(ymd(new Date(s))) + ' 시작' : '아직 기록 없음'));
  head.appendChild(c);
  const acts = el('span', 'o-cycb');
  const nb = btn('o-btn o-btn-s o-btn-q', '새 주기…'); nb.addEventListener('click', newCycleDlg);
  const pb = btn('o-btn o-btn-s o-btn-q', `이전 주기 ${work.cycles().length}`); pb.addEventListener('click', pastCycles); pb.disabled = !work.cycles().length;
  const xb = btn('o-btn o-btn-s o-btn-q', '백업'); xb.addEventListener('click', () => $('#o-save').click());
  acts.append(nb, pb, xb); head.appendChild(acts);
  box.appendChild(head);
  const big = el('div', 'o-prog');
  const bar = el('div', 'o-pbar'); bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', String(tot.target)); bar.setAttribute('aria-valuenow', String(tot.done));
  bar.setAttribute('aria-label', `이번 점검 진행률 ${pct(tot.done, tot.target)}%`);
  const i1 = el('i', 'dn'); i1.style.width = pct(tot.done, tot.target, 2) + '%';
  const i2 = el('i', 'as'); i2.style.width = pct(tot.assigned, tot.target, 2) + '%';
  bar.append(i1, i2);
  const t = el('div', 'o-pt');
  t.appendChild(el('b', '', `${pct(tot.done, tot.target)}%`));
  t.appendChild(el('span', '', `성동구 전체 · 점검 완료 ${tot.done} · 점검 배정 ${tot.assigned} · 미배정 ${tot.target - tot.done - tot.assigned} / 상·중 ${tot.target}곳`));
  big.append(t, bar);
  // 이 칸(진행률·차량·동 표)은 동 거르기와 상관없이 성동구 전체 기준
  if (F.dong) big.appendChild(el('p', 'o-fine', '성동구 전체 기준'));
  if (saveState().s !== 'saved') big.appendChild(el('p', 'o-dlg-warn', '저장되지 않은 변경이 있습니다 · 위 숫자는 이 화면에만 반영'));
  box.appendChild(big);
  // 차량별 업무량: 남은 곳 · 이동 거리 · 작업 포함 시간 · 예상 종료 (출발 시각부터)
  scheduleCarLoad();
  const cars = el('ul', 'o-carl'); cars.setAttribute('aria-label', '차량별 업무량');
  for (const car of CARS) {
    const mine = placesG.filter((p) => work.of(p).car === car);
    const a = mine.filter((p) => work.of(p).s === 'assigned').length, d = mine.filter((p) => work.of(p).s === 'done').length;
    const li = el('li');
    const r1 = el('div', 'o-carh');
    r1.appendChild(el('i', `o-csw ${CAR_TONE[car]}`));
    r1.appendChild(el('b', '', car));
    r1.appendChild(el('span', 'o-carn', `남은 ${a}곳 · 완료 ${d}${a + d ? ` (${pct(d, a + d)}%)` : ''}`));
    const rb = btn('o-btn o-btn-s o-btn-q', '경로', { 'data-fid': 'car-' + car }); rb.disabled = !a; rb.setAttribute('aria-label', `${car} 경로 보기`);
    rb.addEventListener('click', () => { Q.cond = null; Q.q = ''; Q.status = 'all'; $('#q-search').value = ''; setRouteCar(car); setMode('route'); renderQueue(); showMap(); });
    r1.appendChild(rb);
    li.appendChild(r1);
    if (a) {
      const r2 = el('div', 'o-carl2');
      const Lr = !LOAD.busy && LOAD.res ? LOAD.res.get(car) : null;
      if (!Lr) r2.append('경로 계산 중…');
      else if (Lr.err) r2.append('경로 계산 실패');
      else {
        const tot = tripMin(Lr.km, Lr.visits);
        r2.append(`${Lr.km.toFixed(1)}km · 작업 포함 ${minText(tot)} · 종료 `);
        r2.appendChild(el('b', '', endAt(tot)));
        if (Lr.out) r2.append(` · 경로 제외 ${Lr.out}`);
        if (tot > OVER_MIN) { r2.appendChild(el('span', 'o-over', '8시간 초과')); li.classList.add('over'); }
      }
      li.appendChild(r2);
    }
    cars.appendChild(li);
  }
  box.appendChild(cars);
  // 권역별 자동 배정안 + 보고
  const aw = el('div', 'o-auto');
  const waitN = placesG.filter((p) => isTarget(p) && p.codes.sgg === SD_SGG && work.of(p).s === 'wait').length;
  const ab = btn('o-btn o-btn-s', `미배정 상·중 ${waitN}곳 권역별 배정안…`); ab.disabled = !waitN; ab.dataset.fid = 'auto';
  ab.addEventListener('click', autoAssignDlg);
  const wl = el('label', 'o-wmin'); wl.append('건당 현장 작업');
  const wi = el('input', 'o-inp o-inp-n'); wi.type = 'number'; wi.min = '0'; wi.max = '60'; wi.step = '1'; wi.value = String(workMin); wi.inputMode = 'numeric'; wi.dataset.fid = 'wmin';
  wi.addEventListener('change', () => { setWorkMin(wi.value); wi.value = String(workMin); renderKpis(); renderDong(); if (CMP.on) paintCmp(); });
  wl.append(wi, '분');
  const sl = el('label', 'o-wmin'); sl.append('출발');
  const si = el('input', 'o-inp o-inp-t'); si.type = 'time'; si.value = shiftStart; si.step = '300'; si.dataset.fid = 'shift';
  si.addEventListener('change', () => {
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(si.value)) { shiftStart = si.value; try { localStorage.setItem(SHIFT_KEY, shiftStart); } catch { /* 화면 설정 */ } }
    si.value = shiftStart; renderDong();
  });
  sl.appendChild(si);
  const rp = btn('o-btn o-btn-s o-btn-q', '보고용 요약 인쇄'); rp.addEventListener('click', printReport);
  const rc = btn('o-btn o-btn-s o-btn-q', '보고 문구 복사'); rc.addEventListener('click', copyReport);
  aw.append(ab, wl, sl, rp, rc);
  box.appendChild(aw);
  // 동별 표
  const cols = [['name', '동'], ['n', '후보'], ['high', '상'], ['mid', '중'], ['done', '완료'], ['rate', '진행률']];
  const val = (r, k) => (k === 'rate' ? (r.target ? r.done / r.target : -1) : r[k]);
  rows.sort((a, b) => {
    const x = val(a, DS.col), yv = val(b, DS.col);
    const c2 = typeof x === 'string' ? x.localeCompare(yv) : x - yv;
    return c2 * DS.dir || b.target - a.target || a.name.localeCompare(b.name);
  });
  const tb = el('table', 'o-tbl');
  tb.appendChild(el('caption', 'visually-hidden', '동별 점검 진행 (머리 칸을 누르면 정렬)'));
  const thead = el('thead'), hr = el('tr');
  for (const [k, name] of cols) {
    const th = el('th'); th.scope = 'col';
    if (k !== 'name') th.className = 'n';
    th.setAttribute('aria-sort', DS.col === k ? (DS.dir > 0 ? 'ascending' : 'descending') : 'none');
    const b = btn('o-thb', name);
    if (DS.col === k) b.appendChild(el('span', 'ar', DS.dir > 0 ? '▲' : '▼'));
    b.addEventListener('click', () => { if (DS.col === k) DS.dir = -DS.dir; else { DS.col = k; DS.dir = k === 'name' ? 1 : -1; } renderDong(); box.querySelector(`.o-tbl:not(.o-cartbl) th:nth-child(${cols.findIndex((c3) => c3[0] === k) + 1}) button`).focus(); });
    th.appendChild(b); hr.appendChild(th);
  }
  thead.appendChild(hr); tb.appendChild(thead);
  const tbody = el('tbody');
  for (const r of rows) {
    const tr = el('tr', r.code === F.dong ? 'on' : '');
    const th = el('th'); th.scope = 'row';
    const b = btn('o-dlink', r.name); b.setAttribute('aria-label', `${r.name}만 보기`);
    b.addEventListener('click', () => setDong(r.code === F.dong ? '' : r.code, true));
    th.appendChild(b); tr.appendChild(th);
    for (const k of ['n', 'high', 'mid', 'done']) tr.appendChild(el('td', 'n', String(r[k])));
    const td = el('td', 'o-rate');
    const mb = el('span', 'o-mbar'); const f = el('i'); f.style.width = (r.target ? 100 * r.done / r.target : 0) + '%'; mb.appendChild(f);
    td.append(mb, el('span', 'p', r.target ? `${pct(r.done, r.target)}%` : '—'));
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
  if (!rows.length) { const tr = el('tr'); const td = el('td', 'o-empty', '해당 장소 없음'); td.colSpan = 6; tr.appendChild(td); tbody.appendChild(tr); }
  tb.appendChild(tbody);
  const wrap = el('div', 'o-tblw'); wrap.appendChild(tb);
  box.appendChild(wrap);
}
// ───────────── 권역별 자동 배정안 (지도 위치로 3묶음 → 미리보기 → 일괄 배정, 실행 취소 가능) ─────────────
async function autoAssignDlg() {
  const targets = placesG.filter((p) => isTarget(p) && p.codes.sgg === SD_SGG && work.of(p).s === 'wait' && p.lat != null);
  if (!targets.length) { toast('미배정 상·중이 없습니다'); return; }
  const cyc0 = work.cycleId() || '', start0 = work.start() || '';
  const groups = splitByArea(targets, CARS.length);
  const start = startPt();
  const plans = [];
  try {
    for (let i = 0; i < CARS.length; i++) {
      const g = groups[i] || [];
      const Rt = g.length ? await planRoute(routeStops(g, ['high', 'mid']), start, { merge: false }) : { order: [], km: 0, skipped: [] };
      const existing = placesG.filter((p) => work.of(p).car === CARS[i] && work.of(p).s === 'assigned').length;
      plans.push({ car: CARS[i], g, km: Rt.km || 0, n: Rt.order.length, skipped: (Rt.skipped || []).length, existing });
    }
  } catch (e) { toast(`배정안 경로를 계산하지 못했습니다 (${String((e && e.message) || e).slice(0, 60)})`, { tone: 'dz' }); return; }
  const tb = el('table', 'o-dlg-tbl o-autotbl');
  const hr = el('tr'); for (const t of ['차량', '장소', '상·중', '거리', '이동', '작업', '총 소요']) hr.appendChild(el('th', t === '차량' ? '' : 'n', t)); tb.appendChild(hr);
  for (const x of plans) {
    const hi = x.g.filter((p) => p.key === 'high').length;
    const tr = el('tr');
    const th = el('td', ''); th.appendChild(el('i', `o-csw ${CAR_TONE[x.car]}`)); th.append(x.car); tr.appendChild(th);
    tr.appendChild(el('td', 'n', `${x.g.length}곳`)); tr.appendChild(el('td', 'n', `${hi}·${x.g.length - hi}`));
    tr.appendChild(el('td', 'n', `${x.km.toFixed(1)}km`)); tr.appendChild(el('td', 'n', minText(x.km / SPEED_KMH * 60)));
    tr.appendChild(el('td', 'n', minText(x.n * workMin))); tr.appendChild(el('td', 'n to', minText(tripMin(x.km, x.n))));
    tb.appendChild(tr);
  }
  const wrap = el('div', 'o-dlg-scroll'); wrap.appendChild(tb);
  const body = [
    el('p', '', `미배정 상·중 ${targets.length}곳을 지도 위치(권역)로 ${CARS.length}묶음으로 나눠, 장소 수가 거의 같게 차량에 배정합니다.`),
    wrap,
    el('p', 'o-fine', `거리·이동 = 출발지(${start.name}) 기준 추천 경로 · 평균 ${SPEED_KMH}km/h 가정 · 작업 = 건당 ${workMin}분 × 방문 수 (건당 분은 차량·주기 칸에서 바꿉니다)`),
  ];
  const ex = plans.filter((x) => x.existing);
  if (ex.length) body.push(el('p', 'o-fine', `이미 배정한 곳(${ex.map((x) => `${x.car} ${x.existing}곳`).join(' · ')})은 그대로 두고, 미배정만 더합니다.`));
  body.push(el('p', 'o-fine', '실행 뒤 10초 동안 되돌릴 수 있고, 장소마다 담당 차량을 다시 바꿀 수 있습니다.'));
  const ok = await modal({ title: '권역별 자동 배정안 미리보기', body, actions: [{ label: '취소', kind: 'quiet', value: false }, { label: `${targets.length}곳 배정`, kind: 'primary', value: true }], wide: true });
  if (!ok) return;
  // 미리보기 사이 다른 탭에서 새 주기를 시작했으면 옛 배정안을 새 주기에 넣지 않는다
  if ((work.cycleId() || '') !== cyc0 || (work.start() || '') !== start0) { toast('미리보기 사이 점검 주기가 바뀌어 배정하지 않았습니다 · 배정안을 다시 열어 주세요', { tone: 'dz', ms: 8000 }); return; }
  // 미리보기 사이 바뀐 곳(다른 탭 등)은 건드리지 않는다
  const list = [];
  let moved = 0;
  plans.forEach((x) => { for (const p of x.g) { if (work.of(p).s !== 'wait') { moved++; continue; } list.push({ place: p, s: 'assigned', car: x.car }); } });
  if (!list.length) { toast('미리보기 뒤 모두 바뀌어 배정하지 않았습니다', { tone: 'dz' }); return; }
  const res = work.apply(list, '권역별 자동 배정');
  afterChange(res, `권역별 자동 배정 ${list.length}곳${moved ? ` · 미리보기 뒤 바뀐 ${moved}곳 제외` : ''}`);
}

// ───────────── 보고용 요약 (A4 1쪽) · 보고 문구 복사: 실제 예보·이 기기 작업 기록만 ─────────────
function reportData() {
  const T = placesG.filter((p) => isTarget(p) && p.codes.sgg === SD_SGG);
  let done = 0, asg = 0;
  for (const p of T) { const w = work.of(p); if (w.s === 'done') done++; else if (w.s === 'assigned') asg++; }
  const cars = CARS.map((car) => {
    const mine = placesG.filter((p) => work.of(p).car === car);
    return { car, a: mine.filter((p) => work.of(p).s === 'assigned').length, d: mine.filter((p) => work.of(p).s === 'done').length };
  });
  const top = placesG.filter((p) => p.key === 'high' && p.codes.sgg === SD_SGG && work.of(p).s !== 'done')
    .sort((a, b) => b.score - a.score || a.addr.localeCompare(b.addr)).slice(0, 5)
    .map((p) => ({ addr: short(p), dong: p.dong, st: stText(work.of(p)) }));
  const sgg = (p) => p.codes.sgg === SD_SGG && work.of(p).s !== 'done';
  const s = work.start();
  let rain = '예보 자료 없음';
  const f = fcReal; // 도상훈련 가상 값은 보고서에 쓰지 않는다
  if (f && !f.noData) {
    const ck = rainCheck(maxOf(f.now.mm, f.max), f.max3);
    rain = `실제 예보(Open-Meteo, ${hm(f.at)} 받음) · ${ck ? (ck.level === 'warn' || ck.level === 'danger' ? ck.name : ck.stage.name) : '자료 없음'} · 24시간 최대 ${mmText(f.max)}${f.maxAt ? `(${hourText(f.maxAt)})` : ''} · 3시간 최대 ${mmText(f.max3)}`;
  }
  return {
    title: '빗물받이 예방 점검 현황 보고', created: stamp(new Date().toISOString()),
    cycle: s ? `${dateText(ymd(new Date(s)))} 시작 주기` : '이번 주기', asOf: dateText(asOf),
    target: T.length, done, asg, wait: T.length - done - asg, cars, top,
    capped: placesG.filter((p) => p.key === 'capped' && sgg(p)).length, unknown: placesG.filter((p) => p.key === 'unknown' && sgg(p)).length,
    notes: work.noteCount(), rain,
    fu: (() => { const c = { revisit: 0, transfer: 0, check: 0, carried: 0 }; for (const p of placesG) { if (p.codes.sgg !== SD_SGG) continue; const w = work.of(p); if (w.o && c[w.o] != null) c[w.o]++; if (w.carried && w.s !== 'done') c.carried++; } return c; })(),
    note: '과거 신고 기반 시연 · 로컬 기록 (이 기기 작업 기록 기준, 실제 민원 처리 결과 아님)',
  };
}
function printReport() { closeMenu(); if (locFail) return null; return printHTML(reportHTML(reportData())); }
async function copyReport() {
  closeMenu();
  if (locFail) return;
  const text = reportText(reportData());
  let ok = false;
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); ok = true; } } catch { /* 아래 방법으로 */ }
  if (!ok) {
    const ta = el('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.appendChild(ta); ta.select();
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
  }
  if (ok) toast('보고 문구를 복사했습니다 · 실제 예보·이 기기 기록 기준');
  else modal({ title: '보고 문구', body: [el('p', 'o-fine', '자동 복사가 막혀 있습니다. 아래 글을 직접 복사하세요.'), Object.assign(el('textarea', 'o-inp o-reptxt'), { value: text, readOnly: true, rows: 10 })] });
}
$('#q-report-print').addEventListener('click', printReport);
$('#q-report-copy').addEventListener('click', copyReport);

// ───────────── 차량 3대 경로 동시 비교 (지도에만 · 내보내기는 차량 하나를 고른 뒤) ─────────────
let gCmp = null;
async function setCmp(on) {
  if (locFail && on) return;
  CMP.on = !!on;
  $('#m-car').value = CMP.on ? 'cmp' : R.car;
  $('#m-cmp').hidden = !CMP.on;
  if (layers) layers.set('route', CMP.on ? false : L.route);
  if (!CMP.on) { CMP.seq++; CMP.routes = null; if (gCmp) gCmp.replaceChildren(); renderLegend(); paintExport(); paintMapNote(); return; }
  if (R.car) setRouteCar('');
  const seq = ++CMP.seq;
  CMP.busy = true; paintCmp(); paintExport(); paintMapNote();
  const start = startPt(), out = [];
  for (const car of CARS) {
    const list = placesF.filter((p) => { const w = work.of(p); return w.car === car && w.s === 'assigned'; });
    let Rt = { order: [], km: 0, pts: [] };
    try { if (list.length) Rt = await planRoute(routeStops(list, ORDER), start, { merge: false }); } catch { Rt = { order: [], km: 0, pts: [], err: true }; }
    out.push({ car, Rt, n: list.length });
  }
  if (seq !== CMP.seq || !CMP.on) return;
  CMP.routes = out; CMP.busy = false;
  drawCmp(); paintCmp(); renderLegend(); paintMapNote();
}
function drawCmp() {
  if (!rmap) return;
  if (!gCmp || !gCmp.isConnected) { gCmp = svg('g', { class: 'o-cmpg' }); rmap.gExtra.appendChild(gCmp); }
  gCmp.replaceChildren();
  if (!CMP.on || !CMP.routes) return;
  const d = (pts) => pts.map((q, i) => (i ? 'L' : 'M') + (+q[0]).toFixed(3) + ' ' + (+q[1]).toFixed(3)).join('');
  for (const x of CMP.routes) {
    const tone = CAR_TONE[x.car];
    if (x.Rt.pts && x.Rt.pts.length > 1) {
      gCmp.appendChild(svg('path', { class: 'case', d: d(x.Rt.pts) }));
      gCmp.appendChild(svg('path', { class: `ln ${tone}`, d: d(x.Rt.pts) }));
    }
    // 방문 지점: 길이 0 선 + 둥근 끝 (확대해도 크기 그대로)
    const stops = x.Rt.order.map((o) => { const it = o.stop.items[0]; const [px, py] = project(it.lng, it.lat); return `M${px.toFixed(3)} ${py.toFixed(3)}l0 0`; }).join('');
    if (stops) { gCmp.appendChild(svg('path', { class: 'dotc', d: stops })); gCmp.appendChild(svg('path', { class: `dot ${tone}`, d: stops })); }
  }
}
function paintCmp() {
  const box = $('#m-cmp'); box.replaceChildren();
  if (!CMP.on) return;
  if (CMP.busy || !CMP.routes) { box.appendChild(el('span', 'o-fine', '차량별 경로 계산 중…')); return; }
  const ul = el('ul', 'o-cmpl');
  let tot = 0;
  for (const x of CMP.routes) {
    const li = el('li');
    li.appendChild(el('i', `o-csw ${CAR_TONE[x.car]}`));
    const n = x.Rt.order.length; tot += n;
    li.appendChild(el('b', '', x.car));
    li.appendChild(el('span', '', n ? `${n}곳 · ${x.Rt.km.toFixed(1)}km · 이동 ${minText(x.Rt.km / SPEED_KMH * 60)} · 작업 포함 ${minText(tripMin(x.Rt.km, n))}` : (x.Rt.err ? '경로 계산 실패' : '배정 없음')));
    if (n) { const b = btn('o-btn o-btn-s o-btn-q', '이 차량만'); b.setAttribute('aria-label', `${x.car} 경로만 보기`); b.addEventListener('click', () => { setCmp(false); setRouteCar(x.car); renderQueue(); }); li.appendChild(b); }
    ul.appendChild(li);
  }
  box.appendChild(ul);
  box.appendChild(el('p', 'o-fine', `점검 배정(완료 전) ${tot}곳 · 건당 작업 ${workMin}분`));
}

async function newCycleDlg() {
  const open = work.openItems(), cnt = work.counts();
  const lab = el('label', 'o-dlg-chk');
  const cb = el('input'); cb.type = 'checkbox'; cb.checked = open.length > 0; cb.disabled = !open.length;
  lab.append(cb, ` 완료 전 배정 ${open.length}곳을 새 주기로 넘기기`);
  const body = [
    el('p', '', `지금 주기(${work.start() ? stamp(work.start()) + ' 시작' : '기록 없음'} · 점검 배정 ${cnt.assigned}곳 · 점검 완료 ${cnt.done}곳)를 보관하고 새 주기를 시작합니다.`),
    el('p', 'o-fine', '보관한 주기는 "이전 주기"에서 다시 볼 수 있고 JSON 백업에도 들어갑니다. 지우지 않습니다.'),
    lab,
  ];
  const v = await modal({ title: '새 점검 주기', body, actions: [{ label: '취소', kind: 'quiet', value: false }, { label: '보관하고 새 주기 시작', kind: 'primary', value: true }] });
  if (!v) return;
  const r = work.newCycle({ carry: cb.checked });
  if (r.ok) toast(`새 주기를 시작했습니다${r.carried ? ` · ${r.carried}곳 이월` : ''}`);
  else if (r.full) toast(r.err, { tone: 'dz', ms: 10000, action: { label: '백업', fn: () => $('#o-save').click() } });
  else if (r.rolledBack) toast(`새 주기를 시작하지 못했습니다 (저장 실패${r.err ? ' · ' + r.err : ''}) · 지금 주기는 그대로입니다`, { tone: 'dz', ms: 8000 });
  else toast('새 주기를 시작했지만 이 기기 저장소를 쓸 수 없어 이 화면에만 반영됐습니다', { tone: 'dz', ms: 8000 });
}
async function pastCycles() {
  const list = work.cycles();
  const byKey = new Map(sd.places.map((p) => [work.key(p), p]));
  const wrap = el('div', 'o-dlg-scroll');
  for (const c of list) {
    const items = Object.entries(c.items);
    const done = items.filter(([, it]) => it.s === 'done'), asg = items.filter(([, it]) => it.s === 'assigned');
    const d = el('details', 'o-pcyc');
    const sm = el('summary'); sm.appendChild(el('b', '', `${c.start ? stamp(c.start) : '—'} ~ ${c.end ? stamp(c.end) : '—'}`));
    sm.appendChild(el('span', '', ` · 점검 완료 ${done.length} · 완료 전 배정 ${asg.length}`));
    d.appendChild(sm);
    const ul = el('ul');
    for (const [k, it] of items) {
      const p = byKey.get(k);
      ul.appendChild(el('li', '', `${p ? short(p) : k.replace(/^성동구\s*/, '')} · ${STATUS[it.s]}${it.car ? ' · ' + it.car : ''}${it.t ? ' · ' + stamp(it.t).slice(5) : ''}`));
    }
    if (!items.length) ul.appendChild(el('li', '', '기록 없음'));
    d.appendChild(ul); wrap.appendChild(d);
  }
  await modal({ title: `이전 점검 주기 ${list.length}개`, body: [el('p', 'o-fine', '읽기 전용 · 이 기기에 보관된 기록'), wrap], wide: true });
}

// ───────────── 시연 영상 (강서구 노면청소차 블랙박스 · 한 화면만, 소리 없이 반복) ─────────────
{
  const v = $('#c-vid');
  const SRC = new URL('./media/fourch.mp4', location.href).href;
  const rm = matchMedia('(prefers-reduced-motion: reduce)');
  let shown = false;
  const sync = () => {
    if (!v.getAttribute('src') && shown) v.src = SRC;
    if (shown && !document.hidden && !rm.matches) { const pr = v.play(); if (pr && pr.catch) pr.catch(() => { v.controls = true; }); }
    else v.pause();
    v.controls = rm.matches; // 움직임 줄이기: 저절로 틀지 않고 재생 단추를 둔다
  };
  if ('IntersectionObserver' in window) new IntersectionObserver((es) => { shown = es.some((e) => e.isIntersecting); sync(); }).observe(v);
  else { shown = true; sync(); }
  document.addEventListener('visibilitychange', sync);
}

// ───────────── 판정 시연 (점검 목록 위) ─────────────
let judge = null;
function renderJudge() {
  if (locFail) return;
  if (!judge) judge = createJudge($('#o-judge'), { onOpen: (p, opener) => openPlace(p, opener) });
  judge.update(placesF);
}

// ───────────── 분석: 최근 판정 · 월별 · 전후 · 판단 불가 · AI 성능 ─────────────
const ymText = (ym) => `${ym.slice(0, 4)}.${ym.slice(4)}`;
function renderAnalysis() {
  if (!D) return;
  const narrowed = !!F.dong || F.grades.size < ORDER.length;
  const rns = narrowed ? new Set(placesF.flatMap((p) => p.cases.map((c) => c.rn))) : null;
  const inScope = (r) => !rns || (r.rn && rns.has(r.rn));
  const items = narrowed ? D.items.filter(inScope) : D.items;
  const recs = narrowed ? D.recs.filter(inScope) : D.recs;
  const scope = (D.all ? '전체 기간' : '기간 적용') + (narrowed ? ' · 고른 장소' : ' · 성동구 전체');
  const recent = recs.filter((r) => r.k === '신고당시' && r.thumb)
    .sort((a, b) => (b.rdate || b.d || '').localeCompare(a.rdate || a.d || '') || b.f.localeCompare(a.f)).slice(0, 14);
  $('#fd-sub').textContent = scope;
  const fl = $('#fd-list'); fl.replaceChildren();
  for (const r of recent) {
    const li = el('li');
    const b = btn(`o-fitem c-${r.key}`);
    b.appendChild(photoFrame(r.thumb, { ar: r.ar, box: r.box, key: r.key, frameAr: 4 / 3, zoom: false, lazy: true, cls: 'o-fph' }));
    const cap = el('span', 'o-fcap'); cap.appendChild(chip(r.key));
    cap.appendChild(el('span', 'd', dateText(r.rdate || r.d).slice(5)));
    b.appendChild(cap);
    b.appendChild(el('span', 'o-fwh', r.located ? placeName(r, true) : '위치 미상'));
    b.setAttribute('aria-label', `${dateText(r.rdate || r.d)} ${r.located ? placeName(r, true) : '위치 미상'}, ${GRADES[r.key].name} ${ACTION[r.key].label}`);
    b.addEventListener('click', () => {
      const p = r.located ? D.places.find((x) => x.addr === r.addr) : null;
      if (p) { const y = window.scrollY; window.scrollTo({ top: 0 }); openPlace(p, b, { restoreY: y }); } else openPhoto(r.thumb, { box: r.box, key: r.key, alt: `신고 당시 사진, ${GRADES[r.key].name}`, opener: b });
    });
    li.appendChild(b); fl.appendChild(li);
  }
  if (!recent.length) fl.appendChild(el('li', 'o-empty', '사진 없음'));

  const ms = monthStats(items);
  const mb = $('#mo-body'); // 월별 등급 구성 칸은 화면에서 뺐다 (칸이 다시 생기면 그린다)
  if (mb) {
    mb.replaceChildren();
    $('#mo-sub').textContent = ms.length ? `${ymText(ms[0].ym)}${ms.length > 1 ? '–' + ymText(ms[ms.length - 1].ym) : ''} · 사진 ${num(items.length)}장` : '';
    mb.appendChild(ms.length ? monthChart(ms) : el('p', 'o-none', '사진 없음'));
  } // ops-insights.js: 막대 위 장수 · 아래 상·중 비율 · 올리면 등급별 장수·%
  // 월별 사진 수 추이: 리포트 화면과 같은 점-선 그래프 (report.js monthLine)
  const lb = $('#ml-body');
  if (lb) {
    lb.replaceChildren();
    $('#ml-sub').textContent = ms.length ? `${ymText(ms[0].ym)}${ms.length > 1 ? '–' + ymText(ms[ms.length - 1].ym) : ''} · 점을 누르면 그 달 사진 수` : '';
    lb.appendChild(ms.length ? monthLine(ms) : el('p', 'o-none', '사진 없음'));
  }

  // 사진 판정 분포: 리포트의 원그래프 (지금 거르기 범위의 사진)
  $('#dn-sub').textContent = `사진 ${num(items.length)}장 · ${scope}`;
  donutPanel($('#dn-body'), gradeCount(items), items.length);

  // 신고 전후 비교: 상·중·하끼리 직접 비교 + 덮개·판단 불가 포함은 따로
  const P = pairStats(items);
  const pb = $('#pr-body'); pb.replaceChildren();
  $('#pr-sub').textContent = `상·중·하끼리 ${num(P.direct)}건 · ${scope}`;
  if (P.n) {
    const row = el('div', 'o-trio');
    const tri = (cls, k, v, of) => { const d = el('div', 'o-tri ' + cls); d.appendChild(el('span', 'k', k)); const b = el('b', '', num(v)); b.appendChild(el('em', '', '건')); d.appendChild(b); d.appendChild(el('span', 's', of ? `${pct(v, of)}%` : '따로 집계')); row.appendChild(d); };
    tri('up', '나아짐', P.better, P.direct); tri('eq', '같음', P.same, P.direct); tri('dn', '나빠짐', P.worse, P.direct); tri('uk', '덮개·판단 불가 포함', P.other, 0);
    pb.appendChild(row);
    const bar = el('div', 'o-sbar'); bar.setAttribute('aria-hidden', 'true');
    for (const [cls, v] of [['up', P.better], ['eq', P.same], ['dn', P.worse]]) { if (!v) continue; const i = el('i', cls); i.style.flex = `${v} 1 0`; bar.appendChild(i); }
    pb.appendChild(bar);
    pb.appendChild(matrix(P.m, '신고 당시', '처리 결과', '신고 당시 등급(행)과 같은 신고의 처리 결과 등급(열)'));
    pb.appendChild(el('p', 'o-fine', `신고 당시·처리 결과 사진이 한 장씩인 신고 ${P.n}건 = 상·중·하끼리 ${P.direct}건 + 덮개·판단 불가 포함 ${P.other}건 · 점검 필요 판정(상·중·덮개) ${P.needAt} → ${P.needAfter}건 · 여러 장인 신고 ${P.multi}건 제외`));
  } else pb.appendChild(el('p', 'o-none', '비교할 신고 없음'));

  const Rr = reasonStats(items);
  const ub = $('#un-body'); ub.replaceChildren();
  $('#un-sub').textContent = `사진 ${num(Rr.n)}장 · ${scope}`;
  if (Rr.list.length) {
    const ul = el('ul', 'o-hbars'); const max = Rr.list[0][1];
    for (const [name, c] of Rr.list.slice(0, 7)) {
      const li = el('li'); li.appendChild(el('span', 'hl', name));
      const hb = el('span', 'hb'); const f = el('i'); f.style.width = (100 * c / max) + '%'; hb.appendChild(f); li.appendChild(hb);
      li.appendChild(el('b', 'hn', num(c)));
      ul.appendChild(li);
    }
    ub.appendChild(ul);
    const gc = gradeCount(items);
    ub.appendChild(el('p', 'o-fine', `판단 불가 ${pct(gc.unknown, items.length, 1)}% · 어둡거나 흐리면 보류 · ${ACTION.unknown.action}`));
  } else ub.appendChild(el('p', 'o-none', '판단 불가 사진 없음'));

  // AI 성능: 리포트와 같은 숫자·순서 (ops-insights.js aiPanel · 대표 값은 report.js DECK_NEED). 혼동행렬은 그대로
  const A = aiStats(sd.items);
  $('#ai-sub').textContent = '달빗 AI · 버전 7';
  aiPanel($('#ai-body'), sd, A.n ? hitBars(A.m) : null); // 신고 전후 비교의 5×5 표와 헷갈리지 않게, 여기는 등급별 '맞힌 장수' 막대
}
/** AI 성능: 팀 판정 등급마다 한 줄. 막대 = 그 등급 사진 중 AI가 같은 등급으로 본 비율, 오른쪽 = 다르게 본 곳 (값은 5×5 표와 같다) */
function hitBars(m) {
  const box = el('div', 'o-hit');
  const head = el('div', 'o-hitr hd'); for (const t of ['팀 판정', 'AI가 같은 등급으로 본 사진', '', 'AI가 다르게 본 곳']) head.appendChild(el('span', '', t)); box.appendChild(head);
  for (const a of ORDER) {
    const tot = ORDER.reduce((t, b) => t + m[a][b], 0); if (!tot) continue;
    const ok = m[a][a], row = el('div', 'o-hitr');
    const l = el('span', 'hl'); l.appendChild(chip(a)); row.appendChild(l);
    const bw = el('span', 'hb'); const f = el('i'); f.style.width = (100 * ok / tot) + '%'; bw.appendChild(f); row.appendChild(bw);
    const n = el('span', 'hn'); n.appendChild(el('b', '', `${pct(ok, tot)}%`)); n.appendChild(document.createTextNode(` ${ok}/${tot}장`)); row.appendChild(n);
    const miss = ORDER.filter((b) => b !== a && m[a][b]).sort((x, y) => m[a][y] - m[a][x]);
    const w = el('span', 'hm');
    if (!miss.length) w.appendChild(el('em', '', '없음'));
    for (const b of miss) { const x = el('span', 'mi'); x.appendChild(chip(b)); x.appendChild(document.createTextNode(` ${m[a][b]}`)); w.appendChild(x); }
    row.appendChild(w);
    row.setAttribute('role', 'img'); row.setAttribute('aria-label', `팀 판정 ${GRADES[a].name} ${tot}장 중 AI가 같은 등급으로 본 사진 ${ok}장. 다르게 본 곳: ${miss.map((b) => `${GRADES[b].name} ${m[a][b]}장`).join(', ') || '없음'}`);
    box.appendChild(row);
  }
  return box;
}
/** 신고 전후: 신고 당시 등급마다 한 줄, 막대 조각 = 처리 결과 등급별 건수 (값은 5×5 표와 같다) */
function flowBars(m) {
  const box = el('div', 'o-flow');
  const head = el('div', 'o-flh'); head.appendChild(el('span', '', '신고 당시')); head.appendChild(el('span', '', '처리 결과 (막대 색 = 처리 뒤 등급, 숫자 = 건)')); box.appendChild(head);
  let max = 1; const tot = {};
  for (const a of ORDER) { tot[a] = ORDER.reduce((t, b) => t + m[a][b], 0); max = Math.max(max, tot[a]); }
  for (const a of ORDER) {
    if (!tot[a]) continue;
    const row = el('div', 'o-flr');
    const l = el('span', 'fl'); l.appendChild(chip(a)); l.appendChild(el('b', '', `${num(tot[a])}건`)); row.appendChild(l);
    const bar = el('span', 'fb'); bar.style.width = (100 * tot[a] / max) + '%';
    const parts = [];
    for (const b of ORDER) {
      const v = m[a][b]; if (!v) continue;
      const i = el('i', 'g-' + b + (a === b ? ' same' : ''), String(v)); i.style.flex = `${v} 1 0`; i.title = `${GRADES[a].name} → ${GRADES[b].name} ${v}건`;
      bar.appendChild(i); parts.push(`${GRADES[b].name} ${v}건`);
    }
    const w = el('span', 'fw'); w.appendChild(bar); row.appendChild(w);
    row.setAttribute('role', 'img'); row.setAttribute('aria-label', `신고 당시 ${GRADES[a].name} ${tot[a]}건의 처리 결과: ${parts.join(', ')}`);
    box.appendChild(row);
  }
  const lg = el('div', 'o-fll');
  for (const k of ORDER) { const x = el('span'); x.appendChild(el('i', 'g-' + k)); x.appendChild(document.createTextNode(GRADES[k].name)); lg.appendChild(x); }
  lg.appendChild(el('span', 'nt', '굵은 테두리 = 신고 당시와 같은 등급'));
  box.appendChild(lg);
  return box;
}
/** 5×5 표: 행 a, 열 b. 대각선(같은 등급)은 굵게 */
function matrix(m, rowName, colName, caption) {
  const tb = el('table', 'o-mx');
  tb.appendChild(el('caption', 'visually-hidden', caption));
  const hr = el('tr'); const c0 = el('th', 'cn'); c0.appendChild(el('span', '', `${rowName} ↓ · ${colName} →`)); c0.scope = 'col'; hr.appendChild(c0);
  for (const k of ORDER) { const th = el('th'); th.scope = 'col'; th.appendChild(chip(k)); hr.appendChild(th); }
  const th0 = el('thead'); th0.appendChild(hr); tb.appendChild(th0);
  const bd = el('tbody');
  let max = 1; for (const a of ORDER) for (const b of ORDER) max = Math.max(max, m[a][b]);
  for (const a of ORDER) {
    const tr = el('tr'); const th = el('th'); th.scope = 'row'; th.appendChild(chip(a)); tr.appendChild(th);
    for (const b of ORDER) {
      const v = m[a][b];
      const td = el('td', (a === b ? 'dg' : '') + (v ? '' : ' z'), v ? String(v) : '·');
      if (v) td.style.setProperty('--a', (0.08 + 0.5 * v / max).toFixed(2));
      tr.appendChild(td);
    }
    bd.appendChild(tr);
  }
  tb.appendChild(bd);
  const w = el('div', 'o-mxw'); w.appendChild(tb);
  return w;
}

// ───────────── 장소 상세 (1440px 이상: 오른쪽 상황 칸 자리 · 그보다 좁으면 서랍 · 폰은 전체 화면) ─────────────
const drawerEl = $('#o-drawer');
/** 폰에서는 상세가 화면을 다 덮으므로 모달로: 상세로 가는 길 밖의 모든 요소를 inert 로 막는다 */
function syncModal() {
  const modalOn = !!drawer && phoneMQ.matches;
  drawerEl.setAttribute('aria-modal', String(modalOn));
  for (const n of document.querySelectorAll('[data-ops-inert]')) { n.inert = false; delete n.dataset.opsInert; }
  if (!modalOn) return;
  let n = drawerEl;
  while (n && n !== document.body) {
    for (const sib of n.parentElement.children) {
      if (sib === n || sib.tagName === 'SCRIPT' || sib.classList.contains('lbox') || sib.tagName === 'DIALOG' || sib.classList.contains('o-toast')) continue;
      if (!sib.inert) { sib.inert = true; sib.dataset.opsInert = ''; }
    }
    n = n.parentElement;
  }
}
phoneMQ.addEventListener('change', syncModal);
/** o.restoreY: 아래쪽(분석 칸)에서 열며 맨 위로 올렸으면, 닫을 때 그 스크롤 자리로 돌아간다 */
function openPlace(p, opener, o = {}) {
  drawer = { key: work.key(p), opener: opener || document.activeElement, restoreY: o.restoreY };
  renderDrawer();
  drawerEl.hidden = false;
  document.body.classList.add('drawer-open');
  syncModal();
  if (rmap) {
    const pt = rmap.points.find((x) => work.key(x) === drawer.key);
    rmap.selectPoint(pt || null, false);
    if (layers) layers.markStop(p.id);
    if (p.lat != null) { const [x, y] = project(p.lng, p.lat); rmap.centerOn(x, y); }
  }
  placeMarks();
  for (const r of $('#q-list').children) r.classList.toggle('on', r.dataset.key === drawer.key);
  $('#d-title').focus({ preventScroll: true });
}
function closeDrawer() {
  if (!drawer) return;
  const op = drawer.opener, key = drawer.key, restoreY = drawer.restoreY; drawer = null;
  drawerEl.hidden = true;
  document.body.classList.remove('drawer-open');
  syncModal();
  if (rmap) { rmap.selectPoint(null, false); if (layers) layers.markStop(null); }
  placeMarks();
  for (const r of $('#q-list').children) r.classList.remove('on');
  // 연 곳이 지금 보이면 그리로, 숨은 화면(분석 탭 등)이면 목록의 같은 장소나 목록 제목으로
  const shown = (x) => x && x.isConnected && !drawerEl.contains(x) && x.getClientRects().length > 0;
  const row = $('#q-list').querySelector(`[data-key="${CSS.escape(key)}"] .o-qmain`);
  const back = shown(op) ? op : shown(row) ? row : null;
  if (back) {
    if (back === op && restoreY != null) window.scrollTo({ top: restoreY });
    back.focus({ preventScroll: true });
    back.scrollIntoView({ block: 'nearest' }); // 초점이 화면 밖에 남지 않게
  } else { const h = $('#q-h'); if (shown(h)) { h.tabIndex = -1; h.focus({ preventScroll: true }); } else $('#o-main').focus({ preventScroll: true }); }
}
/** 지금 점검 목록 순서에서 앞·뒤 장소 */
function stepPlace(d) {
  if (!drawer) return;
  const list = sorted(queueList());
  const i = list.findIndex((p) => work.key(p) === drawer.key);
  const n = list[i < 0 ? 0 : i + d];
  if (n) { const op = drawer.opener; openPlace(n, op, { restoreY: drawer.restoreY }); const row = $('#q-list').querySelector(`[data-key="${CSS.escape(work.key(n))}"]`); if (row) row.scrollIntoView({ block: 'nearest' }); }
}
$('#d-x').addEventListener('click', closeDrawer);
$('#d-prev').addEventListener('click', () => stepPlace(-1));
$('#d-next').addEventListener('click', () => stepPlace(1));
document.addEventListener('keydown', (e) => {
  if (!drawer || document.body.classList.contains('lb-open') || document.querySelector('dialog[open]')) return;
  if (e.key === 'Escape') { e.preventDefault(); closeDrawer(); return; }
  const tgt = e.target;
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && drawerEl.contains(tgt) && !tgt.matches('select, input, textarea')) {
    e.preventDefault(); stepPlace(e.key === 'ArrowDown' ? 1 : -1);
  }
});
/** 현장 조치 메모: 정해진 사유 + 80자 메모 (이 기기에만 · 백업·CSV·작업지시서 비고에 들어간다)
 *  메모 저장·사유 누름은 상세 칸 전체를 다시 그리지 않고 이 칸만 고친다 (누르던 단추가 사라지지 않게).
 *  저장 전 입력 중인 글(초안)은 장소별로 남겨, 경로 계산·다른 탭 저장으로 다시 그려져도 잃지 않는다. */
const memoDraft = new Map(); // 주소 → 저장 전 메모
let noteSelf = false;        // 이 칸에서 저장 중이면 onWork 가 상세 칸을 다시 그리지 않는다
function saveNote(p, patch) {
  const cur = work.note(p);
  noteSelf = true;
  let res;
  try { res = work.setNote(p, { r: patch.r ?? cur.r, m: patch.m ?? cur.m }); } finally { noteSelf = false; }
  if (!res.ok) toast('현장 메모를 이 기기에 저장하지 못했습니다', { tone: 'dz' });
  paintNote(p);
  return res;
}
function paintNote(p) {
  const sec = $('#d-body .o-note'); if (!sec) return;
  const n = work.note(p);
  sec.querySelector('.o-sh span').textContent = n.t ? `저장 ${stamp(n.t).slice(5)}` : '없음';
  for (const b of sec.querySelectorAll('.o-rchip')) b.setAttribute('aria-pressed', String(n.r.includes(b.dataset.id)));
}
function noteBox(p) {
  const n = work.note(p), key = work.key(p);
  const sec = el('section', 'o-ds o-note');
  const h = el('div', 'o-sh'); h.appendChild(el('h3', '', '현장 조치 메모'));
  h.appendChild(el('span', '', n.t ? `저장 ${stamp(n.t).slice(5)}` : '없음'));
  sec.appendChild(h);
  const chips = el('div', 'o-rchips'); chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', '현장 조치 사유 (여러 개 고를 수 있음)');
  for (const r of REASONS) {
    const b = btn('o-rchip', r.name, { 'aria-pressed': String(n.r.includes(r.id)), 'data-fid': 'rs-' + r.id, 'data-id': r.id });
    b.addEventListener('click', () => {
      const cur = work.note(p);
      const next = cur.r.includes(r.id) ? cur.r.filter((x) => x !== r.id) : [...cur.r, r.id];
      saveNote(p, { r: next });
    });
    chips.appendChild(b);
  }
  sec.appendChild(chips);
  const id = 'd-memo';
  const lab = el('label', 'o-mlab', '메모 (80자까지)'); lab.htmlFor = id;
  const row = el('div', 'o-mrow2');
  const inp = el('input', 'o-inp'); inp.id = id; inp.type = 'text'; inp.maxLength = NOTE_MAX; inp.dataset.fid = 'memo'; inp.autocomplete = 'off';
  inp.value = memoDraft.has(key) ? memoDraft.get(key) : n.m;
  inp.placeholder = '예: 오후 재방문 · 낙엽 많음';
  const cnt = el('span', 'o-mcnt', `${inp.value.length}/${NOTE_MAX}`);
  inp.addEventListener('input', () => {
    cnt.textContent = `${inp.value.length}/${NOTE_MAX}`;
    if (inp.value === work.note(p).m) memoDraft.delete(key); else memoDraft.set(key, inp.value);
  });
  const save = () => {
    const cur = work.note(p);
    memoDraft.delete(key);
    if (cleanMemo(inp.value) === cur.m) { if (inp.value !== cur.m) { inp.value = cur.m; cnt.textContent = `${cur.m.length}/${NOTE_MAX}`; } return; }
    const typed = inp.value.trim();
    const res = saveNote(p, { m: inp.value });
    inp.value = res.memo; cnt.textContent = `${res.memo.length}/${NOTE_MAX}`;
    if (res.ok && res.memo !== typed) toast('메모를 정리해 저장했습니다 (번호·메일 모양은 지움)');
  };
  inp.addEventListener('change', save);
  // 다시 그려진 입력칸은 값이 '바뀌지 않은' 채로 떠날 수 있으므로, 초안이 남아 있으면 떠날 때도 저장
  inp.addEventListener('blur', () => { if (inp.isConnected && memoDraft.has(key)) save(); });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  row.append(inp, cnt);
  sec.append(lab, row);
  sec.appendChild(el('p', 'o-fine', '이름·전화번호 등 개인정보는 적지 마세요 · 이 기기에만 저장 · 작업지시서 비고와 CSV에 들어갑니다'));
  return sec;
}
function photoOf(r, label) {
  const fig = el('figure', 'o-ph2');
  if (r && r.thumb) fig.appendChild(photoFrame(r.thumb, { ar: r.ar, box: r.box, key: r.key, frameAr: 4 / 3, alt: `${label} 사진, ${GRADES[r.key].name}`, boxLabel: '빗물받이' }));
  else fig.appendChild(el('span', 'o-noph', label === '처리 결과' ? '처리 결과 사진 없음' : '사진 없음'));
  const cap = el('figcaption'); cap.append(label + ' '); if (r) cap.appendChild(chip(r.key));
  fig.appendChild(cap);
  return fig;
}
function renderDrawer() {
  const p = D.places.find((x) => work.key(x) === drawer.key);
  if (!p) { closeDrawer(); return; }
  const ae = document.activeElement;
  const fid = ae && drawerEl.contains(ae) ? (ae.dataset.fid || (ae.id === 'd-title' ? 'title' : '')) : '';
  try { drawBody(p); } finally {
    if (fid) {
      const f = fid === 'title' ? $('#d-title') : drawerEl.querySelector(`[data-fid="${fid}"]`);
      if (f) { f.focus({ preventScroll: true }); if (f.tagName === 'INPUT' && f.type === 'text') { const n = f.value.length; try { f.setSelectionRange(n, n); } catch { /* 무시 */ } } }
    }
  }
  const list = sorted(queueList()), i = list.findIndex((x) => work.key(x) === drawer.key);
  $('#d-prev').disabled = i <= 0; $('#d-next').disabled = i < 0 || i >= list.length - 1;
}
function drawBody(p) {
  const w = work.of(p), v = visit.get(drawer.key);
  const head = $('#d-head'); head.replaceChildren();
  const title = el('h2', '', short(p)); title.id = 'd-title'; title.tabIndex = -1;
  head.appendChild(title);
  head.appendChild(el('span', 'o-dsub', `${p.dong}${v ? ` · 추천 순서 ${v}번째` : ''}`));

  const body = $('#d-body'); const sc = body.scrollTop; body.replaceChildren();
  // 두 줄: 과거 신고 당시 상태 / 지금 점검 상태 (다른 뜻이라 나눠 보인다)
  const rows = el('dl', 'o-drows');
  const r1 = el('div', 'o-drow'); r1.appendChild(el('dt', '', '과거 신고 판정'));
  const d1 = el('dd'); d1.appendChild(chip(p.key)); d1.append(` ${ACTION[p.key].label} · 권장 ${ACTION[p.key].action}`);
  if (p.status) d1.appendChild(el('span', 'o-dpub', `공개 목록 ${p.status}`));
  r1.appendChild(d1); rows.appendChild(r1);
  const r2 = el('div', 'o-drow'); r2.appendChild(el('dt', '', '지금 점검 상태'));
  const d2 = el('dd', 'o-work');
  const seg = el('div', 'o-seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', '점검 상태');
  const car = el('select', 'o-sel o-sel-s'); car.setAttribute('aria-label', '담당 차량'); car.dataset.fid = 'car';
  for (const s of ['wait', 'assigned', 'done']) {
    const b = btn('', STATUS[s], { 'aria-pressed': String(w.s === s), 'data-fid': 'st-' + s });
    b.addEventListener('click', () => {
      if (w.s === s) return;
      const res = work.set([p], s, s === 'assigned' ? (w.car || car.value || CARS[0]) : undefined, `${short(p)} ${STATUS[s]}`);
      afterChange(res, `${short(p)} · ${STATUS[s]}`);
    });
    seg.appendChild(b);
  }
  const o0 = el('option', '', '담당 없음'); o0.value = ''; car.appendChild(o0);
  for (const c of CARS) { const o = el('option', '', c); o.value = c; car.appendChild(o); }
  car.value = w.car || '';
  car.addEventListener('change', () => {
    const res = car.value ? work.setCar([p], car.value) : work.set([p], w.s === 'assigned' ? 'wait' : w.s, '', '담당 해제');
    afterChange(res, `${short(p)} · ${car.value || '담당 없음'}`);
  });
  d2.append(seg, car);
  if (w.t) d2.appendChild(el('span', 'o-wt', `${STATUS[w.s]} ${stamp(w.t).slice(5)}${w.carried && w.s !== 'done' ? ' · 이월' : ''}`));
  r2.appendChild(d2); rows.appendChild(r2);
  // 현장 결과(보류): 하나만 고른다. 고르면 점검 배정(보류)로 남고, 점검 완료하면 지워진다
  const r3 = el('div', 'o-drow'); r3.appendChild(el('dt', '', '현장 결과'));
  const d3 = el('dd', 'o-rchips o-ochips'); d3.setAttribute('role', 'group'); d3.setAttribute('aria-label', '현장 결과 (하나 고름 · 다시 누르면 해제)');
  for (const x of OUTCOMES) {
    const b = btn('o-rchip', x.name, { 'aria-pressed': String(w.o === x.id), 'data-fid': 'oc-' + x.id });
    b.addEventListener('click', () => {
      const off = work.of(p).o === x.id;
      const res = work.setOutcome([p], off ? '' : x.id, `${short(p)} ${off ? '현장 결과 해제' : x.name}`);
      afterChange(res, `${short(p)} · ${off ? '현장 결과 해제' : x.name + (w.s === 'assigned' ? '' : ' (보류)')}`);
    });
    d3.appendChild(b);
  }
  r3.appendChild(d3); rows.appendChild(r3);
  body.appendChild(rows);
  body.appendChild(noteBox(p));

  // 대표 신고: 신고 당시 ↔ 같은 신고번호의 처리 결과
  const rc = p.repCase;
  const ph = el('section', 'o-ds');
  const h = el('div', 'o-sh'); h.appendChild(el('h3', '', '같은 신고 전후 (과거)'));
  h.appendChild(el('span', '', `신고 ${rc.rn} · ${dateText(rc.date)}`));
  ph.appendChild(h);
  const two2 = el('div', 'o-pair');
  two2.append(photoOf(p.rep, '신고 당시'), photoOf(p.repAfter, '처리 결과'));
  ph.appendChild(two2);
  body.appendChild(ph);

  // 숫자: 시민 앱과 같은 함수 (addrReports · radiusReports)
  const facts = el('dl', 'o-facts');
  const fact = (k, val) => { const d = el('div'); d.appendChild(el('dt', '', k)); d.appendChild(el('dd', '', val)); facts.appendChild(d); };
  fact('이 주소 신고', `${addrReports(p)}건`);
  fact(`반경 ${NEAR_M}m 신고`, `${radiusReports(p, D.recs, NEAR_M)}건`);
  fact('신고 당시 사진', `${p.photos}장`);
  fact('마지막 신고', dateText(p.last) || '—');
  if (p.hot) fact(p.hot.multiDay ? MULTI_LABEL : HOT_LABEL, `${p.hot.n}건 · ${p.hot.days}일 · ${p.hot.first === p.hot.last ? dateText(p.hot.first) : `${dateText(p.hot.first).slice(5)}~${dateText(p.hot.last).slice(5)}`}`);
  body.appendChild(facts);

  // 우선순위 산정 근거 (접힘, 시연용)
  const why = el('details', 'o-ds o-why');
  const sm = el('summary'); sm.appendChild(el('b', '', '우선순위 산정 근거')); sm.appendChild(el('span', 'o-demo-t', `점수 ${p.score}`));
  why.appendChild(sm);
  const lg = el('ul', 'o-sclg');
  for (const [k, name] of SCORE_PARTS) { const li = el('li'); li.append(name); li.appendChild(el('b', '', `+${p.parts[k] || 0}`)); lg.appendChild(li); }
  why.appendChild(lg);
  why.appendChild(el('p', 'o-fine', '같은 등급 안에서 순서를 정하는 규칙입니다. 검증된 위험도가 아닙니다. 같은 날 여러 건 들어온 신고는 1건으로 셉니다.'));
  body.appendChild(why);

  // 신고별 기록
  const cs = el('section', 'o-ds');
  const ch = el('div', 'o-sh'); ch.appendChild(el('h3', '', '이 주소 과거 신고')); ch.appendChild(el('span', '', `${p.cases.length}건`));
  cs.appendChild(ch);
  const ul = el('ul', 'o-cases');
  for (const c of p.cases) {
    const li = el('li');
    const top = el('div', 'o-ct'); top.appendChild(chip(c.key));
    top.appendChild(el('b', '', `신고 ${c.rn}`));
    top.appendChild(el('span', '', [dateText(c.date), c.type, c.status].filter(Boolean).join(' · ')));
    li.appendChild(top);
    const th = el('div', 'o-cth');
    for (const r of c.at) th.appendChild(thumbBtn(r, '신고 당시'));
    if (c.after.length) { th.appendChild(el('span', 'o-arrow', '→')); for (const r of c.after) th.appendChild(thumbBtn(r, '처리 결과')); }
    else th.appendChild(el('span', 'o-cna', '처리 결과 사진 없음'));
    li.appendChild(th);
    ul.appendChild(li);
  }
  cs.appendChild(ul);
  body.appendChild(cs);

  const loc = el('section', 'o-ds o-loc');
  loc.appendChild(el('span', 'o-ll', `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}`));
  const a = el('a', 'o-btn o-btn-q', '카카오맵 길찾기'); a.href = kakaoTo(p.lat, p.lng); a.target = '_blank'; a.rel = 'noopener noreferrer';
  loc.appendChild(a);
  body.appendChild(loc);
  body.scrollTop = sc;
}
function thumbBtn(r, label) {
  const b = btn(`o-th c-${r.key}`);
  b.setAttribute('aria-label', `${label} 사진, ${GRADES[r.key].name} · 크게 보기`);
  if (r.thumb) { const i = el('img'); i.src = r.thumb; i.alt = ''; i.loading = 'lazy'; b.appendChild(i); }
  b.appendChild(el('span', 'g', GRADES[r.key].name));
  b.addEventListener('click', () => { if (r.thumb) openPhoto(r.thumb, { box: r.box, key: r.key, alt: `${label} 사진`, opener: b }); });
  return b;
}

// ───────────── 시작 ─────────────
/**
 * 주소로 바로 열기: ops.html?dong=행당1동 (동 이름 또는 행정동 코드) · ops.html?place=성동구 행당동 142-17 (주소 키, URL 인코딩)
 * place 는 '성동구 ' 없이 줘도 된다. 둘 다 주면 동으로 거른 뒤 장소를 연다.
 */
function applyUrl() {
  let qs; try { qs = new URLSearchParams(location.search); } catch { return; }
  const dq = nfc(qs.get('dong') || '').trim(), pq = nfc(qs.get('place') || '').trim();
  const miss = [];
  if (dq) {
    const d = dongs.find((x) => x.code === dq || nfc(x.name) === dq || normQ(x.name) === normQ(dq));
    if (d) { if (d.code !== F.dong) navReplace = true; setDong(d.code, true); } else miss.push(`동 '${dq.slice(0, 20)}'`);
  }
  if (pq) {
    const want = [pq, '성동구 ' + pq].map(normQ);
    const p = D.places.find((x) => want.includes(normQ(work.key(x))));
    if (p) { if (F.dong && p.codes.dong !== F.dong && !dq) setDong('', false); openPlace(p); }
    else miss.push(`장소 '${pq.slice(0, 30)}'`);
  }
  if (miss.length) toast(`주소 줄의 ${miss.join(' · ')}을(를) 찾지 못했습니다`, { tone: 'dz', ms: 6000 });
}
/** 가상 운행 단추 (지도 칸 머리). 파일을 못 받으면 단추 없이 그대로 */
function loadSim() {
  if (locFail || sim) return;
  import('./ops-sim.js').then((m) => {
    sim = m.initSim({ rmap, places: () => (D ? D.places : []), start: startPt, workMin: () => workMin, refresh: refreshMap, head: $('#o-mapp .o-mph') });
  }).catch(() => { /* 가상 운행 없이 */ });
}
async function start() {
  tickClock(); setInterval(tickClock, 15000);
  paintSave();
  import('./search.js').then((m) => { if (typeof m.searchPlaces === 'function') { searchFn = m.searchPlaces; if (Q.q) renderQueue(); } }).catch(() => { /* 없으면 기본 검색 */ });
  try {
    sd = await loadSd();
  } catch (e) {
    const m = $('#o-msg'); m.hidden = false; m.textContent = `자료를 불러오지 못했습니다. (${String((e && e.message) || e)})`;
    return;
  }
  locFail = !!sd.locFailed;
  if (locFail) { const m = $('#o-msg'); m.hidden = false; m.replaceChildren(LOC_FAIL + ' '); m.appendChild(retryBtn()); }
  asOf = asOfDate(sd.recs);
  $('#o-asof').textContent = `자료 기준 ${dateText(asOf)}`;
  try {
    const dl = await loadDong(SD_SGG);
    dongs = dl.features.map((f) => ({ code: f.code, name: f.name })).sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    const m = new Map(); for (const p of sd.places) if (p.codes.dong) m.set(p.codes.dong, p.dong);
    dongs = [...m.entries()].map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name));
  }
  buildFilters(); buildMapControls(); paintFilters();
  recompute();
  setTab('alert');
  initMap().then(() => { setMode(mode); scheduleRoute(); applyUrl(); loadSim(); }).catch((e) => {
    $('#o-map').replaceChildren(el('p', 'o-none', `지도를 불러오지 못했습니다. (${String((e && e.message) || e)})`));
  });
  loadRain(false);
  setInterval(() => loadRain(false), 10 * 60 * 1000);
  setInterval(() => { renderAlerts(); if (fc) { paintRainPill(); renderKpis(); } }, 60 * 1000); // 24시간 지난 배정 · 갱신 지연
}
start();
