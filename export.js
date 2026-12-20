// 장소 목록 내보내기: CSV(엑셀) · 작업지시서 인쇄(A4, 흑백).
// 넣는 것: 주소 · 동 · 등급 · 사진 수 · 신고 수 · 좌표 · 방문 순서. 신고인 이름·연락처·신고 내용은 넣지 않는다 (자료에도 없다).
//
// places: data.js 의 장소(loadSd().places, 우선순위 순) 또는 그 일부. 장소가 아닌 사진 기록(sdRecord·myRecord)도 받는다.
// opts.route: layers.js/routes.js 의 planRoute 결과 { order: [{ stop: { items: [{ rec }] }, km, min }], km }
//   (mapview.js 의 M.route). 주면 '방문 순서'를 채우고, 작업지시서는 방문 순서대로 줄을 세운다.
import { GRADES } from './ui.js';

const KAKAO = (lat, lng) => `https://map.kakao.com/link/to/${encodeURIComponent('빗물받이')},${(+lat).toFixed(6)},${(+lng).toFixed(6)}`;
const nfc = (t) => String(t == null ? '' : t).normalize('NFC');
const num = (v) => (v == null || v === '' || !Number.isFinite(+v) ? null : +v);
const gradeName = (k) => (GRADES[k] ? GRADES[k].name : '');
const pad = (n) => String(n).padStart(2, '0');
const today = (d = new Date()) => `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} (${'일월화수목금토'[d.getDay()]})`;
const stamp = (d = new Date()) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;

/** 주소 (앞의 '서울특별시'는 뺀다). 주소가 없으면 동, 그것도 없으면 빈칸 */
function addrOf(p) {
  const a = nfc(p.addr || (p.rep && p.rep.addr) || '').replace(/^서울특별시\s*/, '').trim();
  if (a) return a;
  if (p.loc) return [p.loc.sgg, p.loc.dong].filter(Boolean).map(nfc).join(' ');
  return nfc(p.dong);
}
const dongOf = (p) => nfc(p.dong || (p.rep && p.rep.dong) || (p.loc && p.loc.dong) || '');
const photosOf = (p) => num(p.photos != null ? p.photos : Array.isArray(p.at) ? p.at.length : 1);
const reportsOf = (p) => num(p.reports != null ? p.reports : p.rns instanceof Set ? p.rns.size : p.rn ? 1 : null);
const latOf = (p) => num(p.lat != null ? p.lat : p.rep && p.rep.lat);
const lngOf = (p) => num(p.lng != null ? p.lng : p.rep && p.rep.lng);

/** route → Map(장소 → 방문 순서 1, 2, …). 같은 교차로에 묶인 장소는 같은 번호 */
export function visitOrder(route) {
  const m = new Map();
  const order = route && Array.isArray(route.order) ? route.order : [];
  order.forEach((o, i) => {
    const items = (o && o.stop && o.stop.items) || [];
    for (const it of items) { const rec = it && (it.rec || it); if (rec && !m.has(rec)) m.set(rec, i + 1); }
  });
  return m;
}

function rowsOf(places, opts = {}) {
  const list = Array.isArray(places) ? places.filter(Boolean) : [];
  const visit = visitOrder(opts.route);
  return list.map((p, i) => {
    const lat = latOf(p), lng = lngOf(p);
    return {
      rank: i + 1, addr: addrOf(p), dong: dongOf(p), grade: gradeName(p.key), key: p.key || '',
      photos: photosOf(p), reports: reportsOf(p), lat, lng,
      visit: visit.get(p) || (num(p.visit) || null),
      kakao: lat != null && lng != null ? KAKAO(lat, lng) : '',
      place: p,
    };
  });
}

// ───────────── CSV ─────────────
export const CSV_COLUMNS = ['순위', '주소', '동', '등급', '사진 수', '이 주소 신고 수', '위도', '경도', '방문 순서', '카카오맵 링크'];

