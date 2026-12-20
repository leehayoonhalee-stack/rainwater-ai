// 예상 대시보드: (1) 성동구 신고 사진 1,069장을 이 모델이 판정한 결과, (2) 내가 판정한 사진(이 기기의 IndexedDB)
// 화면에 나오는 숫자는 모두 data/seongdong.json · data/seongdong_loc.json 이나 내 기록에서 그 자리에서 센 것이다.
// 위험 지도의 점은 공개 신고 목록에 주소가 남은 신고만 찍는다. 주소가 가려진 신고는 ‘위치 미상’으로 따로 센다(아무 데나 흩뿌리지 않는다).
import { $, el, GRADES, ORDER, NEED, RISK_LABEL, num, share, pctText, fmtTime, chip, renderResult } from './ui.js';
import { allItems, deleteItem, clearItems } from './db.js';
import { RegionMap, loadIndex } from './map.js';
import { initLayers } from './layers.js';

const desktop = window.matchMedia('(min-width: 1024px)');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const KO2KEY = { '상': 'high', '중': 'mid', '하': 'low', '마개': 'capped', '판단불가': 'unknown' };
export const DASH_ACTION = { high: '우선 청소', mid: '정기 청소', low: '유지', capped: '덮개 제거·계도', unknown: '재촬영·현장 확인' };
const KIND = { '신고당시': '신고 당시', '처리결과': '처리 결과' };
const NO_REASON = '모델이 등급을 정하지 못함';
const zero = () => Object.fromEntries(ORDER.map((k) => [k, 0]));
const dateText = (d) => (d && d.length === 8 ? `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}` : '날짜 없음');
const ymText = (ym) => `${ym.slice(0, 4)}.${ym.slice(4)}`;
const nfc = (t) => String(t || '').normalize('NFC');
export const SD_SGG = '11200'; // 성동구 (성동구 간편신고 사진은 모두 성동구 안의 신고)

// ───────────── 자료 읽기와 집계 ─────────────
let sd = null, sdPromise = null;

function normalise(x) {
  // 값이 빈 항목은 파일 이름(날짜_신고번호_구분_순번)에서 읽는다. 자모가 풀려(NFD) 저장된 이름도 있어 먼저 합친다.
  const f = nfc(x.f);
  const m = /^(\d{8})_신고(\d+)_(신고당시|처리결과)/.exec(f);
  return {
    f, key: KO2KEY[nfc(x.g)] || 'unknown', p: x.p, dc: x.dc, box: x.box, risk: x.risk, lvl: nfc(x.lvl), why: (x.why || []).map(nfc),
    d: x.d || (m ? m[1] : ''), rn: nfc(x.rn) || (m ? m[2] : ''), k: nfc(x.k) || (m ? m[3] : ''),
    hg: x.hg ? (KO2KEY[nfc(x.hg)] || null) : null,
  };
}

function aggregate(items) {
  const n = items.length, count = zero();
  const kinds = { '신고당시': { n: 0, c: zero() }, '처리결과': { n: 0, c: zero() } };
  const months = new Map(), reasons = new Map(), reports = new Set();
  let hgN = 0, hgSame = 0, hgNeed = 0, hgNeedFound = 0, noDate = 0;
  for (const it of items) {
    count[it.key]++;
    if (kinds[it.k]) { kinds[it.k].n++; kinds[it.k].c[it.key]++; }
    if (it.d) {
      const ym = it.d.slice(0, 6);
      if (!months.has(ym)) months.set(ym, { ym, n: 0, c: zero() });
      const mo = months.get(ym); mo.n++; mo.c[it.key]++;
    } else noDate++;
    if (it.rn) reports.add(it.rn);
    if (it.key === 'unknown') {
      const list = it.why.length ? it.why.map((w) => w.replace(/\s*\(.*?\)\s*/g, '').trim()) : [NO_REASON];
      for (const r of list) reasons.set(r, (reasons.get(r) || 0) + 1);
    }
    if (it.hg) {
      hgN++; if (it.hg === it.key) hgSame++;
      if (NEED.includes(it.hg)) { hgNeed++; if (NEED.includes(it.key)) hgNeedFound++; }
    }
  }
  const need = NEED.reduce((s, k) => s + count[k], 0);
  const monthList = [...months.values()].sort((a, b) => a.ym.localeCompare(b.ym));
  return {
    n, count, need, kinds, months: monthList, noDate, reports: reports.size,
    reasons: [...reasons.entries()].sort((a, b) => b[1] - a[1]),
    hg: { n: hgN, same: hgSame, need: hgNeed, needFound: hgNeedFound },
  };
}

/** 성동구 사진 한 장 = 지도·목록·사진 판독이 같이 쓰는 기록 하나 */
function sdRecord(it, i, loc, thumb) {
  const located = !!(loc && loc.prec && loc.prec !== 'none' && loc.lat != null && loc.lng != null);
  const dcode = located && loc.dcode ? String(loc.dcode) : null;
  const sgg = dcode ? dcode.slice(0, 5) : SD_SGG;
  return {
    id: 's' + i, src: 'sd', key: it.key, risk: it.risk, lvl: it.lvl, p: it.p, d: it.d, rn: it.rn, k: it.k, why: it.why[0], whys: it.why, box: it.box, dc: it.dc, f: it.f,
    thumb: thumb ? new URL('./data/thumbs/' + thumb.t, import.meta.url).href : null, ar: thumb ? thumb.w / thumb.h : 0,
    codes: { sido: sgg.slice(0, 2), sgg, dong: dcode }, located, lat: located ? loc.lat : null, lng: located ? loc.lng : null,
    addr: located ? nfc(loc.addr) : '', dong: located ? nfc(loc.dong) : '', prec: located ? loc.prec : 'none',
    // 공개 목록의 신고 종류·처리 상태·접수일 (신고인 정보·신고 내용은 자료에 없다)
    rtype: loc && loc.type ? nfc(loc.type) : '', rstat: loc && loc.status ? nfc(loc.status) : '', rdate: loc && loc.date ? loc.date : '',
  };
}

export function loadSd() {
  if (sdPromise) return sdPromise;
  const get = async (path) => {
    const res = await fetch(new URL(path, import.meta.url));
    if (!res.ok) throw new Error(`자료를 받지 못했습니다 (${res.status})`);
    return res.json();
  };
  sdPromise = Promise.all([
    get('./data/seongdong.json'), get('./data/thumbs.json').catch(() => []),
    get('./data/seongdong_loc.json').catch(() => null), loadIndex().catch(() => null),
  ])
    .then(([raw, thumbs, loc, mapIndex]) => {
      const items = raw.items.map(normalise);
      const thumbBy = new Map(thumbs.map((t) => [nfc(t.f), t]));
      const reports = (loc && loc.reports) || {};
      const recs = items.map((it, i) => sdRecord(it, i, reports[it.rn], thumbBy.get(it.f)));
      sd = { meta: raw.meta || {}, items, recs, s: aggregate(items), loc: loc ? (loc.meta || {}) : null, mapIndex };
      return sd;
    })
    .catch((e) => { sdPromise = null; throw e; });
  return sdPromise;
}

