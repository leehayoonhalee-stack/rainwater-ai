// 달빗 모바일 화면: charging-home-ui 디자인(5탭) + 리포 본 앱의 자료·판정 엔진 연결
// 자료: ../data.js loadSd() (data/seongdong.json · seongdong_loc.json · thumbs.json)
// 판정: ../engine.js (onnxruntime-web, models/*.b64.txt). 주소에 ?mock=1 이면 가짜 판정
// 지도: Leaflet + markercluster, 배경 지도 OpenFreeMap 벡터(건물·장소 표시 제외, 키 불필요), 범위 서울시
import { loadSd, ACTION, dateText, kakaoTo } from '../data.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => Number(n).toLocaleString('ko-KR');
const ORDER = ['high', 'mid', 'low', 'capped', 'unknown'];
const NAME = { high: '상', mid: '중', low: '하', capped: '덮개', unknown: '판단 불가' };
const NEED = (k) => k === 'high' || k === 'mid';
const MOCK = new URLSearchParams(location.search).get('mock');

const symbols = [
  'M3 10 12 3l9 7v11h-6v-7H9v7H3Z',
  'M3 5l6-2 6 2 6-2v16l-6 2-6-2-6 2ZM9 3v16m6-14v16',
  'M10 4Q11 13 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 4ZM19 2v6m-3-3h6',
  'M5 3h10l4 4v14H5ZM9 16v-3m3 3V9m3 7v-5',
  'M3 3h7v9H3ZM14 3h7v5h-7ZM3 16h7v5H3ZM14 12h7v9h-7Z',
  'M12 22S4 15 4 10a8 8 0 1 1 16 0q0 5-8 12ZM9 10a3 3 0 1 0 6 0 3 3 0 1 0-6 0Z',
];
const icon = (i) => `<svg aria-hidden="true" class="icon" viewBox="0 0 24 24" fill="${i === 5 ? 'currentColor' : 'none'}" fill-rule="evenodd" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${symbols[i]}"/></svg>`;
const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M12 2.8l2.75 5.9 6.45.75-4.78 4.4 1.27 6.37L12 17.02l-5.69 3.2 1.27-6.37L2.8 9.45l6.45-.75Z"/></svg>';
const tabs = ['홈', '지도', 'AI 분석', '리포트', '대시보드'];

let sd = null, places = [], dongs = [];
let tab = 0, homeScroll = 0, focusId = null, filter = new Set(ORDER), map = null;
let saved = null, lastJudge = null;
try { const v = JSON.parse(localStorage.getItem('dalbit.m.dongs')); if (Array.isArray(v)) saved = v.filter((x) => typeof x === 'string'); } catch {}

const action = (key, label, cls = '', id = '') => `<button type="button" data-key="${key}"${id !== '' ? ` data-id="${esc(id)}"` : ''} class="${cls}">${label}</button>`;
const heading = (name, key, label) => `<div class="heading"><h2>${name}</h2>${key ? action(key, label) : ''}</div>`;
const chip = (k) => `<span class="chip g-${k}">${NAME[k]}</span>`;
const placeRow = (p) => action('place', `<span><strong>${esc(p.addr || p.dong)}</strong><small>${esc(p.dong)} · 신고 ${p.reports}건 · ${dateText(p.last)}</small></span>${chip(p.key)} 〉`, 'row', p.id);

function buildDongs() {
  const by = new Map();
  for (const p of places) {
    let d = by.get(p.dong);
    if (!d) by.set(p.dong, (d = { name: p.dong, places: [], need: 0, high: 0 }));
    d.places.push(p); if (NEED(p.key)) d.need++; if (p.key === 'high') d.high++;
  }
  dongs = [...by.values()].sort((a, b) => b.need - a.need || b.high - a.high || b.places.length - a.places.length);
  if (!saved) saved = dongs.slice(0, 3).map((d) => d.name);
  saved = saved.filter((n) => by.has(n));
}
const dongLevel = (d) => (d.high ? '많이 막힘' : d.need ? '점검 필요' : '양호');

