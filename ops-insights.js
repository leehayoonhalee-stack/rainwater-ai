// 관제 대시보드(ops.html)의 분석 조각들. ops.js 가 자료를 넘기면 그리기만 한다 (숫자를 새로 지어내지 않는다).
//  · regionPanel: 오른쪽 ‘지역 분석’ 칸 = 누적 요약 + 동별 순위.
//    예전 예상 대시보드(dashboard.js)와 같은 기준으로 센다: 성동구 신고 자료(src 'sd') 중 위치가 확인된 신고 당시 사진.
//    이 기기에서 판정한 내 사진(src 'my')·개발용 가짜 판정은 처음부터 들어오지 않는다.
//    동 순위 = (상 + 중) 많은 순 → 상 → 점검 필요(상·중·덮개) → 판정 수 → 이름 (dashboard.js dongRanks 와 같은 순서).
//  · monthChart: ‘월별 등급 구성’ 막대 (ops-data.js monthStats 값 그대로). 막대 위 = 그 달 사진 수, 막대 아래 = 상·중 비율.
//  · aiPanel: ‘AI 성능’ = 리포트(report.js renderAi)와 같은 숫자·같은 순서. 대표 값 DECK_NEED 는 report.js 에서 가져온다.
import { el, GRADES, ORDER, NEED, num } from './ui.js';
import { gradeDonut, monthLine, DECK_NEED, MODEL_NOW } from './report.js';

export { gradeDonut, monthLine };
const pct1 = (a, b) => (b ? (100 * a / b).toFixed(1) : '0');
const pct0 = (a, b) => (b ? Math.round(100 * a / b) : 0);
const RANK_TOP = 5;

// ───────────── 지역 분석: 누적 요약 + 동별 순위 ─────────────
/** 누적 요약·순위에 넣는 사진: 성동구 신고 자료의 위치 확인된 신고 당시 사진 */
export function regionRecords(recs, sgg) {
  return recs.filter((r) => r.src === 'sd' && r.k === '신고당시' && r.located && String(r.codes?.sgg) === String(sgg));
}
/** 동별 순위. dongs([{code,name}]) 를 주면 판정이 없는 동도 0 으로 넣는다 */
export function dongRanks(records, dongs = []) {
  const by = new Map();
  for (const d of dongs) by.set(String(d.code), { code: String(d.code), name: d.name, n: 0, hi: 0, md: 0, need: 0 });
  for (const r of records) {
    const code = r.codes?.dong; if (!code || !r.dong) continue;
    const g = by.get(String(code)) || { code: String(code), name: r.dong, n: 0, hi: 0, md: 0, need: 0 };
    g.n++; if (r.key === 'high') g.hi++; if (r.key === 'mid') g.md++; if (NEED.includes(r.key)) g.need++;
    by.set(String(code), g);
  }
  return [...by.values()].sort((a, b) => (b.hi + b.md) - (a.hi + a.md) || b.hi - a.hi || b.need - a.need || b.n - a.n || a.name.localeCompare(b.name, 'ko'));
}
const countKeys = (list) => { const c = { high: 0, mid: 0, low: 0, capped: 0, unknown: 0 }; for (const r of list) c[r.key] = (c[r.key] || 0) + 1; return c; };

