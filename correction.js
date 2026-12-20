// 판정 수정: 내가 판정한 사진(이 기기 IndexedDB 기록)의 등급을 사용자가 고친다.
//  - AI 원본 판정은 지우지 않는다: 기록의 fix = { aiKey, key, reason, ts } 에 남기고, gradeKey 에는 지금 보여 줄 값(수정값)을 둔다.
//    그래서 내 기록 목록·개수·지도 점(data.js myRecord 는 gradeKey 를 읽는다)에 수정값이 바로 반영된다.
//  - ‘AI 판정으로 되돌리기’: gradeKey 를 fix.aiKey 로 돌리고 fix 를 지운다.
//  - 공개 예시·성동구 신고 사진은 수정 대상이 아니다 (id 가 있는 내 기록에서만 단추를 낸다).
//  - 수정값은 이 기기에만 저장된다. 모델이 다시 배우거나 시험 성능 숫자가 바뀌지 않는다.
// 판정 결과 칸(ui.js renderResult 가 그린 .res)에 붙인다: attachFix(container, rec, { onChange })
import { el, GRADES, chip, onResult, renderResult } from './ui.js';
import { updateItem } from './db.js';
import { canShare, openShare } from './share.js';

export const FIX_REASONS = ['낙엽 오인', '그림자', '다른 시설물', '기타'];
const fmtFull = new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
export const fixTime = (ts) => fmtFull.format(new Date(ts)).replace(/\.\s*/g, '.').replace(/\.(\d{2}):/, ' $1:').replace(/\.$/, '');

/** AI 가 처음 낸 등급 (수정하지 않았으면 지금 등급) */
export const aiKeyOf = (rec) => (rec && rec.fix && rec.fix.aiKey) || (rec && rec.gradeKey) || 'unknown';
export const isFixed = (rec) => !!(rec && rec.fix && rec.fix.key);

/** 수정 저장. key 가 AI 원본과 같으면 되돌리기와 같다. 반환: true(저장됨) · false(없는 기록 또는 쓰기 실패) */
export async function saveFix(rec, key, reason = '') {
  if (!rec || rec.id == null || !GRADES[key]) return false;
  const aiKey = aiKeyOf(rec);
  const patch = key === aiKey
    ? { gradeKey: aiKey, grade: GRADES[aiKey].name, fix: null }
    : { gradeKey: key, grade: GRADES[key].name, fix: { aiKey, key, reason: reason || '', ts: Date.now() } };
  let ok = false;
  try { ok = await updateItem(rec.id, patch); } catch { ok = false; }
  if (ok) Object.assign(rec, patch);
  return ok;
}
export const revertFix = (rec) => saveFix(rec, aiKeyOf(rec), '');

// ───────────── 대화 상자 (공용 틀: 수정 · 신고 문구) ─────────────
/** <dialog> 하나를 만들어 돌려준다. 닫히면 지운다. */
export function makeDialog(cls, title) {
  const d = el('dialog', 'xdlg ' + cls);
  const h = el('h2', 'xd-h', title); h.id = cls + '-h-' + Math.random().toString(36).slice(2, 7);
  d.setAttribute('aria-labelledby', h.id);
  const x = el('button', 'xd-x'); x.type = 'button'; x.setAttribute('aria-label', '닫기');
  x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  x.addEventListener('click', () => { if (!d.dataset.busy) d.close('cancel'); });
  const head = el('div', 'xd-top'); head.append(h, x);
  const body = el('div', 'xd-body');
  d.append(head, body);
  d.addEventListener('click', (e) => { if (e.target === d && !d.dataset.busy) d.close('cancel'); }); // 바깥(배경) 누르면 닫기
  d.addEventListener('cancel', (e) => { if (d.dataset.busy) e.preventDefault(); }); // 저장 중에는 Escape 로 닫지 않는다
  d.addEventListener('close', () => { setTimeout(() => { if (!d.dataset.busy) d.remove(); }, 0); });
  document.body.appendChild(d);
  return { d, body, h };
}

