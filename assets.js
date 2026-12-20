// 판정 모델 파일 목록 (크기·주소·캐시 이름). engine.js 와 화면(app.js)이 같이 쓴다.
// 이 파일은 가볍다: onnxruntime 을 불러오지 않으므로 화면에서 "몇 MB 받는지", "이미 받아 두었는지"를 모델을 받지 않고 알 수 있다.
export const ASSET_CACHE = 'dalbit-assets-v1';
export const ASSETS = [
  { key: 'runtime', url: new URL('./vendor/ort-wasm-simd-threaded.wasm', import.meta.url).href, size: 11210254 },
  { key: 'det', url: new URL('./models/det_dyn.b64.txt', import.meta.url).href, size: 14298584, b64: true },
  { key: 'cls', url: new URL('./models/cls.b64.txt', import.meta.url).href, size: 29078264, b64: true },
];
export const TOTAL_BYTES = ASSETS.reduce((s, a) => s + a.size, 0);

/** 모델 파일이 이 기기 캐시에 모두 있는지 (있으면 판정 화면을 열 때 바로 준비해도 내려받기가 없다) */
export async function assetsCachedLight() {
  try {
    if (typeof caches === 'undefined' || !(await caches.has(ASSET_CACHE))) return false;
    const cache = await caches.open(ASSET_CACHE);
    for (const a of ASSETS) { if (!(await cache.match(a.url))) return false; }
    return true;
  } catch { return false; }
}

// ───────────── AI 판정 파일 준비 상태 ─────────────
// 캐시에 들어 있는지뿐 아니라 사이트에 파일이 실제로 있는지(HEAD), 저장 공간, 인터넷 연결, 실제 초기화까지 나눠 보여 준다.
// 아래 함수들은 화면(메인 스레드)에서만 부른다. 워커(engine.js → assets.js)에서는 정의만 읽히고 실행되지 않는다.
export const AI_STATES = {
  checking: '확인 중', available: '받을 수 있음', downloading: '다운로드 중', downloaded: '다운로드 완료', init: '실행 준비 중',
  ready: '실행 준비 완료', missing: '모델 파일 없음', quota: '저장 공간 부족', offline: '오프라인', initfail: '초기화 실패', dlfail: '받지 못함', mock: '시험용 가짜 판정',
};
/** 파일 하나의 응답 코드 (본문은 받지 않는다). HEAD 를 못 쓰는 서버면 첫 1바이트만 받는다 */
async function headStatus(url) {
  let res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
  if (res.status === 405 || res.status === 501) {
    const ac = new AbortController();
    res = await fetch(url, { headers: { Range: 'bytes=0-0' }, cache: 'no-store', signal: ac.signal });
    try { ac.abort(); } catch { /* 무시 */ }
  }
  return res.status;
}
/** 지금 받을 수 있는지: { state, missing?, free? } (state 는 AI_STATES 의 키) */
export async function probeAssets() {
  if (await assetsCachedLight()) return { state: 'downloaded' };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { state: 'offline' };
  let codes;
  try { codes = await Promise.all(ASSETS.map((a) => headStatus(a.url))); } catch { return { state: 'offline' }; }
  const missing = ASSETS.filter((a, i) => codes[i] === 404 || codes[i] === 410).map((a) => a.url.split('/').pop());
  if (missing.length) return { state: 'missing', missing };
  if (codes.some((c) => c >= 400)) return { state: 'dlfail', code: codes.find((c) => c >= 400) };
  try {
    const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
    if (est && est.quota) { const free = est.quota - (est.usage || 0); if (free < TOTAL_BYTES * 1.2) return { state: 'quota', free }; }
  } catch { /* 알 수 없으면 넘어간다 */ }
  return { state: 'available' };
}

/**
 * AI 판정 화면(#judge)의 #model 칸 아래에 ‘AI 판정 파일’ 상태 칸(#ai-ready)을 붙인다. 한 번만.
 * 받기·초기화는 app.js 가 맡는다: ‘AI 파일 미리 받기’는 app.js 의 #model-get(지금 받기)을 누르고, 진행은 #model 칸을 지켜본다.
 * 홈 등에서 링크: #judge 로 간 뒤 이 칸(#ai-ready)이 판정 화면 위쪽에 있다.
 */
