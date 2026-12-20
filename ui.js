// 화면 공용 부품: 등급 정의, 작은 DOM 도우미, 판정 결과 그리기 (AI 판정 · 내 기록 · 청소 지도가 같이 쓴다)
import { ACTION } from './data.js';
import { GATE } from './pipeline.js';
export const $ = (s, root = document) => root.querySelector(s);
export const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

// 등급 이름(name) · 표시 이름(plain) · 권장 행동(action)은 data.js 의 ACTION 한 표에서 가져온다 (시민 앱 · 관제 · 작업지시서가 같은 말).
// range: 막힌 정도 설명. 덮개는 설치 목적을 사진만으로 알 수 없어 '설치 목적 확인'
const RANGE = { high: '절반 이상 막힘', mid: '25% 이상 50% 미만 막힘', low: '25% 미만 막힘', capped: '덮개로 가려짐', unknown: '사진으로 확인 어려움' };
const NAME = { high: '상', mid: '중', low: '하', capped: '덮개', unknown: '판단 불가' };
export const GRADES = Object.fromEntries(Object.keys(NAME).map((k) => [k, { name: NAME[k], plain: ACTION[k].label, range: RANGE[k], action: ACTION[k].action, sub: '' }]));
export const ORDER = ['high', 'mid', 'low', 'capped', 'unknown'];
export const NEED = ['high', 'mid', 'capped']; // 점검 필요 판정 = 상 + 중 + 덮개
export const RISK_LABEL = { '높음': '높음', '중간': '중간', '낮음': '낮음', '확인필요': '확인 필요' };

export const num = (n) => Number(n).toLocaleString('ko-KR');
export const pctText = (p) => `${Math.round(p * 100)}%`;
export const share = (a, b, digits = 0) => (b ? (100 * a / b).toFixed(digits) : '0') + '%';
export const fmtTime = new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** 저장한 위치 → "서울특별시 성동구 행당1동 · 사진 위치 정보" */
export function locText(loc) {
  const names = [loc.sido, loc.sgg, loc.dong].filter(Boolean).join(' ') || `위도 ${loc.lat.toFixed(5)}, 경도 ${loc.lng.toFixed(5)}`;
  const how = loc.src === 'exif' ? '사진 위치 정보' : (loc.src === 'video' ? '영상 경로로 추정' : (loc.src === 'geo' ? '현재 위치' : (loc.prec === 'dong' ? '직접 고름 · 동 중심' : '직접 고름')));
  return `${names} · ${how}`;
}

/** 등급 배지 (채운 색 + 어두운 글자). 색만으로 구분하지 않도록 항상 등급 이름을 적는다. */
export function chip(key, extra = '') {
  return el('span', `chip g-${key}${extra ? ' ' + extra : ''}`, GRADES[key].name);
}

// ───────────── 사진: 검은 여백 없이 칸을 채운다 (cover) ─────────────
// 칸 비율에 맞춰 사진을 자르고, 빗물받이 상자가 있으면 상자를 가운데에 두고 자른다. 상자 좌표도 같은 잘라내기로 다시 계산한다.
// 누르면 원본 비율 그대로 크게 본다 (openPhoto).
/**
 * cropRect(srcAr, frameAr, box) → { x, y, w, h } : 원본 안에서 잘라 낼 범위 (원본 너비·높이를 1로 둔 비율)
 *  srcAr: 원본 가로/세로 · frameAr: 칸 가로/세로 · box: [x0, y0, x1, y1] (0~1) 또는 null
 */
export function cropRect(srcAr, frameAr, box, fy = 0.5) {
  // 원본 크기: 가로 srcAr, 세로 1 (단위). 칸 비율로 원본 안에 들어가는 가장 큰 범위부터
  let ch = Math.min(1, srcAr / frameAr), cw = ch * frameAr;
  let cx = srcAr / 2, cy = 0.5;
  if (box) {
    const bx0 = box[0] * srcAr, bx1 = box[2] * srcAr, by0 = box[1], by1 = box[3];
    const bw = Math.max(1e-3, bx1 - bx0), bh = Math.max(1e-3, by1 - by0);
    // 상자 둘레를 약 2.2배 남긴다. 너무 크게 확대하지 않도록 가장 큰 범위의 55%보다 작게는 자르지 않는다
    // fy < 0.5: 상자를 칸 위쪽에 둔다 (아래에 글자를 얹는 칸). 그만큼 위아래 여유를 더 둔다
    const need = Math.max(bh * (fy < 0.5 ? 1.1 / fy : 2.2), (bw * 2.2) / frameAr);
    const h = Math.min(ch, Math.max(need, ch * 0.55));
    ch = h; cw = h * frameAr;
    cx = (bx0 + bx1) / 2; cy = (by0 + by1) / 2;
  }
  let x = Math.max(0, Math.min(srcAr - cw, cx - cw / 2)), y = Math.max(0, Math.min(1 - ch, cy - ch * (box ? fy : 0.5)));
  return { x: x / srcAr, y, w: cw / srcAr, h: ch };
}

