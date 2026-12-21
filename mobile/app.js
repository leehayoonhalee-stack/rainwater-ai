// 달빗 모바일 화면: charging-home-ui 디자인(5탭) + 리포 본 앱의 자료·판정 엔진 연결
// 자료: ../data.js loadSd() (data/seongdong.json · seongdong_loc.json · thumbs.json)
// 판정: ../engine.js (onnxruntime-web, models/*.b64.txt). 주소에 ?mock=1 이면 가짜 판정
// 지도: Leaflet + markercluster, 배경 지도 OpenFreeMap 벡터(건물·장소 표시 제외, 키 불필요), 범위 서울시
import { loadSd, ACTION, dateText, kakaoTo } from '../data.js';
import { puriHtml, mountPuri } from './puri-report.js';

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
let saved = null, lastJudge = null, rtab = 0, promo = 0; // promo: 홈 배너 몇 번째 장 // rtab: 리포트 안 탭 (0 현황 · 1 AI 성능)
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
    // 배너 두 장: 손가락으로 옆으로 밀어 넘긴다. 1 = 푸리의 1분 둘러보기(누르면 시작) · 2 = 리포트
    '<div class="promos" role="group" aria-label="안내 배너" tabindex="0">' +
    action('tour', `<strong>푸리와 함께<br><em>1분 둘러보기</em></strong><span>푸리가 기능을 하나씩 알려 줘요</span><b>시작하기　→</b><i class="pp wave" aria-hidden="true"></i>`, 'promo p-tour') +
    action('tab3', `<strong>성동구 빗물받이<br><em>리포트</em>가 왔어요</strong><span>사진 ${num(sd.counts.photos)}장을 AI가 판정했어요</span><b>자세히 보기　→</b><i class="pp point" aria-hidden="true"></i>`, 'promo p-report') +
    '</div><div class="pdots">' + [0, 1].map((n) => action('pg', '', n === promo ? 'on' : '', n)).join('') + '</div>' +
    heading('먼저 점검할 곳', 'tab1', '지도 보기') + top.map(placeRow).join('');
}