let rankOpen = false;
/** o: { recs, sgg, dongs, grades:Set, dong:'' | code, dongName, scope, onDong(code) } */
export function regionPanel(box, o) {
  const ae = document.activeElement, fid = ae && box.contains(ae) ? ae.dataset.fid || '' : '';
  box.replaceChildren();
  const all = regionRecords(o.recs, o.sgg).filter((r) => o.grades.has(r.key));
  const narrowed = o.grades.size < ORDER.length;
  // 누적 요약: 동을 골랐으면 그 동, 아니면 성동구 전체
  const mine = o.dong ? all.filter((r) => String(r.codes?.dong) === String(o.dong)) : all;
  const c = countKeys(mine), n = mine.length;
  const sum = el('section', 'o-rg'); sum.setAttribute('aria-labelledby', 'rg-sum-h');
  const h = el('h3', 'o-rgh', o.dong ? `${o.dongName(o.dong)} 현황` : (narrowed ? '선택 등급 요약' : '누적 요약')); h.id = 'rg-sum-h';
  const hs = el('div', 'o-rghd'); hs.append(h, el('span', 'o-rgs', o.scope)); sum.appendChild(hs);
  const big = el('p', 'o-rgbig');
  const b1 = el('b', '', num(n)); b1.appendChild(el('em', '', '장'));
  big.append(el('span', 'k', narrowed ? '표시' : '판정'), b1);
  const needN = c.high + c.mid + c.capped;
  const b2 = el('b', 'nd', num(needN)); b2.appendChild(el('em', '', '장'));
  big.append(el('span', 'k', '점검 필요'), b2);
  sum.appendChild(big);
  const split = el('ul', 'o-rgsplit'); split.setAttribute('aria-label', '등급별 사진 수');
  for (const k of ORDER) { const li = el('li', 'c-' + k); li.append(el('i'), `${GRADES[k].name} `, el('b', '', num(c[k]))); split.appendChild(li); }
  sum.appendChild(split);
  const bar = el('div', 'o-rgbar'); bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', `등급 비율: ${ORDER.map((k) => `${GRADES[k].name} ${pct0(c[k], n)}%`).join(', ')}`);
  for (const k of ORDER) { if (!c[k]) continue; const i = el('i', 'c-' + k); i.style.flexGrow = String(c[k]); bar.appendChild(i); }
  sum.appendChild(bar);
  sum.appendChild(el('p', 'o-fine', '위치가 확인된 신고 당시 사진 · 이 기기에서 판정한 사진은 넣지 않음'));
  box.appendChild(sum);

  // 동별 순위 (성동구 전체 동, 고른 동은 표시만)
  const list = dongRanks(all, narrowed ? [] : o.dongs);
  const rk = el('section', 'o-rg'); rk.setAttribute('aria-labelledby', 'rg-rank-h');
  const rh = el('div', 'o-rghd');
  const more = list.length > RANK_TOP;
  if (!more) rankOpen = false;
  const t = el('h3', 'o-rgh', rankOpen || !more ? '동별 순위' : `동별 순위 · 상위 ${RANK_TOP}개 동`); t.id = 'rg-rank-h';
  rh.appendChild(t);
  if (more) {
    const tg = el('button', 'o-btn o-btn-s o-btn-q', rankOpen ? '접기' : `전체 ${list.length}개 동`); tg.type = 'button';
    tg.setAttribute('aria-expanded', String(rankOpen)); tg.dataset.fid = 'rank-all';
    tg.addEventListener('click', () => { rankOpen = !rankOpen; regionPanel(box, o); });
    rh.appendChild(tg);
  }
  rk.appendChild(rh);
  rk.appendChild(el('p', 'o-rgs o-rgnote', '상·중 사진이 많은 동부터 · 막대 = 상·중 사진 수'));
  if (!list.length) rk.appendChild(el('p', 'o-none', '표시할 동 없음'));
  else {
    const ol = el('ol', 'o-rank'); ol.setAttribute('aria-label', '동별 순위');
    const max = Math.max(1, ...list.map((g) => g.hi + g.md));
    (rankOpen ? list : list.slice(0, RANK_TOP)).forEach((g, i) => {
      const li = el('li');
      const b = el('button', 'o-rrow' + (String(o.dong) === g.code ? ' on' : '')); b.type = 'button'; b.dataset.fid = 'dong-' + g.code;
      b.setAttribute('aria-pressed', String(String(o.dong) === g.code));
      b.setAttribute('aria-label', `${i + 1}위 ${g.name}: 상 ${g.hi}, 중 ${g.md}, 점검 필요 ${g.need}, 판정 ${g.n}장. ${String(o.dong) === g.code ? '모든 동 보기' : '이 동만 보기'}`);
      const head = el('span', 'o-rhead');
      head.append(el('span', 'o-rn', String(i + 1)), el('b', '', g.name), el('span', 'o-rv', `상 ${g.hi} · 중 ${g.md} / ${g.n}장`));
      const track = el('span', 'o-rtrack');
      for (const [key, v] of [['high', g.hi], ['mid', g.md]]) { if (!v) continue; const x = el('i', 'c-' + key); x.style.width = `${(100 * v) / max}%`; track.appendChild(x); }
      b.append(head, track);
      b.addEventListener('click', () => o.onDong(String(o.dong) === g.code ? '' : g.code));
      li.appendChild(b); ol.appendChild(li);
    });
    rk.appendChild(ol);
  }
  box.appendChild(rk);
  if (fid) { const f = box.querySelector(`[data-fid="${fid}"]`); if (f) f.focus({ preventScroll: true }); }
}