/**
 * photoFrame(url, { ar, box, key, frameAr, alt, label, zoom, fy, list, index }) → 요소
 *  ar: 원본 가로/세로 (모르면 사진을 읽은 뒤 계산) · frameAr: 칸 비율 (기본 4/3). CSS 에서 비율을 따로 덮어쓰지 않는다 (상자 좌표가 어긋난다)
 *  fy: 상자 가운데를 칸 높이의 어디에 둘지 (기본 0.5, 아래에 글자를 얹으면 0.33 등)
 *  list/index: 크게 보기에서 이전·다음으로 넘길 사진 목록 [{ url, box, key, alt }]
 *  frameAr 가 'fit' 이면 원본 비율을 3/4 ~ 16/9 안으로만 맞춘다 (판정 결과처럼 사진 전체를 보이고 싶을 때)
 *  zoom: 누르면 원본 크게 보기 (기본 true)
 */
export function photoFrame(url, o = {}) {
  const fig = el(o.zoom === false ? 'span' : 'button', 'pf' + (o.key ? ` c-${o.key}` : '') + (o.cls ? ' ' + o.cls : ''));
  if (fig.tagName === 'BUTTON') { fig.type = 'button'; fig.setAttribute('aria-label', (o.alt || '사진') + ' · 크게 보기'); }
  const img = el('img'); img.alt = o.zoom === false ? (o.alt || '') : ''; img.decoding = 'async'; if (o.lazy) img.loading = 'lazy';
  const bx = o.box ? el('span', 'pf-bx' + (o.boxLabel ? ' lab' : '')) : null;
  if (bx && o.boxLabel) bx.appendChild(el('span', '', o.boxLabel));
  fig.appendChild(img); if (bx) fig.appendChild(bx);
  const lay = (srcAr) => {
    const fAr = o.frameAr === 'fit' ? Math.max(3 / 4, Math.min(16 / 9, srcAr)) : (o.frameAr || 4 / 3);
    fig.style.aspectRatio = String(fAr);
    const c = cropRect(srcAr, fAr, o.frameAr === 'fit' && Math.abs(fAr - srcAr) < 1e-3 ? null : o.box, o.fy || 0.5);
    img.style.width = (100 / c.w) + '%'; img.style.height = (100 / c.h) + '%';
    img.style.left = (-100 * c.x / c.w) + '%'; img.style.top = (-100 * c.y / c.h) + '%';
    if (bx) {
      const [x0, y0, x1, y1] = o.box;
      bx.style.left = (100 * (x0 - c.x) / c.w) + '%'; bx.style.top = (100 * (y0 - c.y) / c.h) + '%';
      bx.style.width = (100 * (x1 - x0) / c.w) + '%'; bx.style.height = (100 * (y1 - y0) / c.h) + '%';
      bx.classList.toggle('flip', (y0 - c.y) / c.h < 0.14);
    }
  };
  if (o.ar) lay(o.ar);
  else {
    fig.style.aspectRatio = String(o.frameAr === 'fit' || !o.frameAr ? 4 / 3 : o.frameAr);
    img.addEventListener('load', () => { if (img.naturalWidth && img.naturalHeight) lay(img.naturalWidth / img.naturalHeight); }, { once: true });
  }
  img.src = url;
  if (fig.tagName === 'BUTTON') fig.addEventListener('click', (e) => { e.stopPropagation(); openPhoto(url, { box: o.box, key: o.key, alt: o.alt, opener: fig, list: o.list, index: o.index }); });
  return fig;
}