function cell(v) {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  let s = nfc(v).replace(/\r\n?/g, '\n');
  if (/^(?:\s*[=+\-@]|[\t\r\n])/.test(s)) s = "'" + s;           // 엑셀 수식으로 읽히지 않게 (앞 공백·줄바꿈 뒤의 = 도)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** places → CSV 문자열 (UTF-8 BOM 포함, 줄바꿈 CRLF: 엑셀에서 한글이 깨지지 않는다) */
export function toCSV(places, opts = {}) {
  const lines = [CSV_COLUMNS.map(cell).join(',')];
  for (const r of rowsOf(places, opts)) {
    lines.push([
      r.rank, r.addr, r.dong, r.grade, r.photos, r.reports,
      r.lat != null ? +r.lat.toFixed(6) : null, r.lng != null ? +r.lng.toFixed(6) : null,
      r.visit, r.kakao,
    ].map(cell).join(','));
  }
  return '﻿' + lines.join('\r\n') + '\r\n';
}

/** CSV 파일로 내려받기. 반환: 파일 이름 */
export function downloadCSV(places, filename, opts = {}) {
  const name = (filename || `달빗_장소목록_${stamp()}`).replace(/[\\/:*?"<>|]+/g, '_').replace(/(\.csv)?$/i, '.csv');
  const blob = new Blob([toCSV(places, opts)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener'; a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
  return name;
}

// ───────────── 작업지시서 ─────────────
const esc = (s) => nfc(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * 작업지시서 HTML (A4 세로, 흑백 인쇄용).
 * opts: { route, all(경로가 있어도 경로 밖 장소까지 넣기), title, date(Date|문자열), km, note, start(출발지 이름) }
 */
export function workOrderHTML(places, opts = {}) {
  let rows = rowsOf(places, opts);
  const hasRoute = !!(opts.route && Array.isArray(opts.route.order) && opts.route.order.length);
  if (hasRoute) {
    // 경로가 있으면 경로에 든 장소만 방문 순서대로 (opts.all 이면 경로 밖 장소를 순번 빈칸으로 뒤에)
    if (!opts.all) rows = rows.filter((r) => r.visit);
    rows = rows.slice().sort((a, b) => (a.visit || 1e9) - (b.visit || 1e9) || a.rank - b.rank);
  }
  const visits = hasRoute ? opts.route.order.length : rows.length;
  const kmV = num(opts.km != null ? opts.km : opts.route && opts.route.km);
  const date = opts.date instanceof Date ? today(opts.date) : (opts.date ? nfc(opts.date) : today()); // 쓰는 곳에서 한 번만 esc
  const title = esc(opts.title || '빗물받이 청소 작업지시서');
  const count = (k) => rows.filter((r) => r.key === k).length;
  const mix = ['high', 'mid', 'capped', 'low', 'unknown'].map((k) => [gradeName(k), count(k)]).filter(([, n]) => n).map(([g, n]) => `${g} ${n}`).join(' · ');

  const body = rows.map((r) => `
      <tr>
        <td class="c n">${hasRoute ? (r.visit || '') : r.rank}</td>
        <td class="addr">${esc(r.addr) || '<span class="muted">주소 없음</span>'}${r.lat != null && r.lng != null ? `<div class="ll">${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}</div>` : ''}</td>
        <td class="c">${esc(r.dong)}</td>
        <td class="c"><span class="g g-${esc(r.key)}">${esc(r.grade) || '-'}</span></td>
        <td class="c chk"><span class="box" aria-label="확인">☐</span></td>
        <td class="memo"></td>
      </tr>`).join('');

  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8">
<title>${title} ${esc(date)}</title>
<style>
  @page { size: A4 portrait; margin: 12mm 11mm 14mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: #fff; color: #000; }
  body { font-family: "Pretendard", "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif; font-size: 10.5pt; line-height: 1.35;
    -webkit-print-color-adjust: exact; print-color-adjust: exact; word-break: keep-all; }
  .sheet { max-width: 188mm; margin: 0 auto; padding: 6mm 0; }
  header { display: flex; align-items: flex-end; justify-content: space-between; gap: 6mm; border-bottom: 2px solid #000; padding-bottom: 3mm; }
  h1 { font-size: 17pt; margin: 0; letter-spacing: -.02em; }
  .sub { font-size: 9.5pt; margin-top: 1mm; }
  .sign { display: grid; grid-template-columns: repeat(2, 22mm); border: 1px solid #000; font-size: 8.5pt; text-align: center; }
  .sign div { border-left: 1px solid #000; } .sign div:first-child { border-left: 0; }
  .sign b { display: block; border-bottom: 1px solid #000; padding: .6mm 0; font-weight: 600; }
  .sign i { display: block; height: 12mm; }
  dl.meta { display: grid; grid-template-columns: repeat(4, 1fr); margin: 3mm 0; border: 1px solid #000; }
  dl.meta div { padding: 1.6mm 2.4mm; border-left: 1px solid #000; } dl.meta div:first-child { border-left: 0; }
  dt { font-size: 8.5pt; } dd { margin: 0; font-size: 12pt; font-weight: 700; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  thead { display: table-header-group; } tr { break-inside: avoid; page-break-inside: avoid; }
  th, td { border: 1px solid #000; padding: 1.8mm 1.6mm; vertical-align: middle; }
  th { font-size: 9pt; font-weight: 700; background: #e9e9e9; }
  .c { text-align: center; } .n { font-weight: 700; font-size: 11pt; }
  .addr { font-weight: 600; } .ll { font-weight: 400; font-size: 7.5pt; margin-top: .4mm; font-variant-numeric: tabular-nums; }
  .muted { font-weight: 400; color: #555; }
  .g { display: inline-block; min-width: 9mm; padding: .2mm 1.2mm; border: 1px solid #000; border-radius: 1mm; font-weight: 700; font-size: 9.5pt; }
  .g-high { background: #000; color: #fff; } .g-mid { border-width: 2px; } .g-capped { border-style: dashed; }
  .box { font-size: 15pt; line-height: 1; }
  .memo { height: 11mm; }
  footer { margin-top: 3mm; font-size: 8.5pt; display: flex; justify-content: space-between; gap: 4mm; }
  .bar { display: none; }
  @media screen {
    body { background: #f2f2f2; }
    .sheet { background: #fff; padding: 10mm 11mm; margin: 6mm auto; box-shadow: 0 1px 6px rgba(0,0,0,.15); }
    .bar { display: flex; gap: 8px; justify-content: center; padding: 10px; position: sticky; top: 0; background: #f2f2f2; }
    .bar button { font: inherit; font-weight: 700; padding: 8px 18px; border: 1px solid #000; border-radius: 8px; background: #fff; cursor: pointer; }
  }
</style></head>
<body>
<div class="bar"><button type="button" onclick="print()">인쇄</button><button type="button" onclick="close()">닫기</button></div>
<div class="sheet">
  <header>
    <div>
      <h1>${title}</h1>
      <div class="sub">성동구 · 달빗 AI 판정 기준${hasRoute ? ' · 추천 경로 순서' : ' · 우선순위 순서'}${opts.start ? ` · 출발 ${esc(opts.start)}` : ''}</div>
    </div>
    <div class="sign"><div><b>작업자</b><i></i></div><div><b>확인</b><i></i></div></div>
  </header>
  <dl class="meta">
    <div><dt>날짜</dt><dd>${esc(date)}</dd></div>
    <div><dt>방문</dt><dd>${visits}곳</dd></div>
    <div><dt>거리</dt><dd>${kmV != null ? kmV.toFixed(1) + ' km' : '-'}</dd></div>
    <div><dt>등급</dt><dd style="font-size:10pt">${esc(mix) || '-'}</dd></div>
  </dl>
  <table>
    <colgroup><col style="width:11mm"><col><col style="width:24mm"><col style="width:17mm"><col style="width:13mm"><col style="width:38mm"></colgroup>
    <thead><tr><th>순서</th><th>주소</th><th>동</th><th>등급</th><th>확인</th><th>비고</th></tr></thead>
    <tbody>${body || '<tr class="empty"><td colspan="6" class="c">장소가 없습니다</td></tr>'}</tbody>
  </table>
  <footer><span>등급: 상 = 우선 청소 · 중 = 정기 청소 · 덮개 = 덮개 제거 · 하 = 유지 · 판단 불가 = 현장 확인</span><span>${esc(opts.note || '')}</span></footer>
</div>
</body></html>`;
}

/**
 * 작업지시서 인쇄. 기본: 숨긴 iframe 에 문서를 만들고 print() (iPhone·iPad 는 새 창: iframe 인쇄가 바깥 화면을 찍는다).
 * opts: workOrderHTML 의 opts + { target: 'auto' | 'iframe' | 'window', print: false(문서만 만들기) }
 * 반환: { doc, win, frame, rows } — 문서를 확인하거나 닫을 때 쓴다
 */
export function printWorkOrder(places, opts = {}) {
  const html = workOrderHTML(places, opts);
  const iOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const target = opts.target === 'window' || opts.target === 'iframe' ? opts.target : (iOS ? 'window' : 'iframe');
  const doPrint = opts.print !== false;

  if (target === 'window') {
    const win = window.open('', '_blank');
    if (win) {
      win.document.open(); win.document.write(html); win.document.close();
      if (doPrint) setTimeout(() => { try { win.focus(); win.print(); } catch { /* 창의 인쇄 버튼으로 */ } }, 250);
      return { doc: win.document, win, frame: null, rows: win.document.querySelectorAll("tbody tr:not(.empty)").length };
    }
    // 팝업이 막히면 iframe 으로
  }
  document.querySelectorAll('iframe[data-dalbit-print]').forEach((f) => f.remove());
  const frame = document.createElement('iframe');
  frame.dataset.dalbitPrint = '';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  const win = frame.contentWindow, doc = win.document;
  doc.open(); doc.write(html); doc.close();
  const cleanup = () => setTimeout(() => frame.remove(), 500);
  if (doPrint) {
    win.addEventListener('afterprint', cleanup, { once: true });
    setTimeout(() => { try { win.focus(); win.print(); } catch { cleanup(); } }, 100);
  }
  return { doc, win, frame, rows: doc.querySelectorAll("tbody tr:not(.empty)").length };
}