// ───────────── 월별 등급 구성 ─────────────
const ymDot = (ym) => `${ym.slice(0, 4)}.${Number(ym.slice(4))}`;
const MIN_N = 20; // 상·중 비율이 가장 높은 달은 사진 20장 이상인 달에서만 고른다 (몇 장짜리 달이 100% 로 뽑히지 않게)
/** ms = ops-data.js monthStats(items) 그대로 */
export function monthChart(ms) {
  const wrap = el('div', 'o-mc2');
  const hm = (m) => m.c.high + m.c.mid;
  const cand = ms.filter((m) => m.n >= MIN_N);
  const best = cand.length ? cand.reduce((a, m) => (hm(m) / m.n > hm(a) / a.n ? m : a)) : null;
  const max = Math.max(...ms.map((m) => m.n), 1);
  const scroll = el('div', 'o-mscroll'); scroll.tabIndex = -1;
  const ch = el('div', 'o-mchart'); ch.style.setProperty('--n', String(ms.length));
  ch.setAttribute('role', 'list');
  ch.setAttribute('aria-label', `월별 판정 사진 수와 등급 구성 ${ms.length}개월`);
  const tip = el('div', 'o-mtip'); tip.hidden = true; tip.setAttribute('aria-hidden', 'true');
  const say = (m) => `${ymDot(m.ym)} ${num(m.n)}장, ` + ORDER.map((k) => `${GRADES[k].name} ${m.c[k]}장 ${pct1(m.c[k], m.n)}%`).join(', ') + `, 상·중 비율 ${pct0(hm(m), m.n)}%`;
  let cur = null;
  const show = (col, m) => {
    cur = col;
    tip.replaceChildren(el('b', '', `${ymDot(m.ym)} · ${num(m.n)}장`));
    const ul = el('ul');
    for (const k of ORDER) { const li = el('li', 'c-' + k); li.append(el('i'), el('span', '', GRADES[k].name), el('b', '', `${num(m.c[k])}장`), el('span', 'p', `${pct1(m.c[k], m.n)}%`)); ul.appendChild(li); }
    tip.appendChild(ul);
    tip.appendChild(el('p', '', `상·중 비율 ${pct0(hm(m), m.n)}%`));
    tip.hidden = false;
    const wr = wrap.getBoundingClientRect(), cr = col.getBoundingClientRect(), tw = tip.offsetWidth;
    tip.style.left = `${Math.max(0, Math.min(wr.width - tw, cr.left - wr.left + cr.width / 2 - tw / 2))}px`;
    tip.style.top = `${Math.max(0, cr.top - wr.top - tip.offsetHeight + 18)}px`;
    for (const x of ch.children) x.classList.toggle('hv', x === col);
    ch.classList.add('has-hv');
  };
  const hide = () => { cur = null; tip.hidden = true; for (const x of ch.children) x.classList.remove('hv'); ch.classList.remove('has-hv'); };
  ms.forEach((m, i) => {
    const col = el('div', 'mc' + (m === best ? ' best' : ''));
    col.setAttribute('role', 'listitem'); col.tabIndex = 0;
    col.setAttribute('aria-label', say(m) + (m === best ? ' (상·중 비율이 가장 높은 달)' : ''));
    col.appendChild(el('span', 'mt', num(m.n)));
    const well = el('div', 'mw'), bar = el('div', 'mb'); bar.style.height = Math.max(2, (100 * m.n) / max) + '%';
    for (const k of ['unknown', 'capped', 'low', 'mid', 'high']) { if (!m.c[k]) continue; const sg = el('i', 'c-' + k); sg.style.flex = `${m.c[k]} 1 0`; bar.appendChild(sg); }
    well.appendChild(bar); col.appendChild(well);
    const mon = Number(m.ym.slice(4));
    const lb = el('span', 'ml', String(mon)); if (mon === 1 || i === 0) lb.appendChild(el('small', '', `’${m.ym.slice(2, 4)}`));
    col.appendChild(lb);
    col.appendChild(el('span', 'mr', `${pct0(hm(m), m.n)}%`));
    col.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse' || e.pointerType === 'pen') show(col, m); });
    col.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' || e.pointerType === 'pen') hide(); });
    col.addEventListener('click', () => (cur === col ? hide() : show(col, m)));
    col.addEventListener('focus', () => show(col, m));
    col.addEventListener('blur', hide);
    col.addEventListener('keydown', (e) => {
      const sib = e.key === 'ArrowRight' ? col.nextElementSibling : e.key === 'ArrowLeft' ? col.previousElementSibling : null;
      if (sib) { e.preventDefault(); sib.focus(); } else if (e.key === 'Escape') { hide(); }
    });
    ch.appendChild(col);
  });
  const rows = el('div', 'o-mrows'); rows.setAttribute('aria-hidden', 'true');
  rows.append(el('span', 'a', '사진 수'), el('span', 'b', '월'), el('span', 'c', '상·중'));
  scroll.append(rows, ch);
  wrap.append(scroll, tip);
  // 좁아서 옆으로 밀어 보는 화면: 처음에는 가장 최근 달이 보이게 오른쪽 끝에서 시작한다
  requestAnimationFrame(() => { if (scroll.scrollWidth > scroll.clientWidth) scroll.scrollLeft = scroll.scrollWidth; });
  if (best) {
    const k = el('p', 'o-mkey');
    k.append(el('i'), '상·중 비율이 가장 높은 달 ', el('b', '', `${ymDot(best.ym)} · ${pct0(hm(best), best.n)}%`), ` (${num(best.n)}장 중 ${num(hm(best))}장 · ${MIN_N}장 이상인 달 중)`);
    wrap.appendChild(k);
  }
  // 범례 = 기간 전체 등급별 장수·비율 (월별 값의 합)
  const tot = { n: 0 }; for (const k2 of ORDER) tot[k2] = 0;
  for (const m of ms) { tot.n += m.n; for (const k2 of ORDER) tot[k2] += m.c[k2]; }
  const lg = el('ul', 'o-mleg2'); lg.setAttribute('aria-label', '등급 색과 기간 전체 사진 수');
  for (const k2 of ORDER) { const li = el('li', 'c-' + k2); li.append(el('i'), el('span', 'g', GRADES[k2].name), el('b', '', `${num(tot[k2])}장`), el('span', 'p', `${pct1(tot[k2], tot.n)}%`)); lg.appendChild(li); }
  wrap.appendChild(lg);
  wrap.appendChild(el('p', 'o-fine', '막대 위 숫자 = 그 달 사진 수 · 막대 아래 % = 그 달의 상·중 비율 · 막대에 마우스를 올리거나 누르면 등급별 장수와 %'));
  return wrap;
}