// ───────────── 원본 크게 보기 (사진 한 장) ─────────────
let lb = null;
/** 열린 동안 바깥을 inert 로 막고, 닫으면 되돌린다. 반환: 되돌리는 함수 */
export function trapOutside(node) {
  const changed = [];
  let cur = node;
  while (cur && cur.parentElement && cur !== document.body) {
    for (const sib of cur.parentElement.children) {
      if (sib === cur || sib.inert || sib.tagName === 'SCRIPT') continue;
      sib.inert = true; changed.push(sib);
    }
    cur = cur.parentElement;
  }
  return () => { for (const n of changed) n.inert = false; };
}
/** 사진 크게 보기. o.list = [{ url, box, key, alt }] 와 o.index 를 주면 이전·다음으로 넘긴다 (←·→ 키도) */
export function openPhoto(url, o = {}) {
  if (!lb) {
    lb = el('div', 'lbox'); lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-modal', 'true'); lb.setAttribute('aria-label', '사진 크게 보기');
    const x = el('button', 'lb-x'); x.type = 'button'; x.setAttribute('aria-label', '닫기');
    x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
    const fr = el('div', 'lb-fr'); const im = el('img'); fr.appendChild(im);
    const nav = el('div', 'lb-nav');
    const pv = el('button', 'lb-pv'); pv.type = 'button'; pv.setAttribute('aria-label', '이전 사진');
    pv.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
    const nx = el('button', 'lb-nx'); nx.type = 'button'; nx.setAttribute('aria-label', '다음 사진');
    nx.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>';
    const ct = el('span', 'lb-ct'); ct.setAttribute('aria-live', 'polite');
    nav.append(pv, ct, nx);
    lb.append(fr, nav, x);
    lb.addEventListener('click', (e) => { if (e.target === lb || e.target === fr) closePhoto(); });
    x.addEventListener('click', closePhoto);
    pv.addEventListener('click', () => stepPhoto(-1));
    nx.addEventListener('click', () => stepPhoto(1));
    lb.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePhoto(); return; }
      if (e.key === 'ArrowLeft') { e.preventDefault(); stepPhoto(-1); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); stepPhoto(1); return; }
      if (e.key === 'Tab') { // 열린 동안 초점은 이 칸 안의 단추끼리만
        const f = [...lb.querySelectorAll('button')].filter((b) => !b.hidden && !b.disabled && b.offsetParent);
        const i = f.indexOf(document.activeElement);
        e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
      }
    });
    document.body.appendChild(lb);
  }
  const list = Array.isArray(o.list) && o.list.length > 1 ? o.list : [{ url, box: o.box, key: o.key, alt: o.alt }];
  lb.list = list; lb.idx = Math.max(0, Math.min(list.length - 1, o.index || 0));
  if (list.length > 1 && list[lb.idx].url !== url) { const j = list.findIndex((x) => x.url === url); if (j >= 0) lb.idx = j; }
  paintPhoto();
  lb.hidden = false; lb.opener = o.opener || document.activeElement;
  if (!lb.release) lb.release = trapOutside(lb);
  document.body.classList.add('lb-open');
  lb.querySelector('.lb-x').focus({ preventScroll: true });
}
function paintPhoto() {
  const it = lb.list[lb.idx], n = lb.list.length;
  const fr = lb.querySelector('.lb-fr'), im = fr.querySelector('img');
  for (const b of fr.querySelectorAll('.pf-bx')) b.remove();
  im.alt = it.alt || '사진'; im.src = it.url;
  if (it.box) {
    const [x0, y0, x1, y1] = it.box;
    const b = el('span', 'pf-bx' + (it.key ? ` c-${it.key}` : ''));
    b.style.cssText = `left:${x0 * 100}%;top:${y0 * 100}%;width:${(x1 - x0) * 100}%;height:${(y1 - y0) * 100}%`;
    fr.appendChild(b);
  }
  const nav = lb.querySelector('.lb-nav');
  nav.hidden = n < 2;
  lb.querySelector('.lb-ct').textContent = `${lb.idx + 1} / ${n}`;
  lb.querySelector('.lb-pv').disabled = lb.idx === 0;
  lb.querySelector('.lb-nx').disabled = lb.idx === n - 1;
}
function stepPhoto(d) {
  if (!lb || lb.hidden || lb.list.length < 2) return;
  const i = Math.max(0, Math.min(lb.list.length - 1, lb.idx + d));
  if (i === lb.idx) return;
  lb.idx = i; paintPhoto();
  const btn = lb.querySelector(d < 0 ? '.lb-pv' : '.lb-nx');
  if (btn.disabled) lb.querySelector(d < 0 ? '.lb-nx' : '.lb-pv').focus({ preventScroll: true });
}
export function closePhoto() {
  if (!lb || lb.hidden) return;
  lb.hidden = true; document.body.classList.remove('lb-open');
  if (lb.release) { lb.release(); lb.release = null; }
  if (lb.opener && lb.opener.isConnected) lb.opener.focus({ preventScroll: true });
}

/**
 * 사진 여러 장 넘겨 보기 (같은 신고의 신고 당시 · 처리 결과 각각). 사진 오른쪽 아래 ‘1 / 2’와 이전·다음 단추.
 * recs: [{ thumb, ar, box, key }] · o: { frameAr, label, emptyText, onChange(i) }. 반환: { el, set(recs) }
 */
