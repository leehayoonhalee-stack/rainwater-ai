// 달빗 화면 로직: 탭 전환(홈 · 청소 지도 · AI 판정 · 리포트), 판정 모델 준비, 사진 받기, 판정 요청, 결과 그리기
// 판정 모델(약 52MB)은 페이지를 열 때 받지 않는다. 내 사진을 고르거나 ‘지금 받기’를 눌렀을 때만 받는다.
// (이미 이 기기에 받아 둔 경우에만 판정 화면을 열 때 바로 준비한다. 홈·예시 사진은 모델을 전혀 쓰지 않는다.)
import { $, el, GRADES, ORDER, chip, renderResult, photoFrame, closePhoto } from './ui.js';
import { createBatch } from './batch.js';
import { createVideoJudge } from './videojudge.js';
import { showHome } from './home.js';
import { showMap, hideMap } from './mapview.js';
import { showReport } from './report.js';
import { showMine, hideMine, loadMine } from './mine.js';
import { renderGallery, pickExamples } from './examples.js';
import { TOTAL_BYTES, assetsCachedLight } from './assets.js';

const desktop = window.matchMedia('(min-width: 1024px)');

// ───────────── 탭 전환 ─────────────
// 주소: #home(#qr) · #map · #map-route · #map-rain · #map-hot · #camera · #judge · #mine · #report · #report-ai(#about)
const TABS = ['home', 'map', 'judge', 'report'];
const TAB_NAME = { home: '홈', map: '청소 지도', judge: 'AI 판정', report: '리포트' };
function parse(h) {
  if (h === '' || h === 'home' || h === 'qr') return ['home', ''];
  if (h === 'map') return ['map', ''];
  if (h === 'camera') return ['map', 'camera'];
  if (h.startsWith('map-')) return ['map', h.slice(4)];
  if (h === 'mine') return ['judge', 'mine'];
  if (h === 'about' || h === 'report-ai') return ['report', 'ai'];
  if (h === 'report') return ['report', 'now'];
  if (h === 'judge') return ['judge', ''];
  return ['home', ''];
}
let lastTab = '';
// 예상 대시보드는 따로 된 쪽(dashboard.html)이다. 예전 주소(#dash · #dashboard · #live)로 오면 그쪽으로 보낸다
const DASH = new Set(['dash', 'dashboard', 'live']);
function route() {
  if (DASH.has(location.hash.slice(1))) { location.replace('./dashboard.html'); return; }
  const [tab, sub] = parse(location.hash.slice(1));
  closePhoto(); // 뒤로 가기 등으로 화면이 바뀌면 사진 크게 보기를 닫는다 (바깥 inert 도 풀린다)
  for (const t of TABS) {
    $('#view-' + t).hidden = t !== tab;
    const a = $(`.tabs a[data-tab="${t}"]`);
    if (t === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  document.body.dataset.tab = tab;
  // 지금 있는 곳: 브라우저 탭 제목 · 휴대폰 위 막대(제목이 안 보이는 청소 지도) 에 화면 이름
  const name = tab === 'judge' && sub === 'mine' ? '내 기록' : TAB_NAME[tab];
  document.title = tab === 'home' ? '달빗 · 달리는 빗물받이' : `${name} · 달빗`;
  $('#top-where').textContent = tab === 'home' ? '' : name;
  if (tab === 'map') showMap(sub); else hideMap();
  if (tab === 'home') showHome();
  if (tab === 'report') showReport(sub);
  if (tab === 'judge') { if (sub === 'mine') showMine(); else { hideMine(); onJudgeTab(); } } else hideMine();
  if (tab !== lastTab || tab !== 'report') window.scrollTo(0, 0);
  lastTab = tab;
}
window.addEventListener('hashchange', route);
// ‘본문으로 건너뛰기’: 주소(#)를 바꾸지 않고 본문에 초점만 옮긴다 (라우터가 모르는 주소로 홈으로 가지 않게)
$('.skip').addEventListener('click', (e) => { e.preventDefault(); const m = $('#main'); m.focus(); m.scrollIntoView({ block: 'start' }); });

// ───────────── 판정 모델 (워커 우선, 안 되면 같은 스레드) ─────────────
const modelEl = $('#model'), barEl = $('#model-bar'), pctEl = $('#model-pct'), titleEl = $('#model-title'), noteEl = $('#model-note'), retryEl = $('#model-retry'), getEl = $('#model-get');
const MODEL_MB = Math.round(TOTAL_BYTES / 1048576); // 받는 중 표시(MB)와 같은 단위
let engine = null, enginePromise = null;
const es = { status: 'idle', pct: 0, loaded: 0, total: 1, fromCache: true }; // status: idle | download | init | ready | failed

function showProgress(p) {
  const v = Math.max(0, Math.min(100, Math.floor(100 * p.loaded / p.total)));
  es.pct = v; es.loaded = p.loaded; es.total = p.total; es.fromCache = !!p.fromCache;
  es.status = (p.phase === 'init' || p.fromCache) ? 'init' : 'download';
  barEl.firstElementChild.style.width = v + '%';
  barEl.setAttribute('aria-valuenow', String(v));
  pctEl.textContent = v + '%';
  const mb = (n) => (n / 1048576).toFixed(0);
  titleEl.textContent = es.status === 'download' ? `AI 준비 중 (${mb(p.loaded)} / ${mb(p.total)}MB)` : 'AI 준비 중';
  updateBusy();
}
/** 아직 받지 않음: 크기를 먼저 알려 준다 */
function showIdle() {
  modelEl.classList.add('idle');
  titleEl.textContent = '';
  pctEl.textContent = '';
  noteEl.textContent = '';
  getEl.hidden = true;
}
function showReady() {
  es.status = 'ready';
  modelEl.classList.remove('failed', 'idle'); modelEl.classList.add('ready'); getEl.hidden = true;
  titleEl.textContent = '판정 준비 완료';
  pctEl.textContent = '';
  noteEl.textContent = '';
  retryEl.hidden = true;
  updateBusy();
}
function showFailed(msg) {
  es.status = 'failed';
  modelEl.classList.remove('ready', 'idle'); modelEl.classList.add('failed'); getEl.hidden = true;
  titleEl.textContent = 'AI를 불러오지 못했습니다';
  pctEl.textContent = '실패';
  noteEl.textContent = `인터넷 연결을 확인해 주세요. (${msg})`;
  retryEl.hidden = false;
}

function workerEngine() {
  return new Promise((resolve, reject) => {
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap !== 'function') { reject(new Error('worker 미지원')); return; }
    let w, settled = false;
    const failEarly = (e) => { if (!settled) { settled = true; try { w && w.terminate(); } catch { /* 무시 */ } reject(e); } };
    try { w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); } catch (e) { failEarly(e); return; }
    const pending = new Map(); let seq = 0, hello = false, dead = false, api = null;
    const helloTimer = setTimeout(() => { if (!hello) failEarly(new Error('worker 응답 없음')); }, 8000);
    w.onerror = (e) => {
      if (!settled) { clearTimeout(helloTimer); failEarly(new Error(e.message || 'worker 오류')); return; }
      for (const p of pending.values()) p.rej(new Error(e.message || '판정 중 오류'));
      pending.clear();
      // 준비된 뒤 워커가 죽으면 버리고, 다음 판정 때 새로 띄운다
      dead = true; try { w.terminate(); } catch { /* 무시 */ }
      if (api && engine === api) { engine = null; enginePromise = null; }
    };
    w.onmessage = (ev) => {
      const m = ev.data;
      if (m.type === 'hello') {
        hello = true; clearTimeout(helloTimer);
        if (!m.offscreen) { failEarly(new Error('worker canvas 미지원')); return; }
        w.postMessage({ type: 'init' });
      } else if (m.type === 'progress') showProgress(m);
      else if (m.type === 'init-error') { settled = true; w.terminate(); reject(Object.assign(new Error(m.message), { fatal: true })); }
      else if (m.type === 'ready') {
        settled = true;
        resolve(api = {
          mode: 'worker', info: m.info,
          judge: async (src, opts) => {
            if (dead) throw new Error('판정 워커가 멈췄습니다');
            const bmp = (typeof ImageBitmap !== 'undefined' && src instanceof ImageBitmap) ? src : await createImageBitmap(src);
            return new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); w.postMessage({ type: 'judge', id, bitmap: bmp, opts }, [bmp]); });
          },
        });
      } else if (m.type === 'result' || m.type === 'error') {
        const p = pending.get(m.id); if (!p) return; pending.delete(m.id);
        if (m.type === 'result') p.res(m.result); else p.rej(new Error(m.message));
      }
    };
  });
}
async function mainEngine() {
  const { createEngine } = await import('./engine.js');
  const e = await createEngine({ onProgress: showProgress });
  return { mode: 'main', info: e.info, judge: (src, opts) => e.judgeSource(src, opts) };
}
// ── 개발용 가짜 판정: 주소에 ?mock=1 (또는 ?mock=high|mid|low|capped|unknown) 을 붙였을 때만 ──
// 이 컴퓨터처럼 모델 파일이 없는 곳에서 판정 뒤 화면(위치 저장·대시보드)을 시험하려고 둔 것이다. 배포 주소에는 붙이지 않는다.
const MOCK = new URLSearchParams(location.search).get('mock');
function mockEngine() {
  const judge = async () => {
    await new Promise((r) => setTimeout(r, 400));
    const key = ORDER.includes(MOCK) ? MOCK : ORDER[Math.floor(Math.random() * ORDER.length)];
    const raw = Object.fromEntries(ORDER.map((k) => [k, k === key ? 3 + Math.random() * 3 : Math.random()]));
    const sum = Object.values(raw).reduce((a, b) => a + b, 0);
    const probs = Object.fromEntries(ORDER.map((k) => [k, raw[k] / sum]));
    const gated = key === 'unknown';
    const score = { high: 85, mid: 60, capped: 70, low: 25, unknown: 30 }[key];
    // 판단 불가는 실제 게이트처럼 화질 값 하나를 기준 밖으로 둔다 (재촬영 처방 화면 시험용)
    const q = gated ? [{ detConf: 0.2, sharp: 180, bright: 120 }, { detConf: 0.8, boxPx: 30, sharp: 180, bright: 120 }, { detConf: 0.7, sharp: 180, bright: 32 }, { detConf: 0.7, sharp: 60, bright: 120 }][Math.floor(Math.random() * 4)] : { detConf: 0.91, sharp: 180, bright: 120 };
    return {
      present: !gated, bbox: gated ? null : [0.24, 0.42, 0.76, 0.78], ...q,
      grade: GRADES[key].name, gradeKey: key, probs: gated ? null : probs, prob: gated ? null : probs[key], confidence: 'high', gated,
      reasons: gated ? ['개발용 가짜 판정: 판단 불가'] : [], risk: { level: key === 'unknown' ? '확인필요' : (score >= 65 ? '높음' : (score >= 40 ? '중간' : '낮음')), score }, t: {},
    };
  };
  return Promise.resolve({ mode: 'mock', info: { mock: true }, judge });
}
function startEngine() {
  if (enginePromise) return enginePromise;
  if (MOCK) {
    enginePromise = mockEngine().then((e) => { engine = e; showReady(); titleEl.textContent = '개발용 가짜 판정 (?mock)'; noteEl.textContent = '모델 없이 가짜 결과를 냅니다. 화면 시험용입니다.'; return e; });
    return enginePromise;
  }
  const t0 = performance.now();
  modelEl.classList.remove('failed', 'ready', 'idle'); retryEl.hidden = true; getEl.hidden = true;
  noteEl.textContent = '';
  showProgress({ loaded: 0, total: 1, fromCache: true });
  enginePromise = workerEngine()
    .catch((e) => { if (e && e.fatal) throw e; return mainEngine(); })
    .then((e) => { engine = e; document.documentElement.dataset.engine = e.mode; debug.engine = { mode: e.mode, readyMs: Math.round(performance.now() - t0), ...(e.info || {}) }; showReady(); return e; })
    .catch((e) => { enginePromise = null; showFailed(String((e && e.message) || e)); throw e; });
  return enginePromise;
}
retryEl.addEventListener('click', () => { startEngine().catch(() => {}); });
getEl.addEventListener('click', () => { startEngine().catch(() => {}); });
/** 판정 화면을 열 때: 이미 이 기기에 받아 둔 모델이면(내려받기 없음) 바로 준비한다. 처음이면 받지 않고 기다린다 */
let cacheChecked = false;
function onJudgeTab() {
  showJudgeExamples();
  if (enginePromise || cacheChecked) return;
  cacheChecked = true;
  if (MOCK) { startEngine().catch(() => {}); return; }
  assetsCachedLight().then((ok) => {
    if (!ok) return;
    $('#j-dl').textContent = '이 기기에서 판정 · AI 파일을 이미 받아 두었습니다';
    if (!enginePromise) startEngine().catch(() => {});
  });
}
// 휴대폰이 아닌 곳에서는 ‘이 기기’라고 쓴다
showIdle();

