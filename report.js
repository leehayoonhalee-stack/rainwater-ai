// 리포트 (#report): [현황 | AI 성능]
//  현황 = 성동구 사진 1,069장 전체의 등급 비율 · 신고 당시와 처리 결과(같은 신고 전후 비교) · 월별 · 판단 불가 이유
//  AI 성능 = 팀이 눈으로 매긴 시험 사진 107장과 비교한 숫자 (data/seongdong.json 의 hg 에서 센다)
import { $, el, GRADES, ORDER, NEED, num, share, donut } from './ui.js';
import { loadSd } from './data.js';

const ymText = (ym) => `${ym.slice(0, 4)}.${ym.slice(4)}`;
const pct1 = (a, b) => (b ? (100 * a / b).toFixed(1) : '0');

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

/** 신고 당시 · 처리 결과: ① 전체 사진 분포(서로 다른 사진 묶음) ② 같은 신고의 전후 비교 */
function renderCompare(s) {
  const body = $('#pc-body'); body.replaceChildren();
  const A = s.kinds['신고당시'], B = s.kinds['처리결과'];
  const needOf = (d) => NEED.reduce((t, k) => t + d.c[k], 0);
  body.appendChild(el('h3', 'sub-h', '전체 사진 분포'));
  const cmp = el('div', 'cmp');
  for (const [name, d] of [['신고 당시', A], ['처리 결과', B]]) {
    const row = el('div', 'cmp-row');
    const lab = el('span', 'cl'); lab.appendChild(el('b', '', name)); lab.appendChild(el('small', '', `${num(d.n)}장 · 청소 필요 ${pct1(needOf(d), d.n)}%`));
    row.append(lab, stackedBar(d.c, d.n, `${name} ${num(d.n)}장`));
    cmp.appendChild(row);
  }
  body.appendChild(cmp);
  const lg = el('ul', 'mlg');
  for (const k of ORDER) { const li = el('li', 'c-' + k); li.appendChild(el('i')); li.append(GRADES[k].name); lg.appendChild(li); }
  body.appendChild(lg);
  const P = s.pairs;
  if (P && P.n) {
    const sec = el('div', 'pair');
    const h = el('h3', 'sub-h'); h.append('같은 신고 전후 비교 '); h.appendChild(el('span', '', `${num(P.n)}건`)); sec.appendChild(h);
    const parts = [['better', '나아짐', 'pr-better'], ['same', '같음', 'pr-same'], ['worse', '더 막힘', 'pr-worse'], ['unknown', '판단 불가', 'pr-unk']];
    const bar = el('div', 'sbar pbar'); bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', `같은 신고 ${P.n}건: ` + parts.map(([k, n]) => `${n} ${P[k]}건`).join(', '));
    for (const [k, , cls] of parts) { if (!P[k]) continue; const i = el('i', cls); i.style.flex = `${P[k]} 1 0`; bar.appendChild(i); }
    sec.appendChild(bar);
    const ul = el('ul', 'pair-l');
    for (const [k, n, cls] of parts) {
      const li = el('li'); li.appendChild(el('i', cls)); li.appendChild(el('span', '', n));
      const b = el('b', '', num(P[k])); b.appendChild(el('em', '', '건')); li.appendChild(b);
      li.appendChild(el('span', 'pp', `${pct1(P[k], P.n)}%`));
      ul.appendChild(li);
    }
    sec.appendChild(ul);
    sec.appendChild(el('p', 'fineprint', `신고 당시·처리 결과 사진이 한 장씩 있는 신고만 비교했습니다 (두 쪽 사진이 다 있는 신고 ${num(P.both)}건 중). 등급 단계: 상 > 중·덮개 > 하. 처리 결과가 모두 청소였다고 볼 수는 없습니다.`));
    body.appendChild(sec);
  }
}