export function photoPager(recs, o = {}) {
  const wrap = el('div', 'pg');
  let list = [], i = 0;
  const stage = el('div', 'pg-st');
  const bar = el('div', 'pg-bar');
  const pv = el('button', 'pg-b pv'); pv.type = 'button'; pv.setAttribute('aria-label', `${o.label || '사진'} 이전 사진`);
  pv.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  const nx = el('button', 'pg-b nx'); nx.type = 'button'; nx.setAttribute('aria-label', `${o.label || '사진'} 다음 사진`);
  nx.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>';
  const ct = el('span', 'pg-ct'); ct.setAttribute('aria-live', 'polite');
  bar.append(pv, ct, nx);
  wrap.append(stage, bar);
  const big = () => list.filter((r) => r && r.thumb).map((r) => ({ url: r.thumb, box: r.box, key: r.key, alt: `${o.label || '사진'}, ${GRADES[r.key].name} ${GRADES[r.key].plain}` }));
  function paint() {
    stage.replaceChildren();
    const r = list[i];
    if (r && r.thumb) {
      stage.appendChild(photoFrame(r.thumb, { ar: r.ar, box: r.box, key: r.key, frameAr: o.frameAr || 4 / 5, alt: `${o.label || '사진'}${list.length > 1 ? ` ${i + 1}/${list.length}` : ''}, ${GRADES[r.key].name} ${GRADES[r.key].plain}`, list: big(), index: i }));
    } else { const n = el('div', 'pf-none'); n.appendChild(el('span', '', o.emptyText || '사진 없음')); stage.appendChild(n); }
    bar.hidden = list.length < 2;
    ct.textContent = `${i + 1} / ${list.length}`;
    pv.disabled = i === 0; nx.disabled = i >= list.length - 1;
    wrap.dataset.n = String(list.length);
  }
  const go = (d) => { const j = Math.max(0, Math.min(list.length - 1, i + d)); if (j === i) return; i = j; paint(); if (o.onChange) o.onChange(i, list[i]); };
  pv.addEventListener('click', (e) => { e.stopPropagation(); go(-1); if (pv.disabled) nx.focus({ preventScroll: true }); });
  nx.addEventListener('click', (e) => { e.stopPropagation(); go(1); if (nx.disabled) pv.focus({ preventScroll: true }); });
  function set(recs2) { list = (recs2 || []).filter(Boolean); i = 0; paint(); }
  set(recs);
  return { el: wrap, set, index: () => i, current: () => list[i] || null };
}

/**
 * 작은 안내 창 (자료 기준 ⓘ 등). 휴대폰은 아래에서 올라오는 칸, 데스크톱은 가운데 칸.
 * infoDialog({ title, body: [노드…], opener }) → 닫는 함수
 */
export function infoDialog({ title, body = [], opener, cls = '' }) {
  const back = el('div', 'idlg-back');
  const box = el('div', 'idlg' + (cls ? ' ' + cls : '')); box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
  const h = el('div', 'idlg-h'); const t = el('h2', '', title); t.id = 'idlg-t' + (++dlgUid); box.setAttribute('aria-labelledby', t.id);
  const x = el('button', 'idlg-x'); x.type = 'button'; x.setAttribute('aria-label', '닫기');
  x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  h.append(t, x);
  const b = el('div', 'idlg-b'); b.append(...body);
  box.append(h, b); back.appendChild(box);
  document.body.appendChild(back);
  const release = trapOutside(back);
  const prev = opener || document.activeElement;
  const close = () => { if (!back.isConnected) return; back.remove(); release(); document.removeEventListener('keydown', onKey, true); if (prev && prev.isConnected) prev.focus({ preventScroll: true }); };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Tab') {
      const f = [...box.querySelectorAll('a[href], button:not([disabled]), summary')].filter((n) => n.offsetParent);
      const i = f.indexOf(document.activeElement); e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  };
  document.addEventListener('keydown', onKey, true);
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  x.addEventListener('click', close);
  x.focus({ preventScroll: true });
  return close;
}
let dlgUid = 0;

/** 사진 + 빗물받이 상자 (판정 결과·판정 중). 원본이 너무 길쭉하면 3:4 ~ 16:9 안으로만 자르고, 검은 여백은 두지 않는다 */
export function photoBlock(url, rec, ar) {
  const wrap = el('div', 'res-photo');
  const g = rec ? GRADES[rec.gradeKey] : null;
  const frame = photoFrame(url, {
    ar, frameAr: 'fit', box: rec && rec.bbox, key: rec && rec.gradeKey, boxLabel: rec && rec.bbox ? '빗물받이' : '',
    alt: rec ? `판정한 사진, 등급 ${g.name}` : '판정 중인 사진', zoom: !!rec,
  });
  frame.classList.add('res-frame');
  wrap.appendChild(frame);
  return { wrap, frame, img: frame.querySelector('img') };
}

/** 판정 중 화면: 사진을 바로 보여 주고 그 위에 지금 단계를 적는다 */
export function renderBusy(container, url, label, sub) {
  container.replaceChildren();
  const res = el('div', 'res');
  const { wrap, frame, img } = photoBlock(url, null);
  const b = el('div', 'res-busy');
  b.appendChild(el('div', 'spinner'));
  b.appendChild(el('strong', 'busy-label', label));
  b.appendChild(el('span', 'busy-sub', sub || ''));
  frame.appendChild(b);
  frame.classList.add('busy');
  res.appendChild(wrap);
  container.appendChild(res);
  return { img, label: b.children[1], sub: b.children[2] };
}

