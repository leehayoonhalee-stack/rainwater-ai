// 달빗 화면 로직: 화면 전환, 판정 모델 준비, 사진 받기, 판정 요청, 결과 그리기
// 판정 모델(약 52MB)은 페이지를 열 때 받지 않는다. 내 사진을 고르거나 ‘지금 미리 받기’를 눌렀을 때만 받는다.
// (이미 이 기기에 받아 둔 경우에만 판정 화면을 열 때 바로 준비한다. QR 첫 화면·예시 사진은 모델을 전혀 쓰지 않는다.)
import { decodeForJudge, sourceSize, fitSize } from './imgutil.js';
import { addItem } from './db.js';
import { $, GRADES, ORDER, renderBusy, renderResult } from './ui.js';
import { showDash, hideDash, noteNewItem } from './dash.js';
import { locStart, locCurrent, locAttach, locHide } from './locpick.js';
import { showQr, hideQr } from './qr.js';
import { loadExamples, renderExampleStrip } from './examples.js';
import { TOTAL_BYTES, assetsCachedLight } from './assets.js';

const desktop = window.matchMedia('(min-width: 1024px)');
const PRESHRINK_LONG = 2048; // 큰 사진은 열면서 바로 이 크기로 줄인다 (engine.js 와 같은 값)

