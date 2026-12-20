// 화면 공용 부품: 등급 정의, 작은 DOM 도우미, 판정 결과 그리기 (AI 판정 · 내 기록 · 청소 지도가 같이 쓴다)
export const $ = (s, root = document) => root.querySelector(s);
export const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

// 판정 기준 표와 같은 말을 쓴다 (range: 막힌 정도 · action: 권장 행동). 덮개는 설치 목적을 알 수 없어 '현장 확인'
export const GRADES = {
  high: { name: '상', plain: '많이 막힘', range: '절반 이상 막힘', action: '우선 청소 검토', sub: '' },
  mid: { name: '중', plain: '조금 막힘', range: '25% 이상 50% 미만 막힘', action: '정기 청소 검토', sub: '' },
  low: { name: '하', plain: '괜찮음', range: '25% 미만 막힘', action: '상태 유지', sub: '' },
  capped: { name: '덮개', plain: '덮개로 가려짐', range: '덮개로 가려짐', action: '현장 확인', sub: '' },
  unknown: { name: '판단 불가', plain: '확인 어려움', range: '사진으로 확인 어려움', action: '다시 촬영', sub: '' },
};
export const ORDER = ['high', 'mid', 'low', 'capped', 'unknown'];
export const NEED = ['high', 'mid', 'capped']; // 청소 필요 = 상 + 중 + 덮개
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
export function cropRect(srcAr, frameAr, box) {
  // 원본 크기: 가로 srcAr, 세로 1 (단위). 칸 비율로 원본 안에 들어가는 가장 큰 범위부터
  let ch = Math.min(1, srcAr / frameAr), cw = ch * frameAr;
  let cx = srcAr / 2, cy = 0.5;
  if (box) {
    const bx0 = box[0] * srcAr, bx1 = box[2] * srcAr, by0 = box[1], by1 = box[3];
    const bw = Math.max(1e-3, bx1 - bx0), bh = Math.max(1e-3, by1 - by0);
    // 상자 둘레를 약 2.2배 남긴다. 너무 크게 확대하지 않도록 가장 큰 범위의 55%보다 작게는 자르지 않는다
    const need = Math.max(bh * 2.2, (bw * 2.2) / frameAr);
    const h = Math.min(ch, Math.max(need, ch * 0.55));
    ch = h; cw = h * frameAr;
    cx = (bx0 + bx1) / 2; cy = (by0 + by1) / 2;
  }
  let x = Math.max(0, Math.min(srcAr - cw, cx - cw / 2)), y = Math.max(0, Math.min(1 - ch, cy - ch / 2));
  return { x: x / srcAr, y, w: cw / srcAr, h: ch };
}