/** 판정 결과가 그려질 때마다 부르는 함수 (다른 파일이 결과 칸에 단추·배지를 덧붙일 때: 예 판정 수정).
 *  onResult(fn): fn(body, rec, opts) — body 는 결과 설명 칸(.res-body), rec 는 판정 기록 */
const resultHooks = [];
export function onResult(fn) { if (typeof fn === 'function' && !resultHooks.includes(fn)) resultHooks.push(fn); }

/** 판단 불가 사진의 재촬영 처방: [이유, 이렇게] 목록. 값이 없으면(예시·옛 기록) 이유 글에서 짐작한다. 맞는 처방이 없으면 빈 목록 */
export function retakeTips(rec) {
  const out = [], seen = new Set();
  const add = (k, why, how) => { if (!seen.has(k)) { seen.add(k); out.push([why, how]); } };
  const rs = (rec.reasons || []).join(' ');
  const n = (v) => typeof v === 'number' && isFinite(v);
  const noBox = n(rec.detConf) ? rec.detConf < GATE.det_conf : /찾지 못/.test(rs);
  if (noBox) add('find', '빗물받이를 찾지 못했어요', '빗물받이가 화면 가운데에 오도록 위에서 내려다보며 찍어 주세요');
  if ((n(rec.boxPx) && rec.boxPx < GATE.box_px720_min) || /너무 작음/.test(rs)) add('small', '빗물받이가 너무 작게 찍혔어요', '한 걸음 더 가까이(1m 안) 다가가 화면을 크게 채워 주세요');
  if ((n(rec.bright) && rec.bright < GATE.bright_min) || /어두움/.test(rs)) add('dark', '사진이 어두워요', '플래시를 켜거나 밝은 쪽에서 찍어 주세요');
  if ((n(rec.bright) && rec.bright > GATE.bright_max) || /너무 밝음/.test(rs)) add('bright', '빛이 너무 강해요', '햇빛을 등지거나 반사가 덜한 각도로 찍어 주세요');
  if ((n(rec.sharp) && rec.sharp < GATE.sharp_min) || /흔들리거나 흐림/.test(rs)) add('blur', '흔들리거나 흐려요', '멈춘 채로 화면을 눌러 초점을 맞춘 뒤 찍어 주세요');
  return out;
}

