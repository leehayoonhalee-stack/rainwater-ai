// 판정하기 화면의 ‘사진 위치’: 사진에 GPS 정보가 있으면 자동으로, 없으면 지도에서 직접 고른다 (안 골라도 된다).
// 고른 위치는 판정 기록과 함께 이 기기(IndexedDB)에만 저장한다. 어디로도 보내지 않는다.
import { RegionMap, locate, loadIndex, unproject } from './map.js';
import { updateItem } from './db.js';
import { readGps } from './exif.js';
import { $, el } from './ui.js';

const panel = $('#loc'), statusEl = $('#loc-status'), mapEl = $('#loc-map');
let job = 0, cur = null, recId = null, map = null, mode = 'idle', onSaved = null, note = '';

function ensureMap() {
  if (map) return map;
  map = new RegionMap(mapEl, {
    mode: 'pick', label: '위치 고르기 지도: 시·도, 시·군·구, 동 순서로 누릅니다',
    onNavigate: (st) => {
      if (mode !== 'pick') return;
      if (st.level === 3) {
        const c = unproject(st.d.lp[0], st.d.lp[1]);
        cur = makeLoc(c, st, 'manual', 'dong');
        map.setPin(null);
        persist();
      }
      render();
    },
    onPick: (ll) => {
      const st = map.state();
      if (st.level !== 3) return;
      mode = 'pick';
      cur = makeLoc(ll, st, 'manual', 'point');
      persist(); render();
    },
  });
  // 자동으로 정한 위치를 보고 있다가 지도를 누르면 직접 고르기로 바뀐다
  const toPick = () => { if (mode === 'auto') { mode = 'pick'; note = ''; render(); } };
  mapEl.addEventListener('pointerdown', toPick);
  mapEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') toPick(); });
  loadIndex().then((ix) => {
    if (ix && ix.source) $('#loc-attr').textContent = `지도: ${String(ix.source).replace(/\s*\(https?:[^)]*\)/, '')}` + (ix.license ? ` · ${ix.license}` : '')
      + (ix.roads && ix.roads.attribution ? ` · ${ix.roads.attribution}` : '');
  }).catch(() => {});
  return map;
}

function makeLoc(ll, st, src, prec) {
  return {
    lat: Math.round(ll.lat * 1e6) / 1e6, lng: Math.round(ll.lng * 1e6) / 1e6,
    sido: st.names[0] || '', sgg: st.names[1] || '', dong: st.names[2] || '',
    codes: { sido: st.codes[0] || null, sgg: st.codes[1] || null, dong: st.codes[2] || null },
    src, prec,
  };
}

function persist() {
  if (recId == null) return; // 아직 판정 중: 판정이 끝나 기록할 때 같이 넣는다
  updateItem(recId, { loc: cur }).then(() => { if (onSaved) onSaved(); }).catch(() => {});
}