// ───────────── 차트 부품 (직접 그린 CSS 막대) ─────────────
function stackedBar(counts, total, label) {
  const bar = el('div', 'sbar');
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', `${label}: ` + ORDER.map((k) => `${GRADES[k].name} ${num(counts[k])}장 ${share(counts[k], total, 1)}`).join(', '));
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

// ───────────── 성동구 사진: 아래쪽 분석 패널 ─────────────
function renderCompare(s) {
  const body = $('#pc-body'); body.replaceChildren();
  const A = s.kinds['신고당시'], B = s.kinds['처리결과'];
  const cmp = el('div', 'cmp');
  for (const [name, d] of [['신고 당시', A], ['처리 결과', B]]) {
    const row = el('div', 'cmp-row');
    const l = el('div', 'cl'); l.appendChild(el('b', '', name)); l.appendChild(el('span', '', `${num(d.n)}장`)); row.appendChild(l);
    row.appendChild(stackedBar(d.c, d.n, `${name} ${num(d.n)}장`));
    cmp.appendChild(row);
  }
  body.appendChild(cmp);
  const needOf = (d) => NEED.reduce((t, k) => t + d.c[k], 0);
  const key = el('p', 'keyline');
  key.append('청소 필요(상 + 중 + 덮개) 비율 ');
  key.appendChild(el('b', '', `신고 당시 ${share(needOf(A), A.n, 1)}`));
  key.append(' → ');
  key.appendChild(el('b', '', `처리 결과 ${share(needOf(B), B.n, 1)}`));
  body.appendChild(key);

  const tb = el('table', 'ctab');
  const head = el('tr'); for (const t of ['등급', '신고 당시', '처리 결과', '차이']) { const th = el('th', '', t); th.scope = 'col'; head.appendChild(th); }
  const thead = el('thead'); thead.appendChild(head); tb.appendChild(thead);
  const tbody = el('tbody');
  for (const k of ORDER) {
    const tr = el('tr');
    const th = el('th'); th.scope = 'row'; th.appendChild(chip(k)); tr.appendChild(th);
    for (const d of [A, B]) { const td = el('td', '', share(d.c[k], d.n, 1)); td.appendChild(el('small', '', ` ${num(d.c[k])}장`)); tr.appendChild(td); }
    const diff = 100 * d2(B, k) - 100 * d2(A, k);
    tr.appendChild(el('td', 'diff', `${diff > 0 ? '+' : (diff < 0 ? '−' : '')}${Math.abs(diff).toFixed(1)}%p`));
    tbody.appendChild(tr);
  }
  tb.appendChild(tbody); body.appendChild(tb);
  body.appendChild(el('p', 'fnote', '같은 빗물받이를 짝지은 비교가 아니라, 신고할 때 올라온 사진과 처리 뒤 올라온 사진의 등급 구성을 나란히 놓은 것입니다.'));
}
const d2 = (d, k) => (d.n ? d.c[k] / d.n : 0);

function renderMonths(s) {
  const body = $('#pm-body'); body.replaceChildren();
  const ms = s.months; if (!ms.length) return;
  $('#pm-sub').textContent = `사진 날짜 기준 · ${ymText(ms[0].ym)}–${ymText(ms[ms.length - 1].ym)}`;
  const max = Math.max(...ms.map((m) => m.n));
  const top = ms.reduce((a, b) => (b.n > a.n ? b : a));
  const chart = el('div', 'mchart');
  chart.style.setProperty('--n', String(ms.length));
  chart.setAttribute('role', 'img');
  chart.setAttribute('aria-label', `월별 판정 사진 수와 등급 구성, ${ms.length}개월. 가장 많은 달은 ${top.ym.slice(0, 4)}년 ${Number(top.ym.slice(4))}월 ${num(top.n)}장입니다. 자세한 값은 아래 표에 있습니다.`);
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
  const unit = el('li', 'unit', '막대 위 숫자: 그 달 사진 수(장) · 아래 숫자: 월'); lg.appendChild(unit);
  body.appendChild(lg);
  if (s.noDate) body.appendChild(el('p', 'fnote', `날짜를 알 수 없는 ${num(s.noDate)}장은 뺐습니다.`));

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
  const hid = el('div', 'visually-hidden'); hid.appendChild(tb); body.appendChild(hid); // 화면 낭독기용 표
}

function renderUnknown(s) {
  const n = s.count.unknown;
  $('#pu-sub').textContent = `${num(n)}장 · ${share(n, s.n, 1)}`;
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
  body.appendChild(el('p', 'fnote', '억지로 등급을 매기지 않고 다시 찍거나 현장에서 확인하도록 남겨 둔 사진입니다.'));
}

function renderAgree(s) {
  const h = s.hg, body = $('#pa-body'); body.replaceChildren();
  if (!h.n) { body.appendChild(el('p', 'fnote', '팀이 직접 등급을 매긴 사진이 없습니다.')); return; }
  const big = el('div', 'agree');
  const b = el('b', 'an', (100 * h.same / h.n).toFixed(1)); b.appendChild(el('em', '', '%')); big.appendChild(b);
  big.appendChild(el('span', 'as', `n = ${num(h.n)}장 중 ${num(h.same)}장이 같은 등급`));
  body.appendChild(big);
  const meter = el('div', 'meter'); meter.setAttribute('role', 'img'); meter.setAttribute('aria-label', `${num(h.n)}장 중 ${num(h.same)}장 일치`);
  const mf = el('i'); mf.style.width = (100 * h.same / h.n) + '%'; meter.appendChild(mf); body.appendChild(meter);
  if (h.need) body.appendChild(el('p', 'keyline small', `팀이 청소 필요로 본 ${num(h.need)}장 중 ${num(h.needFound)}장을 모델도 청소 필요로 판정했습니다.`));
  body.appendChild(el('p', 'fnote', '팀이 눈으로 매긴 등급과 같은 비율이며, 정확도가 아닙니다.'));
}

// ───────────── 관제 화면 상태: 지도에서 고른 지역 · 등급 거름 · 자료 출처 · 고른 지점 ─────────────
const V = {
  grades: new Set(ORDER), // 지도에는 성동구 신고와 내 사진을 늘 함께 보인다
  scope: { level: 0, codes: [], names: [] }, sel: null, qLoc: true,
};
let myRecs = [], agg = null, rmap = null, layers = null;

function myRecord(it) {
  const L = it.loc || null;
  const located = !!(L && L.lat != null && L.lng != null);
  const names = L ? [L.sido, L.sgg, L.dong].filter(Boolean) : [];
  return {
    id: 'm' + it.id, myId: it.id, src: 'my', mine: true, key: it.gradeKey || 'unknown', risk: it.risk ? it.risk.score : 0, lvl: it.risk ? it.risk.level : '',
    p: it.prob, ts: it.ts, d: '', why: it.reasons && it.reasons[0], box: it.bbox, thumb: it.thumb, ar: 0,
    codes: (L && L.codes) || {}, located, lat: located ? L.lat : null, lng: located ? L.lng : null,
    addr: names.join(' '), dong: L ? L.dong || '' : '', prec: L ? (L.prec || 'point') : 'none',
  };
}
const sources = () => [...(sd ? sd.recs : []), ...myRecs];
function inScope(r) {
  const { level, codes } = V.scope;
  if (level === 0) return true;
  if (level === 1) return r.codes.sido === codes[0];
  if (level === 2) return r.codes.sgg === codes[1];
  return r.codes.dong === codes[2];
}
const scopeName = () => (V.scope.level ? V.scope.names[V.scope.names.length - 1] : '전체');
const byRisk = (a, b) => (b.risk - a.risk) || ((b.p || 0) - (a.p || 0)) || (b.d || '').localeCompare(a.d || '') || ((b.ts || 0) - (a.ts || 0));

/** 지역별 숫자: n = 지금 보이는 등급의 사진 수, all/need = 등급 거름과 상관없이 센 전체·청소 필요, hm = 지도에 찍힌 상·중(거름 적용) */
const HM = ['high', 'mid'];
function aggregateRegions() {
  agg = { sido: new Map(), sgg: new Map(), dong: new Map() };
  for (const r of sources()) {
    for (const lk of ['sido', 'sgg', 'dong']) {
      const code = r.codes[lk]; if (!code) continue;
      let a = agg[lk].get(code); if (!a) agg[lk].set(code, (a = { n: 0, all: 0, need: 0, hm: 0, hi: 0, md: 0, judged: 0 }));
      a.all++; if (NEED.includes(r.key)) a.need++; if (V.grades.has(r.key)) a.n++;
      if (r.located && V.grades.has(r.key)) {
        if (r.key !== 'unknown') a.judged++; // 지도에 찍힌, 판정이 난 사진 (하·덮개 포함)
        if (r.key === 'high') a.hi++;
        if (r.key === 'mid') a.md++;
        if (HM.includes(r.key)) a.hm++;
      }
    }
  }
}
/**
 * 지역 색의 진하기 (0~1):
 *  - 비율: 그 지역 사진 중 상·중이 차지하는 몫 (상은 중의 2배로 친다). 하(초록)가 많으면 비율이 낮아져 덜 붉다
 *  - 개수: 상·중이 1~2장뿐이면 아주 옅게, 많을수록 진하게 (1 − e^(−n/10): 1장 0.10, 5장 0.39, 15장 0.78)
 *  진하기 = 비율 × 개수 가중치. 지역끼리 비교해 늘리지 않고 이 값 그대로 칠한다
 */
export function heatOf(a) {
  if (!a.hm || !a.judged) return 0;
  const ratio = (2 * a.hi + a.md) / (2 * a.judged);
  const weight = 1 - Math.exp(-a.hm / 10);
  return Math.min(1, ratio * weight);
}
function regionInfo(lk, code) {
  const a = agg && agg[lk].get(code);
  if (!a || !a.all) return null;
  return { count: a.n, heat: heatOf(a), label: `사진 ${num(a.n)}장, 상 ${num(a.hi)}장·중 ${num(a.md)}장` };
}

// ───────────── 등급별 현황 (지도에서 고른 지역 기준) ─────────────
function renderGrade() {
  const list = sources().filter(inScope);
  const n = list.length, count = zero();
  for (const r of list) count[r.key]++;
  const unloc = list.filter((r) => !r.located).length, mine = list.filter((r) => r.src === 'my').length;
  let sub = `${scopeName()} · ${num(n)}장`;
  if (V.scope.level === 3) sub += ' · 위치 확인된 사진';
  else if (unloc) sub += ` · 위치 미상 ${num(unloc)}장 포함`;
  if (mine) sub += ` · 내 사진 ${num(mine)}장`;
  $('#pg-sub').textContent = sub;
  const tiles = $('#pg-tiles'); tiles.replaceChildren();
  for (const k of ['high', 'mid', 'low']) {
    const t = el('div', `gt c-${k}` + (V.grades.has(k) ? '' : ' off'));
    const head = el('div', 'gk'); head.appendChild(chip(k)); head.append(DASH_ACTION[k]); t.appendChild(head);
    const b = el('b', 'gt-n', num(count[k])); b.appendChild(el('em', '', '장')); t.appendChild(b);
    t.appendChild(el('span', 'gt-p', share(count[k], n, 1)));
    const u = el('i', 'gu'); u.style.width = (n ? 100 * count[k] / n : 0) + '%'; t.appendChild(u);
    tiles.appendChild(t);
  }
  const mini = $('#pg-mini'); mini.replaceChildren();
  for (const k of ['capped', 'unknown']) {
    const m = el('div', `gm c-${k}` + (V.grades.has(k) ? '' : ' off'));
    m.appendChild(chip(k));
    const b = el('b', '', num(count[k])); b.appendChild(el('em', '', '장')); m.appendChild(b);
    m.appendChild(el('span', '', share(count[k], n, 1)));
    mini.appendChild(m);
  }
  const need = NEED.reduce((s, k) => s + count[k], 0);
  const nd = el('div', 'gm need');
  nd.appendChild(el('span', 'nk', '청소 필요'));
  const b = el('b', '', num(need)); b.appendChild(el('em', '', '장')); nd.appendChild(b);
  nd.appendChild(el('span', '', `상+중+덮개 · ${share(need, n, 1)}`));
  mini.appendChild(nd);
}

// ───────────── 위험 지도 ─────────────
const FILTERS = [['need', '청소 필요'], ['all', '전체']];
function renderFilters() {
  const box = $('#pmap-filters'); box.replaceChildren();
  const g1 = el('div', 'mf-g'); g1.setAttribute('role', 'group'); g1.setAttribute('aria-label', '지도에 보일 등급');
  for (const k of ORDER) {
    const b = el('button', `mchip c-${k}`); b.type = 'button';
    b.setAttribute('aria-pressed', String(V.grades.has(k)));
    b.appendChild(el('i')); b.append(GRADES[k].name);
    b.addEventListener('click', () => {
      if (V.grades.has(k)) { if (V.grades.size > 1) V.grades.delete(k); } else V.grades.add(k);
      onFilter();
    });
    g1.appendChild(b);
  }
  const g2 = el('div', 'mf-g'); g2.setAttribute('role', 'group'); g2.setAttribute('aria-label', '등급 묶음');
  for (const [id, name] of FILTERS) {
    const on = id === 'need' ? (V.grades.size === NEED.length && NEED.every((k) => V.grades.has(k))) : V.grades.size === ORDER.length;
    const b = el('button', 'mchip pre', name); b.type = 'button'; b.setAttribute('aria-pressed', String(on));
    b.addEventListener('click', () => { V.grades = new Set(id === 'need' ? NEED : ORDER); onFilter(); });
    g2.appendChild(b);
  }
  box.append(g1, g2);
}
function mapPoints() { return sources().filter((r) => r.located && V.grades.has(r.key)); }
function onFilter() {
  aggregateRegions(); renderFilters();
  if (rmap) { rmap.setPoints(mapPoints()); rmap.paint(); }
  if (layers) layers.refresh();
  if (V.sel && !V.grades.has(V.sel.key)) V.sel = null;
  refreshScope();
}
function renderMapHead() {
  const all = sd ? sd.recs : [];
  const locRecs = all.filter((r) => r.located);
  const rnAll = new Set(all.map((r) => r.rn)), rnLoc = new Set(locRecs.map((r) => r.rn));
  const myLoc = myRecs.filter((r) => r.located).length;
  $('#pmap-sub').textContent = sd && sd.loc
    ? `위치 확인 신고 ${num(rnLoc.size)}건 · 사진 ${num(locRecs.length)}장` + (myLoc ? ` · 내 사진 ${num(myLoc)}장` : '')
    : '신고 위치 자료 없음';
  const lg = $('#pmap-legend'); lg.replaceChildren();
  const row = el('div', 'ml1');
  for (const k of ORDER) { const s = el('span', 'lk c-' + k); s.appendChild(el('i')); s.append(GRADES[k].name); row.appendChild(s); }
  const mine = el('span', 'lk my'); mine.appendChild(el('i')); mine.append('내 사진'); row.appendChild(mine);
  const tone = el('span', 'lk tone'); tone.appendChild(el('i')); tone.append('지역 색: 상·중이 많고 그 비율이 높을수록 붉게(하가 많으면 옅게, 1~2장뿐이면 아주 옅게) · 숫자: 사진 수'); row.appendChild(tone);
  lg.appendChild(row);
  const unRn = rnAll.size - rnLoc.size, unPh = all.length - locRecs.length;
  const note = el('p', 'ml2');
  if (sd && sd.loc) {
    note.append(`위치 미상 ${num(unRn)}건(사진 ${num(unPh)}장)은 공개 화면에서 주소가 가려져 지도에 찍지 않고 등급별 현황·목록에서만 셉니다. `);
    note.append('점은 신고 주소 자리이며, 같은 신고의 사진은 한 자리에 모아 찍었습니다. 실제 차량 영상의 판독 결과가 아닙니다.');
  } else note.append('신고 위치 자료(data/seongdong_loc.json)를 불러오지 못해 성동구 사진은 지도에 찍지 않았습니다.');
  lg.appendChild(note);
  const attr = el('p', 'map-attr', mapAttribution(sd && sd.mapIndex, sd && sd.loc));
  lg.appendChild(attr);
}
/** 지도 출처 표기 (index.json 의 source/license, 주소를 좌표로 바꾼 경우에만 OSM 표기) */
export function mapAttribution(index, locMeta) {
  const parts = [];
  if (index && index.source) parts.push(`행정구역 경계: ${String(index.source).replace(/\s*\(https?:[^)]*\)/, '')}` + (index.license ? ` · ${index.license}` : ''));
  if (index && index.roads && index.roads.attribution) parts.push(index.roads.attribution); // 시·군·구를 확대하면 보이는 도로
  const geo = locMeta && locMeta.counts && locMeta.counts.geocoded;
  if (geo && /openstreetmap|nominatim/i.test(String(locMeta.geocoder || ''))) parts.push('주소 → 좌표 변환: © OpenStreetMap contributors (ODbL)');
  return parts.join(' · ');
}
export function pointTip(r) {
  const g = GRADES[r.key];
  const lines = [`${g.name} · ${DASH_ACTION[r.key]}` + (r.p != null ? ` · 확률 ${pctText(r.p)}` : '')];
  if (r.src === 'sd') lines.push(`신고 ${r.rn} · ${KIND[r.k] || ''} · ${dateText(r.d)}`);
  else lines.push(`내 사진 · ${fmtTime.format(new Date(r.ts))}`);
  if (r.addr) lines.push(r.addr + (r.dong && !r.addr.includes(r.dong) ? ` (${r.dong})` : ''));
  if (r.prec === 'dong') lines.push('대략 위치: 동 중심에 찍음');
  lines.push(`위험 점수 ${r.risk}` + (r.lvl ? ` · ${RISK_LABEL[r.lvl] || r.lvl}` : ''));
  return lines;
}
function initMap() {
  if (rmap) return;
  rmap = new RegionMap($('#pmap-map'), {
    mode: 'browse', label: '위험 지도: 지역을 누르면 확대합니다. 끌어서 옮기고, 휠이나 두 손가락으로 확대합니다',
    regionInfo, pointTip, heatLabel: '상·중이 많고 비율이 높을수록 붉게',
    onNavigate: (st) => { closeViewer(); V.scope = { level: st.level, codes: st.codes, names: st.names }; V.sel = null; refreshScope(); if (layers) layers.onNavigate(); },
    onPoint: (p, how) => { V.sel = p; refreshSel(); if (p && how === 'click') openViewer(p); else if (!p) closeViewer(); },
    onOverlays: () => { pvPlace(); if (layers) layers.place(); },
  });
  $('#pmap-map').classList.add('rm-dark');
  // 겹쳐 보기: 청소차 동선(예시) · 추천 경로 · 자주 막힌 곳 · 강수량 (layers.js)
  layers = initLayers({
    rmap, after: $('#pmap-filters'), mapBox: $('#pmap-map'),
    getRecs: () => (sd ? sd.recs : []),
    // 추천 경로: 지금 지도에 보이는 점(등급·자료 거름 적용) 중 성동구 안의 상·중
    getStops: () => mapPoints().filter((r) => (r.key === 'high' || r.key === 'mid') && r.codes.sgg === SD_SGG),
    onStop: (r) => showOnMap(r),
  });
  rmap.setPoints(mapPoints());
  rmap.go([]);
}
/** 목록·사진에서 고른 기록을 지도에서 보여 준다 */
async function showOnMap(r) {
  if (!rmap || !r.located) return;
  const st = rmap.state();
  const inView = st.level >= 2 && st.codes[1] === r.codes.sgg && (st.level === 2 || st.codes[2] === r.codes.dong);
  if (!inView) await rmap.go([r.codes.sido, r.codes.sgg]);
  const p = rmap.points.find((x) => x.id === r.id);
  if (p) rmap.selectPoint(p);
  if (!desktop.matches) $('#pmap-map').scrollIntoView({ block: 'center', behavior: reduceMotion.matches ? 'auto' : 'smooth' });
}

// ───────────── 지도 점 → 그 자리의 사진 보기 ─────────────
// 한 지점(같은 좌표)의 사진을 모두 보여 준다: 한 신고의 신고 당시·처리 결과 사진, 내 사진.
// 공개 사이트이므로 신고인 이름·연락처·신고 내용은 싣지 않는다 (자료에도 없다).
// 점을 누르면 새 창이 아니라, 그 점 자리에서 작은 창이 커지며 지도 위에 뜬다.
// 대시보드와 QR 첫 화면이 같은 창을 쓴다: createViewer(지도 가져오기, 그 자리 사진 목록 가져오기)
let pvUid = 0;
export function createViewer(getMap, getList) {
const PV = { el: null, list: [], i: 0, opener: null, pt: null }, uid = ++pvUid;
function pvBuild() {
  const rmap = getMap();
  if (PV.el && PV.el.isConnected) return PV.el;
  const box = el('div', 'pv pv-pop'); box.hidden = true;
  box.innerHTML = `<div class="pv-card" role="dialog" aria-labelledby="pv-title-${uid}">
    <div class="pv-head"><b class="pv-title" id="pv-title-${uid}">이 지점 사진</b><span class="pv-n"></span><button type="button" class="kbtn pv-x" aria-label="사진 보기 닫기">닫기</button></div>
    <div class="pv-stage"><div class="pv-fig"></div>
      <button type="button" class="pv-nav pv-prev" aria-label="이전 사진"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
      <button type="button" class="pv-nav pv-next" aria-label="다음 사진"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button></div>
    <dl class="pv-meta"></dl>
    <p class="pv-note">신고인 정보는 개인정보라 표시하지 않습니다.</p></div>`;
  rmap.stage.appendChild(box);
  // 창 안에서의 휠·끌기·누르기가 아래 지도로 새지 않게
  for (const t of ['wheel', 'pointerdown', 'gesturestart', 'gesturechange', 'gestureend']) box.addEventListener(t, (e) => e.stopPropagation());
  box.querySelector('.pv-x').addEventListener('click', closeViewer);
  box.querySelector('.pv-prev').addEventListener('click', () => pvGo(-1));
  box.querySelector('.pv-next').addEventListener('click', () => pvGo(1));
  // 휴대폰: 사진을 옆으로 밀어 넘긴다
  const st = box.querySelector('.pv-stage'); let sx = null, sy = 0;
  st.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') { sx = e.clientX; sy = e.clientY; } });
  st.addEventListener('pointerup', (e) => {
    if (sx == null) return;
    const dx = e.clientX - sx, dy = e.clientY - sy; sx = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.3) pvGo(dx < 0 ? 1 : -1);
  });
  st.addEventListener('pointercancel', () => { sx = null; });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); closeViewer(); }
    else if (e.key === 'ArrowLeft') pvGo(-1);
    else if (e.key === 'ArrowRight') pvGo(1);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && PV.el && !PV.el.hidden) closeViewer(); });
  PV.el = box;
  return box;
}
function openViewer(p) {
  const kOrder = { '신고당시': 0, '처리결과': 1 };
  const rmap = getMap();
  const list = getList().filter((r) => r.located && r.lat === p.lat && r.lng === p.lng);
  list.sort((a, b) => (a.src === 'my') - (b.src === 'my') || String(a.rn || '').localeCompare(String(b.rn || '')) || (kOrder[a.k] ?? 2) - (kOrder[b.k] ?? 2) || (b.ts || 0) - (a.ts || 0));
  if (!list.length) return;
  const box = pvBuild();
  PV.list = list; PV.i = Math.max(0, list.findIndex((r) => r.id === p.id)); PV.pt = p;
  PV.opener = document.activeElement;
  box.classList.remove('in');
  box.hidden = false;
  rmap.tip.hidden = true; // 사진 창이 말풍선 내용을 다 보여 주므로 겹치지 않게 숨긴다
  pvPaint();
  pvPlace();
  void box.offsetWidth; // 작은 크기에서 시작해 커지도록 한 번 그린 뒤 'in' 을 붙인다
  box.classList.add('in');
  box.querySelector('.pv-x').focus({ preventScroll: true });
}
/** 창을 점 옆에 놓는다: 오른쪽에 자리가 있으면 오른쪽, 없으면 왼쪽, 그래도 없으면 위·아래. 커지는 기준점은 점 자리 */
function pvPlace() {
  const box = PV.el, rmap = getMap();
  if (!box || box.hidden || !rmap || !PV.pt) return;
  const at = rmap.pointPx(PV.pt); if (!at) return;
  const [px, py] = at, [W, H] = rmap.size, m = 8, gap = 14;
  box.style.setProperty('--pv-h', H + 'px');
  const w = box.offsetWidth, h = box.offsetHeight;
  let left, top;
  if (px + gap + w <= W - m) left = px + gap;
  else if (px - gap - w >= m) left = px - gap - w;
  else left = Math.max(m, Math.min(W - w - m, px - w / 2));
  const side = left === px + gap || left === px - gap - w;
  if (side) top = Math.max(m, Math.min(H - h - m, py - h / 2));
  else top = py + gap + h <= H - m ? py + gap : Math.max(m, py - gap - h);
  box.style.left = left + 'px'; box.style.top = top + 'px';
  box.style.transformOrigin = `${px - left}px ${py - top}px`;
  // 점이 지도 밖으로 나가면 창도 숨긴다
  box.classList.toggle('off', px < 0 || py < 0 || px > W || py > H);
}
function closeViewer() {
  if (!PV.el || PV.el.hidden) return;
  PV.el.hidden = true; PV.el.classList.remove('in'); PV.pt = null;
  const back = PV.opener && PV.opener.isConnected && PV.el.contains(document.activeElement) ? PV.opener : null;
  if (back && back.focus) back.focus({ preventScroll: true });
}
function pvGo(d) { if (PV.list.length < 2) return; PV.i = (PV.i + d + PV.list.length) % PV.list.length; pvPaint(); pvPlace(); }
function pvPaint() {
  const box = PV.el, r = PV.list[PV.i]; if (!r) return;
  const n = PV.list.length;
  box.querySelector('.pv-n').textContent = n > 1 ? `${PV.i + 1} / ${n}` : '1장';
  for (const b of box.querySelectorAll('.pv-nav')) b.hidden = n < 2;
  box.querySelector('.pv-title').textContent = r.src === 'my' ? '내 사진' : `신고 ${r.rn}${r.rtype ? ' · ' + r.rtype : ''}`;
  const fig = box.querySelector('.pv-fig');
  const ff = el('div', `pv-ff c-${r.key}`);
  if (r.thumb) {
    if (r.ar) ff.style.setProperty('--ar', String(r.ar));
    const img = el('img'); img.alt = `${r.src === 'my' ? '내가 판정한 사진' : `성동구 신고 ${r.rn} ${KIND[r.k] || ''} 사진`}, 판정 등급 ${GRADES[r.key].name}`; img.decoding = 'async';
    img.addEventListener('load', () => { if (img.naturalWidth) ff.style.setProperty('--ar', String(img.naturalWidth / img.naturalHeight)); pvPlace(); }, { once: true });
    img.src = r.thumb; ff.appendChild(img);
    if (r.box) {
      const [x0, y0, x1, y1] = r.box;
      const bx = el('div', 'bx' + (y0 < 0.12 ? ' flip' : ''));
      bx.style.cssText = `left:${x0 * 100}%;top:${y0 * 100}%;width:${(x1 - x0) * 100}%;height:${(y1 - y0) * 100}%`;
      bx.appendChild(el('span', '', '빗물받이')); ff.appendChild(bx);
    }
  } else {
    ff.classList.add('none');
    ff.appendChild(el('p', 'pv-none', '이 사진은 미리 보기 이미지가 없습니다. 판정 결과만 표시합니다.'));
  }
  const badge = el('span', 'pv-badge'); badge.appendChild(chip(r.key)); badge.append(r.key === 'unknown' ? (r.why ? String(r.why).replace(/\s*\(.*?\)\s*/g, '') : NO_REASON) : DASH_ACTION[r.key]);
  ff.appendChild(badge);
  fig.replaceChildren(ff);
  const dl = box.querySelector('.pv-meta'); dl.replaceChildren();
  const row = (k, v) => { if (v == null || v === '') return; dl.appendChild(el('dt', '', k)); const dd = el('dd'); if (v instanceof Node) dd.appendChild(v); else dd.textContent = v; dl.appendChild(dd); };
  const grade = el('span'); grade.appendChild(chip(r.key)); grade.append(` ${GRADES[r.key].name}` + (r.p != null && r.key !== 'unknown' ? ` · 확률 ${pctText(r.p)}` : ''));
  row('판정', grade);
  row('권장 조치', DASH_ACTION[r.key]);
  row('위험 점수', `${r.risk}` + (r.lvl ? ` · ${RISK_LABEL[r.lvl] || r.lvl}` : ''));
  if (r.src === 'sd') {
    row('신고 번호', String(r.rn));
    row('신고 종류', r.rtype || '공개 목록에 없음');
    row('처리 상태', r.rstat || '공개 목록에 없음');
    row('접수일', r.rdate ? dateText(r.rdate) : '');
    row('사진', `${KIND[r.k] || r.k || ''} · ${dateText(r.d)}`);
  } else row('판정 시각', fmtTime.format(new Date(r.ts)));
  row('주소', r.addr || '');
  row('행정동', r.dong || '');
  if (r.prec === 'dong') row('위치', '대략 위치: 동 중심에 찍음');
}
return { open: openViewer, place: pvPlace, close: closeViewer };
}
const viewer = createViewer(() => rmap, () => sources());
const openViewer = (p) => viewer.open(p), closeViewer = () => viewer.close(), pvPlace = () => viewer.place();

