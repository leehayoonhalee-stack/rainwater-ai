// 리포트 (#report): [현황 | AI 성능]
//  현황 = 성동구 사진 1,069장 전체의 등급 비율 · 신고 당시와 처리 결과(같은 신고 전후 비교) · 월별 · 판단 불가 이유
//  AI 성능 = 팀이 눈으로 매긴 시험 사진 107장과 비교한 숫자 (data/seongdong.json 의 hg 에서 센다)
//  데스크톱은 독립된 두 열(왼쪽: 분포 · 월별 · 자료 범위 / 오른쪽: 전후 · 판단 불가 · 비교 기준)이라 한쪽 카드가 길어도 빈칸이 생기지 않는다.
//  그래프는 칸마다 알맞은 모양: 분포 = 누르는 원그래프 · 월별 = 점 찍힌 선 · 전후 비교 = 칸 그림(1칸 = 1건) · 동별 = 가로 막대 순위 · AI = 막대 눈금.
import { $, el, GRADES, ORDER, NEED, num, share, photoFrame, chip } from './ui.js';
import * as D from './data.js';
import { downloadXlsx } from './xlsx.js';
import './report-select.js';
const { loadSd } = D;

const ymText = (ym) => `${ym.slice(0, 4)}.${ym.slice(4)}`;
const pct1 = (a, b) => (b ? (100 * a / b).toFixed(1) : '0');
const ym2 = (ym) => `${ym.slice(0, 4)}.${ym.slice(4).padStart(2, '0')}`;

// ───────────── 그래프 공용 ─────────────
const NS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}, text) => {
  const e = document.createElementNS(NS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text !== undefined) e.textContent = text;
  return e;
};
/** 그래프 바깥을 누르면 고른 것을 푼다 (그래프마다 하나씩, 화면은 한 번만 그리므로 쌓이지 않는다) */
const onOutside = (box, fn) => document.addEventListener('pointerdown', (e) => { if (!box.contains(e.target)) fn(); });
/** 마우스(펜)일 때만 올려 보기. 손가락은 지금처럼 누르기로 고른다 */
const isMouse = (e) => e.pointerType === 'mouse' || e.pointerType === 'pen';
/** 그래프 위 작은 말풍선: host 안에 띄우고, 가리킨 것(rect) 위에 놓되 위가 모자라면 아래로. x = 가운데로 맞출 화면 x */
function tipper(host) {
  host.classList.add('rc-host');
  const t = el('div', 'rc-tip'); t.hidden = true; t.setAttribute('aria-hidden', 'true');
  host.appendChild(t);
  return {
    show(head, sub, rect, x) {
      t.replaceChildren(el('b', '', head)); if (sub) t.appendChild(el('span', '', sub));
      t.hidden = false;
      const hr = host.getBoundingClientRect(), tw = t.offsetWidth, th = t.offsetHeight;
      const cx = x == null ? rect.left + rect.width / 2 : x;
      t.style.left = `${Math.max(0, Math.min(hr.width - tw, cx - hr.left - tw / 2))}px`;
      const up = rect.top - hr.top - th - 6;
      t.style.top = `${up >= -hr.top + 4 ? up : rect.bottom - hr.top + 6}px`;
    },
    hide() { t.hidden = true; },
  };
}
/** 목록(막대 줄)에 올려 보기: 올린 줄은 진하게(.hv), 나머지는 옅게(.has-hv), 말풍선. text(item) → [head, sub] */
function hoverRows(list, items, text, host = list) {
  const tip = tipper(host);
  let cur = null;
  const off = () => { if (cur) cur.classList.remove('hv'); cur = null; list.classList.remove('has-hv'); tip.hide(); };
  items.forEach((it) => {
    it.addEventListener('pointerenter', (e) => {
      if (!isMouse(e)) return;
      if (cur && cur !== it) cur.classList.remove('hv');
      cur = it; it.classList.add('hv'); list.classList.add('has-hv');
    });
    it.addEventListener('pointermove', (e) => {
      if (!isMouse(e) || cur !== it) return;
      const [h, s] = text(it); tip.show(h, s, it.getBoundingClientRect(), e.clientX);
    });
  });
  list.addEventListener('pointerleave', (e) => { if (isMouse(e)) off(); });
  return off;
}

/** 사진 판정 분포: 누르는 원그래프. 조각이나 아래 범례를 누르면 그 조각이 조금 튀어나오고 가운데에 "상 · 많이 막힘 / 15.2% / 163장".
 *  다시 누르거나 바깥을 누르면 전체 수로 돌아간다. 숫자는 report 가 이미 센 counts 그대로 */
export function gradeDonut(counts, total) {
  const wrap = el('div', 'rdn');
  wrap.setAttribute('role', 'group'); wrap.setAttribute('aria-label', `사진 판정 분포 원그래프, 모두 ${num(total)}장`);
  const fig = el('div', 'rdn-fig');
  const svg = sv('svg', { viewBox: '0 0 200 200', class: 'rdn-svg' });
  const CX = 100, CY = 100, RO = 86, RI = 56, POP = 7;
  const pt = (r, a) => [CX + r * Math.sin(a), CY - r * Math.cos(a)];
  const arc = (a0, a1) => {
    const L = a1 - a0 > Math.PI ? 1 : 0;
    const [x0, y0] = pt(RO, a0), [x1, y1] = pt(RO, a1), [x2, y2] = pt(RI, a1), [x3, y3] = pt(RI, a0);
    const f = (v) => v.toFixed(2);
    return `M${f(x0)} ${f(y0)}A${RO} ${RO} 0 ${L} 1 ${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}A${RI} ${RI} 0 ${L} 0 ${f(x3)} ${f(y3)}Z`;
  };
  const label = (k) => (k === 'capped' || k === 'unknown' ? GRADES[k].name : `${GRADES[k].name} · ${GRADES[k].plain}`);
  const say = (k) => `${label(k)} ${num(counts[k] || 0)}장 ${share(counts[k] || 0, total, 1)}`;
  const slices = new Map();
  let a = 0;
  for (const k of ORDER) {
    const v = counts[k] || 0; if (!v || !total) continue;
    const span = Math.min((v / total) * 2 * Math.PI, 2 * Math.PI - 1e-4);
    const mid = a + span / 2;
    const p = sv('path', { d: arc(a, a + span), class: `rdn-s c-${k}`, tabindex: '0', role: 'button', 'aria-pressed': 'false', 'aria-label': say(k) });
    p.dataset.k = k;
    p.style.setProperty('--dx', `${(POP * Math.sin(mid)).toFixed(2)}px`);
    p.style.setProperty('--dy', `${(-POP * Math.cos(mid)).toFixed(2)}px`);
    svg.appendChild(p); slices.set(k, p);
    a += span;
  }
  const c1 = sv('text', { x: CX, y: 84, class: 'rdn-c1', 'aria-hidden': 'true' });
  const c2 = sv('text', { x: CX, y: 113, class: 'rdn-c2', 'aria-hidden': 'true' });
  const c3 = sv('text', { x: CX, y: 133, class: 'rdn-c3', 'aria-hidden': 'true' });
  svg.append(c1, c2, c3);
  fig.appendChild(svg); wrap.appendChild(fig);
  const ul = el('ul', 'rdn-leg');
  const btns = new Map();
  for (const k of ORDER) {
    const v = counts[k] || 0;
    const li = el('li');
    const b = el('button', `rdn-b c-${k}`); b.type = 'button'; b.dataset.k = k; b.setAttribute('aria-pressed', 'false'); b.disabled = !v;
    b.appendChild(chip(k));
    b.appendChild(el('span', 'rdn-t', k === 'capped' || k === 'unknown' ? '' : GRADES[k].plain));
    const n = el('b', 'rdn-n', num(v)); n.appendChild(el('em', '', '장')); b.appendChild(n);
    b.appendChild(el('span', 'rdn-p', share(v, total, 1)));
    li.appendChild(b); ul.appendChild(li); btns.set(k, b);
  }
  wrap.appendChild(ul);
  const live = el('p', 'visually-hidden'); live.setAttribute('aria-live', 'polite'); wrap.appendChild(live);
  let sel = null, hov = null;
  // 보이는 조각 = 마우스를 올린 조각, 없으면 누른 조각. 마우스를 올리면 원그래프가 살짝 커진다(.hov)
  const paint = () => {
    const k = hov || sel;
    wrap.classList.toggle('has-sel', !!k);
    wrap.classList.toggle('hov', !!hov);
    for (const [kk, p] of slices) p.classList.toggle('on', kk === k);
    for (const [kk, b] of btns) b.classList.toggle('hv', kk === hov);
    if (k) {
      c1.textContent = label(k); c2.textContent = share(counts[k], total, 1); c3.textContent = `${num(counts[k])}장`;
    } else {
      c1.textContent = '전체'; c2.textContent = num(total); c3.textContent = '장';
    }
  };
  const set = (k, announce = true) => {
    sel = k && counts[k] ? k : null;
    for (const [kk, p] of slices) p.setAttribute('aria-pressed', String(kk === sel));
    for (const [kk, b] of btns) b.setAttribute('aria-pressed', String(kk === sel));
    if (sel) c1.before(slices.get(sel)); // 누른 조각을 맨 위로 (가운데 글자보다는 아래). 올려 보기 중에는 순서를 바꾸지 않는다
    paint();
    if (announce) live.textContent = sel ? say(sel) : `전체 ${num(total)}장`;
  };
  const hover = (k) => { k = k && counts[k] ? k : null; if (k !== hov) { hov = k; paint(); } };
  const toggle = (k) => set(sel === k ? null : k);
  for (const [k, p] of slices) {
    p.addEventListener('click', () => toggle(k));
    p.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(k); } });
    p.addEventListener('pointerenter', (e) => { if (isMouse(e)) hover(k); });
    p.addEventListener('pointerleave', (e) => { if (isMouse(e) && hov === k) hover(null); });
  }
  svg.addEventListener('pointerleave', (e) => { if (isMouse(e)) hover(null); });
  for (const [k, b] of btns) {
    b.addEventListener('click', () => toggle(k));
    b.addEventListener('pointerenter', (e) => { if (isMouse(e)) hover(k); });
    b.addEventListener('pointerleave', (e) => { if (isMouse(e)) hover(null); });
  }
  wrap.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sel) set(null); });
  onOutside(wrap, () => { if (sel) set(null); });
  set(null, false);
  return wrap;
}