// ───────── 홈 ─────────
function home() {
  const top = places.filter((p) => NEED(p.key)).slice(0, 5);
  return heading('관심 동네', 'edit', '편집') +
    '<div class="rail">' + saved.map((n) => { const d = dongs.find((x) => x.name === n); return action('dong', icon(5) + esc(n) + `<span>점검 필요 <b>${d.need}곳</b></span>`, 'card', n); }).join('') +
    action('edit', '＋ 동네 추가', 'card') + '</div>' +
    action('tab3', `<strong>성동구 빗물받이<br><em>리포트</em>가 왔어요</strong><span>사진 ${num(sd.counts.photos)}장을 AI가 판정했어요</span><b>자세히 보기　→</b>`, 'promo') +
    heading('먼저 점검할 곳', 'tab1', '지도 보기') + top.map(placeRow).join('');
}

// ───────── 지도 ─────────
function mapView() {
  return `<div class="filters" role="group" aria-label="등급 거르기">${ORDER.map((k) => action('filter', `<i class="dot g-${k}"></i>${NAME[k]}`, filter.has(k) ? 'on' : '', k)).join('')}</div>
  <div class="mapwrap"><div id="leaf" aria-label="빗물받이 위치 지도"></div>
  ${action('locate', icon(5), 'locate')}
  <div class="sheet" hidden></div></div>`;
}
function pinIcon(k, on) {
  return L.divIcon({ className: '', html: `<span class="pin g-${k}${on ? ' on' : ''}">${STAR}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] });
}
function mountMap() {
  if (!window.L) { $('#leaf').innerHTML = '<p class="err">지도 라이브러리를 불러오지 못했어요. 네트워크를 확인해 주세요.</p>'; return; }
  // 서울시 범위로 제한: 밖으로 끌거나 더 줄이지 못한다
  map = L.map('leaf', { zoomControl: false, tap: true, maxBounds: seoul(), maxBoundsViscosity: 1, minZoom: 10, maxZoom: 18 }).setView([37.553, 127.04], 14);
  addBase(map);
  L.control.zoom({ position: 'topright' }).addTo(map);
  const group = L.markerClusterGroup({
    showCoverageOnHover: false, maxClusterRadius: 38, spiderfyOnMaxZoom: true,
    iconCreateFunction: (c) => L.divIcon({ className: '', html: `<span class="cl">${c.getChildCount()}</span>`, iconSize: [30, 30] }),
  });
  const shown = places.filter((p) => filter.has(p.key));
  for (const p of shown) {
    const m = L.marker([p.lat, p.lng], { icon: pinIcon(p.key, p.id === focusId), title: p.addr, keyboard: true, riseOnHover: true });
    m.on('click', () => { focusId = p.id; group.eachLayer((x) => x.setIcon(pinIcon(x.options.k, x.options.pid === focusId))); showSheet(p); map.panTo([p.lat, p.lng]); });
    m.options.k = p.key; m.options.pid = p.id;
    group.addLayer(m);
  }
  map.addLayer(group);
  const f = shown.find((p) => p.id === focusId);
  if (f) { group.zoomToShowLayer(group.getLayers().find((m) => m.options.pid === f.id), () => map.setView([f.lat, f.lng], 17)); showSheet(f); }
  else if (shown.length) map.fitBounds(L.latLngBounds(shown.map((p) => [p.lat, p.lng])), { padding: [30, 30] });
  map.on('click', () => { $('.sheet').hidden = true; });
}
const seoul = () => L.latLngBounds([37.41, 126.76], [37.70, 127.19]); // 지도 범위: 서울시
// 배경 지도: OpenFreeMap(키 불필요) 벡터 지도에서 건물·건물 이름·장소 표시(아파트 포함) 레이어를 뺀다.
// 받지 못하면 OpenStreetMap 이미지 타일로 대신한다 (이 경우 건물 표시가 보인다)
const HIDE = /building|poi|housenumber/;
const ATTR = '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
function addBase(m) {
  const osm = () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { minZoom: 10, maxZoom: 18, keepBuffer: 1, updateWhenIdle: true, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m);
  if (!(L.maplibreGL && window.maplibregl)) return osm();
  fetch('https://tiles.openfreemap.org/styles/positron').then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((st) => {
    st.layers = st.layers.filter((l) => !HIDE.test(l.id));
    if (!m._container.isConnected) return;
    L.maplibreGL({ style: st, attribution: ATTR }).addTo(m).getContainer().classList.add('vbase');
  }).catch(() => { if (m._container.isConnected) osm(); });
}
function showSheet(p) {
  const s = $('.sheet'); if (!s) return;
  const img = p.rep.thumb ? `<img src="${p.rep.thumb}" alt="신고 당시 사진" loading="lazy">` : '<div class="noimg">사진 미리보기 없음</div>';
  s.innerHTML = `${img}<div><div class="line2">${chip(p.key)}<small>${esc(ACTION[p.key].action)}</small></div>
   <strong>${esc(p.addr)}</strong><small>${esc(p.dong)} · 신고 ${p.reports}건 · 최근 ${dateText(p.last)}${p.p ? ` · 확신 ${Math.round(p.p * 100)}%` : ''}</small>
   <div class="acts">${action('detail', '자세히', '', p.id)}<a href="${kakaoTo(p.lat, p.lng)}" target="_blank" rel="noopener">길찾기</a></div></div>`;
  s.hidden = false;
}

// ───────── AI 분석 ─────────
let enginePromise = null;
function getEngine(onProgress) {
  if (enginePromise) return enginePromise;
  if (MOCK) {
    enginePromise = Promise.resolve({ mock: true, judge: async () => {
      await new Promise((r) => setTimeout(r, 400));
      const key = ORDER.includes(MOCK) ? MOCK : ORDER[Math.floor(Math.random() * 5)];
      return { gradeKey: key, prob: key === 'unknown' ? null : 0.7 + Math.random() * 0.25, bbox: key === 'unknown' ? null : [0.24, 0.42, 0.76, 0.78], gated: key === 'unknown', reasons: [], risk: { score: { high: 85, mid: 60, capped: 70, low: 25, unknown: 30 }[key] } };
    } });
  } else {
    enginePromise = import('../engine.js').then(({ createEngine }) => createEngine({ onProgress }))
      .then((e) => ({ mock: false, judge: (src) => e.judgeSource(src) }));
    enginePromise.catch(() => { enginePromise = null; });
  }
  return enginePromise;
}
function analysis() {
  const r = lastJudge;
  let out = '<p>빗물받이가 보이게 찍은 사진을 올리면, 막힘 정도를 기기 안에서 판정해요. 사진은 서버로 보내지 않아요.</p>' +
    `<label class="primary file">사진 찍기 · 고르기<input type="file" accept="image/*" hidden></label>`;
  out += '<div class="judge">';
  if (r && r.url) out += `<div class="shot"><img src="${r.url}" alt="올린 사진">${r.res && r.res.bbox ? `<i class="box" style="left:${r.res.bbox[0] * 100}%;top:${r.res.bbox[1] * 100}%;width:${(r.res.bbox[2] - r.res.bbox[0]) * 100}%;height:${(r.res.bbox[3] - r.res.bbox[1]) * 100}%"></i>` : ''}</div>`;
  if (r && r.busy) out += `<p class="status">${esc(r.busy)}</p>`;
  if (r && r.err) out += `<p class="err">판정하지 못했어요: ${esc(r.err)}</p>`;
  if (r && r.res) {
    const k = r.res.gradeKey || 'unknown';
    out += `<div class="result">${chip(k)}<b>${esc(ACTION[k].label)}</b></div>
     <p>권장 행동: <b>${esc(ACTION[k].action)}</b>${r.res.prob != null ? `<br>모델 확신 ${Math.round(r.res.prob * 100)}%` : ''}${r.res.risk ? ` · 위험 점수 ${r.res.risk.score}` : ''}</p>
     ${(r.res.reasons || []).length ? `<small>${r.res.reasons.map(esc).join(' · ')}</small>` : ''}
     ${r.mock ? '<small>개발용 가짜 판정(?mock)이에요.</small>' : ''}`;
  }
  out += '</div>' + '<small>모델은 처음 한 번 약 55MB를 받아요. 판정은 참고용이며 현장 확인이 필요해요.</small>';
  return out;
}
async function runJudge(file) {
  if (lastJudge && lastJudge.url) URL.revokeObjectURL(lastJudge.url);
  lastJudge = { url: URL.createObjectURL(file), busy: '모델을 준비하는 중이에요…' };
  render();
  try {
    const eng = await getEngine((p) => { if (lastJudge && lastJudge.busy) { lastJudge.busy = p.phase === 'init' ? '모델을 여는 중이에요…' : `모델 받는 중 ${Math.round((100 * p.loaded) / p.total)}%`; const s = $('.judge .status'); if (s) s.textContent = lastJudge.busy; } });
    lastJudge.busy = '판정 중이에요…'; if (tab === 2) render();
    const { decodeBlob } = await import('../imgutil.js');
    const res = await eng.judge(await decodeBlob(file));
    lastJudge = { url: lastJudge.url, res, mock: eng.mock };
  } catch (e) {
    lastJudge = { url: lastJudge.url, err: String((e && e.message) || e) };
  }
  if (tab === 2) render();
}

// ───────── 리포트 ─────────
function report() {
  const items = sd.items, onset = items.filter((x) => x.k === '신고당시');
  const cnt = Object.fromEntries(ORDER.map((k) => [k, onset.filter((x) => x.key === k).length]));
  const total = onset.length || 1;
  const months = new Map();
  for (const x of onset) if (x.d) { const m = x.d.slice(0, 6); months.set(m, (months.get(m) || 0) + 1); }
  const ms = [...months.entries()].sort().slice(-7), peak = Math.max(1, ...ms.map((m) => m[1]));
  // 같은 신고의 신고 당시 → 처리 결과 (각 1장인 신고, 상·중·하끼리만)
  const LV = { high: 3, mid: 2, low: 1 }, by = new Map();
  for (const x of items) { if (!x.rn) continue; let r = by.get(x.rn); if (!r) by.set(x.rn, (r = { a: [], b: [] })); if (x.k === '신고당시') r.a.push(x); else if (x.k === '처리결과') r.b.push(x); }
  let better = 0, same = 0, worse = 0;
  for (const r of by.values()) { if (r.a.length !== 1 || r.b.length !== 1) continue; const a = LV[r.a[0].key], b = LV[r.b[0].key]; if (!a || !b) continue; if (b < a) better++; else if (b > a) worse++; else same++; }
  return `<p>신고 당시 사진 <b>${num(onset.length)}장</b>의 AI 판정 결과예요.</p>
  <div class="stack">${ORDER.map((k) => cnt[k] ? `<i class="g-${k}" style="flex:${cnt[k]}" title="${NAME[k]} ${cnt[k]}"></i>` : '').join('')}</div>
  ${ORDER.map((k) => `<div class="line"><span><i class="dot g-${k}"></i>${NAME[k]} · ${esc(ACTION[k].label)}</span><b>${num(cnt[k])}장 · ${Math.round((100 * cnt[k]) / total)}%</b></div>`).join('')}
  ${heading('월별 신고 사진', '', '')}
  <div class="chart">${ms.map(([m, v]) => `<div>${v}<i style="height:${(v / peak) * 130}px"></i>${+m.slice(4)}월</div>`).join('')}</div>
  ${heading('청소 전후 비교', '', '')}
  <p>신고 당시와 처리 결과 사진이 한 장씩 있는 신고 ${better + same + worse}건 중 <b>${better}건</b>이 덜 막힌 상태로 판정됐어요. (같음 ${same} · 더 막힘 ${worse})</p>
  <small>${esc(sd.meta.judged_by || '')} · 자료 ${esc(sd.meta.made || '')}</small>` + action('tab4', '대시보드 보기', 'primary');
}

// ───────── 대시보드 ─────────
// 리포의 관제 대시보드(ops.html)를 그대로 넣는다. ?view=phone 은 ops 가 안쪽 화면용으로 지원하는 휴대폰 배치다.
function dashboard() {
  return `<div class="mapwrap"><iframe class="ops" src="../ops.html?view=phone" title="관제 대시보드" loading="eager"></iframe></div>`;
}

// ───────── 공통 ─────────
function render() {
  if (map) { map.remove(); map = null; }
  $('.app').classList.toggle('home', tab === 0);
  $('.app').classList.toggle('maptab', tab === 1 || tab === 4);
  $('header').hidden = tab !== 0;
  $('main').innerHTML = !sd ? '<p class="loading">자료를 불러오는 중이에요…</p>' :
    (tab && tab !== 4 ? '<h2>' + tabs[tab] + '</h2>' : '') + [home, mapView, analysis, report, dashboard][tab]() +
    (tab === 1 || tab === 4 ? '' : '<footer>성동구 간편신고 지도 공개 사진 · 판정은 참고용이에요.</footer>');
  $('nav').innerHTML = tabs.map((name, i) => action('tab' + i, icon(i) + name)).join('');
  $('nav').children[tab].setAttribute('aria-current', 'page');
  if (sd && tab === 1) mountMap();
}
const dialog = $('dialog');
function modal(title, body) { $('dialog section').innerHTML = '<h2 id="title">' + title + '</h2>' + body; dialog.showModal(); }
function go(t) {
  if (dialog.open) dialog.close();
  if (!tab) homeScroll = t === 0 ? 0 : scrollY;
  tab = t; render();
  $('main').focus({ preventScroll: true });
  scrollTo(0, tab ? 0 : homeScroll);
}
function placeDetail(p) {
  modal(esc(p.addr), `<div class="line2">${chip(p.key)}<small>${esc(ACTION[p.key].label)} · ${esc(ACTION[p.key].action)}</small></div>
   ${p.rep.thumb ? `<img class="big" src="${p.rep.thumb}" alt="신고 당시 사진">` : ''}
   ${p.repAfter && p.repAfter.thumb ? `<small>처리 결과 사진</small><img class="big" src="${p.repAfter.thumb}" alt="처리 결과 사진">` : ''}
   <p>${esc(p.dong)} · 신고 ${p.reports}건 (${dateText(p.first)}~${dateText(p.last)})<br>처리 상태 ${esc(p.status || '모름')} · 우선 점수 ${p.score}</p>` +
    action('show', '지도에서 보기', 'primary', p.id) + `<a class="primary ghost" href="${kakaoTo(p.lat, p.lng)}" target="_blank" rel="noopener">카카오맵 길찾기</a>`);
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-key]'); if (!b) return;
  const key = b.dataset.key, id = b.dataset.id;
  if (key.startsWith('tab')) go(+key.slice(3));
  else if (key === 'edit') modal('관심 동네 편집', dongs.map((d) => `<label class="line">${esc(d.name)} <small>점검 필요 ${d.need}곳</small><input type="checkbox" value="${esc(d.name)}" ${saved.includes(d.name) ? 'checked' : ''}></label>`).join('') + action('save', '저장', 'primary'));
  else if (key === 'save') {
    saved = Array.from(dialog.querySelectorAll(':checked'), (x) => x.value);
    try { localStorage.setItem('dalbit.m.dongs', JSON.stringify(saved)); } catch {}
    dialog.close(); render();
  } else if (key === 'dong') {
    const d = dongs.find((x) => x.name === id);
    modal(esc(d.name), `<p>장소 ${d.places.length}곳 중 점검 필요 <b>${d.need}곳</b> (${dongLevel(d)})</p>` + d.places.map(placeRow).join(''));
  } else if (key === 'place' || key === 'detail') { if (dialog.open) dialog.close(); placeDetail(places.find((p) => p.id === id)); }
  else if (key === 'show') { focusId = id; go(1); }
  else if (key === 'filter') { filter.has(id) ? filter.delete(id) : filter.add(id); render(); }
  else if (key === 'locate') {
    if (!navigator.geolocation || !map) return;
    navigator.geolocation.getCurrentPosition((pos) => { const ll = [pos.coords.latitude, pos.coords.longitude]; if (!seoul().contains(ll)) { modal('내 위치', '<p>지금 계신 곳은 서울 밖이라 이 지도에 표시할 수 없어요. 이 지도는 서울시만 보여 줘요.</p>'); return; } L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#2a6cf6', fillOpacity: 1 }).addTo(map); map.setView(ll, 16); }, () => alert('현재 위치를 가져오지 못했어요.'), { timeout: 8000 });
  }
});
// 관제 대시보드(ops.html)가 안쪽 화면에서 보내는 신호: ‘달빗 홈’ → 홈 탭, ‘데스크톱 보기’ → ops.html 전체 화면
addEventListener('message', (e) => {
  if (e.origin !== location.origin || !e.data || e.data.type !== 'dalbit-view') return;
  if (e.data.act === 'home') go(0);
  else if (e.data.act === 'desk') location.href = '../ops.html';
});
document.addEventListener('change', (e) => { if (e.target.matches('input[type=file]') && e.target.files[0]) runJudge(e.target.files[0]); });
addEventListener('scroll', () => { $('header').style.transform = 'translateY(' + (-Math.max(0, scrollY) * 0.25) + 'px)'; }, { passive: true });

render();
loadSd().then((d) => {
  sd = d; places = d.places.filter((p) => p.lat != null); buildDongs(); render();
}, (err) => { $('main').innerHTML = `<p class="err">자료를 불러오지 못했어요: ${esc(err.message)}</p>`; });