/**
 * photoFrame(url, { ar, box, key, frameAr, alt, label, zoom }) → 요소
 *  ar: 원본 가로/세로 (모르면 사진을 읽은 뒤 계산) · frameAr: 칸 비율 (기본 4/3)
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
    const c = cropRect(srcAr, fAr, o.frameAr === 'fit' && Math.abs(fAr - srcAr) < 1e-3 ? null : o.box);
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
  if (fig.tagName === 'BUTTON') fig.addEventListener('click', (e) => { e.stopPropagation(); openPhoto(url, { box: o.box, key: o.key, alt: o.alt, opener: fig }); });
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
export function openPhoto(url, o = {}) {
  if (!lb) {
    lb = el('div', 'lbox'); lb.setAttribute('role', 'dialog'); lb.setAttribute('aria-modal', 'true'); lb.setAttribute('aria-label', '사진 크게 보기');
    const x = el('button', 'lb-x'); x.type = 'button'; x.setAttribute('aria-label', '닫기');
    x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
    const fr = el('div', 'lb-fr'); const im = el('img'); fr.appendChild(im);
    lb.append(fr, x);
    lb.addEventListener('click', (e) => { if (e.target === lb || e.target === fr) closePhoto(); });
    x.addEventListener('click', closePhoto);
    lb.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePhoto(); } if (e.key === 'Tab') { e.preventDefault(); x.focus(); } });
    document.body.appendChild(lb);
  }
  const fr = lb.querySelector('.lb-fr'), im = fr.querySelector('img');
  for (const b of fr.querySelectorAll('.pf-bx')) b.remove();
  im.alt = o.alt || '사진'; im.src = url;
  if (o.box) {
    const [x0, y0, x1, y1] = o.box;
    const b = el('span', 'pf-bx' + (o.key ? ` c-${o.key}` : ''));
    b.style.cssText = `left:${x0 * 100}%;top:${y0 * 100}%;width:${(x1 - x0) * 100}%;height:${(y1 - y0) * 100}%`;
    fr.appendChild(b);
  }
  lb.hidden = false; lb.opener = o.opener || document.activeElement;
  if (!lb.release) lb.release = trapOutside(lb);
  document.body.classList.add('lb-open');
  lb.querySelector('.lb-x').focus({ preventScroll: true });
}
export function closePhoto() {
  if (!lb || lb.hidden) return;
  lb.hidden = true; document.body.classList.remove('lb-open');
  if (lb.release) { lb.release(); lb.release = null; }
  if (lb.opener && lb.opener.isConnected) lb.opener.focus({ preventScroll: true });
}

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

export function renderResult(container, rec, opts = {}) {
  const g = GRADES[rec.gradeKey] || GRADES.unknown;
  container.replaceChildren();
  const res = el('div', 'res');
  res.appendChild(photoBlock(opts.photo || rec.thumb, rec, opts.ar).wrap);
  const body = el('div', 'res-body');

  const row = el('div', `grade-row c-${rec.gradeKey}`);
  row.appendChild(el('div', 'badge' + (g.name.length > 2 ? ' long' : ''), g.name));
  const gt = el('div', 'grade-text');
  gt.appendChild(el('span', 'eyebrow', '판정 등급'));
  gt.appendChild(el('strong', '', g.plain));
  gt.appendChild(el('span', 'todo', `${g.range === g.plain ? '' : g.range + ' · '}${g.action}`));
  row.appendChild(gt);
  body.appendChild(row);

  if (rec.gradeKey === 'unknown') {
    const rs = el('div', 'reasons');
    rs.appendChild(el('h3', '', '이유'));
    const ul = el('ul');
    const list = rec.reasons && rec.reasons.length ? rec.reasons : ['사진으로 알기 어려움'];
    for (const t of list) ul.appendChild(el('li', '', t));
    rs.appendChild(ul); body.appendChild(rs);
  }

  const facts = el('dl', 'facts');
  const fact = (k, v, small) => { const d = el('div'); d.appendChild(el('dt', '', k)); const dd = el('dd', '', v); if (small) dd.appendChild(el('small', '', small)); d.appendChild(dd); facts.appendChild(d); };
  fact('AI 확신', rec.prob != null ? pctText(rec.prob) : '–');
  fact('빗물받이 찾음', rec.detConf > 0.01 ? pctText(rec.detConf) : '못 찾음');
  if (rec.ms != null) fact('판정 시간', (rec.ms / 1000).toFixed(1), '초');
  if (opts.place) fact('위치', opts.place);
  body.appendChild(facts);

  if (rec.probs && !rec.gated) {
    const pr = el('div', 'probs');
    pr.appendChild(el('h3', '', '등급별 확률'));
    for (const k of ORDER) {
      const p = rec.probs[k] || 0;
      const line = el('div', 'prob c-' + k);
      line.appendChild(el('span', '', GRADES[k].name));
      const tr = el('div', 'track'); const fill = el('i'); fill.style.width = Math.max(p * 100, p > 0.004 ? 2 : 0) + '%'; tr.appendChild(fill);
      line.appendChild(tr); line.appendChild(el('span', 'v', pctText(p)));
      pr.appendChild(line);
    }
    body.appendChild(pr);
  }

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
    body.appendChild(el('p', 'res-saved', `${fmtTime.format(new Date(rec.ts))}에 판정`));
  }
  res.appendChild(body);
  container.appendChild(res);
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
