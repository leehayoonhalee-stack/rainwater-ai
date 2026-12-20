// 사진 여러 장 한 번에 판정: 고른 순서대로 한 장씩(같은 판정 워커) 판정하고, 끝나는 대로 결과를 보여 준다.
// 각 사진은 한 장 판정과 똑같이 이 기기(IndexedDB)에 저장하고, 위치는 "이곳이 맞습니까?"로 하나씩 확인한다.
import { decodeForJudge, sourceSize, fitSize } from './imgutil.js';
import { addItem, updateItem, persistent } from './db.js';
import { readGps } from './exif.js';
import { el, GRADES, ORDER, chip, renderBusy, renderResult } from './ui.js';
import { PhotoConfirm, makeLoc, placeText } from './locconfirm.js';
import './correction.js'; // 판정 수정 · 신고 문구 (renderResult 훅)

const PRESHRINK_LONG = 2048;
const SHOWABLE = /^image\/(jpeg|png|webp|gif|avif|bmp)$/i;

/** 긴 변이 maxSide 를 넘지 않는 canvas 사본 (흰 바탕) */
export function drawScaled(src, maxSide) {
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
/** 판정 결과 → 저장할 기록 (한 장 판정과 같은 칸) */
export function recordOf(r, thumb, extra = {}) {
  return {
    ts: Date.now(), grade: r.grade, gradeKey: r.gradeKey, probs: r.probs, prob: r.prob, confidence: r.confidence,
    reasons: r.reasons, gated: r.gated, risk: r.risk, detConf: r.detConf, bbox: r.bbox, present: r.present,
    bright: r.bright, sharp: r.sharp, boxPx: r.boxPx != null ? Math.round(r.boxPx) : undefined, ms: r.ms != null ? Math.round(r.ms) : undefined, thumb, ...extra,
  };
}

/**
 * createBatch(host, { getEngine, mock, onSaved, onBusy })
 *  getEngine() → Promise<{ judge(src) }>  (app.js 의 startEngine)
 *  반환: { run(files), cancel(), reset(), busy() }
 */
export function createBatch(host, { getEngine, mock = false, onSaved = () => {}, onBusy = () => {} } = {}) {
  // ── 뼈대 ──
  const sec = el('section', 'pn bt'); sec.hidden = true;
  const ph = el('div', 'ph'); const h2 = el('h2', '', '사진 판정'); const count = el('span', 'bt-count');
  ph.append(h2, count);
  const pb = el('div', 'pb');
  const top = el('div', 'bt-top');
  const status = el('p', 'bt-status'); status.setAttribute('aria-live', 'polite');
  const stopBtn = el('button', 'btn btn-quiet btn-small', '그만하기'); stopBtn.type = 'button';
  top.append(status, stopBtn);
  const bar = el('div', 'bar bt-bar'); bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', '사진 판정 진행'); bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100');
  const fill = el('i'); bar.appendChild(fill);
  const grid = el('ol', 'bt-grid');
  const sum = el('p', 'bt-sum');
  pb.append(top, bar, grid, sum);
  sec.append(ph, pb);

  const det = el('section', 'pn bt-det'); det.hidden = true;
  const dph = el('div', 'ph'); const dh = el('h2', '', '판정 결과'); const dmeta = el('span');
  dph.append(dh, dmeta);
  const dbody = el('div', 'pb');
  det.append(dph, dbody);
  host.append(sec, det);
  const conf = new PhotoConfirm(host, { onDecide: (it, loc) => decided(it, loc) });
  conf.el.hidden = true;

  let items = [], running = false, cancelled = false, sel = null, runId = 0, bulkBusy = false;

  stopBtn.addEventListener('click', () => { if (running) { cancelled = true; stopBtn.disabled = true; renderStatus(); } });

  function reset() {
    runId++; cancelled = true; bulkBusy = false;
    if (running) { running = false; onBusy(false); }
    for (const it of items) if (it.url) URL.revokeObjectURL(it.url);
    items = []; sel = null;
    grid.replaceChildren(); sec.hidden = true; det.hidden = true; conf.close();
  }

  // ── 칸(썸네일) ──
  function tileOf(it) {
    const li = el('li');
    const b = el('button', 'bt-tile'); b.type = 'button';
    b.addEventListener('click', () => select(it, true));
    const fr = el('span', 'bt-fr');
    const img = el('img'); img.alt = ''; img.decoding = 'async'; img.hidden = true;
    const no = el('span', 'bt-no', String(it.i + 1));
    const st = el('span', 'bt-st');
    fr.append(img, no, st);
    const cap = el('span', 'bt-cap');
    b.append(fr, cap);
    li.appendChild(b);
    it.ui = { li, b, img, st, cap };
    return li;
  }
  function updateTile(it) {
    const u = it.ui; if (!u) return;
    if (it.thumb && u.img.src !== it.thumb) { u.img.src = it.thumb; u.img.hidden = false; }
    u.st.replaceChildren();
    u.b.className = 'bt-tile s-' + it.state + (it.rec ? ' c-' + it.rec.gradeKey : '');
    if (it.state === 'wait') u.st.appendChild(el('span', 'bt-tag', '대기'));
    else if (it.state === 'open' || it.state === 'judge') u.st.appendChild(el('span', 'spinner bt-spin'));
    else if (it.state === 'done') u.st.appendChild(chip(it.rec.gradeKey));
    else if (it.state === 'fail') u.st.appendChild(el('span', 'bt-tag bad', '실패'));
    else if (it.state === 'cancel') u.st.appendChild(el('span', 'bt-tag', '취소'));
    let cap = '', capCls = '';
    if (it.state === 'done') {
      if (!it.decided) { cap = '위치 확인'; capCls = 'ask'; } else if (it.loc) { cap = it.loc.dong || placeText(it.loc); capCls = 'ok'; } else cap = '위치 없음';
    } else if (it.state === 'fail') cap = '열 수 없음';
    u.cap.textContent = cap; u.cap.className = 'bt-cap ' + capCls;
    const g = it.rec ? GRADES[it.rec.gradeKey] : null;
    u.b.setAttribute('aria-label', `${it.i + 1}번째 사진` + (g ? `, ${g.name} ${g.plain}` : `, ${u.st.textContent || ''}`) + (cap ? `, ${cap}` : ''));
    u.b.setAttribute('aria-pressed', String(sel === it));
  }

  function renderStatus() {
    const n = items.length, done = items.filter((x) => x.state === 'done').length, fail = items.filter((x) => x.state === 'fail').length;
    const cancel = items.filter((x) => x.state === 'cancel').length, fin = done + fail + cancel;
    count.textContent = '';
    fill.style.width = (n ? Math.round(100 * fin / n) : 0) + '%';
    bar.setAttribute('aria-valuenow', String(n ? Math.round(100 * fin / n) : 0));
    bar.hidden = !running;
    stopBtn.hidden = !running;
    if (running) {
      const cur = items.find((x) => x.state === 'open' || x.state === 'judge');
      status.textContent = cancelled ? '지금 사진까지만 판정합니다' : (cur && cur.waitEngine ? `AI 준비 중 · ${fin}/${n}장` : `판정 중 · ${fin}/${n}장`);
    } else {
      const parts = [`${done}장 판정 완료`];
      if (fail) parts.push(`${fail}장 실패`);
      if (cancel) parts.push(`${cancel}장 취소`);
      status.textContent = parts.join(' · ');
    }
    // 등급별 장수
    sum.replaceChildren();
    if (done) {
      const c = {}; for (const x of items) if (x.rec) c[x.rec.gradeKey] = (c[x.rec.gradeKey] || 0) + 1;
      for (const k of ORDER) if (c[k]) { const s = el('span', 'bt-sum-i'); s.append(chip(k), el('b', '', String(c[k]))); sum.appendChild(s); }
    }
    sum.hidden = !done;
    renderExtra();
  }

  // ── 고른 사진 보기 ──
  function select(it, user = false) {
    sel = it;
    for (const x of items) if (x.ui) x.ui.b.setAttribute('aria-pressed', String(x === it));
    showDetail();
    if (it.state === 'done') it.gpsP.then(() => { if (sel === it) conf.open(it, `${it.i + 1}번째 사진`); renderExtra(); });
    else conf.close();
    if (user && window.matchMedia('(max-width: 1023px)').matches) det.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  function showDetail() {
    const it = sel; if (!it) { det.hidden = true; return; }
    det.hidden = false;
    dh.textContent = items.length > 1 ? `${it.i + 1}번째 사진` : '판정 결과';
    dmeta.textContent = it.rec && it.rec.ms != null ? `${(it.rec.ms / 1000).toFixed(1)}초` : '';
    const photo = it.showUrl || it.thumb;
    if (it.state === 'done') {
      // onFix: 판정을 고치거나 되돌리면 칸·등급 요약·결과를 다시 그린다 (correction.js)
      renderResult(dbody, it.rec, { photo, footer: true, saved: it.saved, onFix: () => { updateTile(it); renderStatus(); if (sel === it) showDetail(); onSaved(); } });
    }
    else if (it.state === 'fail') { dbody.replaceChildren(el('div', 'alert', it.err || '이 사진을 열 수 없습니다.')); }
    else if (it.state === 'cancel') { dbody.replaceChildren(el('p', 'note', '판정하지 않은 사진입니다.')); }
    else {
      const t = it.state === 'wait' ? ['차례를 기다리는 중', ''] : (it.waitEngine ? ['AI 준비 중', '준비되면 바로 판정합니다'] : ['판정 중', '이 기기 안에서 계산하고 있습니다']);
      renderBusy(dbody, photo || '', t[0], t[1]);
    }
  }

  // ── 위치 ──
  async function decided(it, loc) {
    it.decided = true; it.loc = loc;
    let st = 'fail'; // 판정 기록 자체를 저장하지 못했으면(id 없음) 위치도 저장되지 않는다
    if (it.id != null) { try { if (await updateItem(it.id, { loc: loc || null })) { if (it.rec) it.rec.loc = loc || null; st = (await persistent()) ? 'ok' : 'mem'; onSaved(); } } catch { st = 'fail'; } }
    it.saveState = st;
    updateTile(it); renderExtra();
    return st;
  }
  function pendingLoc() { return items.filter((x) => x.state === 'done' && !x.decided); }
  function renderExtra() {
    if (!sel || sel.state !== 'done') return;
    const box = el('div', 'bt-extra');
    const pend = pendingLoc();
    const withGps = pend.filter((x) => x.gps);
    if (withGps.length >= 2) {
      const b = el('button', 'btn btn-secondary btn-small', `위치 정보 있는 ${withGps.length}장 모두 이 위치로 저장`); b.type = 'button';
      b.disabled = bulkBusy;
      b.addEventListener('click', async () => {
        if (bulkBusy) return;
        const my = runId; bulkBusy = true; b.disabled = true;
        try {
          for (const x of withGps) {
            if (x.decided) continue;
            const loc = await makeLoc(x.gps, 'exif');
            if (my !== runId) return;
            await decided(x, loc);
            if (my !== runId) return;
          }
        } finally { if (my === runId) bulkBusy = false; }
        if (sel && sel.decided) conf.open(sel, `${sel.i + 1}번째 사진`);
        renderExtra();
      });
      box.appendChild(b);
    }
    const next = pend.find((x) => x !== sel);
    if (sel.decided && next) {
      const b = el('button', 'btn btn-primary btn-small', `다음 사진 위치 확인 (남은 ${pend.length}장)`); b.type = 'button';
      b.addEventListener('click', () => select(next, true));
      box.appendChild(b);
    }
    conf.setExtra(box.childNodes.length ? box : null);
  }

  // ── 판정 ──
  async function judgeOne(it, my) {
    it.state = 'open'; updateTile(it); if (sel === it) showDetail(); renderStatus();
    let prep;
    try { prep = await decodeForJudge(it.file, PRESHRINK_LONG); } catch {
      const heic = /hei[cf]/i.test(it.file.type) || /\.hei[cf]$/i.test(it.file.name || '');
      it.state = 'fail'; it.err = heic ? '이 브라우저에서는 HEIC 사진을 열 수 없습니다. JPG 사진을 골라 주세요.' : '이 사진을 열 수 없습니다. JPG나 PNG 사진으로 다시 시도해 주세요.';
      updateTile(it); if (sel === it) showDetail(); return;
    }
    if (my !== runId) { try { prep.src.close && prep.src.close(); } catch { /* 무시 */ } return; }
    try {
      it.thumb = drawScaled(prep.src, 480).toDataURL('image/jpeg', 0.8);
      if (!SHOWABLE.test(it.file.type || '')) it.showUrl = null;
      updateTile(it); if (sel === it) showDetail();
      it.waitEngine = true; renderStatus(); if (sel === it) showDetail();
      const eng = await getEngine();
      it.waitEngine = false;
      if (my !== runId) return;
      it.state = 'judge'; updateTile(it); renderStatus(); if (sel === it) showDetail();
      const t0 = performance.now();
      const r = await eng.judge(prep.src); prep = null;
      if (r.ms == null) r.ms = performance.now() - t0;
      if (my !== runId) return;
      const rec = recordOf(r, it.thumb, mock ? { mock: true } : {});
      it.saved = true;
      try { rec.id = await addItem(rec); } catch { it.saved = false; }
      it.rec = rec; it.id = rec.id; it.state = 'done';
      if (it.saved) onSaved();
    } catch (e) {
      it.waitEngine = false;
      const msg = String((e && e.message) || e);
      it.state = 'fail';
      it.err = /memory|allocation|Out of/i.test(msg) ? '사진이 너무 커서 이 기기에서 처리하지 못했습니다.'
        : (/404|파일 없음/.test(msg) ? '이 사이트에 AI 판정 파일이 없어 판정할 수 없습니다. 예시 사진의 판정 결과는 볼 수 있습니다.' : `판정하지 못했습니다. (${msg})`);
    } finally {
      try { if (prep && prep.src && prep.src.close) prep.src.close(); } catch { /* 이미 넘겨준 사진 */ }
    }
    updateTile(it);
    if (sel === it) select(it);
  }

  async function run(files) {
    const list = [...files].filter((f) => !f.type || f.type.startsWith('image/'));
    if (!list.length || running) return false;
    reset();
    const my = ++runId; cancelled = false;
    items = list.map((file, i) => {
      const it = { i, file, state: 'wait', gps: null, rec: null, id: null, decided: false, loc: null, thumb: null };
      it.showUrl = SHOWABLE.test(file.type || '') ? URL.createObjectURL(file) : null;
      it.url = it.showUrl;
      it.gpsP = readGps(file).then((g) => { it.gps = g; }).catch(() => {});
      return it;
    });
    sec.classList.toggle('single', items.length === 1);
    h2.textContent = items.length > 1 ? `사진 ${items.length}장 판정` : '사진 판정';
    grid.replaceChildren(...items.map(tileOf));
    items.forEach(updateTile);
    sec.hidden = false;
    running = true; stopBtn.disabled = false; onBusy(true);
    select(items[0]);
    renderStatus();
    try {
      for (const it of items) {
        if (my !== runId) return true;
        if (cancelled) { it.state = 'cancel'; updateTile(it); continue; }
        await judgeOne(it, my);
        renderStatus();
      }
    } finally {
      if (my === runId) { running = false; onBusy(false); renderStatus(); }
    }
    return true;
  }

  return { run, reset, cancel: () => { cancelled = true; renderStatus(); }, busy: () => running, get items() { return items; } };
}