export function mountAiReady() {
  if (typeof document === 'undefined' || document.getElementById('ai-ready')) return;
  const model = document.getElementById('model');
  if (!model) return;
  const $id = (id) => document.getElementById(id);
  const MB = Math.round(TOTAL_BYTES / 1048576);
  const mock = new URLSearchParams(location.search).has('mock');
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  const card = mk('section', 'card air'); card.id = 'ai-ready'; card.setAttribute('aria-labelledby', 'air-h');
  const top = mk('div', 'air-top');
  const tt = mk('div', 'air-t'); const h = mk('h2', '', 'AI 판정 파일'); h.id = 'air-h';
  const sz = mk('span', 'air-sz', `약 ${MB}MB · 처음 한 번 이 기기에 저장`);
  tt.append(h, sz);
  const st = mk('span', 'air-st', AI_STATES.checking); st.setAttribute('role', 'status');
  top.append(tt, st);
  const bar = mk('div', 'bar air-bar'); bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-labelledby', 'air-h');
  bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100'); bar.appendChild(mk('i')); bar.hidden = true;
  const note = mk('p', 'air-note', '');
  const btn = mk('button', 'btn btn-secondary btn-small air-get', 'AI 파일 미리 받기'); btn.type = 'button'; btn.hidden = true;
  // 모델 파일이 없을 때: 할 수 있는 일(예시 결과 보기)을 먼저, 파일 이름·크기는 ‘기술 정보’ 안으로
  const exBtn = mk('button', 'btn btn-primary btn-small air-ex', '예시 결과 보기'); exBtn.type = 'button'; exBtn.hidden = true;
  exBtn.addEventListener('click', () => document.dispatchEvent(new CustomEvent('dalbit:example-first')));
  const btns = mk('div', 'air-btns'); btns.append(exBtn, btn);
  const tech = mk('details', 'air-tech'); tech.hidden = true;
  const techP = mk('p', '', '');
  tech.append(mk('summary', '', '기술 정보'), techP);
  card.append(top, bar, note, btns, tech);
  model.after(card);
  const view = document.getElementById('view-judge');
  const b64Names = ASSETS.filter((a) => a.b64).map((a) => a.url.split('/').pop());

  let probed = null, probing = null, action = null;
  function show(state, text, act, files) {
    card.dataset.state = state;
    st.textContent = AI_STATES[state] || state; st.className = 'air-st s-' + state;
    note.textContent = text || '';
    action = act ? act.fn : null;
    btn.hidden = !act; if (act) { btn.textContent = act.label; btn.disabled = false; }
    // ‘다시 확인’ 중(checking · init · downloading)에는 missing 을 유지한다: 확인이 끝날 때까지 사진 고르기는 꺼진 채로, 순서도 그대로
    const pending = view && view.dataset.ai === 'missing' && (state === 'checking' || state === 'init' || state === 'downloading');
    const miss = state === 'missing' || pending;
    h.textContent = miss ? 'AI 모델 준비 중' : 'AI 판정 파일';
    sz.hidden = miss; exBtn.hidden = !miss; tech.hidden = !miss;
    if (miss) techP.textContent = `올라와 있지 않은 파일: ${(files && files.length ? files : b64Names).join(', ')} · 전체 약 ${MB}MB`;
    btns.hidden = btn.hidden && exBtn.hidden;
    // 판정 화면 전체가 이 상태를 안다: 모델이 없으면 예시가 먼저, 사진 고르기는 뒤로·꺼짐 (judge-extra.css · app.js)
    if (view && !pending && view.dataset.ai !== state) { view.dataset.ai = state; document.dispatchEvent(new CustomEvent('dalbit:ai-state', { detail: { state } })); }
  }
  const MISS_NOTE = '이 버전에선 내 사진 판정 불가 · 저장된 예시 결과는 볼 수 있어요';
  const clickApp = (id) => () => { const b = $id(id); if (b) b.click(); };
  function paintProbe(p) {
    if (!p) return;
    if (p.state === 'downloaded') show('downloaded', '이 기기에 받아 두었습니다. 판정 화면을 열면 AI를 바로 준비합니다.', { label: 'AI 실행 준비', fn: clickApp('model-get') });
    else if (p.state === 'missing') show('missing', MISS_NOTE, { label: '다시 확인', fn: () => reprobe() }, p.missing);
    else if (p.state === 'offline') show('offline', '인터넷에 연결되면 받을 수 있습니다. 예시 사진의 판정 결과는 지금도 볼 수 있습니다.', { label: '다시 확인', fn: () => reprobe() });
    else if (p.state === 'quota') show('quota', `이 기기의 남은 저장 공간(약 ${Math.max(0, Math.round(p.free / 1048576))}MB)이 AI 파일(약 ${MB}MB)을 받기에 부족합니다. 공간을 비운 뒤 다시 확인해 주세요.`, { label: '다시 확인', fn: () => reprobe() });
    else if (p.state === 'dlfail') show('dlfail', `파일 서버가 응답하지 않습니다${p.code ? ` (${p.code})` : ''}. 잠시 뒤 다시 확인해 주세요.`, { label: '다시 확인', fn: () => reprobe() });
    else show('available', '사진을 고르면 그때 받습니다. 발표 전에 미리 받아 두면 판정을 기다리지 않습니다. 사진은 서버로 보내지 않습니다.', { label: 'AI 파일 미리 받기', fn: clickApp('model-get') });
  }
  async function reprobe() {
    if (probing) return probing;
    if (fromModel()) { paint(); return null; } // 이미 받는 중이거나 끝났다
    show('checking', '');
    probing = probeAssets().catch(() => ({ state: 'offline' })).then((p) => { probed = p; probing = null; if (!fromModel()) paintProbe(p); return p; });
    return probing;
  }
  /** app.js 의 #model 칸 상태 → 이 칸의 상태 (아직 시작 전이면 null) */
  function fromModel() {
    const c = model.classList, title = ($id('model-title') || {}).textContent || '', msg = ($id('model-note') || {}).textContent || '';
    if (c.contains('idle')) return null;
    if (c.contains('ready')) return mock || /가짜/.test(title) ? { state: 'mock' } : { state: 'ready' };
    if (c.contains('failed')) {
      if (/404|파일 없음/.test(msg)) return { state: 'missing', msg };
      if (navigator.onLine === false) return { state: 'offline', msg };
      const why = msg.replace(/^[^(]*\(/, '').replace(/\)\s*$/, ''); // app.js 가 붙인 ‘인터넷 연결을 확인해 주세요. (…)’에서 괄호 안만
      if (/초기화/.test(why)) return { state: 'initfail', msg: why };
      if (/내려받|크기|fetch|network/i.test(why)) return { state: 'dlfail', msg: why };
      return { state: 'initfail', msg: why };
    }
    const pct = Number(($id('model-bar') || model).getAttribute('aria-valuenow')) || 0;
    return /MB\)/.test(title) ? { state: 'downloading', pct, title } : { state: 'init', pct };
  }
  function paint() {
    const m = fromModel();
    bar.hidden = !(m && (m.state === 'downloading' || m.state === 'init'));
    if (!m) { if (probed) paintProbe(probed); return; }
    if (m.state === 'downloading') {
      const mb = /\(([^)]*MB)\)/.exec(m.title);
      show('downloading', `${mb ? mb[1] + ' · ' : ''}받는 동안 다른 화면을 봐도 됩니다. 사진은 서버로 보내지 않습니다.`);
      bar.firstElementChild.style.width = m.pct + '%'; bar.setAttribute('aria-valuenow', String(m.pct));
    } else if (m.state === 'init') {
      show('init', '받아 둔 파일로 AI를 시작하는 중입니다.');
      bar.firstElementChild.style.width = '100%'; bar.setAttribute('aria-valuenow', '100');
    } else if (m.state === 'ready') show('ready', '이 기기에서 바로 판정할 수 있습니다. 인터넷 연결 없이도 됩니다.');
    else if (m.state === 'mock') show('mock', '주소에 ?mock 이 붙어 있어 모델 없이 가짜 결과를 냅니다. 화면 시험용입니다.');
    // 실제로 받다가 404 로 실패한 경우: ‘다시 확인’은 app.js 의 다시 시도(#model-retry)로 서버에 파일을 다시 요청한다
    else if (m.state === 'missing') show('missing', MISS_NOTE, { label: '다시 확인', fn: clickApp('model-retry') });
    else if (m.state === 'offline') show('offline', '인터넷 연결이 끊겨 받지 못했습니다. 연결되면 다시 시도해 주세요.', { label: '다시 시도', fn: clickApp('model-retry') });
    else if (m.state === 'dlfail') show('dlfail', `받는 중 문제가 생겼습니다. (${m.msg})`, { label: '다시 시도', fn: clickApp('model-retry') });
    else show('initfail', `파일은 받았지만 이 브라우저에서 AI를 시작하지 못했습니다. (${m.msg})`, { label: '다시 시도', fn: clickApp('model-retry') });
  }
  btn.addEventListener('click', () => { if (action) { btn.disabled = true; action(); setTimeout(() => { btn.disabled = false; }, 600); } });
  new MutationObserver(paint).observe(model, { attributes: true, attributeFilter: ['class'], subtree: true, childList: true, characterData: true });
  const bar0 = $id('model-bar'); if (bar0) new MutationObserver(paint).observe(bar0, { attributes: true, attributeFilter: ['aria-valuenow'] });
  const onJudge = () => location.hash === '#judge';
  const maybe = () => { if (onJudge() && !probed && !probing && !mock) reprobe(); }; // ?mock: 모델을 쓰지 않으니 파일을 확인하지 않는다
  window.addEventListener('hashchange', maybe);
  window.addEventListener('online', () => { if (!fromModel()) reprobe(); });
  window.addEventListener('offline', () => { if (!fromModel()) reprobe(); });
  if (mock) paint();
  maybe();
  if (!onJudge()) show('checking', '판정 화면을 열면 확인합니다.');
}