export function renderResult(container, rec, opts = {}) {
  const g = GRADES[rec.gradeKey] || GRADES.unknown;
  container.replaceChildren();
  const res = el('div', 'res');
  res.appendChild(photoBlock(opts.photo || rec.thumb, rec, opts.ar).wrap);
  const body = el('div', 'res-body');

  // 큰 글씨는 등급과 권장 행동만. 모델 점수는 ‘AI 판정 상세’(접힘) 안에 둔다
  const row = el('div', `grade-row c-${rec.gradeKey}`);
  row.appendChild(el('div', 'badge' + (g.name.length > 2 ? ' long' : ''), g.name));
  const gt = el('div', 'grade-text');
  gt.appendChild(el('span', 'eyebrow', 'AI 추정 결과'));
  gt.appendChild(el('strong', '', g.plain));
  gt.appendChild(el('span', 'todo', `${g.range === g.plain ? '' : g.range + ' · '}권장: ${g.action}`));
  row.appendChild(gt);
  body.appendChild(row);
  body.appendChild(el('p', 'res-caveat', '사진 상태에 따라 실제 막힘 정도와 다를 수 있습니다'));

  if (rec.gradeKey === 'unknown') {
    const rs = el('div', 'reasons');
    const fix = retakeTips(rec);
    if (fix.length) {
      // 판정 파이프라인이 이미 잰 화질 값(밝기·선명도·빗물받이 크기·탐지 점수)으로 무엇을 바꿔 찍을지 알려 준다
      rs.appendChild(el('h3', '', '이렇게 다시 찍어 보세요'));
      const ul = el('ul', 'rt-list');
      for (const [why, how] of fix) { const li = el('li'); li.append(el('b', '', why), el('span', '', how)); ul.appendChild(li); }
      rs.appendChild(ul);
    } else {
      rs.appendChild(el('h3', '', '이유'));
      const ul = el('ul');
      const list = rec.reasons && rec.reasons.length ? rec.reasons : ['사진으로 알기 어려움'];
      for (const t of list) ul.appendChild(el('li', '', t));
      rs.appendChild(ul);
    }
    if (!opts.example && document.getElementById('in-pick')) {
      const rb = el('button', 'btn btn-primary btn-small rt-again', '바로 다시 찍기'); rb.type = 'button';
      // 앱(app.js)이 받아서 카메라(터치 기기) 또는 사진 고르기 창을 연다
      rb.addEventListener('click', () => document.dispatchEvent(new CustomEvent('dalbit:retake')));
      rs.appendChild(rb);
    }
    body.appendChild(rs);
  }

  const facts = el('dl', 'facts');
  const fact = (k, v, small) => { const d = el('div'); d.appendChild(el('dt', '', k)); const dd = el('dd', '', v); if (small) dd.appendChild(el('small', '', small)); d.appendChild(dd); facts.appendChild(d); };
  if (rec.ms != null) fact('판정 시간', (rec.ms / 1000).toFixed(1), '초');
  if (opts.place) fact('위치', opts.place);
  if (facts.children.length) body.appendChild(facts);

  // AI 판정 상세 (접힘): 모델 점수는 확률처럼 크게 보이지 않게
  const det = el('details', 'res-ai');
  const sm = el('summary'); sm.appendChild(el('b', '', 'AI 판정 상세')); det.appendChild(sm);
  const dl = el('dl', 'res-ai-kv');
  const kv = (k, v) => { dl.appendChild(el('dt', '', k)); dl.appendChild(el('dd', '', v)); };
  kv('모델의 등급 분류 점수', rec.prob != null ? pctText(rec.prob) : '–');
  kv('빗물받이 탐지 점수', rec.detConf > 0.01 ? pctText(rec.detConf) : '찾지 못함');
  det.appendChild(dl);
  if (rec.probs && !rec.gated) {
    const pr = el('div', 'probs');
    pr.appendChild(el('h3', '', '등급별 분류 점수'));
    for (const k of ORDER) {
      const p = rec.probs[k] || 0;
      const line = el('div', 'prob c-' + k);
      line.appendChild(el('span', '', GRADES[k].name));
      const tr = el('div', 'track'); const fill = el('i'); fill.style.width = Math.max(p * 100, p > 0.004 ? 2 : 0) + '%'; tr.appendChild(fill);
      line.appendChild(tr); line.appendChild(el('span', 'v', pctText(p)));
      pr.appendChild(line);
    }
    det.appendChild(pr);
  }
  det.appendChild(el('p', 'res-ai-note', '점수는 모델이 이 사진을 각 등급으로 분류한 정도이며, 맞을 확률이 아닙니다. 시험 사진에서 팀 판정과 다섯 등급이 일치한 비율은 리포트의 ‘AI 성능’에 있습니다.'));
  body.appendChild(det);

  if (opts.example) {
    // 예시 사진: 저장된 결과를 그대로 보여 준다 (덧붙이는 설명 없음)
  } else if (opts.footer) {
    const foot = el('div', 'res-foot');
    foot.appendChild(el('p', 'res-saved', opts.saved ? '내 기록에 저장했습니다' : '기록을 저장하지 못했습니다'));
    const a = el('a', 'btn btn-secondary btn-small', '내 기록 보기'); a.href = '#mine';
    foot.appendChild(a);
    body.appendChild(foot);
  } else {
    if (rec.loc) body.appendChild(el('p', 'res-loc', `위치: ${locText(rec.loc)}`));
    if (rec.ts) body.appendChild(el('p', 'res-saved', `${fmtTime.format(new Date(rec.ts))}에 판정`));
  }
  res.appendChild(body);
  container.appendChild(res);
  for (const fn of resultHooks) { try { fn(body, rec, opts); } catch (e) { console.warn('onResult', e); } }
}

/** 다섯 등급 비율 도넛 (inline SVG) + 범례. counts: { high, mid, ... } · opts.compact: 작은 크기 · opts.off: 흐리게 보일 등급 Set
 *  반환한 요소의 legend 줄은 class c-등급 이라 바깥에서 잠깐 밝히기(bump)에 쓸 수 있다 */