/** 수정 화면. 반환: Promise<boolean> (저장했으면 true) */
export function openFixDialog(rec, { photo } = {}) {
  return new Promise((resolve) => {
    const opener = document.activeElement;
    const { d, body } = makeDialog('fx', '실제로는 어떤 상태인가요?');
    const aiKey = aiKeyOf(rec), cur = rec.gradeKey;
    let pick = cur, reason = (rec.fix && rec.fix.reason) || '', saved = false;

    // 사진: 작게 보여 주고, 누르면 이 창 안에서 크게 (전체 구도)
    const src = photo || rec.thumb;
    if (src) {
      const fig = el('div', 'fx-ph');
      const im = el('img'); im.src = src; im.alt = '판정한 사진'; im.decoding = 'async';
      fig.appendChild(im);
      const big = el('button', 'kbtn fx-big', '사진 크게 보기'); big.type = 'button'; big.setAttribute('aria-pressed', 'false');
      big.addEventListener('click', () => { const on = !fig.classList.contains('on'); fig.classList.toggle('on', on); big.setAttribute('aria-pressed', String(on)); big.textContent = on ? '사진 작게 보기' : '사진 크게 보기'; });
      body.append(fig, big);
    }

    const fs = el('fieldset', 'fx-opts');
    fs.appendChild(el('legend', 'visually-hidden', '등급 고르기'));
    const name = 'fxg-' + Math.random().toString(36).slice(2, 7);
    for (const k of ['high', 'mid', 'low', 'capped', 'unknown']) {
      const lab = el('label', 'fx-opt c-' + k);
      const r = el('input'); r.type = 'radio'; r.name = name; r.value = k; r.checked = k === cur;
      r.addEventListener('change', () => { if (r.checked) { pick = k; sync(); } });
      lab.append(r, chip(k));
      lab.appendChild(el('span', 'fx-range', k === 'unknown' ? '사진으로 판단하기 어려움' : GRADES[k].range));
      if (k === aiKey) lab.appendChild(el('span', 'fx-ai', 'AI 판정'));
      fs.appendChild(lab);
    }
    body.appendChild(fs);

    const rs = el('fieldset', 'fx-why');
    rs.appendChild(el('legend', '', '수정 이유 (선택)'));
    const chips = el('div', 'fx-chips');
    for (const t of FIX_REASONS) {
      const b = el('button', 'fx-chip', t); b.type = 'button'; b.setAttribute('aria-pressed', String(reason === t));
      b.addEventListener('click', () => { reason = reason === t ? '' : t; for (const c of chips.children) c.setAttribute('aria-pressed', String(c.textContent === reason)); });
      chips.appendChild(b);
    }
    rs.appendChild(chips);
    body.appendChild(rs);
    body.appendChild(el('p', 'xd-fine', '수정한 등급은 이 기기의 내 기록과 내 지도에만 반영됩니다. AI 원본 판정은 함께 보관합니다.'));
    const err = el('p', 'xd-err'); err.setAttribute('role', 'alert'); err.hidden = true;
    body.appendChild(err);

    const btns = el('div', 'xd-btns');
    const cancel = el('button', 'btn btn-secondary', '취소'); cancel.type = 'button';
    const save = el('button', 'btn btn-primary', '수정 저장'); save.type = 'button';
    btns.append(cancel, save);
    body.appendChild(btns);
    function sync() { save.disabled = pick === cur; }
    sync();
    cancel.addEventListener('click', () => { if (!d.dataset.busy) d.close('cancel'); });
    // 저장 중에는 모든 닫기(취소·X·배경·Escape)를 막고, 끝나면 결과대로 한 번만 알린다
    save.addEventListener('click', async () => {
      if (d.dataset.busy) return;
      d.dataset.busy = '1'; save.disabled = true; cancel.disabled = true; err.hidden = true;
      const ok = await saveFix(rec, pick, pick === aiKey ? '' : reason);
      delete d.dataset.busy; cancel.disabled = false;
      if (ok) { saved = true; if (d.open) d.close('save'); else d.remove(); finish(); return; }
      if (!d.open) { d.remove(); finish(); return; } // 브라우저가 강제로 닫았으면 저장 실패로 알린다
      err.textContent = '수정을 저장하지 못했습니다. 다시 시도해 주세요.'; err.hidden = false; save.disabled = false;
    });
    let done = false;
    function finish() { if (done) return; done = true; if (opener && opener.isConnected) opener.focus({ preventScroll: true }); resolve(saved); }
    d.addEventListener('close', () => { if (!d.dataset.busy) finish(); });
    d.showModal();
    const first = fs.querySelector('input:checked') || fs.querySelector('input');
    if (first) first.focus();
  });
}

