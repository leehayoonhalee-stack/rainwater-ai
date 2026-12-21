// 홈 도시 모형 (React 섬 react/home-map.js 를 붙인다).
// 외부 지도 API 없이 이 사이트가 가진 자료만 쓴다: 성동구 행정동 경계(SGIS) · OSM 도로 · OSM 물·녹지(data/map/osm-11200.json) ·
// 신고 장소 36곳의 실제 좌표(data.js buildPlaces) → 기울인 흰 판 위에서 확대·이동하고, 핀은 확대하면 풀린다.
// 실패하면 기존 district.webp 그림이 그대로 남는다.
import { loadDong, loadRoads, project, inFeature } from './map.js';
import { SD_SGG, loadSd } from './data.js';
import { GRADES, RISK_LABEL, placeName, openPhoto } from './ui.js';

const GRADE_COLOR = { high: '#ff7a7a', mid: '#ffb866', low: '#7fdcaa', capped: '#a8b4ff', unknown: '#c4c8d2' };
// 의미 있는 위치 (공개 좌표, 위경도). 행정동 경계 안에 들어가는지 아래에서 확인해 벗어나면 뺀다.
const LANDMARKS = [
  ['왕십리역', 37.5614, 127.0371], ['성수역', 37.5446, 127.0559], ['서울숲', 37.5443, 127.0374], ['한양대', 37.5554, 127.0436],
  ['옥수역', 37.5405, 127.0177], ['금호역', 37.5479, 127.0158], ['뚝섬역', 37.5473, 127.0471], ['행당역', 37.5574, 127.0296], ['응봉역', 37.5497, 127.0346],
];
let osmCache = null;
const loadOsm = () => osmCache || (osmCache = fetch(new URL('./data/map/osm-11200.json', import.meta.url)).then((r) => { if (!r.ok) throw new Error('osm ' + r.status); return r.json(); }));
const r2 = (v) => Math.round(v * 100) / 100;
/** 델타 부호화한 선·면 → path d (투영 좌표). close: 면 */
function pathOf(list, q, close) {
  let out = '';
  for (const row of list) {
    let X = row[0], Y = row[1];
    let [x, y] = project(X / q, Y / q);
    out += 'M' + r2(x) + ' ' + r2(y);
    for (let i = 2; i < row.length; i += 2) { X += row[i]; Y += row[i + 1]; [x, y] = project(X / q, Y / q); out += 'L' + r2(x) + ' ' + r2(y); }
    if (close) out += 'Z';
  }
  return out;
}
function loadCss(href) {
  if (document.querySelector(`link[data-react-css="${href}"]`)) return;
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; l.dataset.reactCss = href; document.head.appendChild(l);
}

let handle = null;
export async function drawMiniature(host) {
  if (handle) return;
  const [dong, roads, osm, sd, mod] = await Promise.all([
    loadDong(SD_SGG), loadRoads(SD_SGG), loadOsm().catch(() => null), loadSd(),
    import('./react/home-map.js'),
  ]);
  if (!dong || !dong.features.length) throw new Error('no dong');
  loadCss(new URL('./react/home-map.css', import.meta.url).href);

  const geo = {
    bbox: dong.bbox,
    dong: dong.features.map((f) => ({ code: f.code, name: f.name, d: f.d, lp: f.lp })),
    roads,
    osm: osm ? { water: pathOf(osm.water, osm.q, true), green: pathOf(osm.green, osm.q, true), lines: pathOf(osm.lines, osm.q, false) } : { water: '', green: '', lines: '' },
    landmarks: LANDMARKS.map(([name, lat, lng]) => { const [x, y] = project(lng, lat); return { name, x, y }; })
      .filter((l) => dong.features.some((f) => inFeature(f, l.x, l.y))),
  };
  const byId = new Map();
  const pins = (sd.places || []).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng)).map((p) => {
    const [x, y] = project(p.lng, p.lat);
    const g = GRADES[p.key] || GRADES.unknown, r = p.rep || {};
    byId.set(p.id, p);
    return {
      id: p.id, x, y, color: GRADE_COLOR[p.key] || GRADE_COLOR.unknown, colorInk: GRADE_COLOR[p.key] || '#fff',
      title: placeName(r, true) || p.addr || '장소', dong: p.dong, reports: p.reports, last: p.last ? `${p.last.slice(0, 4)}.${p.last.slice(4, 6)}.${p.last.slice(6)}` : '',
      gradeName: g.name, plain: g.plain, conf: p.key === 'unknown' || r.p == null ? null : r.p, score: p.score || 0,
      risk: RISK_LABEL[r.risk] || '', hasPhoto: !!r.thumb, thumb: r.thumb || '',
    };
  });
  const onPhoto = (id, opener) => {
    const p = byId.get(id); if (!p || !p.rep || !p.rep.thumb) return;
    const r = p.rep;
    openPhoto(r.thumb, { box: r.box, key: r.key, alt: `${placeName(r, true)} 신고 당시 사진`, opener });
  };
  const box = document.createElement('div'); box.className = 'hm-host';
  host.prepend(box);
  handle = mod.mountHomeMap(box, { geo, pins, onPhoto, labels: { map: '성동구 신고 장소 지도' } });
  host.classList.add('has-mini');
  window.__hmDebug = { geo, pins }; // 개발 확인용 (읽기 전용 데이터)
}