export function donut(counts, opts = {}) {
  const total = ORDER.reduce((s, k) => s + (counts[k] || 0), 0);
  const wrap = el('div', 'donut' + (opts.compact ? ' compact' : ''));
  const NS = 'http://www.w3.org/2000/svg';
  const sv = document.createElementNS(NS, 'svg');
  sv.setAttribute('viewBox', '0 0 120 120'); sv.setAttribute('class', 'dn-svg');
  sv.setAttribute('role', 'img');
  sv.setAttribute('aria-label', `등급 비율, 모두 ${num(total)}장: ` + ORDER.map((k) => `${GRADES[k].name}(${GRADES[k].plain}) ${num(counts[k] || 0)}장 ${share(counts[k] || 0, total, 1)}`).join(', '));
  const R = 46, C = 2 * Math.PI * R;
  const ring = document.createElementNS(NS, 'circle');
  for (const [a, v] of [['cx', 60], ['cy', 60], ['r', R], ['class', 'dn-well']]) ring.setAttribute(a, v);
  sv.appendChild(ring);
  let off = 0;
  for (const k of ORDER) {
    const v = counts[k] || 0; if (!v || !total) continue;
    const len = (v / total) * C;
    const c = document.createElementNS(NS, 'circle');
    c.setAttribute('cx', 60); c.setAttribute('cy', 60); c.setAttribute('r', R);
    c.setAttribute('class', `dn-seg c-${k}` + (opts.off && opts.off.has(k) ? ' off' : ''));
    // 조각 사이에 1px 틈 (한 조각뿐이면 틈 없이)
    const gap = v === total ? 0 : Math.min(1.2, len / 3);
    c.setAttribute('stroke-dasharray', `${Math.max(0, len - gap).toFixed(2)} ${(C - len + gap).toFixed(2)}`);
    c.setAttribute('stroke-dashoffset', (-off).toFixed(2));
    c.setAttribute('transform', 'rotate(-90 60 60)');
    const t = document.createElementNS(NS, 'title'); t.textContent = `${GRADES[k].name} ${num(v)}장 (${share(v, total, 1)})`; c.appendChild(t);
    sv.appendChild(c);
    off += len;
  }
  const mid = document.createElementNS(NS, 'text');
  mid.setAttribute('x', 60); mid.setAttribute('y', 58); mid.setAttribute('class', 'dn-n'); mid.setAttribute('aria-hidden', 'true');
  mid.textContent = num(total);
  const sub = document.createElementNS(NS, 'text');
  sub.setAttribute('x', 60); sub.setAttribute('y', 76); sub.setAttribute('class', 'dn-u'); sub.setAttribute('aria-hidden', 'true');
  sub.textContent = '장';
  if (opts.center !== false) sv.append(mid, sub);
  const fig = el('div', 'dn-fig'); fig.appendChild(sv);
  wrap.appendChild(fig);
  const ul = el('ul', 'dn-leg'); ul.setAttribute('aria-hidden', 'true');
  for (const k of ORDER) {
    const v = counts[k] || 0;
    const li = el('li', `c-${k}` + (opts.off && opts.off.has(k) ? ' off' : ''));
    li.appendChild(chip(k));
    li.appendChild(el('span', 'dl-t', k === 'capped' || k === 'unknown' ? '' : GRADES[k].plain)); // 덮개·판단 불가는 배지 이름이 곧 뜻
    const b = el('b', 'dl-n', num(v)); b.appendChild(el('em', '', '장')); li.appendChild(b);
    li.appendChild(el('span', 'dl-p', share(v, total, opts.compact ? 0 : 1)));
    ul.appendChild(li);
  }
  wrap.appendChild(ul);
  return wrap;
}

/** 사진 한 장의 위치 이름 (예: "성동구 행당동 359"). 주소가 공개되지 않은 성동구 신고 사진은 "성동구" */
export function placeName(r, short = false) {
  if (!r) return '';
  if (r.located && r.addr) { const t = String(r.addr).replace(/^서울특별시\s*/, ''); return short ? t.replace(/^성동구\s+/, '') : t; }
  if (r.loc) { const n = [r.loc.sgg, r.loc.dong].filter(Boolean).join(' '); if (n) return n; }
  if (r.dong) return r.dong;
  return r.src === 'sd' ? '성동구' : '위치 없음';
}

/** 비 올 때 안전 수칙 카드 (홈: 강수가 ‘점검 주의’ 이상일 때 · 청소 지도: 강수량 지도를 켰을 때).
 *  why: 카드 아래 작은 글 (예: '지난 1시간 18mm · 달빗 점검 기준, 공식 특보 아님') */
export function rainSafety(why, opts = {}) {
  // compact: 지도 범례 안. 접을 수 있게 details 로 (휴대폰은 접힌 채, 데스크톱은 펼친 채 시작)
  const s = el(opts.compact ? 'details' : 'section', 'rain-safe' + (opts.compact ? ' compact' : ''));
  if (opts.compact) s.open = window.matchMedia('(min-width: 1024px)').matches;
  else s.setAttribute('aria-label', '비 올 때 안전 수칙');
  const h = el(opts.compact ? 'summary' : 'h3', 'rs-h');
  h.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5 21.5 20h-19z"/><path d="M12 10v4.5M12 17v.3"/></svg>';
  h.append('비 올 때 안전 수칙');
  s.appendChild(h);
  const ol = el('ol', 'rs-list');
  for (const [b, t] of [
    ['폭우 중에는 직접 치우지 마세요', '빗물받이 덮개나 쌓인 쓰레기를 맨손으로 걷어 내지 말고 안전신문고나 120(서울 다산콜)으로 알려 주세요.'],
    ['평소에 막지 않기', '빗물받이 위에 덮개를 올리거나 담배꽁초·쓰레기를 버리지 마세요.'],
    ['침수가 걱정되면 피하기', '지하 공간·지하차도·하천변 산책로 이동을 피하세요.'],
  ]) { const li = el('li'); li.append(el('b', '', b), el('span', '', t)); ol.appendChild(li); }
  s.appendChild(ol);
  if (why) s.appendChild(el('p', 'rs-why', why));
  return s;
}

