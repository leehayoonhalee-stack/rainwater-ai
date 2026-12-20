// 화면 공용 부품: 등급 정의, 작은 DOM 도우미, 판정 결과 그리기 (판정 화면과 대시보드가 같이 쓴다)
export const $ = (s, root = document) => root.querySelector(s);
export const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export const GRADES = {
  high: { name: '상', plain: '많이 막힘', range: '가림 50% 이상', action: '우선 청소', sub: '비 오기 전 바로 청소' },
  mid: { name: '중', plain: '조금 막힘', range: '가림 25–49%', action: '정기 청소', sub: '' },
  low: { name: '하', plain: '괜찮음', range: '가림 25% 미만', action: '유지', sub: '' },
  capped: { name: '덮개', plain: '덮개로 덮음', range: '사람이 씌운 덮개', action: '덮개 제거', sub: '' },
  unknown: { name: '판단 불가', plain: '알기 어려움', range: '사진만으로는 판단하기 어렵습니다', action: '다시 찍기·현장 확인', sub: '' },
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

/** 사진 + 빗물받이 상자 */
export function photoBlock(url, rec) {
  const wrap = el('div', 'res-photo'), frame = el('div', 'res-frame');
  const img = el('img');
  img.alt = rec ? `판정한 사진, 등급 ${GRADES[rec.gradeKey].name}` : '판정 중인 사진';
  img.decoding = 'async';
  img.src = url;
  frame.appendChild(img);
  if (rec && rec.bbox) {
    const [x0, y0, x1, y1] = rec.bbox;
    const box = el('div', `res-box c-${rec.gradeKey}` + (y0 < 0.1 ? ' flip' : ''));
    box.style.cssText = `left:${x0 * 100}%;top:${y0 * 100}%;width:${(x1 - x0) * 100}%;height:${(y1 - y0) * 100}%`;
    box.appendChild(el('span', '', '빗물받이'));
    frame.appendChild(box);
  }
  wrap.appendChild(frame);
  return { wrap, frame, img };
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
  res.appendChild(photoBlock(opts.photo || rec.thumb, rec).wrap);
  const body = el('div', 'res-body');

  const row = el('div', `grade-row c-${rec.gradeKey}`);
  row.appendChild(el('div', 'badge' + (g.name.length > 2 ? ' long' : ''), g.name));
  const gt = el('div', 'grade-text');
  gt.appendChild(el('span', 'eyebrow', '판정 등급'));
  gt.appendChild(el('strong', '', `${g.name} · ${g.plain}`));
  const todo = el('span', 'todo', `할 일: ${g.action}`);
  if (g.sub) todo.appendChild(el('small', '', ` · ${g.sub}`));
  gt.appendChild(todo);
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
  fact('위험도', RISK_LABEL[rec.risk.level] || rec.risk.level, `${rec.risk.score}점`);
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
    // 최근 판정된 이미지: 저장된 결과를 그대로 보여 준다 (덧붙이는 설명 없음)
  } else if (opts.footer) {
    const foot = el('div', 'res-foot');
    foot.appendChild(el('p', 'res-saved', opts.saved ? '내 기록에 저장했습니다' : '기록을 저장하지 못했습니다'));
    const a = el('a', 'btn btn-secondary btn-small', '대시보드에서 보기'); a.href = '#mine';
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
  sv.append(mid, sub);
  const fig = el('div', 'dn-fig'); fig.appendChild(sv);
  wrap.appendChild(fig);
  const ul = el('ul', 'dn-leg'); ul.setAttribute('aria-hidden', 'true');
  for (const k of ORDER) {
    const v = counts[k] || 0;
    const li = el('li', `c-${k}` + (opts.off && opts.off.has(k) ? ' off' : ''));
    li.appendChild(chip(k));
    li.appendChild(el('span', 'dl-t', GRADES[k].plain));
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