function btn(text, cls, fn) { const b = el('button', 'btn btn-small ' + cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; }
const names = (l) => [l.sido, l.sgg, l.dong].filter(Boolean).join(' ');

function render() {
  statusEl.replaceChildren();
  const line = (cls, text) => statusEl.appendChild(el('p', cls, text));
  const row = el('div', 'loc-actions');
  if (mode === 'reading') { line('loc-main', '사진의 위치 정보를 확인하는 중…'); mapEl.hidden = true; return; }
  if (mode === 'none') {
    line('loc-main', '위치 없이 기록합니다.');
    row.appendChild(btn('지도에서 고르기', 'btn-secondary', () => startPick()));
    statusEl.appendChild(row); mapEl.hidden = true; return;
  }
  mapEl.hidden = false;
  if (mode === 'auto' && cur) {
    const p = el('p', 'loc-main');
    p.append('사진 위치 정보로 자동 지정: '); p.appendChild(el('strong', '', names(cur)));
    statusEl.appendChild(p);
    line('loc-sub', `위도 ${cur.lat.toFixed(5)}, 경도 ${cur.lng.toFixed(5)} · 지도를 누르면 직접 고칠 수 있습니다`);
    row.append(btn('변경', 'btn-secondary', () => startPick()), btn('위치 빼기', 'btn-quiet', clearLoc));
  } else {
    if (note) line('loc-note', note);
    if (cur) {
      const p = el('p', 'loc-main');
      p.append('고른 위치: '); p.appendChild(el('strong', '', names(cur)));
      p.append(cur.prec === 'point' ? ' · 핀 위치' : ' · 동 중심');
      statusEl.appendChild(p);
      line('loc-sub', cur.prec === 'point' ? '다른 자리를 누르면 핀을 옮깁니다.' : '동 안을 한 번 더 누르면 정확한 자리에 핀을 꽂습니다. 동까지만 골라도 됩니다.');
    } else {
      line('loc-main', '빗물받이가 있는 곳을 지도에서 골라 주세요.');
      line('loc-sub', '시·도 → 시·군·구 → 동 순서로 누릅니다. 동을 고른 뒤 그 안을 한 번 더 누르면 핀을 꽂습니다.');
    }
    row.appendChild(btn(cur ? '위치 빼기' : '위치 없이 두기', 'btn-quiet', clearLoc));
  }
  if (cur) { const a = el('a', 'loc-link', '위험 지도에서 보기'); a.href = '#dash'; row.appendChild(a); }
  statusEl.appendChild(row);
}

function clearLoc() { cur = null; mode = 'none'; note = ''; if (map) map.setPin(null); persist(); render(); }
function startPick(msg = '') {
  mode = 'pick'; note = msg;
  render();
  const m = ensureMap();
  const st = m.state();
  if (cur && cur.codes.dong) { if (st.codes[2] !== cur.codes.dong) m.go([cur.codes.sido, cur.codes.sgg, cur.codes.dong]); }
  else if (!m.st) m.go([]);
  else if (st.level === 3) m.go(st.codes.slice(0, 2)); // 새 사진: 앞 사진의 구까지 열어 두고 동은 새로 고르게 한다
}

/** 새 사진을 받았을 때. file 의 EXIF 에서 위치를 찾고, 없으면 지도로 고르게 한다. */
export async function locStart(file, saved) {
  const my = ++job;
  cur = null; recId = null; onSaved = saved || null; note = '';
  panel.hidden = false; mode = 'reading'; render();
  if (map) map.setPin(null);
  const gps = await readGps(file);
  if (my !== job) return;
  if (gps) {
    let r = null;
    try { r = await locate(gps.lat, gps.lng); } catch { r = null; }
    if (my !== job) return;
    if (r && r.sido && r.sgg && r.dong) {
      const st = { names: [r.sido.name, r.sgg.name, r.dong.name], codes: [r.sido.code, r.sgg.code, r.dong.code] };
      cur = makeLoc(gps, st, 'exif', 'point');
      mode = 'auto'; render();
      const m = ensureMap();
      m.setPin(gps);
      await m.go(st.codes);
      if (my === job) persist();
      return;
    }
    startPick(r ? `사진 위치(위도 ${gps.lat.toFixed(4)}, 경도 ${gps.lng.toFixed(4)})의 동을 찾지 못했습니다. 지도에서 직접 골라 주세요.`
      : `사진 위치(위도 ${gps.lat.toFixed(4)}, 경도 ${gps.lng.toFixed(4)})가 국내 지도 범위 밖입니다. 지도에서 직접 골라 주세요.`);
    return;
  }
  startPick(/\.(png|hei[cf])$/i.test(file.name || '') || /png|hei[cf]/i.test(file.type || '') ? '이 형식의 사진에서는 위치 정보를 읽지 않습니다.' : '사진에 위치 정보가 없습니다.');
}
/** 판정 기록을 저장할 때 넣을 위치 (없으면 null) */
export const locCurrent = () => cur;
/** 판정 기록이 저장된 뒤: 이후에 고른 위치는 이 기록에 바로 반영한다 */
export function locAttach(id) { recId = id; }
export function locHide() { job++; panel.hidden = true; recId = null; cur = null; mode = 'idle'; }