// ── 대시보드 머리의 ‘← 달빗 홈’ 단추 (예상 · 관제 대시보드 공용) ──
// 홈(home.js)이 따로 된 창으로 열면 주소에 ?w=1 이 붙는다. 그 창을 처음 연 순간(기록 1개)이면 ‘닫기’로 바꿔 창을 닫는다.
// 닫히지 않으면(브라우저가 막으면) 홈으로 간다.
// 같은 탭에서 홈을 거쳐 왔으면 뒤로 가기로 그 홈 화면(보던 자리 그대로)으로 돌아간다. 지도 단계로 쌓인 기록은 한 번에 건너뛴다.
// 새 탭 · 직접 연 주소는 그대로 홈(./#home)으로 간다.
const HB_CLOSE = '<path d="M6 6l12 12M18 6 6 18"/>';
const isHubPath = (path) => { const here = location.pathname.replace(/[^/]*$/, ''); return path === here || path === here + 'index.html'; };
const HUB_LEN = 'dalbit.hublen.' + location.pathname;
/** 이 탭의 기록에서 바로 앞 홈 화면(index.html#home 또는 해시 없음)까지 몇 칸 뒤로 가면 되는지 (모르면 0 → 링크 그대로 ./#home) */
function stepsToHub() {
  try {
    const nav = window.navigation;
    if (nav && nav.currentEntry && typeof nav.entries === 'function') {
      const cur = nav.currentEntry.index, list = nav.entries();
      for (let i = cur - 1; i >= 0; i--) {
        const en = list[i];
        if (en && en.sameDocument) continue; // 지금 이 문서의 지도 단계 기록만 건너뛴다
        const u = en && en.url ? new URL(en.url) : null;
        // 바로 앞 다른 문서가 홈 첫 화면일 때만 (다른 앱 탭 #map · #report, 지난 번 같은 대시보드 방문은 아님)
        return u && u.origin === location.origin && isHubPath(u.pathname) && (u.hash === '' || u.hash === '#home') ? cur - i : 0;
      }
      return 0;
    }
    // Navigation API 가 없는 브라우저: 처음 들어온 순간 적어 둔 기록 길이와 같을 때(그 뒤 지도 기록이 안 쌓였을 때)만 한 칸 뒤로
    const n = Number(sessionStorage.getItem(HUB_LEN));
    return n && n === history.length ? 1 : 0;
  } catch { /* 무시 */ }
  return 0;
}
/** Navigation API 가 없을 때: 이 쪽에 처음 들어온 순간(새로고침·뒤로 가기로 다시 온 경우 제외)에만 기준 기록 길이를 적는다 */
function markHubLen() {
  try {
    const nt = (performance.getEntriesByType('navigation')[0] || {}).type || 'navigate';
    if (nt !== 'navigate') return;
    const r = document.referrer ? new URL(document.referrer) : null;
    // referrer 에는 해시가 없다. 홈의 대시보드 카드는 #home 화면에만 있으므로 홈 경로에서 왔으면 #home 으로 본다
    if (r && r.origin === location.origin && isHubPath(r.pathname) && history.length > 1) sessionStorage.setItem(HUB_LEN, String(history.length));
    else sessionStorage.removeItem(HUB_LEN);
  } catch { /* 무시 */ }
}
export function hubBack(a) {
  if (!a) return;
  let popup = false;
  // 처음 연 순간에만 판별하고 이 창(sessionStorage)에 기억한다 → 지도 이동 뒤 새로고침해도 ‘닫기’ 유지
  try {
    const K = 'dalbit.popup.' + location.pathname;
    if (new URLSearchParams(location.search).get('w') === '1' && history.length <= 1) sessionStorage.setItem(K, '1');
    popup = sessionStorage.getItem(K) === '1';
  } catch { /* 무시 */ }
  if (!window.navigation) markHubLen();
  // 예비 이동: 뒤로 가기·닫기가 안 먹었을 때만 홈으로. 쪽을 떠나면(BFCache 보관 포함) 타이머를 지워 복원 뒤 다시 실행되지 않게 한다
  let timer = 0;
  addEventListener('pagehide', () => { clearTimeout(timer); timer = 0; });
  const fallback = (ms) => { clearTimeout(timer); timer = setTimeout(() => { timer = 0; if (!window.closed) location.href = a.href; }, ms); };
  const plain = (e) => !(e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey);
  if (!popup) {
    a.addEventListener('click', (e) => {
      if (!plain(e)) return;
      const n = stepsToHub();
      if (!n) return; // 링크 그대로 ./#home
      e.preventDefault();
      history.go(-n);
      fallback(600);
    });
    return;
  }
  const ic = a.querySelector('.hb-ic'), t = a.querySelector('.hb-t');
  if (ic) ic.innerHTML = HB_CLOSE;
  if (t) t.textContent = '닫기';
  a.dataset.popup = '1';
  a.setAttribute('aria-label', '이 창 닫기 (달빗 홈으로)');
  a.title = '이 창 닫기 (달빗 홈으로)';
  a.addEventListener('click', (e) => {
    if (!plain(e)) return;
    e.preventDefault();
    try { window.close(); } catch { /* 무시 */ }
    fallback(250);
  });
}
