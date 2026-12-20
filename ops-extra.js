// 관제 대시보드 보조 계산 (화면 없이 쓰는 함수들)
//  - 권역별 자동 배정안: 미배정 상·중을 지도 위치로 3묶음(차량 수)으로 나눈다. 묶음 크기는 거의 같게.
//  - 도상훈련용 가상 강수: 실제 예보가 아닌 모의 값. 저장·내보내기에는 쓰지 않는다 (ops.js 는 fcReal 만 보고서에 쓴다).
//  - 보고용 요약(A4 1쪽) HTML · 붙여 넣기용 글.
import { summarize } from './ops-rain.js';

const M_LAT = 110540;
const mLng = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);

/**
 * 장소를 k 묶음으로. 무게중심을 기준으로 각도 순으로 세운 뒤, 크기가 거의 같은 연속 구간으로 자르고
 * (시작점을 하나씩 돌려 보며) 묶음 안 거리 제곱합이 가장 작은 자르기를 고른다. 같은 입력이면 같은 결과.
 * 반환: 묶음 배열 (묶음 중심의 경도 순 = 서쪽부터)
 */
export function splitByArea(places, k = 3) {
  const pts = places.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (!pts.length) return Array.from({ length: k }, () => []);
  if (pts.length <= k) return Array.from({ length: k }, (_, i) => (pts[i] ? [pts[i]] : []));
  const lat0 = pts.reduce((s, p) => s + p.lat, 0) / pts.length, lng0 = pts.reduce((s, p) => s + p.lng, 0) / pts.length;
  const xy = (p) => [(p.lng - lng0) * mLng(lat0), (p.lat - lat0) * M_LAT];
  const items = pts.map((p) => { const [x, y] = xy(p); return { p, x, y, a: Math.atan2(y, x) }; })
    .sort((a, b) => a.a - b.a || a.p.addr.localeCompare(b.p.addr));
  const n = items.length;
  const sizes = Array.from({ length: k }, (_, i) => Math.floor(n / k) + (i < n % k ? 1 : 0));
  let best = null, bestCost = Infinity;
  for (let r = 0; r < n; r++) {
    const groups = []; let off = r;
    for (const sz of sizes) { const g = []; for (let i = 0; i < sz; i++) g.push(items[(off + i) % n]); off += sz; groups.push(g); }
    let cost = 0;
    for (const g of groups) {
      if (!g.length) continue;
      const cx = g.reduce((s, q) => s + q.x, 0) / g.length, cy = g.reduce((s, q) => s + q.y, 0) / g.length;
      for (const q of g) cost += (q.x - cx) ** 2 + (q.y - cy) ** 2;
    }
    if (cost < bestCost - 1e-6) { bestCost = cost; best = groups; }
  }
  const cxOf = (g) => (g.length ? g.reduce((s, q) => s + q.x, 0) / g.length : Infinity);
  return best.slice().sort((a, b) => cxOf(a) - cxOf(b)).map((g) => g.map((q) => q.p));
}