/** 월별 사진: 점 찍힌 선 그래프. 점에 마우스를 올리거나 누르면 "2025.11 · 312장"과 등급별 수. 좌우 화살표로도 고른다.
 *  칸 폭이 바뀌면 다시 그린다 (글자가 늘어나지 않게 viewBox = 실제 px) */
export function monthLine(ms) {
  const wrap = el('div', 'rln');
  const fig = el('div', 'rln-fig'); fig.tabIndex = 0;
  fig.setAttribute('role', 'group');
  fig.setAttribute('aria-label', `월별 판정 사진 수 선 그래프, ${ms.length}개월. 좌우 화살표로 달을 고릅니다.`);
  const tip = el('div', 'rln-tip'); tip.hidden = true; tip.setAttribute('aria-hidden', 'true');
  wrap.appendChild(fig);
  const live = el('p', 'visually-hidden'); live.setAttribute('aria-live', 'polite'); wrap.appendChild(live);
  const n = ms.length, max = Math.max(...ms.map((m) => m.n), 1);
  const stepC = [5, 10, 20, 25, 40, 50, 100, 200, 250, 500, 1000];
  const step = stepC.find((s) => Math.ceil(max / s) <= 4) || Math.ceil(max / 4);
  const top = Math.ceil(max / step) * step;
  const iMax = ms.reduce((b, m, i) => (m.n > ms[b].n ? i : b), 0);
  const H = 210, PL = 34, PR = 16, PT = 26, PB = 40;
  let W = 0, sel = -1, pinI = -1, pinned = false, X = () => 0, Y = () => 0, dots = [], cross = null;
  const text = (i) => {
    const m = ms[i];
    return { head: `${ym2(m.ym)} · ${num(m.n)}장`, sub: ORDER.filter((k) => m.c[k]).map((k) => `${GRADES[k].name} ${num(m.c[k])}`).join(' · ') };
  };
  const show = (i) => {
    sel = i;
    dots.forEach((d, j) => d.classList.toggle('on', j === i));
    if (i < 0) { tip.hidden = true; if (cross) cross.setAttribute('opacity', '0'); return; }
    const t = text(i);
    tip.replaceChildren(el('b', '', t.head), el('span', '', t.sub));
    tip.hidden = false;
    const tw = tip.offsetWidth, x = X(i);
    tip.style.left = `${Math.max(0, Math.min(W - tw, x - tw / 2))}px`;
    tip.style.top = `${Math.max(0, Y(ms[i].n) - tip.offsetHeight - 12)}px`;
    cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('opacity', '1');
  };
  const pin = (i) => { pinned = i >= 0; pinI = i; show(i); live.textContent = i >= 0 ? `${text(i).head}. ${text(i).sub}` : ''; };
  const draw = () => {
    const w = Math.round(fig.clientWidth); if (!w || w === W) return;
    W = w;
    const iw = W - PL - PR, ih = H - PT - PB;
    X = (i) => PL + (n > 1 ? (i * iw) / (n - 1) : iw / 2);
    Y = (v) => PT + (1 - v / top) * ih;
    const svg = sv('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, class: 'rln-svg', 'aria-hidden': 'true' });
    for (let v = 0; v <= top; v += step) {
      svg.appendChild(sv('line', { x1: PL, x2: W - PR, y1: Y(v), y2: Y(v), class: v ? 'rln-grid' : 'rln-base' }));
      svg.appendChild(sv('text', { x: PL - 6, y: Y(v) + 4, class: 'rln-ytk' }, num(v)));
    }
    cross = sv('line', { x1: 0, x2: 0, y1: PT - 6, y2: PT + ih, class: 'rln-cross', opacity: '0' });
    svg.appendChild(cross);
    const pts = ms.map((m, i) => `${X(i).toFixed(1)},${Y(m.n).toFixed(1)}`);
    svg.appendChild(sv('path', { d: `M${PL},${PT + ih}L${pts.join('L')}L${X(n - 1).toFixed(1)},${PT + ih}Z`, class: 'rln-area' }));
    svg.appendChild(sv('path', { d: `M${pts.join('L')}`, class: 'rln-line' }));
    const narrow = iw / Math.max(n - 1, 1) < 26;
    dots = ms.map((m, i) => {
      const mon = Number(m.ym.slice(4));
      if (!narrow || i % 2 === 0 || i === n - 1 || mon === 1) svg.appendChild(sv('text', { x: X(i), y: PT + ih + 17, class: 'rln-xtk' }, String(mon)));
      if (i === 0 || mon === 1) svg.appendChild(sv('text', { x: X(i), y: PT + ih + 33, class: 'rln-yr' }, `’${m.ym.slice(2, 4)}`));
      const d = sv('circle', { cx: X(i), cy: Y(m.n), r: 4, class: 'rln-dot' });
      svg.appendChild(d);
      return d;
    });
    for (const i of [iMax]) svg.appendChild(sv('text', { x: X(i), y: Y(ms[i].n) - 10, class: 'rln-val' }, num(ms[i].n)));
    // 누르는 곳: 달마다 그래프 높이 전체의 세로 띠
    const colW = n > 1 ? iw / (n - 1) : iw;
    ms.forEach((m, i) => {
      const r = sv('rect', { x: Math.max(0, X(i) - colW / 2), y: 0, width: colW, height: H, class: 'rln-hit' });
      r.dataset.i = i;
      svg.appendChild(r);
    });
    fig.replaceChildren(svg, tip);
    show(sel);
  };
  // 마우스: 그래프 어디에 올려도 가장 가까운 달로 붙는다(점이 커지고 세로선 · 말풍선). 벗어나면 누른 달(없으면 숨김)로 돌아간다
  const near = (e) => {
    const r = fig.getBoundingClientRect(), x = e.clientX - r.left;
    if (n < 2) return 0;
    return Math.max(0, Math.min(n - 1, Math.round(((x - PL) * (n - 1)) / (W - PL - PR))));
  };
  fig.addEventListener('pointermove', (e) => { if (isMouse(e) && W) { const i = near(e); if (i !== sel) show(i); } });
  fig.addEventListener('pointerleave', (e) => { if (isMouse(e)) show(pinned ? pinI : -1); });
  fig.addEventListener('click', (e) => {
    const i = e.target.dataset && e.target.dataset.i != null ? +e.target.dataset.i : -1;
    if (i < 0) return;
    pin(pinned && pinI === i ? -1 : i);
  });
  fig.addEventListener('keydown', (e) => {
    const k = e.key; let i = sel;
    if (k === 'ArrowRight') i = sel < 0 ? 0 : Math.min(n - 1, sel + 1);
    else if (k === 'ArrowLeft') i = sel < 0 ? n - 1 : Math.max(0, sel - 1);
    else if (k === 'Home') i = 0; else if (k === 'End') i = n - 1;
    else if (k === 'Escape') i = -1; else return;
    e.preventDefault(); pin(i);
  });
  onOutside(fig, () => { if (pinned) pin(-1); });
  new ResizeObserver(() => draw()).observe(fig);
  requestAnimationFrame(draw);
  return wrap;
}

/** 쌓은 막대 (등급 구성) */
export function stackedBar(counts, total, label) {
  const bar = el('div', 'sbar');
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', `${label}: ` + ORDER.map((k) => `${GRADES[k].name} ${num(counts[k] || 0)}장 ${share(counts[k] || 0, total, 1)}`).join(', '));
  for (const k of ORDER) {
    if (!counts[k]) continue;
    const f = counts[k] / total;
    const seg = el('i', 'c-' + k);
    seg.style.flex = `${counts[k]} 1 0`;
    seg.title = `${GRADES[k].name} ${num(counts[k])}장 (${share(counts[k], total, 1)})`;
    if (f >= 0.09) seg.appendChild(el('span', '', f >= 0.22 ? `${GRADES[k].name} ${Math.round(f * 100)}%` : `${Math.round(f * 100)}%`));
    bar.appendChild(seg);
  }
  return bar;
}

/** 같은 신고의 신고 당시 → 처리 결과 (두 쪽 사진이 한 장씩인 신고).
 *  상·중·하끼리만 막힘 단계(상 3 > 중 2 > 하 1)로 비교하고, 덮개·판단 불가가 한쪽이라도 있으면 따로 센다. */
const STEP = { high: 3, mid: 2, low: 1 };
export function pairsDirect(items) {
  const by = new Map();
  for (const it of items) {
    if (!it.rn || (it.k !== '신고당시' && it.k !== '처리결과')) continue;
    let r = by.get(it.rn); if (!r) by.set(it.rn, (r = { at: [], after: [] }));
    (it.k === '신고당시' ? r.at : r.after).push(it);
  }
  const o = { both: 0, n: 0, direct: { n: 0, better: 0, same: 0, worse: 0 }, other: 0, otherCap: 0, otherUnk: 0 };
  for (const r of by.values()) {
    if (!r.at.length || !r.after.length) continue;
    o.both++;
    if (r.at.length !== 1 || r.after.length !== 1) continue;
    o.n++;
    const ka = r.at[0].key, kb = r.after[0].key, a = STEP[ka], b = STEP[kb];
    if (a && b) { o.direct.n++; if (b < a) o.direct.better++; else if (b > a) o.direct.worse++; else o.direct.same++; }
    else { o.other++; if (ka === 'unknown' || kb === 'unknown') o.otherUnk++; else o.otherCap++; }
  }
  return o;
}

/** 신고 당시 · 처리 결과: ① 전체 사진 분포(서로 다른 사진 묶음) ② 같은 신고의 전후 비교 */
function renderCompare(s, items) {
  const body = $('#pc-body'); body.replaceChildren();
  const A = s.kinds['신고당시'], B = s.kinds['처리결과'];
  const needOf = (d) => NEED.reduce((t, k) => t + d.c[k], 0);
  body.appendChild(el('h3', 'sub-h', '전체 사진 분포'));
  const cmp = el('div', 'cmp');
  for (const [name, d] of [['신고 당시', A], ['처리 결과', B]]) {
    const row = el('div', 'cmp-row');
    const lab = el('span', 'cl'); lab.appendChild(el('b', '', name)); lab.appendChild(el('small', '', `${num(d.n)}장 · 점검 필요 판정 ${pct1(needOf(d), d.n)}%`));
    row.append(lab, stackedBar(d.c, d.n, `${name} ${num(d.n)}장`));
    cmp.appendChild(row);
  }
  body.appendChild(cmp);
  // 마우스: 막대 조각에 올리면 그 조각만 진하게 + "신고 당시 · 상 · 163장 · 15.2%"
  const ctip = tipper(cmp);
  const sets = [['신고 당시', A], ['처리 결과', B]];
  cmp.querySelectorAll('.sbar').forEach((bar, bi) => {
    const [name, d] = sets[bi], ks = ORDER.filter((k) => d.c[k]);
    [...bar.children].forEach((seg, j) => { seg.dataset.k = ks[j]; seg.removeAttribute('title'); });
    bar.addEventListener('pointermove', (e) => {
      if (!isMouse(e)) return;
      const seg = e.target.closest('i'); if (!seg || !seg.dataset.k) return;
      for (const x of bar.children) x.classList.toggle('hv', x === seg);
      bar.classList.add('has-hv');
      const k = seg.dataset.k;
      ctip.show(`${name} · ${GRADES[k].name}`, `${num(d.c[k])}장 · ${share(d.c[k], d.n, 1)}`, seg.getBoundingClientRect(), e.clientX);
    });
    bar.addEventListener('pointerleave', (e) => { if (!isMouse(e)) return; bar.classList.remove('has-hv'); for (const x of bar.children) x.classList.remove('hv'); ctip.hide(); });
  });
  const lg = el('ul', 'mlg');
  for (const k of ORDER) { const li = el('li', 'c-' + k); li.appendChild(el('i')); li.append(GRADES[k].name); lg.appendChild(li); }
  body.appendChild(lg);
  const P = pairsDirect(items), Q = P.direct;
  if (Q.n) {
    const sec = el('div', 'pair');
    const h = el('h3', 'sub-h'); h.append('같은 신고 전후 비교 '); h.appendChild(el('span', '', `AI 판정 기준 · 상·중·하끼리 ${num(Q.n)}건`)); sec.appendChild(h);
    const parts = [['better', '막힘 감소', 'pr-better'], ['same', '동일', 'pr-same'], ['worse', '막힘 증가', 'pr-worse']];
    // 칸 그림: 1칸 = 신고 1건. 범례를 누르면 그 칸만 진하게
    const box = el('div', 'rwf-box');
    const wf = el('div', 'rwf'); wf.setAttribute('role', 'img');
    wf.setAttribute('aria-label', `상·중·하끼리 비교한 신고 ${Q.n}건, 1칸이 1건: ` + parts.map(([k, n]) => `${n} ${Q[k]}건`).join(', '));
    for (const [k, , cls] of parts) for (let j = 0; j < Q[k]; j++) { const i = el('i', cls); i.dataset.k = k; wf.appendChild(i); }
    box.appendChild(wf);
    box.appendChild(el('p', 'rwf-u', '1칸 = 1건'));
    const ul = el('ul', 'pair-l rwf-l');
    const bs = [];
    let wsel = null, whov = null;
    const wpaint = () => { wf.dataset.sel = whov || wsel || ''; for (const b of bs) b.classList.toggle('hv', b.dataset.k === whov); };
    const wset = (k) => {
      wsel = k;
      for (const b of bs) b.setAttribute('aria-pressed', String(b.dataset.k === k));
      wpaint();
    };
    // 마우스: 칸이나 범례에 올리면 그 종류만 진하게 + "막힘 감소 · 42건 · 35.0%"
    const wtip = tipper(box);
    const nameOf = Object.fromEntries(parts.map(([k, n]) => [k, n]));
    const whover = (k, rect, x) => {
      whov = k || null; wpaint();
      if (k && rect) wtip.show(nameOf[k], `${num(Q[k])}건 · ${pct1(Q[k], Q.n)}%`, rect, x); else wtip.hide();
    };
    wf.addEventListener('pointermove', (e) => {
      if (!isMouse(e)) return;
      const k = e.target.dataset && e.target.dataset.k;
      if (k) whover(k, e.target.getBoundingClientRect()); else if (whov) whover(null);
    });
    wf.addEventListener('pointerleave', (e) => { if (isMouse(e)) whover(null); });
    for (const [k, n, cls] of parts) {
      const li = el('li');
      const btn = el('button', 'rwf-b'); btn.type = 'button'; btn.dataset.k = k; btn.setAttribute('aria-pressed', 'false'); btn.disabled = !Q[k];
      btn.appendChild(el('i', cls)); btn.appendChild(el('span', '', n));
      const b = el('b', '', num(Q[k])); b.appendChild(el('em', '', '건')); btn.appendChild(b);
      btn.appendChild(el('span', 'pp', `${pct1(Q[k], Q.n)}%`));
      btn.addEventListener('click', () => wset(wsel === k ? null : k));
      btn.addEventListener('pointerenter', (e) => { if (isMouse(e)) whover(k); });
      btn.addEventListener('pointerleave', (e) => { if (isMouse(e)) whover(null); });
      bs.push(btn); li.appendChild(btn); ul.appendChild(li);
    }
    box.appendChild(ul);
    onOutside(box, () => { if (wsel) wset(null); });
    sec.appendChild(box);
    if (P.other) {
      const ot = el('div', 'pair-other');
      const t = el('p', 'po-h'); t.append('덮개·판단 불가가 있는 신고 '); t.appendChild(el('b', '', `${num(P.other)}건`)); t.append(' · 따로 셈');
      ot.appendChild(t);
      ot.appendChild(el('p', 'po-d', `덮개가 있는 신고 ${num(P.otherCap)}건 · 판단 불가가 있는 신고 ${num(P.otherUnk)}건. 막힘 단계로 비교할 수 없어 위 비율에 넣지 않았습니다.`));
      sec.appendChild(ot);
    }
    body.appendChild(sec);
  }
  return P;
}

function renderMonths(s) {
  const body = $('#pm-body'); body.replaceChildren();
  const ms = s.months; if (!ms.length) return;
  $('#pm-sub').textContent = `${ymText(ms[0].ym)}–${ymText(ms[ms.length - 1].ym)}`;
  body.appendChild(monthLine(ms));
  body.appendChild(el('p', 'rln-hint', '점을 누르면 그 달 사진 수'));
  // 화면 낭독기용 표
  const tb = el('table');
  tb.appendChild(el('caption', '', '월별 등급별 사진 수'));
  const hr = el('tr'); for (const t of ['월', ...ORDER.map((k) => GRADES[k].name), '합계']) { const th = el('th', '', t); th.scope = 'col'; hr.appendChild(th); }
  const th0 = el('thead'); th0.appendChild(hr); tb.appendChild(th0);
  const bd = el('tbody');
  for (const m of ms) {
    const tr = el('tr'); const th = el('th', '', `${m.ym.slice(0, 4)}년 ${Number(m.ym.slice(4))}월`); th.scope = 'row'; tr.appendChild(th);
    for (const k of ORDER) tr.appendChild(el('td', '', String(m.c[k])));
    tr.appendChild(el('td', '', String(m.n))); bd.appendChild(tr);
  }
  tb.appendChild(bd);
  const hid = el('div', 'visually-hidden'); hid.appendChild(tb); body.appendChild(hid);
}

function renderUnknown(s) {
  $('#pu-sub').textContent = `${num(s.count.unknown)}장`;
  const body = $('#pu-body'); body.replaceChildren();
  const max = s.reasons.length ? s.reasons[0][1] : 1;
  const list = el('ul', 'hbars');
  for (const [name, c] of s.reasons) {
    const li = el('li'); li.dataset.name = name; li.dataset.c = c;
    li.appendChild(el('span', 'hl', name));
    const bar = el('span', 'hb'); const f = el('i'); f.style.width = (100 * c / max) + '%'; bar.appendChild(f); li.appendChild(bar);
    li.appendChild(el('b', 'hn', `${num(c)}장`));
    list.appendChild(li);
  }
  body.appendChild(list);
  hoverRows(list, [...list.children], (li) => [li.dataset.name, `${num(+li.dataset.c)}장 · 판단 불가의 ${share(+li.dataset.c, s.count.unknown, 1)}`]);
}

// ───────────── AI 성능: 대표 = 점검 필요 사진 발견율(놓친 수 함께) → 점검 필요 판정 일치율 → 전체 등급 일치율 → 시험 조건·한계 ─────────────
function renderAi(s, sd) {
  const h = s.hg;
  const main = $('#ai-main'); main.replaceChildren();
  if (h.n) {
    // 대표 숫자: 발표자료와 같은 방식(사진 전체를 바로 분류)으로 7차 모델을 시험 사진 107장에서 잰 고정값. 사이트 판정 방식 값(h)은 아래 칸에 적는다.
    const D = DECK_NEED; const miss = D.need - D.found, over = h.pred - h.predOk;
    const h2 = el('h2', 'k', '점검 필요 사진 발견율'); h2.id = 'h-ai-main'; main.appendChild(h2); // #ai-main 의 aria-labelledby
    const big = el('p', 'big'); big.append(pct1(D.found, D.need)); big.appendChild(el('em', '', '%')); main.appendChild(big);
    main.appendChild(el('p', 'sub', `팀이 점검 필요(상·중·덮개)로 본 사진 ${num(D.need)}장 중 ${num(D.found)}장 발견 · 사진 전체를 바로 분류한 값`));
    const meter = el('div', 'meter ai-meter'); meter.setAttribute('aria-hidden', 'true');
    const mf = el('i'); mf.style.width = (100 * D.found / D.need) + '%'; meter.appendChild(mf); main.appendChild(meter);
    const mtip = tipper(main);
    meter.addEventListener('pointermove', (e) => { if (isMouse(e)) mtip.show(`발견 ${pct1(D.found, D.need)}%`, `${num(D.need)}장 중 ${num(D.found)}장 · 놓침 ${num(miss)}장`, meter.getBoundingClientRect(), e.clientX); });
    meter.addEventListener('pointerleave', (e) => { if (isMouse(e)) mtip.hide(); });
    const ms = el('p', 'ai-miss'); ms.append('놓친 사진 '); ms.appendChild(el('b', '', `${num(miss)}장`)); ms.append(' · AI가 하·판단 불가로 본 사진'); main.appendChild(ms);
    const subH = $('#h-ai-sub'); if (subH) subH.textContent = '다른 지표 · 사이트 판정 방식';
    const rates = $('#ai-rates'); rates.replaceChildren();
    const rate = (k, a, b, note, extra) => {
      const d = el('div', 'rate');
      const t = el('div', 'rt'); t.appendChild(el('span', 'k', k)); t.appendChild(el('small', '', note)); d.appendChild(t);
      const v = el('div', 'rv'); const bb = el('b', '', pct1(a, b)); bb.appendChild(el('em', '', '%')); v.appendChild(bb);
      v.appendChild(el('span', 'frac', `${num(b)}장 중 ${num(a)}장` + (extra ? ` · ${extra}` : ''))); d.appendChild(v);
      const m = el('div', 'meter rate-m'); m.setAttribute('aria-hidden', 'true');
      const mi = el('i'); mi.style.width = (b ? 100 * a / b : 0) + '%'; m.appendChild(mi); d.appendChild(m);
      d._t = [`${k} ${pct1(a, b)}%`, `${num(b)}장 중 ${num(a)}장` + (extra ? ` · ${extra}` : '')];
      rates.appendChild(d);
    };
    rate('점검 필요 판정 일치율', h.predOk, h.pred, 'AI가 상·중·덮개로 본 사진 중 팀도 그렇게 본 비율', `${num(over)}장 과다 판정`);
    // 등급 일치율: 판단 가능한 사진(팀이 판단 불가로 본 사진 제외) 기준을 앞에, 전체 107장 기준을 함께 적는다.
    const jg = sd.items.filter((it) => it.hg && it.hg !== 'unknown');
    const allTxt = `전체 ${num(h.n)}장 기준 ${pct1(h.same, h.n)}% (${num(h.same)}장)`;
    if (jg.length) rate('등급 일치율 · 판단 가능한 사진 기준', jg.filter((it) => it.hg === it.key).length, jg.length, `팀이 판단 불가로 본 ${num(h.n - jg.length)}장을 뺀 ${num(jg.length)}장에서 5등급이 같은 비율`, allTxt);
    else rate('전체 등급 일치율', h.same, h.n, '상·중·하·덮개·판단 불가 5등급이 팀 판정과 같은 비율');
    hoverRows(rates, [...rates.children], (d) => d._t);
  }
  renderAiSteps(sd, h);
  const kv = (box, rows) => { box.replaceChildren(); for (const [k, v] of rows) { const d = el('div'); d.append(el('dt', '', k), el('dd', '', v)); box.appendChild(d); } };
  kv($('#ai-items'), [['현재 모델', MODEL_NOW], ['첫 학습', '2026-12-17'], ['학습 사진', '959장 (학습 823 · 검증 136)'], ['학습용 정답', 'Gemini가 매긴 등급'], ['시험 사진', `${num(h.n || 107)}장`], ['비교 기준', '팀 육안 판정'], ['사진 종류', '시민 신고 사진'], ['판단 불가', '어둡거나 흐리면 보류']]);
  const tbl = $('#ai-items').closest('section');
  if (tbl && !tbl.querySelector('.ai-limits')) {
    const lim = el('div', 'ai-limits');
    lim.appendChild(el('h3', 'sub-h', '한계'));
    const ul = el('ul', 'rp-notes');
    for (const t of [
      `시험 사진이 ${num(h.n || 107)}장이라 사진 몇 장 차이로 비율이 몇 %p씩 달라질 수 있습니다.`,
      '팀의 눈 판정도 정답이 아니라 비교 기준입니다.',
      '사용자가 이 기기에서 고친 판정은 이 숫자에 넣지 않으며, 모델이 그것으로 다시 학습하지도 않습니다.',
    ]) ul.appendChild(el('li', '', t));
    lim.appendChild(ul);
    const tech = tbl.querySelector('.ai-tech');
    tbl.insertBefore(lim, tech || null);
    const cf = confusing(sd, h);
    if (cf) tbl.insertBefore(cf, tech || null);
  }
  renderTrainHistory();
  renderDetHistory();
  kv($('#ai-tech'), [['탐지 모델', 'YOLO11n (AGPL-3.0) · 입력 640'], ['분류 모델', 'YOLO11s-cls (AGPL-3.0)'], ['분류 입력 크기', '384 × 384'], ['학습 반복', '40회 · 묶음 16장'], ['모델 고르기', '검증 136장 점수 (시험 사진 미사용)'], ['브라우저 실행', 'ONNX Runtime Web'], ['사진 전송', '없음 · 기기 안에서 판정'], ['학습 장비', 'RTX 3060 Ti 1장']]);
}

// ───────────── 두 단계 설명: ① 탐지(빗물받이 위치 찾기) → ② 분류(막힘 등급 매기기). AI 성능 맨 위 한 칸 ─────────────
// 탐지 숫자는 시험 사진에서 '빗물받이를 찾지 못함' 사유가 없는 사진 수(자료에서 센다). 찾은 위치가 맞는지 잰 값은 아니다.
function renderAiSteps(sd, h) {
  const grid = document.querySelector('#rp-ai .ai-grid');
  if (!grid) return;
  grid.querySelector('.ai-steps')?.remove();
  const test = sd.items.filter((it) => it.hg);
  const found = test.filter((it) => !(it.why || []).some((w) => w.includes('찾지 못함'))).length;
  const jg = test.filter((it) => it.hg !== 'unknown');
  const same = jg.filter((it) => it.hg === it.key).length;
  const sec = el('section', 'card ai-steps'); sec.setAttribute('aria-labelledby', 'h-ai-steps');
  const h2 = el('h2', 't-card', 'AI는 두 가지 일을 차례로 합니다'); h2.id = 'h-ai-steps'; sec.appendChild(h2);
  const ol = el('ol', 'ais');
  const step = (no, name, what, lines, big, unit, cap) => {
    const li = el('li', 'ais-i');
    const hd = el('div', 'ais-h'); hd.appendChild(el('span', 'ais-no', no)); hd.appendChild(el('b', '', name)); hd.appendChild(el('span', 'ais-w', what)); li.appendChild(hd);
    const ul = el('ul', 'ais-l'); for (const t of lines) ul.appendChild(el('li', '', t)); li.appendChild(ul);
    const r = el('p', 'ais-r'); const b = el('b', '', big); b.appendChild(el('em', '', unit)); r.appendChild(b); r.appendChild(el('span', '', cap)); li.appendChild(r);
    return li;
  };
  ol.appendChild(step('1', '탐지', '빗물받이가 어디 있는지 찾기', [
    '사진에서 빗물받이 자리를 네모로 표시합니다.',
    '못 찾거나 사진이 어둡고 흐리면 판단 불가로 넘깁니다.',
  ], test.length ? pct1(found, test.length) : '–', '%', `시험 사진 ${num(test.length)}장 중 ${num(found)}장에서 빗물받이를 찾음`));
  ol.appendChild(step('2', '분류', '얼마나 막혔는지 등급 매기기', [
    '상 · 중 · 하 · 덮개 · 판단 불가 중 하나로 나눕니다.',
    '아래 숫자들은 모두 이 분류 단계의 결과입니다.',
  ], jg.length ? pct1(same, jg.length) : '–', '%', `판단 가능한 사진 ${num(jg.length)}장 중 ${num(same)}장이 팀 판정과 같은 등급`));
  sec.appendChild(ol);
  grid.prepend(sec);
}

// ───────────── 학습 단계: 등급 분류 모델을 학습할 때마다 시험 사진 107장에서 잰 값 (학습 기록 파일에서 옮겨 적은 고정값) ─────────────
// [맞은 수, 전체]. null = 그 학습에서는 같은 기준으로 잰 값이 없다.
const TRAIN_HIST = [
  { n: 1, d: '12월 17일', what: '차량 시점 사진 959장으로 첫 학습', all: [66, 107], jg: [65, 91], rec: [42, 54], prec: [42, 52], bin: [85, 107], flag: 'ref', why: '테스트 데이터로 모델을 골라 점수가 부풀려짐' },
  { n: 2, d: '12월 17일', what: '신고 사진 287장으로 따로 학습', all: '78.0%', jg: null, rec: '84.5%', prec: null, bin: null, flag: 'ref', why: '테스트 데이터가 달라 비교 불가' },
  { n: 3, d: '12월 17일', what: '테스트 데이터를 보지 않고 모델을 고르도록 바로잡음', all: [59, 107], jg: [55, 91], rec: [35, 54], prec: [32, 42], bin: [75, 107] },
  { n: 4, d: '12월 18일', what: '상·중·하 3등급으로 줄여 학습해 봄', all: null, jg: [60, 91], rec: [39, 54], prec: [39, 40], bin: [75, 91], flag: 'ref', why: '3등급 · 판단 불가 16장 제외라 비교 불가' },
  { n: 5, d: '12월 21일', what: '학습 설정을 손질하고 여러 번 학습해 검증 점수로 고름', all: [62, 107], jg: [57, 91], rec: [34, 54], prec: [33, 39], bin: [80, 107] },
  { n: 6, d: '12월 21일', what: '학습 데이터 959장의 정답을 GPT·Claude로 다시 매김', all: [64, 107], jg: [56, 91], rec: [34, 54], prec: [35, 39], bin: [84, 107] },
  { n: 7, d: '12월 21일', what: '학습 데이터 959장의 정답을 Gemini로 다시 매김', all: [67, 107], jg: [62, 91], rec: [36, 54], prec: [33, 39], bin: [80, 107], flag: 'now' },
];
export const DECK_NEED = { found: 36, need: 54 }; // 관제 대시보드(ops-insights.js)도 이 값을 가져다 쓴다
export const MODEL_NOW = '7차 모델 · 2026-12-21 학습';
const TRAIN_COLS = [['all', '5등급 일치'], ['jg', '판단 가능 사진'], ['rec', '점검 필요 발견'], ['prec', '판정 일치'], ['bin', '필요 구분']];
function renderTrainHistory() {
  const grid = document.querySelector('#rp-ai .ai-grid');
  if (!grid || grid.querySelector('.ai-hist')) return;
  const sec = el('section', 'card ai-hist'); sec.setAttribute('aria-labelledby', 'h-ai-hist');
  const h2 = el('h2', 't-card', '② 분류 모델 학습 단계 · 1차부터 7차까지'); h2.id = 'h-ai-hist'; sec.appendChild(h2);
  sec.appendChild(el('p', 'ai-hist-lead', '같은 방법으로 잰 3차부터 7차까지, 5등급 일치율이 학습할 때마다 올랐습니다. 테스트 데이터 107장 기준입니다.'));
  const wrap = el('div', 'ai-hist-wrap'); wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-labelledby', 'h-ai-hist');
  const tb = el('table', 'ai-hist-t');
  const cg = el('colgroup'); for (const w of ['8%', '9%', '28%', '19%', '9%', '9%', '9%', '9%']) { const c0 = el('col'); c0.style.width = w; cg.appendChild(c0); } tb.appendChild(cg);
  const hr = el('tr'); for (const t of ['학습', '날짜', '한 일', ...TRAIN_COLS.map((c) => c[1])]) { const th = el('th', '', t); th.scope = 'col'; hr.appendChild(th); }
  const th0 = el('thead'); th0.appendChild(hr); tb.appendChild(th0);
  const bd = el('tbody');
  for (const r of TRAIN_HIST) {
    if (r.n === 5) { const sp = el('tr', 'phase'); const c = el('td', '', ''); c.colSpan = 3 + TRAIN_COLS.length; c.appendChild(el('b', '', '여기부터 재학습 (5차 ~ 7차)')); c.append(' 여러 번 학습해 검증 데이터 점수로만 모델을 고르고, 테스트 데이터는 마지막에 한 번만 채점했습니다. 6차부터는 학습 데이터의 정답도 다시 매겼습니다.'); sp.appendChild(c); bd.appendChild(sp); }
    const tr = el('tr', r.flag === 'now' ? 'now' : (r.flag === 'ref' ? 'ref' : ''));
    const th = el('th', '', `${r.n}차` + (r.flag === 'now' ? ' · 현재' : '')); th.scope = 'row'; tr.appendChild(th);
    tr.appendChild(el('td', 'date', r.d));
    tr.appendChild(el('td', 'what', r.what));
    for (const [k] of TRAIN_COLS) {
      const v = r[k]; const c = el('td', 'num' + (k === 'all' ? ' lead' : ''));
      if (!v) c.appendChild(el('span', 'na', '–'));
      else {
        const p = typeof v === 'string' ? v : pct1(v[0], v[1]) + '%';
        c.appendChild(el('b', '', p + (r.flag === 'ref' ? '*' : ''))); if (typeof v !== 'string') c.title = `${v[0]}/${v[1]}장`;
        if (k === 'all') { const m = el('span', 'hbar'); m.setAttribute('aria-hidden', 'true'); const f = el('i'); f.style.width = parseFloat(p) + '%'; m.appendChild(f); c.appendChild(m); }
      }
      tr.appendChild(c);
    }
    bd.appendChild(tr);
  }
  tb.appendChild(bd); wrap.appendChild(tb); sec.appendChild(wrap);
  const ul = el('ul', 'rp-notes');
  for (const t of [
    '* 표시는 기준이 달라 다른 줄과 바로 비교할 수 없는 값입니다. 1차는 테스트 데이터를 보고 모델을 골라 실제보다 높고, 2차는 다른 테스트 데이터 273장 기준이며, 4차는 3등급 · 판단 불가 16장을 뺀 91장 기준입니다.',
    '3차 → 7차: 5등급 일치 55.1% → 62.6%, 판단 가능한 사진 60.4% → 68.1%, 점검 필요 발견 64.8% → 66.7%, 판정 일치 76.2% → 84.6%, 필요·불필요 구분 70.1% → 74.8%.',
    '점검 필요 판정 일치와 필요·불필요 구분은 6차가 7차보다 조금 높습니다. 등급 일치와 점검 필요 발견은 7차가 가장 높습니다.',
  ]) ul.appendChild(el('li', '', t));
  sec.appendChild(ul);
  const det = el('details', 'ai-tech'); det.appendChild(el('summary', '', '자세한 설명'));
  const ul2 = el('ul', 'rp-notes');
  for (const t of [
    '1차: 5등급 일치 61.7% (66/107), 판단 가능한 사진 71.4%, 점검 필요 발견 77.8%, 판정 일치 80.8%, 구분 79.4%. 40번 반복한 모델 중 테스트 데이터 점수가 가장 높은 것을 골라 실제보다 높게 나온 값입니다. 3차는 같은 학습을 테스트 데이터를 보지 않고 고른 것입니다.',
    '2차: 신고 사진 287장으로 학습했고 테스트 데이터가 다릅니다(273장). 그 273장에서는 5등급 78.0%, 점검 필요 발견 84.5%였습니다.',
    '4차: 상·중·하만 구분하고 판단 불가 16장을 뺀 91장으로 쟀습니다. 3등급 일치 65.9% (60/91), 점검 필요 발견 72.2%, 판정 일치 97.5%, 구분 82.4%. 같은 조건으로 세면 7차는 3등급 일치 68.1%, 점검 필요 발견 61.1%, 판정 일치 97.1%, 구분 75.8%입니다.',
    '맞은 장수 (5등급 일치): 3차 59/107 · 5차 62/107 · 6차 64/107 · 7차 67/107.',
    '점검 필요 발견은 발표자료와 같은 방식(사진 전체를 바로 분류)으로 잰 값입니다: 3차 35/54 · 5차 34/54 · 6차 34/54 · 7차 36/54. 나머지 칸은 사이트 판정 방식(빗물받이 위치를 먼저 찾고 사진 품질을 걸러 냄)의 값이고, 그 방식의 점검 필요 발견은 3차 32/54 · 5차 33/54 · 6차 35/54 · 7차 33/54입니다.',
    '5차 · 6차 · 7차는 같은 테스트 데이터로 차례로 확인했습니다. 새 사진에서는 이보다 낮게 나올 수 있습니다.',
    '테스트 데이터와 같은 신고의 사진은 3차부터 학습 데이터에 넣지 않았습니다. 학습 데이터의 정답은 AI가 매긴 등급입니다.',
  ]) ul2.appendChild(el('li', '', t));
  det.appendChild(ul2); sec.appendChild(det);
  grid.appendChild(sec);
}

// ───────────── 탐지 모델 학습 단계: 빗물받이 위치 찾기 모델을 학습할 때마다 잰 값 (학습 기록·비교 파일에서 옮겨 적은 고정값) ─────────────
// found: 시험 사진 107장 중 찾은 수 · map: 그 107장에서 찾은 자리가 팀이 표시한 자리와 맞는 정도(mAP50) · fp: 검증용 '빗물받이 없는 사진' 37장 중 잘못 찾은 수
const DET_HIST = [
  { n: 1, d: '12월 17일', what: '빗물받이가 있는 사진 959장으로 첫 학습', train: '959장', found: [92, 107], map: 94.3, fp: [0, 37] },
  { n: 2, d: '12월 18일', what: '빗물받이가 없는 사진 281장을 섞어, 없는 곳을 잘못 찾지 않게 함', train: '1,129장', found: [103, 107], map: 95.0, fp: [0, 37] },
  { n: 3, d: '12월 18일', what: '검수를 통과한 없는 사진 124장을 더 넣음', train: '1,253장', found: [102, 107], map: 95.6, fp: [1, 37], flag: 'now' },
];
function renderDetHistory() {
  const grid = document.querySelector('#rp-ai .ai-grid');
  if (!grid || grid.querySelector('.ai-dhist')) return;
  const sec = el('section', 'card ai-hist ai-dhist'); sec.setAttribute('aria-labelledby', 'h-ai-dhist');
  const h2 = el('h2', 't-card', '① 탐지 모델 학습 단계 · 1차부터 3차까지'); h2.id = 'h-ai-dhist'; sec.appendChild(h2);
  sec.appendChild(el('p', 'ai-hist-lead', '빗물받이 자리를 찾는 모델입니다. 빗물받이가 없는 사진을 함께 학습시켜, 시험 사진 107장에서 찾은 사진이 92장에서 102장으로 늘었습니다.'));
  const wrap = el('div', 'ai-hist-wrap'); wrap.tabIndex = 0; wrap.setAttribute('role', 'region'); wrap.setAttribute('aria-labelledby', 'h-ai-dhist');
  const tb = el('table', 'ai-hist-t');
  const cg = el('colgroup'); for (const w of ['8%', '9%', '31%', '10%', '20%', '11%', '11%']) { const c0 = el('col'); c0.style.width = w; cg.appendChild(c0); } tb.appendChild(cg);
  const hr = el('tr'); for (const t of ['학습', '날짜', '한 일', '학습 사진', '시험 사진에서 찾음', '자리 정확도', '잘못 찾음']) { const th = el('th', '', t); th.scope = 'col'; hr.appendChild(th); }
  const th0 = el('thead'); th0.appendChild(hr); tb.appendChild(th0);
  const bd = el('tbody');
  for (const r of DET_HIST) {
    const tr = el('tr', r.flag === 'now' ? 'now' : '');
    const th = el('th', '', `${r.n}차` + (r.flag === 'now' ? ' · 현재' : '')); th.scope = 'row'; tr.appendChild(th);
    tr.appendChild(el('td', 'date', r.d));
    tr.appendChild(el('td', 'what', r.what));
    tr.appendChild(el('td', 'num', r.train));
    const c = el('td', 'num lead'); const p = pct1(r.found[0], r.found[1]) + '%'; c.appendChild(el('b', '', p)); c.title = `${r.found[0]}/${r.found[1]}장`;
    const m = el('span', 'hbar'); m.setAttribute('aria-hidden', 'true'); const f = el('i'); f.style.width = parseFloat(p) + '%'; m.appendChild(f); c.appendChild(m); tr.appendChild(c);
    const c2 = el('td', 'num'); c2.appendChild(el('b', '', r.map.toFixed(1) + '%')); tr.appendChild(c2);
    const c3 = el('td', 'num'); c3.appendChild(el('b', '', `${r.fp[1]}장 중 ${r.fp[0]}장`)); tr.appendChild(c3);
    bd.appendChild(tr);
  }
  tb.appendChild(bd); wrap.appendChild(tb); sec.appendChild(wrap);
  const ul = el('ul', 'rp-notes');
  for (const t of [
    '시험 사진에서 찾음: 팀이 판정한 시험 사진 107장 중 빗물받이를 찾은 사진. 1차 92장 → 2차 103장 → 3차 102장.',
    '자리 정확도: 그 107장에서 AI가 표시한 네모가 팀이 표시한 빗물받이 자리와 절반 이상 겹친 정도(mAP50)입니다.',
    '잘못 찾음: 빗물받이가 없는 검증 사진 37장에서 있다고 한 수입니다. 빗물받이가 안 보이는 강서구 주행 화면 84장에서는 세 모델 모두 0장이었습니다.',
    '찾았다고 보는 기준(확신 42% 이상)은 시험 사진이 아니라 검증 사진에서 정했습니다. 1차는 검증 사진이 따로 없어 시험 사진으로 모델을 골랐습니다.',
    '모델은 YOLO11n, 입력 640, 80회 반복으로 학습했습니다.',
  ]) ul.appendChild(el('li', '', t));
  sec.appendChild(ul);
  const cls = grid.querySelector('.ai-hist:not(.ai-dhist)');
  grid.insertBefore(sec, cls || null);
}

/** AI가 헷갈리기 쉬운 경우: 시험 사진 중 팀 육안 판정과 AI 등급이 실제로 엇갈린 사진(공개 사진이 있는 것)에서 유형별로 한 장씩.
 *  엇갈린 사진이 없으면 카드를 만들지 않는다 (예시를 지어내지 않는다) */
function confusing(sd, h) {
  if (!sd || !sd.items) return null;
  const byF = new Map(sd.recs.map((r) => [r.f, r]));
  const pool = [];
  for (const it of sd.items) {
    if (!it.hg || it.hg === it.key) continue;
    const r = byF.get(it.f); if (!r || !r.thumb) continue;
    const type = it.key === 'unknown' || it.hg === 'unknown' ? 'unk' : (STEP[it.key] && STEP[it.hg] ? (STEP[it.key] < STEP[it.hg] ? 'under' : 'over') : 'cap');
    pool.push({ it, r, type });
  }
  const pick = [];
  for (const t of ['under', 'over', 'unk', 'cap']) { const x = pool.find((p) => p.type === t); if (x) pick.push(x); if (pick.length === 3) break; }
  if (!pick.length) return null;
  const why = {
    under: '막힘 정도의 경계: 일부만 막힌 사진은 사람과 AI의 판단이 한 단계씩 갈리기 쉽습니다. 이 사진은 AI가 한 단계 낮게 봤습니다.',
    over: '막힘 정도의 경계: 같은 사진을 AI가 한 단계 높게 본 경우입니다.',
    unk: '판단 불가의 경계: 사람은 사진만으로 판단하기 어렵다고 봤는데 AI가 등급을 매긴 경우입니다.',
    unk2: '판단 불가의 경계: AI는 빗물받이를 확실히 찾지 못해 보류했는데 사람은 등급을 매긴 경우입니다.',
    cap: '덮개와 막힘의 경계: 덮개처럼 보이는 물건과 쌓인 이물질을 서로 다르게 본 경우입니다.',
  };
  const box = el('div', 'ai-conf');
  box.appendChild(el('h3', 'sub-h', 'AI가 헷갈리기 쉬운 경우'));
  box.appendChild(el('p', 'rp-fine', `팀 판정과 AI 등급이 다른 사진 ${num((h.n || 0) - (h.same || 0))}장 중 예시`));
  const ul = el('ul', 'acf-list');
  for (const { it, r, type } of pick) {
    const li = el('li', 'acf');
    li.appendChild(photoFrame(r.thumb, { ar: r.ar || 0, box: r.box, key: it.key, frameAr: 4 / 3, alt: `AI ${GRADES[it.key].name}, 팀 ${GRADES[it.hg].name}로 판정이 엇갈린 사진` }));
    const t = el('div', 'acf-t');
    const l1 = el('p', 'acf-g'); l1.append('AI ', chip(it.key), ' · 팀 ', chip(it.hg)); t.appendChild(l1);
    t.appendChild(el('p', 'acf-w', why[type === 'unk' && it.key === 'unknown' ? 'unk2' : type]));
    li.appendChild(t); ul.appendChild(li);
  }
  box.appendChild(ul);
  return box;
}

/** 동별 막힘 신고 분포: 공개 주소로 위치를 확인한 신고(신고 당시 사진 기준)만. 막대 = 신고 수, 진한 부분 = 점검 필요(상·중·덮개) 판정이 있는 신고 */
function dongList(sd) {
  const by = new Map();
  for (const r of sd.recs) {
    if (r.src !== 'sd' || !r.located || r.k !== '신고당시' || !r.rn || !r.dong) continue;
    let g = by.get(r.dong); if (!g) by.set(r.dong, (g = { name: r.dong, rns: new Set(), need: new Set() }));
    g.rns.add(r.rn); if (NEED.includes(r.key)) g.need.add(r.rn);
  }
  const list = [...by.values()].map((g) => ({ name: g.name, n: g.rns.size, need: g.need.size }))
    .sort((a, b) => b.need - a.need || b.n - a.n || a.name.localeCompare(b.name, 'ko'));
  return list;
}
function renderDong(sd) {
  const list = dongList(sd);
  const total = list.reduce((t, g) => t + g.n, 0);
  const c = card('h-rp-d', '동별 막힘 신고', `공개 주소 확인분 ${num(total)}건`);
  if (!list.length) { c.appendChild(el('p', 'rp-fine', '위치를 확인한 신고가 없습니다.')); return c; }
  const max = Math.max(...list.map((g) => g.n));
  // 가로 막대 순위: 한 줄에 동 이름 · 막대(진한 = 점검 필요, 옅은 = 그 밖) · 수
  const ul = el('ul', 'drk');
  ul.setAttribute('aria-label', '동별 신고 수와 점검 필요 신고 수');
  for (const g of list) {
    const li = el('li'); li._g = g;
    li.setAttribute('aria-label', `${g.name}: 신고 ${g.n}건 중 점검 필요 ${g.need}건`);
    li.appendChild(el('span', 'drk-l', g.name));
    const bar = el('span', 'drk-b'); bar.setAttribute('aria-hidden', 'true');
    if (g.need) { const nd = el('i', 'drk-n'); nd.style.width = (100 * g.need / max) + '%'; bar.appendChild(nd); }
    if (g.n - g.need) { const ot = el('i', 'drk-o'); ot.style.width = (100 * (g.n - g.need) / max) + '%'; bar.appendChild(ot); }
    li.appendChild(bar);
    const v = el('b', 'drk-v', `${num(g.need)} / ${num(g.n)}건`); v.setAttribute('aria-hidden', 'true'); li.appendChild(v);
    ul.appendChild(li);
  }
  c.appendChild(ul);
  hoverRows(ul, [...ul.children], (li) => { const g = li._g; return [g.name, `신고 ${num(g.n)}건 · 점검 필요 ${num(g.need)}건 (${pct1(g.need, g.n)}%)`]; });
  const lg = el('p', 'db-lg'); lg.innerHTML = '<i class="db-k need"></i>점검 필요(상·중·덮개) 판정이 있는 신고 <i class="db-k all"></i>그 밖의 신고';
  c.appendChild(lg);
  c.appendChild(el('p', 'rp-fine', '주소가 공개된 신고만 셈'));
  return c;
}

// ───────────── 데스크톱 두 열 · 새 카드 두 장 (자료 범위 · 비교 기준 및 해석) ─────────────
function card(id, title, sub) {
  const c = el('section', 'card rp-x'); c.setAttribute('aria-labelledby', id);
  const hd = el('div', 'card-h'); const h = el('h2', '', title); h.id = id; hd.appendChild(h);
  if (sub) hd.appendChild(el('span', '', sub));
  c.appendChild(hd);
  return c;
}
function renderScope(sd) {
  const s = sd.s, ms = s.months;
  const c = card('h-rp-r', '자료 범위', ms.length ? `${ymText(ms[0].ym)}–${ymText(ms[ms.length - 1].ym)}` : '');
  const dl = el('dl', 'kv');
  const row = (k, v) => { const d = el('div'); d.append(el('dt', '', k), el('dd', '', v)); dl.appendChild(d); };
  const A = s.kinds['신고당시'], B = s.kinds['처리결과'];
  row('판정한 사진', `${num(s.n)}장`);
  row('사진 구분', `신고 당시 ${num(A.n)} · 처리 결과 ${num(B.n)}`);
  row('신고', `${num(s.reports)}건`);
  const pipe = sd.pipe || (typeof D.pipeline === 'function' ? (() => { try { return D.pipeline(sd.recs, sd.places); } catch { return null; } })() : null);
  if (pipe && pipe.mappedReports != null) row('지도에 표시', `주소 공개 신고 ${num(pipe.mappedReports)}건 · ${num(pipe.places)}곳`);
  row('출처', '성동구 간편신고 공개 사진');
  c.appendChild(dl);
  c.appendChild(el('p', 'rp-fine', '주소가 공개된 신고만 표시'));
  return c;
}
/** 자료 한계: 첫 화면에서는 한 줄(접힘), 펼치면 비교 기준·해석 */
function renderBasis(P) {
  const c = el('details', 'rp-lim'); c.id = 'rp-lim';
  const sm = el('summary'); sm.appendChild(el('b', '', '자료 한계')); sm.appendChild(el('span', '', '과거 신고 사진 · AI 판정 기준')); c.appendChild(sm);
  const ul = el('ul', 'rp-notes');
  const Q = P.direct;
  for (const t of [
    `전후 비교는 신고 당시·처리 결과 사진이 한 장씩 있는 신고 ${num(P.n)}건 중, 두 사진이 모두 상·중·하로 판정된 ${num(Q.n)}건만 막힘 단계(상 > 중 > 하)로 비교했습니다.`,
    `덮개나 판단 불가가 한쪽이라도 있는 ${num(P.other)}건은 막힘 정도를 알 수 없어 따로 셉니다.`,
    '처리 결과 사진은 구청이 올린 사진입니다. 처리 결과가 모두 청소였다고 볼 수는 없습니다.',
    '모든 등급은 사진을 본 AI 판정이며 현장 확인 결과가 아닙니다. 과거 공개 신고 사진 기준입니다.',
  ]) ul.appendChild(el('li', '', t));
  c.appendChild(ul);
  return c;
}
/** 카드 여섯 장을 두 열로. 휴대폰에서는 열이 풀리고(display: contents) order 로 원래 순서를 지킨다 */
function layoutCols(scope, basis, dong) {
  const grid = $('#rp-now');
  if (grid.querySelector(':scope > .rp-col')) return;
  const kpi = $('#rp-kpi'); if (kpi && !$('#rp-lim')) kpi.after(basis); // 자료 한계는 요약 숫자 바로 아래 한 줄
  const cards = [...grid.querySelectorAll(':scope > section.card')];
  const byId = (id) => cards.find((c) => c.getAttribute('aria-labelledby') === id);
  const g = byId('h-rp-g'), cmp = byId('h-rp-c'), mon = byId('h-rp-m'), unk = byId('h-rp-u');
  if (!g || !cmp || !mon || !unk) { grid.append(scope, dong); return; }
  const L = el('div', 'rp-col'), R = el('div', 'rp-col');
  [[g, 1], [mon, 3], [scope, 5], [dong, 7]].forEach(([c, o]) => { c.style.order = String(o); L.appendChild(c); });
  [[cmp, 2], [unk, 4]].forEach(([c, o]) => { c.style.order = String(o); R.appendChild(c); });
  grid.append(L, R);
  grid.classList.add('cols');
}

// ───────────── 맨 위 요약 숫자 네 칸 (이미 계산한 값만: 사진 수 · 지도에 오른 신고 · 점검 필요 비율 · AI 발견율) ─────────────
function renderKpi(sd) {
  const s = sd.s, h = s.hg || {};
  const pipe = sd.pipe || (() => { try { return D.pipeline(sd.recs, sd.places); } catch { return null; } })();
  const box = el('div', 'rp-kpi'); box.id = 'rp-kpi'; box.setAttribute('role', 'group'); box.setAttribute('aria-label', '요약');
  const tile = (k, v, u, sub, href) => {
    const d = el(href ? 'a' : 'div', 'kp' + (href ? ' kp-go' : '')); if (href) d.href = href;
    const vv = el('b', 'kp-v'); vv.append(v); if (u) vv.appendChild(el('small', '', u));
    d.append(el('span', 'kp-k', k), vv);
    if (sub) d.appendChild(el('span', 'kp-s', sub));
    if (href) d.setAttribute('aria-label', `${k} ${v}${u} (${sub}). AI 성능 자세히 보기`);
    box.appendChild(d);
  };
  tile('분석 사진', num(s.n), '장');
  if (sd.locFailed) tile('위치 확인', '—', '', '위치 자료를 못 불러옴'); // 0건이 아니라 ‘모름’
  else if (pipe && pipe.mappedReports != null) tile('위치 확인', num(pipe.mappedReports), '건', '지도에 표시');
  tile('점검 필요', String(Math.round(100 * s.need / (s.n || 1))), '%', 'AI 판정 상·중·덮개');
  if (h.need) tile('AI 발견', String(Math.round(100 * DECK_NEED.found / DECK_NEED.need)), '%', `${num(DECK_NEED.found)}/${num(DECK_NEED.need)}장 · 시험 사진`, '#report-ai');
  const old = $('#rp-kpi'); if (old) old.replaceWith(box); else $('#view-report .rp-seg').before(box);
}

// ───────────── 엑셀 내려받기: 현황판에 보이는 숫자 그대로 (이 기기에서 파일로 내려받기만 한다) ─────────────
let xl = null; // drawOnce 가 채운다: { sd, P }
const pnum = (a, b) => Number(pct1(a, b)); // 화면과 같은 소수 한 자리 비율
function reportSheets({ sd, P }) {
  const s = sd.s, h = s.hg || {}, Q = P.direct;
  const gname = (k) => GRADES[k].name;
  const plain = (k) => (k === 'capped' || k === 'unknown' ? '' : GRADES[k].plain);
  const dist = ORDER.map((k) => [gname(k), plain(k), s.count[k] || 0, pnum(s.count[k] || 0, s.n)]);
  dist.push(['합계', '', s.n, 100], ['점검 필요(상·중·덮개)', '', s.need, pnum(s.need, s.n)]);
  const months = s.months.map((m) => [ym2(m.ym), ...ORDER.map((k) => m.c[k] || 0), m.n]);
  const cmp = [];
  for (const [name, d] of [['신고 당시', s.kinds['신고당시']], ['처리 결과', s.kinds['처리결과']]]) {
    for (const k of ORDER) cmp.push(['전체 사진 분포', name, gname(k), d.c[k] || 0, '장', pnum(d.c[k] || 0, d.n)]);
    cmp.push(['전체 사진 분포', name, '합계', d.n, '장', 100]);
  }
  for (const [k, n] of [['better', '막힘 감소'], ['same', '동일'], ['worse', '막힘 증가']]) cmp.push(['같은 신고 전후 비교', '상·중·하끼리', n, Q[k], '건', pnum(Q[k], Q.n)]);
  cmp.push(['같은 신고 전후 비교', '상·중·하끼리', '합계', Q.n, '건', 100]);
  cmp.push(['같은 신고 전후 비교', '따로 셈', '덮개·판단 불가가 있는 신고', P.other, '건', ''],
    ['같은 신고 전후 비교', '따로 셈', '덮개가 있는 신고', P.otherCap, '건', ''],
    ['같은 신고 전후 비교', '따로 셈', '판단 불가가 있는 신고', P.otherUnk, '건', '']);
  const dong = dongList(sd).map((g, i) => [i + 1, g.name, g.n, g.need, pnum(g.need, g.n)]);
  const reasons = s.reasons.map(([name, c]) => [name, c, pnum(c, s.count.unknown)]);
  const ai = h.n ? [
    ['점검 필요 사진 발견율 (사진 전체 분류)', pnum(DECK_NEED.found, DECK_NEED.need), DECK_NEED.found, DECK_NEED.need, `놓친 사진 ${DECK_NEED.need - DECK_NEED.found}장`],
    ['점검 필요 사진 발견율 (사이트 판정 방식)', pnum(h.needFound, h.need), h.needFound, h.need, `놓친 사진 ${h.need - h.needFound}장`],
    ['점검 필요 판정 일치율', pnum(h.predOk, h.pred), h.predOk, h.pred, `과다 판정 ${h.pred - h.predOk}장`],
    ['전체 등급 일치율', pnum(h.same, h.n), h.same, h.n, '5등급이 팀 판정과 같은 비율'],
  ] : [];
  return [
    { name: '판정분포', header: ['등급', '설명', '장수', '비율(%)'], rows: dist },
    { name: '월별', header: ['월', ...ORDER.map(gname), '합계'], rows: months },
    { name: '전후비교', header: ['구분', '묶음', '항목', '수', '단위', '비율(%)'], rows: cmp },
    { name: '동별', header: ['순위', '동', '신고 수(건)', '점검 필요 신고(건)', '점검 필요 비율(%)'], rows: dong },
    { name: '판단불가이유', header: ['이유', '장수', '판단 불가 중 비율(%)'], rows: reasons },
    { name: 'AI성능', header: ['지표', '값(%)', '맞은 수(장)', '전체(장)', '참고'], rows: ai },
  ];
}
const ymdNow = () => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; };
const xlBtn = el('button', 'btn btn-quiet btn-small rp-xl');
xlBtn.type = 'button'; xlBtn.disabled = true;
xlBtn.setAttribute('aria-label', '리포트 숫자 엑셀로 내려받기');
xlBtn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14"/></svg>엑셀';
xlBtn.addEventListener('click', () => { if (xl) downloadXlsx(`달빗_리포트_${ymdNow()}.xlsx`, reportSheets(xl)); });
{ const hd = $('#view-report .j-head'); if (hd) hd.appendChild(xlBtn); }