function renderMonths(s) {
  const body = $('#pm-body'); body.replaceChildren();
  const ms = s.months; if (!ms.length) return;
  $('#pm-sub').textContent = `${ymText(ms[0].ym)}–${ymText(ms[ms.length - 1].ym)}`;
  const max = Math.max(...ms.map((m) => m.n));
  const top = ms.reduce((a, b) => (b.n > a.n ? b : a));
  const chart = el('div', 'mchart');
  chart.style.setProperty('--n', String(ms.length));
  chart.setAttribute('role', 'img');
  chart.setAttribute('aria-label', `월별 판정 사진 수와 등급 구성, ${ms.length}개월. 가장 많은 달은 ${top.ym.slice(0, 4)}년 ${Number(top.ym.slice(4))}월 ${num(top.n)}장입니다.`);
  const stackOrder = ['unknown', 'capped', 'low', 'mid', 'high']; // 위에서 아래로: 상이 맨 아래
  ms.forEach((m, i) => {
    const col = el('div', 'mc');
    col.title = `${m.ym.slice(0, 4)}년 ${Number(m.ym.slice(4))}월 ${num(m.n)}장: ` + ORDER.map((k) => `${GRADES[k].name} ${m.c[k]}`).join(', ');
    col.appendChild(el('span', 'mt', num(m.n)));
    const well = el('div', 'mw'); const bar = el('div', 'mb'); bar.style.height = Math.max(100 * m.n / max, 1.5) + '%';
    for (const k of stackOrder) { if (!m.c[k]) continue; const seg = el('i', 'c-' + k); seg.style.flex = `${m.c[k]} 1 0`; bar.appendChild(seg); }
    well.appendChild(bar); col.appendChild(well);
    const mon = Number(m.ym.slice(4));
    const lab = el('span', 'ml', String(mon));
    if (i === 0 || mon === 1) lab.appendChild(el('small', '', `’${m.ym.slice(2, 4)}`));
    col.appendChild(lab);
    chart.appendChild(col);
  });
  body.appendChild(chart);
  const lg = el('ul', 'mlg');
  for (const k of ORDER) { const li = el('li', 'c-' + k); li.appendChild(el('i')); li.append(GRADES[k].name); lg.appendChild(li); }
  body.appendChild(lg);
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
    const li = el('li');
    li.appendChild(el('span', 'hl', name));
    const bar = el('span', 'hb'); const f = el('i'); f.style.width = (100 * c / max) + '%'; bar.appendChild(f); li.appendChild(bar);
    li.appendChild(el('b', 'hn', `${num(c)}장`));
    list.appendChild(li);
  }
  body.appendChild(list);
}

// ───────────── AI 성능: 대표 수치 하나(5등급 일치) → 청소 필요 사진 찾기 두 비율 → 시험 조건 표 ─────────────
function renderAi(s) {
  const h = s.hg;
  const main = $('#ai-main'); main.replaceChildren();
  if (h.n) {
    const h2 = el('h2', 'k', '팀 판정과 등급이 같은 비율'); h2.id = 'h-ai-main'; main.appendChild(h2); // #ai-main 의 aria-labelledby
    const big = el('p', 'big'); big.append(pct1(h.same, h.n)); big.appendChild(el('em', '', '%')); main.appendChild(big);
    main.appendChild(el('p', 'sub', `5등급 일치 · 시험 사진 ${num(h.n)}장 중 ${num(h.same)}장`));
    const meter = el('div', 'meter'); meter.setAttribute('aria-hidden', 'true');
    const mf = el('i'); mf.style.width = (100 * h.same / h.n) + '%'; meter.appendChild(mf); main.appendChild(meter);
    const rates = $('#ai-rates'); rates.replaceChildren();
    const rate = (k, a, b, note) => {
      const d = el('div', 'rate');
      const t = el('div', 'rt'); t.appendChild(el('span', 'k', k)); t.appendChild(el('small', '', note)); d.appendChild(t);
      const v = el('div', 'rv'); const bb = el('b', '', pct1(a, b)); bb.appendChild(el('em', '', '%')); v.appendChild(bb);
      v.appendChild(el('span', 'frac', `${num(a)} / ${num(b)}장`)); d.appendChild(v);
      rates.appendChild(d);
    };
    rate('청소 필요 사진을 찾은 비율', h.needFound, h.need, '팀이 상·중·덮개로 본 사진 중');
    rate('청소 필요 판정이 맞은 비율', h.predOk, h.pred, 'AI가 상·중·덮개로 본 사진 중');
  }
  const kv = (box, rows) => { box.replaceChildren(); for (const [k, v] of rows) { const d = el('div'); d.append(el('dt', '', k), el('dd', '', v)); box.appendChild(d); } };
  kv($('#ai-items'), [['학습 사진', '959장'], ['시험 사진', `${num(h.n || 107)}장`], ['비교 기준', '팀 육안 판정'], ['사진 종류', '시민 신고 사진'], ['판단 불가', '어둡거나 흐리면 보류']]);
  kv($('#ai-tech'), [['모델 구조', 'YOLO11 (AGPL-3.0)'], ['브라우저 실행', 'ONNX Runtime Web'], ['사진 전송', '없음 · 기기 안에서 판정'], ['학습 장비', 'RTX 3060 Ti 1장']]);
}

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
  need.appendChild(el('span', 'k', '청소 필요 판정 (상·중·덮개)'));
  const b = el('b', '', share(s.need, s.n, 1)); need.appendChild(b);
  need.appendChild(el('span', 'sub', `${num(s.n)}장 중 ${num(s.need)}장`));
  $('#rp-donut').replaceChildren(need, donut(s.count, { center: false }));
  renderCompare(s); renderMonths(s); renderUnknown(s); renderAi(s);
}
export function showReport(sub) { setSeg(sub); draw(); }
