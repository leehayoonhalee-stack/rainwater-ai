// 리포트 (#report): [현황 | AI 성능]
//  현황 = 성동구 사진 1,069장 전체의 등급 비율 · 신고 당시와 처리 결과(같은 신고 전후 비교) · 월별 · 판단 불가 이유
//  AI 성능 = 팀이 눈으로 매긴 시험 사진 107장과 비교한 숫자 (data/seongdong.json 의 hg 에서 센다)
//  데스크톱은 독립된 두 열(왼쪽: 분포 · 월별 · 자료 범위 / 오른쪽: 전후 · 판단 불가 · 비교 기준)이라 한쪽 카드가 길어도 빈칸이 생기지 않는다.
//  휴대폰은 원그래프 없이 100% 쌓은 막대 + 표.
import { $, el, GRADES, ORDER, NEED, num, share, donut, photoFrame, chip } from './ui.js';
import * as D from './data.js';
const { loadSd } = D;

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
  const lg = el('ul', 'mlg');
  for (const k of ORDER) { const li = el('li', 'c-' + k); li.appendChild(el('i')); li.append(GRADES[k].name); lg.appendChild(li); }
  body.appendChild(lg);
  const P = pairsDirect(items), Q = P.direct;
  if (Q.n) {
    const sec = el('div', 'pair');
    const h = el('h3', 'sub-h'); h.append('같은 신고 전후 비교 '); h.appendChild(el('span', '', `AI 판정 기준 · 상·중·하끼리 ${num(Q.n)}건`)); sec.appendChild(h);
    const parts = [['better', '막힘 감소', 'pr-better'], ['same', '동일', 'pr-same'], ['worse', '막힘 증가', 'pr-worse']];
    const bar = el('div', 'sbar pbar'); bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', `상·중·하끼리 비교한 신고 ${Q.n}건: ` + parts.map(([k, n]) => `${n} ${Q[k]}건`).join(', '));
    for (const [k, , cls] of parts) { if (!Q[k]) continue; const i = el('i', cls); i.style.flex = `${Q[k]} 1 0`; bar.appendChild(i); }
    sec.appendChild(bar);
    const ul = el('ul', 'pair-l');
    for (const [k, n, cls] of parts) {
      const li = el('li'); li.appendChild(el('i', cls)); li.appendChild(el('span', '', n));
      const b = el('b', '', num(Q[k])); b.appendChild(el('em', '', '건')); li.appendChild(b);
      li.appendChild(el('span', 'pp', `${pct1(Q[k], Q.n)}%`));
      ul.appendChild(li);
    }
    sec.appendChild(ul);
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

// ───────────── AI 성능: 대표 = 점검 필요 사진 발견율(놓친 수 함께) → 점검 필요 판정 일치율 → 전체 등급 일치율 → 시험 조건·한계 ─────────────
function renderAi(s, sd) {
  const h = s.hg;
  const main = $('#ai-main'); main.replaceChildren();
  if (h.n) {
    const miss = h.need - h.needFound, over = h.pred - h.predOk;
    const h2 = el('h2', 'k', '점검 필요 사진 발견율'); h2.id = 'h-ai-main'; main.appendChild(h2); // #ai-main 의 aria-labelledby
    const big = el('p', 'big'); big.append(pct1(h.needFound, h.need)); big.appendChild(el('em', '', '%')); main.appendChild(big);
    main.appendChild(el('p', 'sub', `팀이 점검 필요(상·중·덮개)로 본 사진 ${num(h.need)}장 중 ${num(h.needFound)}장 발견`));
    const meter = el('div', 'meter ai-meter'); meter.setAttribute('aria-hidden', 'true');
    const mf = el('i'); mf.style.width = (100 * h.needFound / h.need) + '%'; meter.appendChild(mf); main.appendChild(meter);
    const ms = el('p', 'ai-miss'); ms.append('놓친 사진 '); ms.appendChild(el('b', '', `${num(miss)}장`)); ms.append(' · AI가 하·판단 불가로 본 사진'); main.appendChild(ms);
    const subH = $('#h-ai-sub'); if (subH) subH.textContent = '다른 지표';
    const rates = $('#ai-rates'); rates.replaceChildren();
    const rate = (k, a, b, note, extra) => {
      const d = el('div', 'rate');
      const t = el('div', 'rt'); t.appendChild(el('span', 'k', k)); t.appendChild(el('small', '', note)); d.appendChild(t);
      const v = el('div', 'rv'); const bb = el('b', '', pct1(a, b)); bb.appendChild(el('em', '', '%')); v.appendChild(bb);
      v.appendChild(el('span', 'frac', `${num(b)}장 중 ${num(a)}장` + (extra ? ` · ${extra}` : ''))); d.appendChild(v);
      rates.appendChild(d);
    };
    rate('점검 필요 판정 일치율', h.predOk, h.pred, 'AI가 상·중·덮개로 본 사진 중 팀도 그렇게 본 비율', `${num(over)}장 과다 판정`);
    rate('전체 등급 일치율', h.same, h.n, '상·중·하·덮개·판단 불가 5등급이 팀 판정과 같은 비율');
  }
  const kv = (box, rows) => { box.replaceChildren(); for (const [k, v] of rows) { const d = el('div'); d.append(el('dt', '', k), el('dd', '', v)); box.appendChild(d); } };
  kv($('#ai-items'), [['학습 사진', '959장'], ['시험 사진', `${num(h.n || 107)}장`], ['비교 기준', '팀 육안 판정'], ['사진 종류', '시민 신고 사진'], ['판단 불가', '어둡거나 흐리면 보류']]);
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
  kv($('#ai-tech'), [['모델 구조', 'YOLO11 (AGPL-3.0)'], ['브라우저 실행', 'ONNX Runtime Web'], ['사진 전송', '없음 · 기기 안에서 판정'], ['학습 장비', 'RTX 3060 Ti 1장']]);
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
function renderDong(sd) {
  const by = new Map();
  for (const r of sd.recs) {
    if (r.src !== 'sd' || !r.located || r.k !== '신고당시' || !r.rn || !r.dong) continue;
    let g = by.get(r.dong); if (!g) by.set(r.dong, (g = { name: r.dong, rns: new Set(), need: new Set() }));
    g.rns.add(r.rn); if (NEED.includes(r.key)) g.need.add(r.rn);
  }
  const list = [...by.values()].map((g) => ({ name: g.name, n: g.rns.size, need: g.need.size }))
    .sort((a, b) => b.need - a.need || b.n - a.n || a.name.localeCompare(b.name, 'ko'));
  const total = list.reduce((t, g) => t + g.n, 0);
  const c = card('h-rp-d', '동별 막힘 신고', `공개 주소 확인분 ${num(total)}건`);
  if (!list.length) { c.appendChild(el('p', 'rp-fine', '위치를 확인한 신고가 없습니다.')); return c; }
  const max = Math.max(...list.map((g) => g.n));
  const ul = el('ul', 'hbars dong-bars');
  ul.setAttribute('aria-label', '동별 신고 수와 점검 필요 신고 수');
  for (const g of list) {
    const li = el('li');
    li.setAttribute('aria-label', `${g.name}: 신고 ${g.n}건 중 점검 필요 ${g.need}건`);
    li.appendChild(el('span', 'hl', g.name));
    const bar = el('span', 'hb db');
    const all = el('i', 'db-all'); all.style.width = (100 * g.n / max) + '%';
    const nd = el('i', 'db-need'); nd.style.width = (100 * g.need / max) + '%';
    bar.append(all, nd); li.appendChild(bar);
    const v = el('b', 'hn', `${num(g.need)} / ${num(g.n)}건`); li.appendChild(v);
    ul.appendChild(li);
  }
  c.appendChild(ul);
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
  if (h.need) tile('AI 발견', String(Math.round(100 * h.needFound / h.need)), '%', `${num(h.needFound)}/${num(h.need)}장 · 시험 사진`, '#report-ai');
  const old = $('#rp-kpi'); if (old) old.replaceWith(box); else $('#view-report .rp-seg').before(box);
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
  need.appendChild(el('span', 'k', '점검 필요 판정 (상·중·덮개)'));
  const b = el('b', '', share(s.need, s.n, 1)); need.appendChild(b);
  need.appendChild(el('span', 'sub', `${num(s.n)}장 중 ${num(s.need)}장`));
  // 휴대폰: 100% 쌓은 막대 + 표 (원그래프 숨김) · 데스크톱: 작은 원그래프 + 표
  const bar = stackedBar(s.count, s.n, `사진 판정 분포, 모두 ${num(s.n)}장`); bar.classList.add('rp-stack'); // 지도 상세의 사진 넘김(.pg-bar, ui.js)과 다른 이름
  $('#rp-donut').replaceChildren(need, bar, donut(s.count, { center: false }));
  renderKpi(sd);
  const P = renderCompare(s, sd.items); renderMonths(s); renderUnknown(s); renderAi(s, sd);
  layoutCols(renderScope(sd), renderBasis(P), renderDong(sd));
}
export function showReport(sub) { setSeg(sub); draw(); }
