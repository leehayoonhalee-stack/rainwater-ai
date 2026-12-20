// 예시 사진: 성동구 신고 사진 중 미리 보기 이미지(data/thumbs/)가 있는 사진. ‘예시로 해 보기’ 세 장과 ‘전체 보기’ 격자.
// 등급·확률·빗물받이 상자·위험 점수는 data/seongdong.json 에 저장된 판정 결과 그대로다 (판정 모델을 받지 않는다).
// 이 기기에서 직접 판정한 사진(IndexedDB)이 있으면 맨 앞에 둔다. 사진마다 등급과 위치만 적는다.
import { el, GRADES, ORDER, chip, placeName, photoFrame } from './ui.js';
import { loadSd } from './data.js';
import { allItems } from './db.js';

/** 성동구 사진 → renderResult 에 넘길 판정 기록 */
export function resultOf(r) {
  const unknown = r.key === 'unknown';
  return {
    gradeKey: r.key, grade: GRADES[r.key].name, prob: unknown ? null : r.p, probs: null, gated: unknown,
    reasons: unknown ? (r.whys && r.whys.length ? r.whys : []) : [], risk: { level: r.lvl, score: r.risk },
    detConf: r.dc != null ? r.dc : 0, bbox: r.box, thumb: r.thumb, ms: null,
  };
}

let sdP = null;
/** 성동구 사진 목록 (최근 날짜부터): [{ id, key, thumb, place, result, mine:false }] */
function loadSdGallery() {
  if (!sdP) {
    sdP = loadSd().then((sd) => sd.recs.filter((r) => r.thumb)
      .sort((a, b) => (b.d || '').localeCompare(a.d || '') || Number(b.rn || 0) - Number(a.rn || 0) || String(a.k).localeCompare(String(b.k)) || a.f.localeCompare(b.f))
      .map((r) => ({ id: r.id, key: r.key, thumb: r.thumb, place: placeName(r), result: resultOf(r), rec: r, mine: false })));
    sdP.catch(() => { sdP = null; });
  }
  return sdP;
}
/** 예시 세 장 (상 · 중 · 하): 세 사진의 촬영 조건이 비슷하도록 고른다.
 *  신고 당시 사진 · 빗물받이 상자가 사진 가운데 가까이 · 상자 크기가 비슷한(넓이 약 8%) 것 · 모델 분류 점수가 높은 것 순.
 *  미리 보기는 상자를 가운데에 두고 상자 둘레 약 2.2배로 자르므로 빗물받이가 칸의 절반쯤을 차지한다. */
export async function pickExamples(keys = ['high', 'mid', 'low']) {
  const sd = await loadSd();
  const fit = (r) => {
    if (!r.box) return -9;
    const [x0, y0, x1, y1] = r.box, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, area = (x1 - x0) * (y1 - y0);
    return (r.p || 0) - 1.2 * Math.hypot(cx - 0.5, cy - 0.55) - 0.25 * Math.abs(Math.log(Math.max(area, 1e-3) / 0.08)) + (r.k === '신고당시' ? 0.3 : 0);
  };
  return keys.map((k) => sd.recs.filter((r) => r.thumb && r.key === k).sort((a, b) => fit(b) - fit(a) || (b.d || '').localeCompare(a.d || ''))[0])
    .filter(Boolean)
    .map((r) => ({ id: r.id, key: r.key, thumb: r.thumb, place: placeName(r), result: resultOf(r), rec: r, mine: false }));
}
/** 내가 판정한 사진 (이 기기): 최근 것부터 */
async function loadMine() {
  try {
    const items = await allItems();
    return items.filter((it) => it.thumb).sort((a, b) => b.ts - a.ts)
      .map((it) => ({ id: 'm' + it.id, key: it.gradeKey || 'unknown', thumb: it.thumb, place: placeName({ loc: it.loc, src: 'my' }), result: it, mine: true }));
  } catch { return []; }
}