// ───────────── 화면 전환 ─────────────
const TABS = ['qr', 'judge', 'dash', 'about']; // qr = 발표 자료 QR 로 들어오는 첫 화면 (아래 탭에는 없다)
function route() {
  const h = location.hash.slice(1);
  const sub = h === 'mine' ? 'my' : 'sd'; // #mine = 대시보드의 ‘내가 판정한 사진’ (같은 이름의 id 가 없어야 브라우저가 멋대로 스크롤하지 않는다)
  const tab = h === 'mine' ? 'dash' : (TABS.includes(h) ? h : 'judge');
  for (const t of TABS) {
    $('#view-' + t).hidden = t !== tab;
    const a = $(`.nav a[data-tab="${t}"]`);
    if (!a) continue;
    if (t === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  document.body.dataset.tab = tab;
  if (tab === 'dash') showDash(sub); else hideDash();
  if (tab === 'qr') showQr(); else hideQr();
  if (tab === 'judge') onJudgeTab();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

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
  titleEl.textContent = es.status === 'download' ? `모델 받는 중 (${mb(p.loaded)} / ${mb(p.total)}MB)` : '모델 준비 중';
  updateBusy();
}
/** 아직 받지 않음: 크기를 먼저 알려 준다 */
function showIdle() {
  modelEl.classList.add('idle');
  titleEl.textContent = '아직 받지 않았습니다';
  pctEl.textContent = `약 ${MODEL_MB}MB`;
  noteEl.textContent = `내 사진을 고르면 그때 한 번 받습니다(약 ${MODEL_MB}MB, Wi-Fi 권장). 받는 동안에도 사진은 먼저 받아 두고, 다음부터는 인터넷 없이도 판정합니다. 위의 예시는 받지 않아도 바로 볼 수 있습니다.`;
  getEl.hidden = false;
}
function showReady() {
  es.status = 'ready';
  modelEl.classList.remove('failed', 'idle'); modelEl.classList.add('ready'); getEl.hidden = true;
  titleEl.textContent = '판정 준비 완료';
  pctEl.textContent = '준비됨';
  noteEl.textContent = '모델을 이 기기에 저장해 두었습니다. 인터넷이 없어도 판정할 수 있습니다.';
  retryEl.hidden = true;
  updateBusy();
}
function showFailed(msg) {
  es.status = 'failed';
  modelEl.classList.remove('ready', 'idle'); modelEl.classList.add('failed'); getEl.hidden = true;
  titleEl.textContent = '판정 모델을 불러오지 못했습니다';
  pctEl.textContent = '실패';
  noteEl.textContent = `인터넷 연결을 확인하고 다시 시도해 주세요. (${msg})`;
  retryEl.hidden = false;
}

function workerEngine() {
  return new Promise((resolve, reject) => {
    if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap !== 'function') { reject(new Error('worker 미지원')); return; }
    let w, settled = false;
    const failEarly = (e) => { if (!settled) { settled = true; try { w && w.terminate(); } catch { /* 무시 */ } reject(e); } };
    try { w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }); } catch (e) { failEarly(e); return; }
    const pending = new Map(); let seq = 0, hello = false;
    const helloTimer = setTimeout(() => { if (!hello) failEarly(new Error('worker 응답 없음')); }, 8000);
    w.onerror = (e) => {
      if (!hello) { clearTimeout(helloTimer); failEarly(new Error(e.message || 'worker 오류')); return; }
      for (const p of pending.values()) p.rej(new Error(e.message || '판정 중 오류'));
      pending.clear();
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
        resolve({
          mode: 'worker', info: m.info,
          judge: async (src, opts) => {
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
    return {
      present: !gated, bbox: gated ? null : [0.24, 0.42, 0.76, 0.78], detConf: gated ? 0.2 : 0.91, sharp: 180, bright: 120,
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
  noteEl.textContent = `처음 한 번만 받습니다(약 ${MODEL_MB}MB). 받는 동안에도 사진을 먼저 고를 수 있고, 다음부터는 인터넷 없이도 판정합니다.`;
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
  assetsCachedLight().then((ok) => { if (ok && !enginePromise) startEngine().catch(() => {}); });
}
// 휴대폰이 아닌 곳에서는 ‘이 기기’라고 쓴다
if (!/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) $('#model-privacy').textContent = '사진은 서버로 보내지 않고 이 기기 안에서 판정합니다.';
showIdle();

// ───────────── 사진 받기 ─────────────
const dropEl = $('#drop'), errEl = $('#judge-error'), wrapEl = $('#result-wrap'), resultEl = $('#result'), emptyEl = $('#result-empty'), metaEl = $('#result-meta');
const debug = { last: null }; window.__dalbit = debug; // 단계별 걸린 시간 확인용 (화면에는 쓰지 않음)
let job = 0, judging = false, stage = 'idle', busyUi = null, lastUrl = null;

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
  for (const id of ['btn-camera', 'btn-pick']) $('#' + id).setAttribute('aria-disabled', b ? 'true' : 'false');
  for (const id of ['in-camera', 'in-pick']) $('#' + id).disabled = b;
}
function showError(msg) {
  errEl.textContent = msg; errEl.hidden = false;
  errEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
function resetResult() {
  busyUi = null; stage = 'idle';
  wrapEl.hidden = true; emptyEl.hidden = false; $('.judge-grid').classList.remove('has-result');
  locHide();
}
function useUrl(url) {
  const old = lastUrl; lastUrl = url;
  if (old && old !== url && old.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(old), 0);
}

function drawScaled(src, maxSide) {
  const [w, h] = sourceSize(src);
  const [cw, ch] = fitSize(w, h, maxSide);
  const c = document.createElement('canvas');
  c.width = cw; c.height = ch;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, cw, ch);
  return c;
}
/** 화면에 띄운 <img> 가 사진 크기를 알게 될 때까지 기다린다. 못 여는 형식이면 null */
function imgReady(img) {
  if (img.complete && img.naturalWidth) return Promise.resolve({ w: img.naturalWidth, h: img.naturalHeight });
  return new Promise((res) => {
    img.addEventListener('load', () => res(img.naturalWidth ? { w: img.naturalWidth, h: img.naturalHeight } : null), { once: true });
    img.addEventListener('error', () => res(null), { once: true });
  });
}

async function handleFile(file) {
  if (!file || judging) return;
  errEl.hidden = true;
  if (location.hash.slice(1) !== 'judge' && location.hash !== '') location.hash = '#judge';
  const looksHeic = /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name || '');
  if (file.type && !file.type.startsWith('image/')) { showError('사진 파일만 판정할 수 있습니다. JPG나 PNG 사진을 골라 주세요.'); return; }

  // 1) 고른 사진과 진행 상태를 먼저 화면에 띄운다. 무거운 일은 그다음에 한다.
  const my = ++job, t0 = performance.now();
  const T = { bytes: file.size };
  const fileUrl = URL.createObjectURL(file);
  useUrl(fileUrl);
  stage = 'open';
  emptyEl.hidden = true; wrapEl.hidden = false;
  busyUi = renderBusy(resultEl, fileUrl, ...busyText());
  updateBusy();
  $('.judge-grid').classList.add('has-result');
  if (!desktop.matches) window.scrollTo(0, 0);
  T.shown = performance.now() - t0;
  locStart(file, noteNewItem); // 사진의 GPS 위치 읽기 / 지도에서 고르기 (판정과 따로 진행)
  startEngine().catch(() => {});

  let prep = null;
  try {
    // 2) 사진 열기: 화면의 <img> 로 크기를 알아낸 뒤, 디코드하면서 긴 변 2048 로 줄인다
    const dims = await imgReady(busyUi.img);
    T.dims = performance.now() - t0;
    if (my !== job) return;
    try {
      prep = await decodeForJudge(file, PRESHRINK_LONG, dims);
    } catch {
      if (my === job) {
        resetResult();
        showError(looksHeic
          ? '이 브라우저에서는 HEIC 사진을 열 수 없습니다. JPG로 저장된 사진을 고르거나, 화면을 캡처해서 올려 주세요.'
          : '이 사진을 열 수 없습니다. JPG나 PNG 사진으로 다시 시도해 주세요.');
      }
      return;
    }
    T.decoded = performance.now() - t0; T.how = prep.how; T.src = `${prep.srcWidth}x${prep.srcHeight}`; T.sent = `${prep.width}x${prep.height}`;
    if (my !== job) return;
    // 화면용(최대 1280)과 기록용(최대 480) 사진. 원본은 저장하지 않는다.
    const disp = drawScaled(prep.src, 1280);
    const thumb = drawScaled(disp, 480).toDataURL('image/jpeg', 0.8);
    if (!dims && busyUi) busyUi.img.src = thumb; // <img> 로는 못 여는 형식이었을 때
    T.thumb = performance.now() - t0;

    // 3) 모델이 준비될 때까지 기다렸다가 판정한다 (사진은 이미 받아 둠)
    const eng = await startEngine();
    T.engineReady = performance.now() - t0;
    if (my !== job) return;
    stage = 'judge'; setJudging(true); updateBusy();
    const tj = performance.now();
    const src = prep.src; prep = null; // 워커로 넘기면 여기서는 더 쓸 수 없다
    const r = await eng.judge(src);
    T.judge = performance.now() - tj; T.total = performance.now() - t0; T.t = r.t || null;
    debug.last = Object.fromEntries(Object.entries(T).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v) : v]));
    if (T.t) debug.last.t = Object.fromEntries(Object.entries(T.t).map(([k, v]) => [k, Math.round(v)]));
    const rec = {
      ts: Date.now(), grade: r.grade, gradeKey: r.gradeKey, probs: r.probs, prob: r.prob, confidence: r.confidence,
      reasons: r.reasons, gated: r.gated, risk: r.risk, detConf: r.detConf, bbox: r.bbox, present: r.present,
      bright: r.bright, sharp: r.sharp, ms: Math.round(T.judge), thumb,
    };
    if (MOCK) rec.mock = true;
    const loc = locCurrent();
    if (loc) rec.loc = loc;
    let saved = true;
    try { rec.id = await addItem(rec); } catch { saved = false; }
    if (saved && my === job) locAttach(rec.id);
    stage = 'idle'; busyUi = null;
    metaEl.textContent = `${(T.judge / 1000).toFixed(1)}초`;
    renderResult(resultEl, rec, { photo: lastUrl || thumb, footer: true, saved });
    if (saved) noteNewItem();
    // 화면에 남겨 두는 사진은 가벼운 사본으로 바꾼다 (큰 원본을 계속 붙들고 있지 않도록)
    disp.toBlob((b) => {
      if (!b || my !== job) return;
      const img = $('.res-frame img', resultEl); if (!img) return;
      const u = URL.createObjectURL(b);
      // 먼저 따로 읽어 둔 다음 바꿔 끼운다 (바꾸는 순간 사진이 잠깐 비지 않도록)
      const pre = new Image();
      pre.src = u;
      const swap = () => {
        if (my !== job || !img.isConnected) { URL.revokeObjectURL(u); return; }
        img.addEventListener('load', () => useUrl(u), { once: true });
        img.src = u;
      };
      (pre.decode ? pre.decode() : Promise.reject()).then(swap, () => { pre.onload = swap; if (pre.complete && pre.naturalWidth) swap(); });
    }, 'image/jpeg', 0.86);
  } catch (e) {
    if (my !== job) return;
    resetResult();
    const msg = String((e && e.message) || e);
    showError(/memory|allocation|Out of/i.test(msg)
      ? '사진이 너무 커서 이 기기에서 처리하지 못했습니다. 더 작은 사진으로 다시 시도해 주세요.'
      : (engine ? `판정하지 못했습니다. 다른 사진으로 다시 시도해 주세요. (${msg})` : '판정 모델을 아직 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.'));
  } finally {
    try { if (prep && prep.src && prep.src.close) prep.src.close(); } catch { /* 이미 넘겨준 사진 */ }
    if (my === job) setJudging(false);
  }
}

// ───────────── 미리 판정해 둔 예시 (모델 없이 저장된 결과를 바로 보여 준다) ─────────────
let exShown = false;
function showJudgeExamples() {
  if (exShown) return;
  exShown = true;
  const strip = $('#ex-strip');
  loadExamples().then((list) => renderExampleStrip(strip, list, showExample))
    .catch(() => { exShown = false; strip.replaceChildren(); const p = document.createElement('p'); p.className = 'note'; p.textContent = '예시 사진을 불러오지 못했습니다.'; strip.appendChild(p); });
}
function showExample(ex) {
  if (judging) return; // 내 사진을 판정하는 중에는 바꾸지 않는다
  ++job; busyUi = null; stage = 'idle'; // 기다리던 내 사진 판정이 있으면 그만둔다
  errEl.hidden = true; locHide();
  emptyEl.hidden = true; wrapEl.hidden = false;
  $('.judge-grid').classList.add('has-result');
  metaEl.textContent = '미리 판정해 둔 예시';
  renderResult(resultEl, ex.result, { photo: ex.rec.thumb, example: { kind: ex.kind } });
  if (!desktop.matches) wrapEl.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

for (const id of ['in-camera', 'in-pick']) {
  $('#' + id).addEventListener('change', (ev) => { const f = ev.target.files && ev.target.files[0]; ev.target.value = ''; handleFile(f); });
}
// 끌어다 놓기 · 붙여넣기
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { dragDepth++; dropEl.classList.add('over'); } });
window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) dropEl.classList.remove('over'); });
window.addEventListener('dragover', (e) => { e.preventDefault(); });
window.addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; dropEl.classList.remove('over');
  const f = e.dataTransfer && [...e.dataTransfer.files].find((x) => !x.type || x.type.startsWith('image/'));
  if (f) handleFile(f); else if (e.dataTransfer && e.dataTransfer.files.length) showError('사진 파일만 판정할 수 있습니다. JPG나 PNG 사진을 골라 주세요.');
});
window.addEventListener('paste', (e) => {
  const f = e.clipboardData && [...e.clipboardData.files].find((x) => x.type.startsWith('image/'));
  if (f) { e.preventDefault(); handleFile(f); }
});
// 카메라 촬영 버튼은 터치 기기에서만 보인다 (PC 에서는 같은 파일 창이 열릴 뿐이라 숨김)
const touchLike = window.matchMedia('(pointer: coarse)').matches || (window.matchMedia('(any-pointer: coarse)').matches && !window.matchMedia('(hover: hover) and (pointer: fine)').matches) || /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
if (!touchLike) { $('#btn-camera').hidden = true; $('.actions').classList.add('single'); $('#btn-pick').classList.replace('btn-secondary', 'btn-primary'); }

// ───────────── 시작 ─────────────
route(); // 모델은 여기서 받지 않는다 (onJudgeTab · handleFile · ‘지금 미리 받기’에서만)
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => {}); });
}