// ───────────── 결과 칸에 붙이기 ─────────────
// ui.js renderResult 가 결과를 그릴 때마다 부르는 onResult 훅으로 붙는다. 그래서 새 판정 결과(batch.js) · 내 기록 상세(mine.js) ·
// 영상 장면(videojudge.js) · 지도의 내 판정 상세(mapview.js) 어디서 그려도 같은 단추가 생긴다.
//  - 내 기록(id 있음)만. 예시 사진(opts.example)·성동구 공개 신고 사진은 손대지 않는다.
//  - renderResult 의 opts.onFix 가 있으면 수정 뒤 그것을 부른다(목록·칸 다시 그리기). 없으면 같은 칸을 다시 그리고 내 기록 개수·지도 점을 새로 읽는다.
const CAVEAT = '사진 상태에 따라 실제 막힘 정도와 다를 수 있습니다';
function decorate(body, rec, { onChange = () => {}, photo, share = true } = {}) {
  if (!body || !rec || body.dataset.fx) return;
  body.dataset.fx = '1';
  const row = body.querySelector('.grade-row');
  const mine = rec.id != null;
  const fixed = isFixed(rec);
  if (row) {
    const eb = row.querySelector('.eyebrow');
    if (eb && fixed) { eb.textContent = '내가 수정한 판정'; eb.appendChild(el('span', 'fx-badge', '수정됨')); }
    if (mine) {
      const b = el('button', 'kbtn fx-btn', '판정 수정'); b.type = 'button';
      b.setAttribute('aria-haspopup', 'dialog');
      b.addEventListener('click', async () => { if (await openFixDialog(rec, { photo })) onChange(); });
      row.appendChild(b);
    }
  }
  let after = row;
  const put = (node) => { if (after && after.parentNode === body) after.after(node); else body.prepend(node); after = node; };
  if (fixed) {
    const box = el('div', 'fx-info');
    const dl = el('dl');
    const line = (k, v) => { const d = el('div'); d.appendChild(el('dt', '', k)); const dd = el('dd'); if (typeof v === 'string') dd.textContent = v; else dd.append(...v); d.appendChild(dd); dl.appendChild(d); };
    line('AI 원본', [chip(rec.fix.aiKey), ' ' + GRADES[rec.fix.aiKey].plain]);
    line('사용자 수정', [chip(rec.fix.key), ' ' + GRADES[rec.fix.key].plain]);
    if (rec.fix.reason) line('수정 이유', rec.fix.reason);
    line('수정 시각', fixTime(rec.fix.ts));
    box.appendChild(dl);
    const back = el('button', 'kbtn fx-back', 'AI 판정으로 되돌리기'); back.type = 'button';
    const msg = el('span', 'xd-err'); msg.setAttribute('role', 'alert'); msg.hidden = true;
    back.addEventListener('click', async () => {
      back.disabled = true;
      if (await revertFix(rec)) onChange();
      else { back.disabled = false; msg.textContent = '되돌리지 못했습니다. 다시 시도해 주세요.'; msg.hidden = false; }
    });
    box.append(back, msg);
    put(box);
  }
  const cav = [...body.querySelectorAll(':scope > p')].find((p) => p.textContent.includes('실제 막힘 정도와 다를 수'));
  if (cav) after = cav; else put(el('p', 'res-caveat', CAVEAT));
  // 다음 행동: 상·중·덮개 → 신고 문구 · 판단 불가 → 다시 촬영
  if (mine && share) {
    if (canShare(rec)) {
      const nx = el('div', 'res-next');
      const b = el('button', 'btn btn-primary res-share', '신고 문구 만들기'); b.type = 'button';
      b.setAttribute('aria-haspopup', 'dialog');
      b.addEventListener('click', () => openShare(rec));
      nx.append(b, el('p', 'xd-fine', '안전신문고에 붙여 넣을 문구를 만들어 복사합니다. 제출은 안전신문고에서 직접 합니다.'));
      put(nx);
    } else if (rec.gradeKey === 'unknown') {
      put(el('p', 'res-next res-retake', '사진으로 확인하기 어렵습니다. 빗물받이를 가운데에 크게, 밝은 곳에서 다시 찍어 주세요.'));
    }
  }
}
onResult((body, rec, opts = {}) => {
  if (opts.example || !rec || rec.id == null) return;
  const container = body.parentNode && body.parentNode.parentNode;
  const fallback = () => {
    if (container && container.isConnected) renderResult(container, rec, opts);
    import('./mine.js').then((m) => m.loadMine()).catch(() => {}); // 내 기록 개수 · 지도의 내 판정 점
  };
  decorate(body, rec, { photo: opts.photo, onChange: typeof opts.onFix === 'function' ? opts.onFix : fallback });
});
/** 훅 없이 직접 붙일 때 (renderResult 를 그린 칸) */
export function attachFix(container, rec, opts = {}) {
  const body = container && container.querySelector('.res-body');
  if (body) decorate(body, rec, opts);
}