// ───────────── 우선 확인 목록 ─────────────
const wide = window.matchMedia('(min-width: 1200px)');
const queueRows = () => (wide.matches ? 40 : 8); // 넓은 화면에서는 목록 안에서 스크롤한다
function renderQueue() {
  const inS = sources().filter((r) => inScope(r) && V.grades.has(r.key));
  const list = inS.filter((r) => !V.qLoc || r.located).sort(byRisk);
  const rows = list.slice(0, queueRows());
  $('#pq-sub').textContent = `${scopeName()} · ${num(list.length)}장 중 상위 ${rows.length}장`;
  const spots = new Set(inS.filter((r) => r.located).map((r) => r.lat + ',' + r.lng));
  const sum = $('#pq-sum'); sum.replaceChildren();
  const cell = (k, v, u, cls) => { const c = el('div', 'qs1' + (cls ? ' ' + cls : '')); c.appendChild(el('span', 'k', k)); const b = el('b', '', num(v)); b.appendChild(el('em', '', u)); c.appendChild(b); sum.appendChild(c); };
  cell('지도에 찍힌 지점', spots.size, '곳');
  cell('청소 필요 사진', inS.filter((r) => NEED.includes(r.key)).length, '장', 'need');
  cell('위치 미상 사진', inS.filter((r) => !r.located).length, '장', 'mut');
  $('#pq-loc').setAttribute('aria-pressed', String(V.qLoc)); $('#pq-all').setAttribute('aria-pressed', String(!V.qLoc));
  const ol = $('#pq-list'); ol.replaceChildren();
  if (!rows.length) { ol.appendChild(el('li', 'qempty', V.qLoc ? '이 지역에는 위치가 확인된 사진이 없습니다. ‘전체’를 눌러 위치 미상 사진까지 보세요.' : '보여 드릴 사진이 없습니다.')); return; }
  rows.forEach((r, i) => {
    const li = el('li', 'c-' + r.key);
    const btn = el('button', 'qrow'); btn.type = 'button'; btn.dataset.id = r.id;
    btn.appendChild(el('span', 'rk', String(i + 1)));
    const w = el('span', 'qw');
    w.appendChild(el('b', '', r.located ? r.addr : (r.src === 'sd' ? `신고 ${r.rn}` : '내 사진')));
    const bits = [r.located ? (r.dong || '') : '위치 미상', r.src === 'sd' ? (r.located ? `신고 ${r.rn}` : '') : '내 사진', r.src === 'sd' ? `${dateText(r.d)} · ${KIND[r.k] || ''}` : fmtTime.format(new Date(r.ts))].filter(Boolean);
    w.appendChild(el('small', '', bits.join(' · ')));
    btn.appendChild(w);
    btn.appendChild(chip(r.key));
    const sc = el('span', 'qs', String(r.risk)); sc.appendChild(el('small', '', RISK_LABEL[r.lvl] || r.lvl || '')); btn.appendChild(sc);
    btn.setAttribute('aria-label', `${i + 1}순위, ${r.located ? r.addr : '위치 미상'}, 등급 ${GRADES[r.key].name}, 위험 점수 ${r.risk}`);
    btn.addEventListener('click', () => {
      if (r.located) showOnMap(r);
      else { V.sel = null; if (rmap) rmap.selectPoint(null, false); feedFocus(r); markQueue(r.id); }
    });
    li.appendChild(btn); ol.appendChild(li);
  });
  markQueue(V.sel && V.sel.id);
}
function markQueue(id) {
  for (const b of $('#pq-list').querySelectorAll('.qrow')) {
    const on = b.dataset.id === id;
    b.parentElement.classList.toggle('on', on);
    if (on) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
  }
}
$('#pq-loc').addEventListener('click', () => { V.qLoc = true; renderQueue(); });
$('#pq-all').addEventListener('click', () => { V.qLoc = false; renderQueue(); });