// ── 도상훈련용 가상 강수 ──
export const MOCK = Object.freeze({
  warn: Object.freeze({ id: 'warn', name: '모의 주의', peak: 20, desc: '최대 시간당 20mm (가상)' }),
  danger: Object.freeze({ id: 'danger', name: '모의 위험', peak: 35, desc: '최대 시간당 35mm · 3시간 100mm 넘음 (가상)' }),
});
export const MOCK_NOTE = '도상훈련용 가상 강수 · 실제 기상 예보 아님';
const PATTERN = {
  warn: [0, 0.5, 3, 9, 20, 17, 12, 6, 2, 0.5],
  danger: [0.5, 3, 12, 35, 35, 30, 16, 7, 2, 0.5],
};
const hourStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T${String(d.getHours()).padStart(2, '0')}:00`;
/** 가상 강수 예보 (ops-rain summarize 와 같은 모양 + mock: true). 지금 시각부터 24시간 */
export function mockForecast(level) {
  const pat = PATTERN[level]; if (!pat) return null;
  const base = new Date(); base.setMinutes(0, 0, 0);
  const time = [], precipitation = [], prob = [];
  for (let i = -1; i <= 24; i++) {
    const d = new Date(base.getTime() + i * 3600e3);
    time.push(hourStr(d));
    const j = i - 2; // 2시간 뒤부터 비가 온다
    const mm = i <= 0 ? (level === 'danger' ? 1.5 : 0.5) : (j >= 0 && j < pat.length ? pat[j] : 0);
    precipitation.push(mm); prob.push(mm > 0 ? 90 : 20);
  }
  const s = summarize({ time, precipitation, precipitation_probability: prob }, hourStr(base));
  return { ...s, at: Date.now(), mock: level, mockName: MOCK[level].name };
}

/** 단계별 상황실 행동 (cond: ops.js COND 이름 · act: 화면 동작) */
export const DRILL_STEPS = {
  warn: [
    { id: 'w1', t: '상 등급 미배정 장소를 차량에 배정', cond: 'hiWait' },
    { id: 'w2', t: '여러 날 신고된 지역 먼저 순찰', cond: 'multi' },
    { id: 'w3', t: '덮개 설치 구간 목적 확인 (강수 때 개방 안내)', cond: 'capped' },
    { id: 'w4', t: '차량별 경로 확인 · 작업지시서 출력', act: 'route' },
  ],
  danger: [
    { id: 'd1', t: '상 등급 점검 전 장소 전부 우선 배정', cond: 'hiOpen' },
    { id: 'd2', t: '여러 날 신고된 지역 우선 순찰', cond: 'multi' },
    { id: 'd3', t: '덮개 설치 구간 개방·목적 확인', cond: 'capped' },
    { id: 'd4', t: '판단 불가 장소 현장 확인', cond: 'unknown' },
    { id: 'd5', t: '3대 경로를 한 지도에서 비교해 과부하 조정', act: 'compare' },
  ],
};

// ── 보고용 요약 ──
const esc = (s) => String(s == null ? '' : s).normalize('NFC').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/**
 * r: { title, created, cycle, asOf, target, done, asg, wait, cars: [{ car, a, d, km?, min? }], top: [{ addr, dong, st }],
 *      capped: n, unknown: n, rain: '강수 요약 문구(실제 예보만)', notes: n, note,
 *      fu?: { revisit, transfer, check, carried } (현장 결과 보류 · 이월 수) }
 */
const fuText = (f) => `주차로 재방문 ${f.revisit}곳 · 파손 이관 ${f.transfer}곳 · 추가 확인 ${f.check}곳 · 이전 주기 이월 ${f.carried}곳`;
export function reportText(r) {
  const pct = r.target ? Math.round((100 * r.done) / r.target) : 0;
  const L = [];
  L.push(`[${r.title}] ${r.created}`);
  L.push(`- 점검 주기: ${r.cycle} · 자료 기준 ${r.asOf}`);
  L.push(`- 상·중 ${r.target}곳: 점검 완료 ${r.done}곳(${pct}%) · 점검 배정 ${r.asg}곳 · 미배정 ${r.wait}곳`);
  L.push(`- 차량: ${r.cars.map((c) => `${c.car} 배정 ${c.a}·완료 ${c.d}`).join(' / ')}`);
  if (r.top.length) L.push(`- 완료 전 상 등급 우선 ${r.top.length}곳: ${r.top.map((t) => t.addr).join(', ')}`);
  L.push(`- 덮개(설치 목적 확인) 점검 전 ${r.capped}곳 · 판단 불가 ${r.unknown}곳 · 현장 메모 ${r.notes}곳`);
  if (r.fu) L.push(`- 현장 결과 보류: ${fuText(r.fu)}`);
  L.push(`- 강수: ${r.rain}`);
  L.push(`※ ${r.note}`);
  return L.join('\n');
}
export function reportHTML(r) {
  const pct = r.target ? Math.round((100 * r.done) / r.target) : 0;
  const carRows = r.cars.map((c) => `<tr><th>${esc(c.car)}</th><td>${c.a}</td><td>${c.d}</td><td>${c.a + c.d ? Math.round((100 * c.d) / (c.a + c.d)) + '%' : '-'}</td></tr>`).join('');
  const topRows = r.top.length ? r.top.map((t, i) => `<tr><td class="c">${i + 1}</td><td>${esc(t.addr)}</td><td>${esc(t.dong)}</td><td>${esc(t.st)}</td></tr>`).join('') : '<tr><td colspan="4" class="c">없음</td></tr>';
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(r.title)} ${esc(r.created)}</title>
<style>
  @page { size: A4 portrait; margin: 14mm 14mm 16mm; }
  * { box-sizing: border-box; } html, body { margin: 0; background: #fff; color: #000; }
  body { font-family: "Pretendard", "Noto Sans KR", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif; font-size: 10.5pt; line-height: 1.45; word-break: keep-all; }
  .sheet { max-width: 182mm; margin: 0 auto; }
  header { border-bottom: 2px solid #000; padding-bottom: 3mm; display: flex; justify-content: space-between; align-items: flex-end; gap: 6mm; }
  h1 { font-size: 16pt; margin: 0; } .sub { font-size: 9pt; margin-top: 1mm; }
  .sign { display: grid; grid-template-columns: repeat(3, 20mm); border: 1px solid #000; font-size: 8.5pt; text-align: center; }
  .sign div { border-left: 1px solid #000; } .sign div:first-child { border-left: 0; } .sign b { display: block; border-bottom: 1px solid #000; padding: .6mm 0; } .sign i { display: block; height: 11mm; }
  h2 { font-size: 11pt; margin: 5mm 0 1.5mm; }
  .kpi { display: grid; grid-template-columns: repeat(4, 1fr); border: 1px solid #000; margin-top: 4mm; }
  .kpi div { padding: 2mm 3mm; border-left: 1px solid #000; } .kpi div:first-child { border-left: 0; }
  .kpi dt { font-size: 8.5pt; } .kpi dd { margin: 0; font-size: 15pt; font-weight: 800; font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #000; padding: 1.6mm 2mm; text-align: left; font-variant-numeric: tabular-nums; }
  thead th { background: #e9e9e9; font-size: 9pt; } .c { text-align: center; }
  p { margin: 1mm 0; } .fine { font-size: 8.5pt; margin-top: 5mm; border-top: 1px solid #000; padding-top: 2mm; }
  @media screen { body { background: #f2f2f2; } .sheet { background: #fff; padding: 12mm; margin: 6mm auto; } }
</style></head><body><div class="sheet">
<header><div><h1>${esc(r.title)}</h1><div class="sub">성동구 빗물받이 예방 점검 · ${esc(r.cycle)} · 자료 기준 ${esc(r.asOf)} · 작성 ${esc(r.created)}</div></div>
<div class="sign"><div><b>담당</b><i></i></div><div><b>팀장</b><i></i></div><div><b>과장</b><i></i></div></div></header>
<dl class="kpi"><div><dt>점검 대상 (상·중)</dt><dd>${r.target}곳</dd></div><div><dt>점검 완료</dt><dd>${r.done}곳 (${pct}%)</dd></div><div><dt>점검 배정</dt><dd>${r.asg}곳</dd></div><div><dt>미배정</dt><dd>${r.wait}곳</dd></div></dl>
<h2>차량별 실적</h2>
<table><thead><tr><th>차량</th><th>배정(완료 전)</th><th>완료</th><th>완료율</th></tr></thead><tbody>${carRows}</tbody></table>
<h2>완료 전 상 등급 우선 확인 ${r.top.length}곳</h2>
<table><thead><tr><th class="c" style="width:10mm">순</th><th>주소</th><th style="width:30mm">동</th><th style="width:28mm">지금 상태</th></tr></thead><tbody>${topRows}</tbody></table>
<h2>기타</h2>
<p>덮개(설치 목적 확인) 점검 전 ${r.capped}곳 · 판단 불가(재촬영·현장 확인) ${r.unknown}곳 · 현장 메모 남긴 곳 ${r.notes}곳</p>
${r.fu ? `<p>현장 결과 보류: ${esc(fuText(r.fu))}</p>` : ''}
<p>강수: ${esc(r.rain)}</p>
<p class="fine">${esc(r.note)}</p>
</div></body></html>`;
}