// ───────────── 사진 받기 ─────────────
const dropEl = $('#drop'), errEl = $('#judge-error'), wrapEl = $('#result-wrap'), resultEl = $('#result'), metaEl = $('#result-meta');
const debug = { last: null }; window.__dalbit = debug; // 단계별 걸린 시간 확인용 (화면에는 쓰지 않음)
let job = 0, judging = false, stage = 'idle', busyUi = null;

/** 지금 무엇을 기다리는지: [큰 글씨, 작은 글씨] */
function busyText() {
  if (stage === 'judge') return ['판정 중', '이 기기 안에서 계산하고 있습니다'];
  if (!engine) {
    const kept = '사진은 받아 두었습니다. 모델이 준비되면 바로 판정합니다. 사진은 서버로 보내지 않습니다.';
    const mb = (n) => (n / 1048576).toFixed(0);
    if (es.status === 'download') return [`모델 받는 중 ${es.pct}% (${mb(es.loaded)} / ${mb(es.total)}MB)`, kept];
    return ['모델 준비 중', kept];
  }
  return ['사진 여는 중', ''];
}
function updateBusy() {
  if (!busyUi || !busyUi.label.isConnected) return;
  const [a, b] = busyText();
  busyUi.label.textContent = a; busyUi.sub.textContent = b;
  metaEl.textContent = a;
}
function setJudging(b) {
  judging = b;
  paintPick();
}
// AI 모델 파일이 이 사이트에 없으면(assets.js 의 ‘모델 파일 없음’) 사진 고르기를 실제로 끈다. 파일이 생기면 원래대로
let aiMissing = false;
const pickNote = $('#j-dl'), pickNote0 = pickNote.textContent;
function paintPick() {
  const off = judging || aiMissing;
  for (const id of ['btn-camera', 'btn-pick']) $('#' + id).setAttribute('aria-disabled', off ? 'true' : 'false');
  for (const id of ['in-camera', 'in-pick']) $('#' + id).disabled = off;
}
document.addEventListener('dalbit:ai-state', (e) => {
  const was = aiMissing;
  aiMissing = !!(e.detail && e.detail.state === 'missing') && !MOCK;
  if (was === aiMissing) return;
  if (aiMissing) pickNote.textContent = 'AI 모델이 준비되면 쓸 수 있어요';
  else if (pickNote.textContent === 'AI 모델이 준비되면 쓸 수 있어요') pickNote.textContent = pickNote0;
  paintPick();
});
function showError(msg) {
  errEl.textContent = msg; errEl.hidden = false;
  errEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
// ───────────── 예시로 해 보기: 저장된 판정 결과를 바로 보여 준다 (판정 모델을 받지 않는다) ─────────────
let gallery = null, ex3Done = false, exList = null, exWant = false;
function showJudgeExamples() {
  if (ex3Done) return;
  ex3Done = true;
  pickExamples().then((list) => {
    exList = list;
    if (exWant) { exWant = false; if (list.length) setTimeout(() => showExample(list[0]), 0); }
    const ul = $('#ex3'); ul.replaceChildren();
    for (const ex of list) {
      const li = el('li');
      const b = el('button', `ex-t c-${ex.key}`); b.type = 'button';
      b.setAttribute('aria-label', `예시: ${GRADES[ex.key].name} ${GRADES[ex.key].plain} 사진 판정 결과 보기`);
      const f = photoFrame(ex.thumb, { ar: ex.rec && ex.rec.ar, box: ex.rec && ex.rec.box, key: ex.key, frameAr: 1, zoom: false, lazy: true, cls: 'ex-tf' }); b.appendChild(f);
      const cap = el('span', 'ex-tc'); cap.appendChild(chip(ex.key)); cap.append(GRADES[ex.key].plain); b.appendChild(cap);
      b.addEventListener('click', () => showExample(ex));
      li.appendChild(b); ul.appendChild(li);
    }
  }).catch(() => { ex3Done = false; exWant = false; });
}
// 모델이 없을 때 상태 칸의 ‘예시 결과 보기’: 저장된 예시 판정 결과 첫 장을 연다 (새로 판정하지 않는다)
document.addEventListener('dalbit:example-first', () => {
  if (exList) { if (exList.length) showExample(exList[0]); return; }
  exWant = true; showJudgeExamples(); // 예시 목록을 받는 중이면 받은 뒤 연다
});
const exAll = $('#ex-all'), exGal = $('#ex-gallery');
exAll.addEventListener('click', () => {
  const open = exGal.hidden;
  exGal.hidden = !open; exAll.setAttribute('aria-expanded', String(open));
  exAll.textContent = open ? '접기' : '전체 보기';
  if (open && !gallery) gallery = renderGallery(exGal, showExample, { page: 12, mine: false }); // 공개 예시만 (내 기록은 ‘내 기록’에서)
});
if (desktop.matches) $('#criteria').open = true;
function showExample(ex) {
  if (judging) return; // 내 사진을 판정하는 중에는 바꾸지 않는다
  ++job; busyUi = null; stage = 'idle'; // 기다리던 내 사진 판정이 있으면 그만둔다
  errEl.hidden = true; batch.reset(); vjudge.reset();
  wrapEl.hidden = false;
  $('.judge-grid').classList.add('has-result');
  metaEl.textContent = '예시';
  if (ex.mine) renderResult(resultEl, ex.result, {});
  else renderResult(resultEl, ex.result, { photo: ex.thumb, ar: ex.rec && ex.rec.ar, example: true, place: ex.place });
  wrapEl.scrollIntoView({ block: 'start', behavior: 'smooth' });
}


// ───────────── 사진 여러 장 · 영상 (batch.js · videojudge.js). 판정 뒤 "이곳이 맞습니까?"로 위치를 확인한다 ─────────────
const resultPane = $('.pane-result');
// 내 기록 개수 · 지도 점. 다른 창에 열린 예상 대시보드에도 알린다 (같은 기기·같은 주소의 창끼리만, 바깥으로 보내지 않는다)
const savedBus = typeof BroadcastChannel === 'function' ? new BroadcastChannel('dalbit-judge') : null;
const savedHook = () => { loadMine().catch(() => {}); try { if (savedBus) savedBus.postMessage({ type: 'saved', at: Date.now() }); } catch { /* 무시 */ } };
const multiOpts = { getEngine: () => startEngine(), mock: !!MOCK, onSaved: savedHook, onBusy: (b) => setJudging(b) };
const batch = createBatch(resultPane, multiOpts);
const vjudge = createVideoJudge(resultPane, multiOpts);
const isVideo = (f) => (f.type || '').startsWith('video/') || /\.(mp4|mov|m4v|webm|3gp)$/i.test(f.name || '');
const isImage = (f) => !isVideo(f) && (!f.type || f.type.startsWith('image/'));

function handleFiles(list) {
  const files = [...(list || [])];
  if (!files.length || judging) return;
  if (aiMissing) { showError('이 버전에는 AI 모델이 없어 내 사진은 판정할 수 없어요. 예시 결과를 봐 주세요.'); return; } // 끌어다 놓기·붙여넣기도 막는다
  errEl.hidden = true;
  if (location.hash !== '#judge') location.hash = '#judge';
  const vids = files.filter(isVideo), imgs = files.filter(isImage);
  if (!vids.length && !imgs.length) { showError('사진이나 영상 파일을 골라 주세요.'); return; }
  ++job; busyUi = null; stage = 'idle';
  wrapEl.hidden = true;
  $('.judge-grid').classList.add('has-result');
  if (!desktop.matches) window.scrollTo(0, 0);
  startEngine().catch(() => {});
  if (vids.length) {
    batch.reset(); vjudge.run(vids[0]);
    if (vids.length > 1 || imgs.length) showError('영상은 한 번에 하나만 판정합니다. 첫 영상을 판정합니다.');
  } else { vjudge.reset(); batch.run(imgs); }
}

for (const id of ['in-camera', 'in-pick']) {
  $('#' + id).addEventListener('change', (ev) => { const fs = [...(ev.target.files || [])]; ev.target.value = ''; handleFiles(fs); });
}
// 끌어다 놓기 · 붙여넣기
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { dragDepth++; dropEl.classList.add('over'); } });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) dropEl.classList.remove('over'); });
window.addEventListener('dragover', (e) => { e.preventDefault(); });
window.addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; dropEl.classList.remove('over');
  if (e.dataTransfer && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
});
window.addEventListener('paste', (e) => {
  const fs = e.clipboardData ? [...e.clipboardData.files].filter((x) => x.type.startsWith('image/')) : [];
  if (fs.length) { e.preventDefault(); handleFiles(fs); }
});
// 판단 불가 결과의 ‘바로 다시 찍기’(ui.js): 터치 기기는 카메라, 그 밖에는 사진 고르기 창. 누른 동작 안에서 바로 연다
document.addEventListener('dalbit:retake', () => {
  if (judging) return;
  const cam = $('#btn-camera');
  (cam && !cam.hidden ? $('#in-camera') : $('#in-pick')).click();
});
// 카메라 촬영 버튼은 터치 기기에서만 보인다 (PC 에서는 같은 파일 창이 열릴 뿐이라 숨김)
const touchLike = window.matchMedia('(pointer: coarse)').matches || (window.matchMedia('(any-pointer: coarse)').matches && !window.matchMedia('(hover: hover) and (pointer: fine)').matches) || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
if (!touchLike) { $('#btn-camera').hidden = true; $('.actions').classList.add('single'); $('#btn-pick').classList.replace('btn-secondary', 'btn-primary'); }

// ───────────── 시작 ─────────────
route(); // 모델은 여기서 받지 않는다 (onJudgeTab · handleFiles · ‘지금 받기’에서만)
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => {}); });
}