function refreshScope() { renderGrade(); renderQueue(); feedReset(); }
function refreshSel() { markQueue(V.sel && V.sel.id); feedReset(); }

// ───────────── 아래 줄 (성동구 전체 기준) ─────────────
function renderFoot(d) {
  const s = d.s, ft = $('#sd-foot'); ft.replaceChildren();
  const cell = (k, v) => { const sp = el('span'); sp.append(k + ' '); sp.appendChild(el('b', '', v)); ft.appendChild(sp); };
  cell('판정한 사진', `${num(s.n)}장`);
  cell('신고', `${num(s.reports)}건`);
  cell('등급 비율 상·중·하·덮개·불가', ORDER.map((k) => Math.round(100 * s.count[k] / s.n)).join(' : '));
  if (s.months.length) cell('사진 기간', `${ymText(s.months[0].ym)}–${ymText(s.months[s.months.length - 1].ym)}`);
  if (d.meta.made) cell('판정한 날', d.meta.made.replace(/-/g, '.'));
  const st = el('span', 'st');
  const locRn = new Set(d.recs.filter((r) => r.located).map((r) => r.rn)).size;
  st.appendChild(el('i'));
  if (d.loc) { st.classList.add('ok'); st.append(`위치 확인 신고 ${num(locRn)}건 · 위치 미상 ${num(s.reports - locRn)}건`); }
  else st.append('위치 자료 없음 · 지도에 성동구 사진 미표시');
  ft.appendChild(st);
  ft.hidden = false;
}

