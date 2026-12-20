// 화면 공용 부품: 등급 정의, 작은 DOM 도우미, 판정 결과 그리기 (판정 화면과 대시보드가 같이 쓴다)
export const $ = (s, root = document) => root.querySelector(s);
export const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export const GRADES = {
  high: { name: '상', range: '가림 50% 이상', action: '우선 청소', sub: '호우 예보 시 즉시 출동' },
  mid: { name: '중', range: '가림 25–49%', action: '정기 청소', sub: '재촬영으로 관찰' },
  low: { name: '하', range: '가림 25% 미만', action: '유지', sub: '' },
  capped: { name: '덮개', range: '사람이 씌운 덮개', action: '덮개 제거·계도', sub: '' },
  unknown: { name: '판단 불가', range: '사진만으로는 판단하기 어렵습니다', action: '재촬영 또는 현장 확인', sub: '' },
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
  const how = loc.src === 'exif' ? '사진 위치 정보' : (loc.prec === 'dong' ? '직접 고름 · 동 중심' : '직접 고름');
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
  gt.appendChild(el('strong', '', rec.gradeKey === 'unknown' ? g.name : `${g.name} · ${g.range}`));
  const todo = el('span', 'todo', `권장 조치: ${g.action}`);
  if (g.sub) todo.appendChild(el('small', '', ` · ${g.sub}`));
  gt.appendChild(todo);
  row.appendChild(gt);
  body.appendChild(row);

  if (rec.gradeKey === 'unknown') {
    const rs = el('div', 'reasons');
    rs.appendChild(el('h3', '', '판단하지 못한 이유'));
    const ul = el('ul');
    const list = rec.reasons && rec.reasons.length ? rec.reasons : ['모델이 이 사진으로는 등급을 정하기 어렵다고 답했습니다'];
    for (const t of list) ul.appendChild(el('li', '', t));
    rs.appendChild(ul); body.appendChild(rs);
  }

  const facts = el('dl', 'facts');
  const fact = (k, v, small) => { const d = el('div'); d.appendChild(el('dt', '', k)); const dd = el('dd', '', v); if (small) dd.appendChild(el('small', '', small)); d.appendChild(dd); facts.appendChild(d); };
  fact('모델이 밝힌 확률', rec.prob != null ? pctText(rec.prob) : '–', rec.prob != null ? '' : '등급 없음');
  fact('위험도', RISK_LABEL[rec.risk.level] || rec.risk.level, `${rec.risk.score}점`);
  fact('빗물받이 위치 확신', rec.detConf > 0.01 ? pctText(rec.detConf) : '찾지 못함');
  if (rec.ms != null) fact('판정 시간', (rec.ms / 1000).toFixed(1), '초');
  else if (opts.example) fact('사진', '성동구 신고', opts.example.kind || ''); // 미리 판정해 둔 예시: 판정 시간 대신 사진 출처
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
    // 미리 판정해 둔 예시: 모델을 받지 않고 저장해 둔 결과를 보여 준다
    body.appendChild(el('p', 'res-saved ex-note', opts.example.note || '미리 판정해 둔 예시입니다. 이 사진을 같은 모델로 판정해 저장해 둔 결과라, 모델을 받지 않고 바로 보여 줍니다.'));
  } else if (opts.footer) {
    const foot = el('div', 'res-foot');
    foot.appendChild(el('p', 'res-saved', opts.saved ? '‘내가 판정한 사진’에 기록했습니다. 사진 원본은 저장하지 않습니다.' : '이 브라우저에서는 기록을 저장하지 못했습니다.'));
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