// ───────── 지도 ─────────
// 시 → 구 → 동 순으로 들어간다. region = { gu: 구 코드(5자리) | null, dong: 동 코드(10자리) | null }
let region = { gu: null, dong: null };
const SEOUL_SGG = '11';
const jget = (p) => fetch(new URL('../data/map/' + p, import.meta.url)).then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); });
const bounds = {}; let guList = null; const dongCache = {};
function mapView() {
  return `<div class="crumb" role="navigation" aria-label="지역 단계"></div>
  <div class="filters" role="group" aria-label="등급 거르기">${ORDER.map((k) => action('filter', `<i class="dot g-${k}"></i>${NAME[k]}`, filter.has(k) ? 'on' : '', k)).join('')}</div>
  <div class="mapwrap"><div id="leaf" aria-label="빗물받이 위치 지도"></div>
  ${action('locate', icon(5), 'locate')}
  <div class="sheet" hidden></div></div>`;
}
function pinIcon(k, on) {
  return L.divIcon({ className: '', html: `<span class="pin g-${k}${on ? ' on' : ''}">${STAR}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] });
}
// 시 단계에서는 핀 대신 구별 숫자만 보여 준다 (구를 눌러 들어가면 핀이 나온다)
const inRegion = (p) => !!region.gu && p.codes.sgg === region.gu && (!region.dong || p.codes.dong === region.dong);
const guName = (c) => (guList && guList.find((g) => g.properties.code === c)?.properties.name) || c;
function crumbHtml() {
  const parts = [action('region', '서울특별시', !region.gu ? 'here' : '', '')];
  if (region.gu) parts.push(action('region', esc(guName(region.gu)), !region.dong ? 'here' : '', region.gu));
  if (region.dong) { const d = (dongCache[region.gu] || []).find((f) => f.properties.code === region.dong); parts.push(action('region', esc(d ? d.properties.name : '동'), 'here', region.dong)); }
  return parts.join('<span class="sep" aria-hidden="true">›</span>');
}
const NEED_OF = (list) => list.filter((p) => NEED(p.key)).length;
let pins = null, regionLayer = null, mapSeq = 0;
function mountMap() {
  if (!window.L) { $('#leaf').innerHTML = '<p class="err">지도 라이브러리를 불러오지 못했어요. 네트워크를 확인해 주세요.</p>'; return; }
  const seq = ++mapSeq;
  map = L.map('leaf', { zoomControl: false, tap: true, maxBounds: seoul(), maxBoundsViscosity: 1, minZoom: 10, maxZoom: 18, zoomSnap: 0.25 }).setView([37.553, 127.04], 14);
  addBase(map);
  L.control.zoom({ position: 'topright' }).addTo(map);
  map.createPane('mask').style.zIndex = 440; map.getPane('mask').style.pointerEvents = 'none';
  map.createPane('region').style.zIndex = 450;
  pins = L.markerClusterGroup({
    showCoverageOnHover: false, maxClusterRadius: 38, spiderfyOnMaxZoom: true,
    iconCreateFunction: (c) => L.divIcon({ className: '', html: `<span class="cl">${c.getChildCount()}</span>`, iconSize: [30, 30] }),
  });
  map.addLayer(pins);
  map.on('click', () => { const sh = $('.sheet'); if (sh) sh.hidden = true; });
  const f = places.find((p) => p.id === focusId);
  if (f) { region = { gu: f.codes.sgg, dong: f.codes.dong || null }; }
  drawPins();
  setRegion(region.gu, region.dong, { fit: !f, seq });
  if (f) {
    const m = pins.getLayers().find((x) => x.options.pid === f.id);
    if (m) pins.zoomToShowLayer(m, () => map.setView([f.lat, f.lng], 17));
    showSheet(f);
  }
}
function drawPins() {
  if (!pins) return;
  pins.clearLayers();
  for (const p of places.filter((x) => filter.has(x.key) && inRegion(x))) {
    const m = L.marker([p.lat, p.lng], { icon: pinIcon(p.key, p.id === focusId), title: p.addr, keyboard: true, riseOnHover: true });
    m.on('click', () => { focusId = p.id; pins.eachLayer((x) => x.setIcon(pinIcon(x.options.k, x.options.pid === focusId))); showSheet(p); map.panTo([p.lat, p.lng]); });
    m.options.k = p.key; m.options.pid = p.id;
    pins.addLayer(m);
  }
}
const SGG_STYLE = { pane: 'region', weight: 1.6, color: '#2d4a9a', opacity: 0.75, fillColor: '#2d4a9a', fillOpacity: 0.05 };
async function setRegion(gu, dong, { fit = true, seq = mapSeq } = {}) {
  region = { gu: gu || null, dong: dong || null };
  const cb = $('.crumb'); if (cb) cb.innerHTML = crumbHtml();
  const sh = $('.sheet'); if (sh && fit) sh.hidden = true; // 사용자가 구·동을 바꾸면 열린 카드는 닫는다
  drawPins();
  try {
    if (!guList) guList = (await jget(`sgg/${SEOUL_SGG}.json`)).features;
    if (!sido) sido = await jget('sido.json').then((j) => j.features).catch(() => null);
    if (gu && !dongCache[gu]) dongCache[gu] = (await jget(`dong/${gu}.json`)).features;
  } catch { /* 경계를 못 받으면 핀·배경 지도만 쓴다 */ }
  if (seq !== mapSeq || !map) return;
  if (regionLayer) { map.removeLayer(regionLayer); regionLayer = null; }
  const cb2 = $('.crumb'); if (cb2) cb2.innerHTML = crumbHtml();
  if (!guList) return;
  const lay = L.layerGroup();
  const label = (poly, text, n, cls, go) => {
    poly.bindTooltip(`<b>${esc(text)}</b>${n ? `<em>${n}</em>` : ''}`, { permanent: true, direction: 'center', className: 'rg ' + cls, opacity: 1, interactive: true });
    // 이름표를 눌러도 그 구·동으로 들어간다 (핀이 이름표를 가려도 영역을 누르면 되고, 이름표를 눌러도 된다)
    poly.on('tooltipopen', (e) => { const el = e.tooltip.getElement(); if (el && !el._rg) { el._rg = 1; L.DomEvent.on(el, 'click', (ev) => { L.DomEvent.stopPropagation(ev); go(); }); } });
  };
  const line = (f, st) => L.geoJSON(f, { style: { pane: 'region', fill: false, interactive: false, ...st } });
  // 선택한 곳 밖을 흐리게 덮는다 (도로가 거의 안 보이고, 그 위에 경계선과 이름만 남는다)
  const dimOut = (f, op = 0.86, outer = [WORLD]) => lay.addLayer(L.polygon([...outer, ...ringsOf(f)], { pane: 'mask', stroke: false, fillColor: '#e3e7ef', fillOpacity: op, interactive: false }));
  const seoulF = sido && sido.find((f) => f.properties.code === SEOUL_SGG);
  // 서울 밖 이웃 시·군의 경계선 (가늘게). 늦게 받아도 지금 그림에만 얹는다
  const neighbors = () => Promise.all(['41', '28'].map((c) => nbr[c] ? nbr[c] : jget(`sgg/${c}.json`).then((j) => (nbr[c] = j.features)))).then((ls) => {
    if (regionLayer !== lay) return;
    for (const fs of ls) lay.addLayer(line({ type: 'FeatureCollection', features: fs }, { weight: 1, color: '#8a93aa', opacity: 0.85 }));
  }).catch(() => {});
  // 다른 구: 경계선과 이름만 (누르면 그 구로)
  const otherGus = (skip) => {
    for (const g of guList) {
      const code = g.properties.code; if (code === skip) continue;
      const poly = L.geoJSON(g, { style: { ...SGG_STYLE, weight: 1.4, color: '#66739c', opacity: 0.95, fillOpacity: 0 } });
      poly.on('click', (e) => { L.DomEvent.stopPropagation(e); setRegion(code, null); });
      label(poly, g.properties.name, 0, 'dim', () => setRegion(code, null));
      lay.addLayer(poly);
    }
  };
  if (!gu) {
    // 시 단계: 서울 밖은 흐리게, 서울 테두리는 굵게. 25개 구를 또렷한 선으로 나누고 구 이름 + 점검 필요 곳 수를 보여 준다. 탭하면 그 구로 들어간다
    // 서울 밖은 회색으로 덮고, 서울 안은 옅은 하늘빛을 한 겹 깔아 배경 지도의 진한 도로색을 눌러 준다
    if (seoulF) { dimOut(seoulF, 0.9); lay.addLayer(L.geoJSON(seoulF, { style: { pane: 'mask', stroke: false, fillColor: '#eaf0ff', fillOpacity: 0.62, interactive: false } })); }
    for (const g of guList) {
      const code = g.properties.code, ps = places.filter((p) => p.codes.sgg === code), has = ps.length > 0;
      const poly = L.geoJSON(g, { style: { ...SGG_STYLE, color: '#5a6fb3', opacity: 0.9, weight: 1.1, fillColor: has ? '#d0479a' : '#2d4a9a', fillOpacity: has ? 0.2 + Math.min(0.12, NEED_OF(ps) / 100) : 0 } });
      poly.on('click', (e) => { L.DomEvent.stopPropagation(e); setRegion(code, null); });
      label(poly, g.properties.name.replace(/구$/, ''), has ? NEED_OF(ps) : 0, has ? 'has' : 'none', () => setRegion(code, null));
      lay.addLayer(poly);
    }
    if (seoulF) lay.addLayer(line(seoulF, { weight: 4, color: '#152e7d', opacity: 1 }));
    regionLayer = lay.addTo(map); neighbors();
    if (fit) map.flyToBounds(seoul(), { padding: [10, 10], duration: 0.6 });
    return;
  }
  const gf = guList.find((g) => g.properties.code === gu);
  const dl = dongCache[gu] || [];
  const df = dong && dl.find((d) => d.properties.code === dong);
  // 구·동 단계: 선택한 구(동) 밖은 흐리게 덮고, 다른 구·동은 경계선과 이름만 남긴다
  dimOut(gf, 0.55); // 옆 구도 살짝만 흐리게
  if (df) dimOut(df, 0.35, ringsOf(gf).slice(0, 1)); // 같은 구의 옆 동은 살짝만 흐리게 (도로가 은은하게 보인다)
  otherGus(gu);
  if (seoulF) lay.addLayer(line(seoulF, { weight: 2.2, color: '#152e7d', opacity: 0.9 }));
  for (const d of dl) {
    const code = d.properties.code, ps = places.filter((p) => p.codes.dong === code), sel = code === dong;
    if (sel) continue; // 선택한 동은 맨 위에 따로 그린다
    const poly = L.geoJSON(d, { style: dong
      ? { ...SGG_STYLE, weight: 1.5, color: '#4a5c96', opacity: 1, fillOpacity: 0 }
      : { ...SGG_STYLE, weight: 1.2, color: '#5a6fb3', opacity: 0.95, fillColor: '#d0479a', fillOpacity: ps.length ? 0.04 + Math.min(0.07, NEED_OF(ps) / 100) : 0 } });
    poly.on('click', (e) => { L.DomEvent.stopPropagation(e); setRegion(gu, code); });
    label(poly, d.properties.name, ps.length ? NEED_OF(ps) : 0, dong ? 'dim' : ps.length ? 'has' : 'none', () => setRegion(gu, code));
    lay.addLayer(poly);
  }
  lay.addLayer(line(gf, { weight: df ? 2.6 : 4, color: '#152e7d', opacity: 1 }));
  if (df) {
    const ps = places.filter((p) => p.codes.dong === dong);
    const poly = L.geoJSON(df, { style: { ...SGG_STYLE, weight: 4, color: '#152e7d', opacity: 1, fillOpacity: 0 } });
    label(poly, df.properties.name, ps.length ? NEED_OF(ps) : 0, 'sel', () => setRegion(gu, dong));
    lay.addLayer(poly);
  }
  regionLayer = lay.addTo(map);
  if (fit) map.flyToBounds(L.geoJSON(df || gf).getBounds(), { padding: [24, 24], duration: 0.6, maxZoom: dong ? 17 : 15 });
}
// 경계 한 덩이의 바깥 테두리들 (위도·경도 순) · 덮개의 바깥 네모
const ringsOf = (f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates[0]] : f.geometry.coordinates.map((c) => c[0])).map((r) => r.map(([x, y]) => [y, x]));
const WORLD = [[20, 110], [20, 145], [50, 145], [50, 110]];
let sido = null; const nbr = {};
const seoul = () => L.latLngBounds([37.41, 126.76], [37.70, 127.19]); // 지도 범위: 서울시
// 배경 지도: OpenFreeMap liberty(색이 살아 있는 벡터 지도, 키 불필요). 건물·건물 이름·장소 표시(아파트 포함)는 레이어에서 뺀다.
// 받지 못하면 OpenStreetMap 이미지 타일로 대신한다 (이 경우 건물 표시가 보인다)
const HIDE = /building|housenumber|^poi/; // 정류장·역 표시(poi_transit)에도 아파트 이름이 붙어 있어 함께 뺀다
const ATTR = '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
function addBase(m) {
  const osm = () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { minZoom: 10, maxZoom: 18, keepBuffer: 1, updateWhenIdle: true, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m);
  if (!(L.maplibreGL && window.maplibregl)) return osm();
  fetch('https://tiles.openfreemap.org/styles/liberty').then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); }).then((st) => {
    st.layers = st.layers.filter((l) => !HIDE.test(l.id));
    // 글자는 한글 이름 먼저 (영문 병기 줄임)
    for (const l of st.layers) { const tf = l.layout && l.layout['text-field']; if (tf && JSON.stringify(tf).includes('name') && !/shield/.test(l.id)) l.layout['text-field'] = ['coalesce', ['get', 'name:ko'], ['get', 'name']]; }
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
  // 판정 연출: find(위치 찾기, 훑는 선) → scan(네모 칸 + 칸 안을 훑는 선) → done(등급 표시). 판정 자체는 그 사이에 이미 끝나 있다
  const st = r && r.stage, bx = r && r.res && r.res.bbox, pc = (v) => Math.round(v * 100);
  const gk = r && r.res ? r.res.gradeKey || 'unknown' : '';
  const tag = bx ? (st === 'scan' ? `빗물받이 ${pc(r.res.detConf || 0)}%` : `빗물받이 · ${NAME[gk]}${gk !== 'unknown' ? ` (${esc(ACTION[gk].label)})` : ''}`) : '';
  if (r && r.url) out += `<div class="shot"><img src="${r.url}" alt="올린 사진">${st === 'find' ? '<i class="seek"></i>' : ''}${bx && st !== 'find' ? `<i class="box${st === 'scan' ? ' scan' : ''}${bx[1] < 0.09 ? ' in' : ''}" style="left:${bx[0] * 100}%;top:${bx[1] * 100}%;width:${(bx[2] - bx[0]) * 100}%;height:${(bx[3] - bx[1]) * 100}%"><span>${r.marks ? `<img class="marks" src="${r.marks}" alt="">` : ''}</span><u></u><u></u><u></u><u></u><b>${tag}</b></i>` : ''}</div>`;
  if (r && r.busy) out += `<p class="status">${esc(r.busy)}</p>`;
  else if (st === 'find') out += '<p class="status">빗물받이 위치를 찾는 중이에요…</p>';
  else if (st === 'scan') out += '<p class="status">막힘 정도를 살펴보는 중이에요…</p>';
  if (r && r.err) out += `<p class="err">판정하지 못했어요: ${esc(r.err)}</p>`;
  if (r && r.res && (!st || st === 'done')) {
    const k = r.res.gradeKey || 'unknown', pr = r.res.probs;
    out += `<div class="result">${chip(k)}<b>${esc(ACTION[k].label)}</b></div>
     <p>권장 행동: <b>${esc(ACTION[k].action)}</b>${r.res.prob != null ? `<br>모델 확신 ${pc(r.res.prob)}%` : ''}${r.res.risk ? ` · 위험 점수 ${r.res.risk.score}` : ''}</p>
     ${pr ? `<div class="probs" aria-label="등급별 확률">${['high', 'mid', 'low', 'capped'].map((g) => `<div class="g-${g}${g === k ? ' top' : ''}"><span>${NAME[g]}</span><i><b style="width:${pc(pr[g] || 0)}%"></b></i><em>${pc(pr[g] || 0)}%</em></div>`).join('')}</div>` : ''}
     ${bx ? `<small>빗물받이 위치 확신 ${pc(r.res.detConf || 0)}% · 칸 안만 잘라서 등급을 매겼어요</small>
     ${r.marks ? '<small>외곽선은 색으로 추린 낙엽·이물질 후보예요 (참고 표시이고, 등급은 모델이 따로 매겨요)</small>' : ''}` : ''}
     ${(r.res.reasons || []).length ? `<small>${r.res.reasons.map(esc).join(' · ')}</small>` : ''}
     ${r.mock ? '<small>개발용 가짜 판정(?mock)이에요.</small>' : ''}`;
  }
  out += '</div>' + '<small>모델은 처음 한 번 약 55MB를 받아요. 판정은 참고용이며 현장 확인이 필요해요.</small>';
  return out + refsHtml();
}
// 시험해 볼 사진 15장 (mobile/ref/): 시험 사진 107장 가운데 이 모델(7차)의 판정이 사람 판정과 같았던 사진만 골랐다.
// 화면에는 등급을 적지 않는다 (직접 올려 보며 확인하도록). 처음에는 3장, ‘전체 보기’로 15장. 누르면 크게 보고, 올려 보기 · 받기 · 15장 묶음 받기
const REF_N = 15;
const refNo = (i) => String(i + 1).padStart(2, '0');
const refFile = (i) => './ref/ref-' + refNo(i) + '.jpg';
const refActs = (i) => `${action('reftry', '올려 보기', '', i)}<a href="${refFile(i)}" download="달빗_테스트이미지_${refNo(i)}.jpg" aria-label="테스트 이미지 ${i + 1} 내려받기">받기</a>`;
const refCard = (_, i) => `<figure class="ref"><button type="button" data-key="refview" data-id="${i}" aria-label="테스트 이미지 ${i + 1} 크게 보기"><img src="${'./ref/t' + refNo(i) + '.jpg'}" alt="" loading="lazy"></button><figcaption>${refActs(i)}</figcaption></figure>`;
// 기본 화면: 3장 + ‘전체 보기’. 전체 보기는 화면 위에 뜨는 창에서 15장을 보여 주고, 묶음 받기도 그 창 안에만 둔다
function refsHtml() {
  return '<div class="heading"><h2>테스트 이미지</h2></div>' +
    `<div class="refs">${Array.from({ length: 3 }, refCard).join('')}</div>` + action('refall', `사진 ${REF_N}장 전체 보기`, 'primary ghost');
}
const refAllModal = () => modal(`테스트 이미지 ${REF_N}장`, `<div class="refs">${Array.from({ length: REF_N }, refCard).join('')}</div>` +
  `<a class="primary ghost" href="./ref/dalbit-ref-15.zip" download="달빗_테스트이미지_15장.zip">${REF_N}장 한꺼번에 받기 (3.6MB)</a>`);
// 네모 칸 안에서 낙엽·이물질로 보이는 덩어리를 색으로 추려 외곽선을 딴다 (갈색·주황·노랑·초록 계열이고 회색 철망·아스팔트가 아닌 곳).
// 등급 모델과는 별개인 참고 표시다. 작은 격자에서 고른 뒤 부드럽게 키워, 덩어리마다 어두운 외곽선과 옅은 속 칠을 한 투명 그림을 돌려준다
async function debrisMarks(url, bx) {
  try {
    const im = new Image(); im.src = url; await im.decode();
    const W = im.naturalWidth, H = im.naturalHeight, w = (bx[2] - bx[0]) * W, h = (bx[3] - bx[1]) * H;
    const cols = 72, rows = Math.max(8, Math.min(110, Math.round((cols * h) / w))), U = 5;
    const c = document.createElement('canvas'); c.width = cols; c.height = rows;
    const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high';
    g.drawImage(im, bx[0] * W, bx[1] * H, w, h, 0, 0, cols, rows);
    const d = g.getImageData(0, 0, cols, rows);
    let m = new Float32Array(cols * rows);
    for (let i = 0; i < cols * rows; i++) {
      const R = d.data[i * 4] / 255, G = d.data[i * 4 + 1] / 255, B = d.data[i * 4 + 2] / 255;
      const mx = Math.max(R, G, B), mn = Math.min(R, G, B), df = Math.max(mx - mn, 1e-6), sat = mx ? (mx - mn) / mx : 0;
      const hue = 60 * (mx === R ? (((G - B) / df) % 6 + 6) % 6 : mx === G ? (B - R) / df + 2 : (R - G) / df + 4);
      const paint = sat > 0.55 && mx > 0.6 && hue > 30 && hue < 62; // 도로의 노란 선은 뺀다
      m[i] = sat > 0.22 && mx > 0.2 && hue > 8 && hue < 165 && !paint ? 1 : 0;
    }
    for (let pass = 0; pass < 2; pass++) { // 흩어진 점은 지우고 덩어리는 잇는다 (3×3 평균 두 번)
      const n = new Float32Array(cols * rows);
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        let t = 0, k = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < rows && xx >= 0 && xx < cols) { t += m[yy * cols + xx]; k++; } }
        n[y * cols + x] = t / k;
      }
      m = n;
    }
    for (let i = 0; i < cols * rows; i++) { d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = 255; d.data[i * 4 + 3] = Math.round(255 * m[i]); }
    g.putImageData(d, 0, 0);
    const OW = cols * U, OH = rows * U, o = document.createElement('canvas'); o.width = OW; o.height = OH;
    const og = o.getContext('2d', { willReadFrequently: true }); og.imageSmoothingEnabled = true; og.imageSmoothingQuality = 'high';
    og.drawImage(c, 0, 0, OW, OH); // 부드럽게 키운 뒤 절반을 기준으로 안·밖을 가른다
    const od = og.getImageData(0, 0, OW, OH), A = od.data, inn = new Uint8Array(OW * OH);
    let n = 0;
    for (let i = 0; i < OW * OH; i++) if (A[i * 4 + 3] > 118) { inn[i] = 1; n++; }
    if (n < OW * OH * 0.004) return null;
    const at = (x, y) => x >= 0 && y >= 0 && x < OW && y < OH && inn[y * OW + x];
    for (let y = 0; y < OH; y++) for (let x = 0; x < OW; x++) {
      const i = (y * OW + x) * 4, me = inn[y * OW + x];
      const near = (r) => at(x - r, y) && at(x + r, y) && at(x, y - r) && at(x, y + r) && at(x - r, y - r) && at(x + r, y + r) && at(x - r, y + r) && at(x + r, y - r);
      if (me && !near(3)) { A[i] = 12; A[i + 1] = 26; A[i + 2] = 74; A[i + 3] = 245; }                 // 외곽선: 어두운 남색
      else if (me) { A[i] = 255; A[i + 1] = 255; A[i + 2] = 255; A[i + 3] = 46; }                       // 속: 아주 옅게
      else if (at(x - 2, y) || at(x + 2, y) || at(x, y - 2) || at(x, y + 2)) { A[i] = A[i + 1] = A[i + 2] = 255; A[i + 3] = 170; } // 바깥 테두리: 어두운 바닥에서도 보이게 흰 선
      else A[i + 3] = 0;
    }
    og.putImageData(od, 0, 0);
    return o.toDataURL('image/png');
  } catch { return null; }
}
let judgeSeq = 0;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function runJudge(file) {
  const my = ++judgeSeq;
  if (lastJudge && lastJudge.url) URL.revokeObjectURL(lastJudge.url);
  const url = URL.createObjectURL(file);
  lastJudge = { url, busy: '모델을 준비하는 중이에요…' };
  render();
  try {
    const eng = await getEngine((p) => { if (my === judgeSeq && lastJudge && lastJudge.busy) { lastJudge.busy = p.phase === 'init' ? '모델을 여는 중이에요…' : `모델 받는 중 ${Math.round((100 * p.loaded) / p.total)}%`; const s = $('.judge .status'); if (s) s.textContent = lastJudge.busy; } });
    if (my !== judgeSeq) return;
    const t0 = performance.now(), calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    lastJudge = { url, stage: 'find' }; if (tab === 2) render();
    const { decodeBlob } = await import('../imgutil.js');
    const res = await eng.judge(await decodeBlob(file));
    if (my !== judgeSeq) return;
    // 위치 찾기 3.2초 → 네모 칸 1초 뒤 레이더가 왼쪽 끝에서 오른쪽 끝까지 2초 동안 훑으며 이물질 후보를 표시 → 등급 (움직임 줄이기 설정이면 바로 결과)
    let marks = null;
    if (!calm) {
      await pause(Math.max(0, 3200 - (performance.now() - t0))); if (my !== judgeSeq) return;
      marks = res.bbox ? await debrisMarks(url, res.bbox) : null; if (my !== judgeSeq) return;
      if (res.bbox) { lastJudge = { url, res, marks, mock: eng.mock, stage: 'scan' }; if (tab === 2) render(); await pause(3200); if (my !== judgeSeq) return; }
    }
    if (calm && res.bbox) marks = await debrisMarks(url, res.bbox);
    if (my !== judgeSeq) return;
    lastJudge = { url, res, marks, mock: eng.mock, stage: 'done' };
  } catch (e) {
    if (my !== judgeSeq) return;
    lastJudge = { url, err: String((e && e.message) || e) };
  }
  if (tab === 2) render();
}

// ───────── 리포트 ─────────
// 푸리가 설명하는 리포트 (puri-report.js): 현황 · AI 성능 두 탭, 장면마다 카드 하나
function report() {
  return puriHtml(rtab) + `<small>${esc(sd.meta.judged_by || '')} · 자료 ${esc(sd.meta.made || '')}</small>` + action('tab4', '대시보드 보기', 'primary');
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
  if (sd && tab === 3) mountPuri();
  if (sd && tab === 0 && promo) { const r = $('.promos'); if (r) r.scrollLeft = r.scrollWidth; } // 다시 그려도 보던 배너 그대로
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
  else if (key === 'tour') import('../tour.js').then((m) => m.startTour({ opener: b })).catch((err) => console.warn(err));
  else if (key === 'pg') { const r = $('.promos'); r.scrollTo({ left: +id ? r.scrollWidth : 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }
  else if (key === 'refall') refAllModal();
  else if (key === 'refview') modal('테스트 이미지 ' + (+id + 1), `<img class="big" src="${refFile(+id)}" alt="테스트 이미지 ${+id + 1}"><div class="refacts">${refActs(+id)}</div>` + action('refall', `${REF_N}장 목록으로`, 'primary ghost'));
  else if (key === 'reftry') { // 이 사진을 그대로 판정에 올려 본다
    if (dialog.open) dialog.close();
    fetch(refFile(+id)).then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); }).then((bl) => { scrollTo(0, 0); runJudge(bl); }).catch(() => modal('테스트 이미지', '<p>사진을 불러오지 못했어요. 네트워크를 확인해 주세요.</p>'));
  }
  else if (key === 'rtab') { rtab = +id; render(); scrollTo(0, 0); }
  else if (key === 'filter') { filter.has(id) ? filter.delete(id) : filter.add(id); b.classList.toggle('on', filter.has(id)); drawPins(); }
  else if (key === 'region') { const lv = !id ? [null, null] : id.length === 5 ? [id, null] : [region.gu, id]; setRegion(lv[0], lv[1]); const sh = $('.sheet'); if (sh) sh.hidden = true; }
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
// 대시보드(ops.html)가 열리면 앱 안 전용 스타일(버튼 테두리 없앰)을 덧입힌다 (같은 출처라 가능)
document.addEventListener('load', (e) => {
  const f = e.target; if (!f || f.tagName !== 'IFRAME' || !f.classList.contains('ops')) return;
  try { const d = f.contentDocument; if (!d || d.getElementById('app-embed')) return; d.getElementById('hub-back')?.remove(); /* 앱 하단 메뉴에 홈 탭이 있어 '달빗 홈' 버튼은 지운다 */ const l = d.createElement('link'); l.id = 'app-embed'; l.rel = 'stylesheet'; l.href = new URL('ops-embed.css', import.meta.url).href; d.head.appendChild(l); } catch { /* 무시 */ }
}, true);
document.addEventListener('change', (e) => { if (e.target.matches('input[type=file]') && e.target.files[0]) runJudge(e.target.files[0]); });
// 배너를 옆으로 넘기면 아래 점이 따라 바뀐다 (scroll 은 위로 전해지지 않아 잡는 단계에서 듣는다)
document.addEventListener('scroll', (e) => {
  const r = e.target; if (!r.classList || !r.classList.contains('promos')) return;
  promo = r.scrollLeft > r.clientWidth / 2 ? 1 : 0;
  document.querySelectorAll('.pdots button').forEach((d, n) => { d.classList.toggle('on', n === promo); d.setAttribute('aria-label', `배너 ${n + 1}${n === promo ? ' (지금)' : ''}`); });
}, true);
addEventListener('scroll', () => { $('header').style.transform = 'translateY(' + (-Math.max(0, scrollY) * 0.25) + 'px)'; }, { passive: true });

render();
loadSd().then((d) => {
  sd = d; places = d.places.filter((p) => p.lat != null); buildDongs(); render();
}, (err) => { $('main').innerHTML = `<p class="err">자료를 불러오지 못했어요: ${esc(err.message)}</p>`; });