// ───────────── 사진 판독 (저장된 판정 결과를 차례로 다시 보여 준다. 지도에서 고른 지역·지점을 따른다) ─────────────
const SCAN_MS = 1300, HOLD_MS = 3200;
const feed = { list: [], i: -1, timer: 0, paused: reduceMotion.matches, recent: [], dirty: true, active: false, focus: null };

function feedEntry(r) {
  return {
    rec: r, src: r.thumb, key: r.key, box: r.box, prob: r.p, mine: r.src === 'my', ar: r.ar || 0, why: r.why,
    meta: r.src === 'my' ? `내 사진 · ${fmtTime.format(new Date(r.ts))}` + (r.dong ? ` · ${r.dong}` : '')
      : `성동구 신고 ${r.rn} · ${r.dong || '위치 미상'} · ${dateText(r.d)} · ${KIND[r.k] || ''}`,
  };
}
function buildFeed() {
  let pool, label;
  const withThumb = (list) => list.filter((r) => r.thumb);
  if (feed.focus) { pool = [feed.focus]; label = '목록에서 고른 사진'; }
  else if (V.sel) {
    pool = withThumb(sources().filter((r) => r.located && r.lat === V.sel.lat && r.lng === V.sel.lng));
    pool.sort((a, b) => (a.id === V.sel.id ? -1 : (b.id === V.sel.id ? 1 : 0)));
    label = `고른 지점 · ${V.sel.addr || V.sel.dong || ''}`;
  } else {
    pool = withThumb(sources().filter((r) => inScope(r) && V.grades.has(r.key)));
    label = scopeName();
  }
  let fallback = false;
  if (!pool.length) { pool = withThumb(sources()); fallback = true; }
  const mine = pool.filter((r) => r.src === 'my').sort((a, b) => b.ts - a.ts).slice(0, 12);
  const pub = pool.filter((r) => r.src === 'sd').sort(byRisk);
  feed.list = mine.concat(pub).map(feedEntry); feed.dirty = false;
  if (feed.i >= feed.list.length) feed.i = -1;
  $('#pf-sub').textContent = fallback ? `${label}: 미리 보기 사진 없음 · 전체 ${num(feed.list.length)}장` : `${label} · 사진 ${num(feed.list.length)}장`;
}
function feedReset() {
  feed.dirty = true; feed.i = -1; feed.recent = []; feedRecent();
  if (feed.active) feedStart();
}
function feedFocus(r) { feed.focus = r.thumb ? r : null; feedReset(); feed.focus = null; feed.dirty = false; }