// ───────────── 화면 ─────────────
let drawn = false, drawing = null, seg = 'now';
const segBtns = [...document.querySelectorAll('.rp-seg button')];
for (const b of segBtns) b.addEventListener('click', () => { const h = b.dataset.seg === 'ai' ? '#report-ai' : '#report'; if (location.hash !== h) location.hash = h; else setSeg(b.dataset.seg); });
function setSeg(v) {
  seg = v === 'ai' ? 'ai' : 'now';
  for (const b of segBtns) b.setAttribute('aria-pressed', String(b.dataset.seg === seg));
  $('#rp-now').hidden = seg !== 'now'; $('#rp-ai').hidden = seg !== 'ai';
}
/** 자료를 기다리는 동안 #report ↔ #report-ai 를 오가도 한 번만 그린다 */
function draw() {
  if (drawn) return Promise.resolve();
  if (!drawing) drawing = drawOnce().finally(() => { drawing = null; });
  return drawing;
}
async function drawOnce() {
  const msg = $('#rp-msg');
  let sd;
  try { sd = await loadSd(); } catch (e) {
    msg.hidden = false; msg.textContent = `자료를 불러오지 못했습니다. (${String((e && e.message) || e)})`;
    return;
  }
  drawn = true; msg.hidden = true;
  const s = sd.s;
  $('#rp-g-sub').textContent = `신고 ${num(s.reports)}건`;
  const need = el('div', 'pg-need');
  need.appendChild(el('span', 'k', '점검 필요 판정 (상·중·덮개)'));
  const b = el('b', '', share(s.need, s.n, 1)); need.appendChild(b);
  need.appendChild(el('span', 'sub', `${num(s.n)}장 중 ${num(s.need)}장`));
  // 누르는 원그래프 + 범례 단추 (휴대폰·데스크톱 같은 모양, 좁으면 범례가 아래로)
  $('#rp-donut').replaceChildren(need, gradeDonut(s.count, s.n));
  renderKpi(sd);
  const P = renderCompare(s, sd.items); renderMonths(s); renderUnknown(s); renderAi(s, sd);
  layoutCols(renderScope(sd), renderBasis(P), renderDong(sd));
  xl = { sd, P }; xlBtn.disabled = false;
}
export function showReport(sub) { setSeg(sub); draw(); }