/**
 * renderGallery(box, onPick, { page })
 *  등급 거름 단추 + 사진 격자 + ‘더 보기’. 사진은 loading="lazy" 로 화면에 들어올 때 받는다.
 *  onPick(entry): entry.result 를 renderResult 로 그린다 (entry.mine 이면 내 기록 그대로)
 *  반환: { refresh() } — 내 사진이 늘었을 때 다시 그린다
 */
export function renderGallery(box, onPick, opts = {}) {
  const PAGE = opts.page || 12;
  const G = { list: [], filter: 'all', shown: PAGE, sel: null };
  box.replaceChildren(el('p', 'gl-load', '불러오는 중…'));
  const bar = el('div', 'gl-filt'); bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', '등급으로 거르기');
  const grid = el('ul', 'gl-grid');
  const more = el('button', 'btn btn-secondary gl-more'); more.type = 'button';
  const count = (k) => (k === 'all' ? G.list.length : G.list.filter((x) => x.key === k).length);
  function paintBar() {
    bar.replaceChildren();
    for (const k of ['all', ...ORDER]) {
      const n = count(k); if (k !== 'all' && !n) continue;
      const b = el('button', 'gl-f' + (k === 'all' ? '' : ` c-${k}`)); b.type = 'button';
      b.setAttribute('aria-pressed', String(G.filter === k));
      if (k !== 'all') b.appendChild(el('i'));
      b.append(k === 'all' ? '전체' : GRADES[k].name);
      b.appendChild(el('small', '', String(n)));
      b.dataset.k = k;
      b.addEventListener('click', () => { G.filter = k; G.shown = PAGE; paint(); const nb = bar.querySelector(`[data-k="${k}"]`); if (nb) nb.focus({ preventScroll: true }); }); // 다시 그린 뒤에도 누른 단추에 초점을 둔다
      bar.appendChild(b);
    }
  }
  function paint() {
    paintBar();
    const list = G.filter === 'all' ? G.list : G.list.filter((x) => x.key === G.filter);
    grid.replaceChildren();
    for (const x of list.slice(0, G.shown)) {
      const li = el('li');
      const b = el('button', `gl-it c-${x.key}`); b.type = 'button';
      b.setAttribute('aria-pressed', String(G.sel === x.id));
      b.setAttribute('aria-label', `${x.mine ? '내 사진, ' : ''}${x.place}, ${GRADES[x.key].name} ${GRADES[x.key].plain}. 판정 결과 보기`);
      const fig = el('span', 'gl-f1');
      fig.appendChild(photoFrame(x.thumb, { ar: x.rec && x.rec.ar, box: x.rec && x.rec.box, key: x.key, frameAr: 4 / 3, zoom: false, lazy: true }));
      fig.appendChild(chip(x.key));
      if (x.mine) fig.appendChild(el('span', 'gl-mine', '내 사진'));
      b.appendChild(fig);
      b.appendChild(el('span', 'gl-pl', x.place));
      b.addEventListener('click', () => {
        G.sel = x.id;
        for (const y of grid.querySelectorAll('.gl-it')) y.setAttribute('aria-pressed', String(y === b));
        onPick(x, b);
      });
      li.appendChild(b); grid.appendChild(li);
    }
    const left = list.length - G.shown;
    more.hidden = left <= 0;
    more.textContent = `더 보기 (${Math.min(PAGE, left)}장)`;
  }
  more.addEventListener('click', () => {
    const first = grid.children.length;
    G.shown += PAGE; paint();
    const nx = grid.children[first] && grid.children[first].querySelector('button');
    if (nx) nx.focus({ preventScroll: true });
  });
  async function load() {
    const [sd, mine] = await Promise.all([loadSdGallery(), opts.mine === false ? [] : loadMine()]);
    G.list = [...mine, ...sd];
    box.replaceChildren(bar, grid, more);
    paint();
  }
  const ready = load().catch(() => { box.replaceChildren(el('p', 'gl-load', '사진을 불러오지 못했습니다.')); });
  return { ready, refresh: () => load().catch(() => {}) };
}