function verdictText(e) {
  if (e.key === 'unknown') return (e.why ? e.why.replace(/\s*\(.*?\)\s*/g, '') : NO_REASON);
  return DASH_ACTION[e.key] + (e.prob != null ? ` · 확률 ${pctText(e.prob)}` : '');
}

function feedPaint(scan) {
  const e = feed.list[feed.i]; const view = $('#pf-view');
  const loc = $('#pf-locate');
  if (!e) { view.replaceChildren(el('p', 'fempty', '보여 드릴 사진이 없습니다.')); $('#pf-meta').textContent = ''; loc.hidden = true; return; }
  const ff = el('div', `ff c-${e.key}` + (scan ? '' : ' on'));
  if (e.ar) ff.style.setProperty('--ar', String(e.ar));
  const img = el('img'); img.alt = `${e.mine ? '내가 판정한 사진' : '성동구 신고 사진'}, 판정 등급 ${GRADES[e.key].name}`; img.decoding = 'async';
  img.addEventListener('load', () => { if (img.naturalWidth) ff.style.setProperty('--ar', String(img.naturalWidth / img.naturalHeight)); }, { once: true });
  img.src = e.src; ff.appendChild(img);
  if (e.box) {
    const [x0, y0, x1, y1] = e.box;
    const bx = el('div', 'bx' + (y0 < 0.12 ? ' flip' : ''));
    bx.style.cssText = `left:${x0 * 100}%;top:${y0 * 100}%;width:${(x1 - x0) * 100}%;height:${(y1 - y0) * 100}%`;
    bx.appendChild(el('span', '', '빗물받이')); ff.appendChild(bx);
  }
  if (e.mine) ff.appendChild(el('span', 'mine', '내 사진'));
  ff.appendChild(el('span', 'ftag' + (scan ? ' scan' : ''), scan ? '판독 중…' : '판독 완료'));
  const vs = el('div', 'vs');
  if (scan) vs.appendChild(el('span', '', '판정 결과 여는 중…'));
  else { vs.appendChild(el('b', '', GRADES[e.key].name)); vs.appendChild(el('span', '', verdictText(e))); }
  ff.appendChild(vs);
  if (scan) ff.appendChild(el('i', 'pbar'));
  view.replaceChildren(ff);
  $('#pf-meta').textContent = `${feed.i + 1} / ${feed.list.length} · ${e.meta}`;
  loc.hidden = !(e.rec && e.rec.located && rmap);
}
$('#pf-locate').addEventListener('click', () => { const e = feed.list[feed.i]; if (e && e.rec) showOnMap(e.rec); });