// ───────────── AI 성능 (리포트와 같은 숫자·순서) ─────────────
/** sd = loadSd() 결과, matrixEl = 혼동행렬(ops.js matrix) */
export function aiPanel(box, sd, matrixEl) {
  box.replaceChildren();
  const h = sd.s && sd.s.hg;
  if (!h || !h.n) { box.appendChild(el('p', 'o-none', '시험 사진 없음')); return; }
  const Dk = DECK_NEED, miss = Dk.need - Dk.found, over = h.pred - h.predOk;
  const row = el('div', 'o-ainums');
  const n1 = el('div', 'o-ai main'); n1.appendChild(el('span', 'k', '점검 필요 사진 발견율'));
  const b1 = el('b', '', pct1(Dk.found, Dk.need)); b1.appendChild(el('em', '', '%')); n1.appendChild(b1);
  n1.appendChild(el('span', 's', `팀이 점검 필요(상·중·덮개)로 본 ${num(Dk.need)}장 중 ${num(Dk.found)}장 · 놓친 사진 ${num(miss)}장 · 사진 전체를 바로 분류한 값`));
  const mt = el('span', 'o-meter'); const mi = el('i'); mi.style.width = (100 * Dk.found / Dk.need) + '%'; mt.appendChild(mi); n1.appendChild(mt);
  row.appendChild(n1);
  const small = (k, a, b, s) => { const d = el('div', 'o-ai'); d.appendChild(el('span', 'k', k)); const bb = el('b', '', pct1(a, b)); bb.appendChild(el('em', '', '%')); d.appendChild(bb); d.appendChild(el('span', 's', s)); row.appendChild(d); };
  small('점검 필요 판정 일치율', h.predOk, h.pred, `${num(h.pred)}장 중 ${num(h.predOk)}장 · ${num(over)}장 과다 판정`);
  const jg = sd.items.filter((it) => it.hg && it.hg !== 'unknown');
  const allTxt = `전체 ${num(h.n)}장 기준 ${pct1(h.same, h.n)}% (${num(h.same)}장)`;
  if (jg.length) { const ok = jg.filter((it) => it.hg === it.key).length; small('등급 일치율 · 판단 가능한 사진 기준', ok, jg.length, `${num(jg.length)}장 중 ${num(ok)}장 · ${allTxt}`); }
  else small('전체 등급 일치율', h.same, h.n, `${num(h.n)}장 중 ${num(h.same)}장`);
  box.appendChild(row);
  box.appendChild(el('p', 'o-aimodel', `${MODEL_NOW} · 시험 사진 ${num(h.n)}장 · 팀 육안 판정과 비교`));
  if (matrixEl) box.appendChild(matrixEl);
}

// ───────────── 사진 판정 분포 (리포트 원그래프) ─────────────
let donutKey = '';
/** counts·total 이 바뀔 때만 다시 그린다 (gradeDonut 은 그릴 때마다 바깥 누르기 감시를 하나씩 단다) */
export function donutPanel(box, counts, total) {
  const key = JSON.stringify([counts, total]);
  if (key === donutKey && box.firstChild) return;
  donutKey = key;
  const need = counts.high + counts.mid + counts.capped;
  const top = el('p', 'o-dnneed');
  top.append(el('span', 'k', '점검 필요 판정 (상·중·덮개)'), el('b', '', `${pct1(need, total)}%`), el('span', 's', `${num(total)}장 중 ${num(need)}장`));
  box.replaceChildren(top, total ? gradeDonut(counts, total) : el('p', 'o-none', '사진 없음'));
}