/** 목록 한 줄에 붙일 ‘수정됨’ 표시 (없으면 null) */
export function fixMark(rec) { return isFixed(rec) ? el('span', 'fx-badge', '수정됨') : null; }

// ───────────── 결과 사진 높이: 칸 비율(--far)을 CSS 에 알려 높이 상한 안에서 폭을 줄인다 ─────────────
// photoFrame(ui.js)은 칸 비율을 style.aspectRatio 로 정한다. 그 값을 --far 로 옮겨 두면
// judge-extra.css 가 max-width = 최대 높이 × 비율 로 잘라, 비율(그래서 빗물받이 상자 위치)을 지킨 채 높이를 제한한다.
function arOf(fr) {
  const v = String(fr.style.aspectRatio || '').split('/').map((s) => parseFloat(s));
  return v[0] > 0 ? (v[1] > 0 ? v[0] / v[1] : v[0]) : 0;
}
function fitFrame(fr) {
  const set = () => { const ar = arOf(fr); if (ar > 0) fr.style.setProperty('--far', ar.toFixed(4)); };
  set();
  const img = fr.querySelector('img');
  // complete 이어도 load 이벤트가 아직 대기 중일 수 있다 (그때 photoFrame 이 비율을 다시 정한다) → 언제나 기다린다
  if (img) img.addEventListener('load', () => { set(); setTimeout(set, 0); }, { once: true }); // photoFrame 의 load 처리 뒤에 붙었으므로 바로 읽어도 된다
}
if (typeof document !== 'undefined' && typeof MutationObserver !== 'undefined') {
  const scan = (n) => { if (n.nodeType !== 1) return; if (n.matches('.res-frame')) fitFrame(n); else for (const f of n.querySelectorAll('.res-frame')) fitFrame(f); };
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) scan(n); }).observe(document.body, { childList: true, subtree: true });
  scan(document.body);
}