function feedRecent() {
  const tb = $('#pf-recent'); tb.replaceChildren();
  for (const e of feed.recent) {
    const t = el('div', 'tf c-' + e.key);
    const img = el('img'); img.alt = ''; img.loading = 'lazy'; img.src = e.src; t.appendChild(img);
    t.appendChild(el('b', '', GRADES[e.key].name + (e.prob != null && e.key !== 'unknown' ? ` ${pctText(e.prob)}` : '')));
    if (e.mine) t.appendChild(el('span', 'mine', '내 사진'));
    tb.appendChild(t);
  }
}

function feedStep() {
  clearTimeout(feed.timer);
  if (!feed.list.length) { feedPaint(false); return; }
  const prev = feed.list[feed.i];
  if (prev && feed.list.length > 1) { feed.recent.unshift(prev); feed.recent.length = Math.min(feed.recent.length, 3); feedRecent(); }
  feed.i = (feed.i + 1) % feed.list.length;
  const animate = !reduceMotion.matches;
  feedPaint(animate);
  const reveal = () => { feedPaint(false); if (!feed.paused && feed.active && feed.list.length > 1) feed.timer = setTimeout(feedStep, HOLD_MS); };
  if (animate) feed.timer = setTimeout(reveal, SCAN_MS); else reveal();
}
function feedStart() {
  feed.active = true;
  if (feed.dirty) buildFeed();
  syncToggle();
  if (feed.i < 0 || feed.i >= feed.list.length) { feed.i = -1; feedStep(); return; }
  clearTimeout(feed.timer);
  feedPaint(false);
  if (!feed.paused) feed.timer = setTimeout(feedStep, HOLD_MS);
}
function feedStop() { feed.active = false; clearTimeout(feed.timer); }
function syncToggle() {
  const b = $('#pf-toggle');
  b.textContent = feed.paused ? '재생' : '멈춤';
  b.setAttribute('aria-pressed', String(feed.paused));
  b.setAttribute('aria-label', feed.paused ? '사진 자동 넘김 다시 시작' : '사진 자동 넘김 멈춤');
}
$('#pf-toggle').addEventListener('click', () => {
  feed.paused = !feed.paused; syncToggle();
  clearTimeout(feed.timer);
  if (!feed.paused && feed.active) feed.timer = setTimeout(feedStep, 600);
});
$('#pf-next').addEventListener('click', () => { feedStep(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(feed.timer);
  else if (feed.active && !feed.paused) { clearTimeout(feed.timer); feed.timer = setTimeout(feedStep, 1200); }
});

function fillHeader() {
  if (!sd) return;
  const n = num(sd.s.n);
  $('#tab-sd-n').textContent = n;
  $('#src-n').textContent = n;
  $('#dash-caption').textContent = `성동구 주민 신고 사진 ${n}장을 이 모델이 판정한 결과입니다. 실제 차량 영상의 판독 결과가 아닙니다.`;
  const a = mapAttribution(sd.mapIndex, sd.loc);
  if (a) $('#src-map').textContent = a;
  if (!sd.loc) $('#src-loc').textContent = '신고 위치 자료가 없어 지도에 성동구 사진을 찍지 않았습니다';
}

let sdDrawn = false;
async function renderSd() {
  const msg = $('#sd-msg'), grid = $('#sd-grid');
  if (!sdDrawn) {
    msg.hidden = false; msg.textContent = '자료를 불러오는 중입니다…';
    try { await loadSd(); } catch (e) {
      msg.replaceChildren(el('span', '', `대시보드 자료를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요. (${String((e && e.message) || e)}) `));
      const b = el('button', 'kbtn', '다시 시도'); b.type = 'button'; b.addEventListener('click', renderSd); msg.appendChild(b);
      return;
    }
    const s = sd.s;
    fillHeader();
    aggregateRegions(); renderFilters(); renderMapHead();
    renderGrade(); renderQueue(); renderCompare(s); renderMonths(s); renderUnknown(s); renderAgree(s); renderFoot(sd);
    feed.dirty = true; sdDrawn = true;
  }
  msg.hidden = true; grid.hidden = false; $('#sd-more').hidden = false;
  initMap();
  if (currentSub === 'sd' && !$('#view-dash').hidden) feedStart();
}
/** 내 기록이 바뀌면 지도·목록에 다시 넣는다 */
function syncMine() {
  myRecs = myItems.map(myRecord);
  if (!sdDrawn) return;
  if (V.sel && V.sel.src === 'my') V.sel = null;
  aggregateRegions(); renderFilters(); renderMapHead();
  if (rmap) { rmap.setPoints(mapPoints()); rmap.paint(); }
  if (layers) layers.refresh();
  renderGrade(); renderQueue(); feed.dirty = true;
}

// ───────────── 현재 시각 (관제 화면 머리) ─────────────
let clockTimer = 0;
const clockFmt = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
function tick() { $('#dash-clock').textContent = clockFmt.format(new Date()); }
function clockOn() { clearInterval(clockTimer); tick(); clockTimer = setInterval(tick, 1000); }
function clockOff() { clearInterval(clockTimer); }

// ───────────── 내가 판정한 사진 ─────────────
const detailEl = $('#detail'), detailBody = $('#detail-body');
let myItems = [], selectedId = null, lastFocus = null;

const sorted = (list) => list.slice().sort((a, b) => (b.risk.score - a.risk.score) || (b.ts - a.ts));
async function loadMine() {
  try { myItems = sorted(await allItems()); } catch { myItems = []; }
  $('#tab-my-n').textContent = num(myItems.length);
  syncMine();
  return myItems;
}

async function renderMy() {
  await loadMine();
  const items = myItems, n = items.length;
  $('#dash-empty').hidden = n > 0; $('#dash-body').hidden = n === 0; $('#btn-clear').hidden = n === 0;
  if (!n) { selectedId = null; paintDetail(); return; }
  const count = zero();
  for (const it of items) count[it.gradeKey] = (count[it.gradeKey] || 0) + 1;
  const need = NEED.reduce((s, k) => s + count[k], 0);

  const tiles = $('#tiles'); tiles.replaceChildren();
  const tile = (cls, k, v, sub) => {
    const t = el('div', 'tile ' + cls);
    const kk = el('div', 'k'); kk.append(k); t.appendChild(kk);
    const nn = el('div', 'n', num(v)); nn.appendChild(el('small', '', '장')); t.appendChild(nn);
    if (sub) t.appendChild(el('div', 's', sub));
    tiles.appendChild(t);
  };
  tile('big', '내가 판정한 사진', n, '이 기기에만 저장');
  tile('need', '청소 필요', need, '상 + 중 + 덮개');
  for (const k of ORDER) {
    const t = el('div', `tile grade c-${k}`);
    const kk = el('div', 'k'); kk.appendChild(chip(k)); t.appendChild(kk);
    const nn = el('div', 'n', num(count[k])); nn.appendChild(el('small', '', '장')); t.appendChild(nn);
    tiles.appendChild(t);
  }

  const bar = $('#dist-bar'), legend = $('#dist-legend');
  const fresh = stackedBar(count, n, '내가 판정한 사진 등급 분포');
  bar.replaceChildren(...fresh.childNodes); bar.setAttribute('aria-label', fresh.getAttribute('aria-label'));
  legend.replaceChildren();
  for (const k of ORDER) {
    const li = el('li', 'c-' + k); li.appendChild(el('i')); li.append(GRADES[k].name + ' ');
    li.appendChild(el('b', '', `${num(count[k])}장`)); li.append(` (${share(count[k], n)})`);
    legend.appendChild(li);
  }

  const tb = $('#plist'); tb.replaceChildren();
  items.forEach((it, i) => {
    const g = GRADES[it.gradeKey] || GRADES.unknown;
    const tr = el('tr'); tr.dataset.id = it.id;
    tr.appendChild(el('td', 'c-rank', String(i + 1)));
    const tdP = el('td', 'c-photo'); const btn = el('button', 'thumb-btn'); btn.type = 'button';
    btn.setAttribute('aria-label', `${i + 1}순위, 등급 ${g.name}, 위험 점수 ${it.risk.score}점 결과 열기`);
    const im = el('img'); im.src = it.thumb; im.alt = ''; im.loading = 'lazy'; btn.appendChild(im); tdP.appendChild(btn); tr.appendChild(tdP);
    const tdG = el('td', 'c-grade'); tdG.appendChild(chip(it.gradeKey)); tr.appendChild(tdG);
    const tdS = el('td', 'c-score', String(it.risk.score)); tdS.appendChild(el('small', '', RISK_LABEL[it.risk.level] || it.risk.level)); tr.appendChild(tdS);
    tr.appendChild(el('td', 'c-time', fmtTime.format(new Date(it.ts))));
    tr.addEventListener('click', () => openDetail(it.id, btn));
    tb.appendChild(tr);
  });

  if (selectedId != null && !items.some((x) => x.id === selectedId)) selectedId = null;
  if (desktop.matches && selectedId == null) selectedId = items[0].id;
  paintDetail();
}

function paintDetail() {
  const it = myItems.find((x) => x.id === selectedId);
  for (const tr of $('#plist').children) tr.setAttribute('aria-selected', String(Number(tr.dataset.id) === selectedId));
  detailEl.classList.toggle('none', !it);
  if (!it) {
    detailEl.hidden = true;
    detailBody.replaceChildren(el('p', 'detail-hint', '목록에서 사진을 고르면 판정 결과가 여기에 표시됩니다.'));
    document.body.style.overflow = '';
    return;
  }
  renderResult(detailBody, it, {});
  detailEl.hidden = false;
  document.body.style.overflow = desktop.matches ? '' : 'hidden';
}
function openDetail(id, opener) {
  selectedId = id; lastFocus = opener || null; paintDetail();
  if (!desktop.matches) { detailEl.scrollTop = 0; $('#detail-close').focus(); }
}
function closeDetail(silent) {
  if (desktop.matches && !silent) return;
  const had = selectedId != null;
  if (!desktop.matches || silent) { if (!desktop.matches) selectedId = null; detailEl.hidden = true; document.body.style.overflow = ''; }
  if (!desktop.matches) for (const tr of $('#plist').children) tr.setAttribute('aria-selected', 'false');
  if (had && !silent && lastFocus && lastFocus.isConnected) lastFocus.focus();
}
$('#detail-close').addEventListener('click', () => closeDetail(false));
detailEl.addEventListener('click', (e) => { if (e.target === detailEl) closeDetail(false); });
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !detailEl.hidden) closeDetail(false); });
$('#detail-delete').addEventListener('click', async () => {
  if (selectedId == null) return;
  if (!window.confirm('이 기록을 삭제할까요? 되돌릴 수 없습니다.')) return;
  await deleteItem(selectedId); selectedId = null; document.body.style.overflow = '';
  await renderMy();
});
$('#btn-clear').addEventListener('click', async () => {
  if (!window.confirm(`이 기기에 저장된 판정 기록 ${myItems.length}건을 모두 삭제할까요? 되돌릴 수 없습니다.`)) return;
  await clearItems(); selectedId = null; document.body.style.overflow = '';
  await renderMy();
});
wide.addEventListener('change', () => { if (sdDrawn) renderQueue(); });
desktop.addEventListener('change', () => { if (!$('#view-dash').hidden && currentSub === 'my') renderMy(); else document.body.style.overflow = ''; });

// ───────────── 탭 전환 (app.js 가 부른다) ─────────────
let currentSub = 'sd';
const tabSd = $('#tab-sd'), tabMy = $('#tab-my');
for (const [btn, hash] of [[tabSd, '#dash'], [tabMy, '#mine']]) {
  btn.addEventListener('click', () => { if (location.hash !== hash) location.hash = hash; });
  btn.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const other = btn === tabSd ? tabMy : tabSd; other.focus(); other.click();
  });
}

export async function showDash(sub = 'sd') {
  currentSub = sub === 'my' ? 'my' : 'sd';
  const my = currentSub === 'my';
  tabSd.setAttribute('aria-selected', String(!my)); tabSd.tabIndex = my ? -1 : 0;
  tabMy.setAttribute('aria-selected', String(my)); tabMy.tabIndex = my ? 0 : -1;
  $('#dash-sd').hidden = my; $('#dash-my').hidden = !my;
  $('#view-dash').dataset.sub = currentSub;
  clockOn();
  if (my) { feedStop(); closeDetail(true); loadSd().then(fillHeader, () => {}); await renderMy(); }
  else { closeDetail(true); await loadMine(); await renderSd(); }
}
export function hideDash() { feedStop(); closeDetail(true); closeViewer(); clockOff(); }
/** 새 사진을 판정해 기록했을 때(또는 위치를 바꿨을 때): 탭의 개수와 지도·판독 목록을 새로 만든다 */
export function noteNewItem() { loadMine().catch(() => {}); }

loadMine().catch(() => {});
