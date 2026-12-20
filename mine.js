// 내 기록 (#mine, AI 판정 안): 이 기기에서 판정해 저장한 사진 (IndexedDB). 등급(상 → 중 → 덮개 → 판단 불가 → 하) → 최근 순
// 휴대폰에서 기록을 열면 전체 화면 대화 상자(dialog, aria-modal)로 띄우고 바깥은 inert 로 막는다. 데스크톱은 오른쪽 칸에 그대로 둔다.
import { $, el, GRADES, ORDER, NEED, num, chip, renderResult, fmtTime, placeName, trapOutside } from './ui.js';
import { allItems, deleteItem, clearItems } from './db.js';
import { stackedBar } from './report.js';

const desktop = window.matchMedia('(min-width: 1024px)');
const detailEl = $('#detail'), detailBody = $('#detail-body');
let items = [], selectedId = null, lastFocus = null, open = false, release = null, renderSeq = 0;
const RANK = { high: 4, mid: 3, capped: 2, unknown: 1, low: 0 };
const listeners = new Set();

const sorted = (list) => list.slice().sort((a, b) => ((RANK[b.gradeKey] || 0) - (RANK[a.gradeKey] || 0)) || (b.ts - a.ts));
/** 기록을 다시 읽고 개수를 알린다 (탭의 ‘내 기록 N’, 지도의 내 판정 점) */
export async function loadMine() {
  try { items = sorted(await allItems()); } catch { items = []; }
  $('#mine-n').textContent = num(items.length);
  for (const f of listeners) f(items);
  return items;
}
export const onMineChange = (f) => listeners.add(f);

async function render() {
  const seq = ++renderSeq;
  await loadMine();
  if (!open || seq !== renderSeq) return; // 기다리는 사이 다른 화면으로 갔거나 더 새 그리기가 시작됨
  const n = items.length;
  $('#mine-empty').hidden = n > 0; $('#mine-body').hidden = n === 0; $('#btn-clear').hidden = n === 0;
  if (!n) { selectedId = null; paintDetail(); return; }
  const count = Object.fromEntries(ORDER.map((k) => [k, 0]));
  for (const it of items) count[it.gradeKey] = (count[it.gradeKey] || 0) + 1;
  const need = NEED.reduce((s, k) => s + count[k], 0);

  const sum = $('#mine-sum'); sum.replaceChildren();
  const nums = el('div', 'ms-nums');
  const big = (k, v, cls) => { const d = el('div', 'ms-n ' + (cls || '')); d.appendChild(el('span', 'k', k)); const b = el('b', '', num(v)); b.appendChild(el('em', '', '장')); d.appendChild(b); nums.appendChild(d); };
  big('판정한 사진', n); big('청소 필요', need, 'need');
  sum.append(nums, stackedBar(count, n, '내가 판정한 사진 등급 구성'));

  const ol = $('#mine-list'); ol.replaceChildren();
  items.forEach((it) => {
    const g = GRADES[it.gradeKey] || GRADES.unknown;
    const li = el('li');
    const b = el('button', 'mrow'); b.type = 'button'; b.dataset.id = it.id;
    b.setAttribute('aria-label', `${g.name} ${g.plain}, ${placeName({ loc: it.loc, src: 'my' })}, ${fmtTime.format(new Date(it.ts))}. 결과 열기`);
    const im = el('img'); im.src = it.thumb; im.alt = ''; im.loading = 'lazy'; im.decoding = 'async'; b.appendChild(im);
    const w = el('span', 'mw');
    const l1 = el('span', 'l1'); l1.appendChild(chip(it.gradeKey)); l1.append(g.plain); w.appendChild(l1);
    w.appendChild(el('span', 'l2', placeName({ loc: it.loc, src: 'my' })));
    w.appendChild(el('span', 'l3', fmtTime.format(new Date(it.ts))));
    b.appendChild(w);
    const cv = el('span', 'chev'); cv.setAttribute('aria-hidden', 'true'); cv.innerHTML = '<svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg>'; b.appendChild(cv);
    b.addEventListener('click', () => openDetail(it.id, b));
    li.appendChild(b); ol.appendChild(li);
  });
  if (selectedId != null && !items.some((x) => x.id === selectedId)) selectedId = null;
  if (desktop.matches && selectedId == null) selectedId = items[0].id;
  paintDetail();
}

function paintDetail() {
  const it = items.find((x) => x.id === selectedId);
  for (const b of $('#mine-list').querySelectorAll('.mrow')) b.setAttribute('aria-pressed', String(Number(b.dataset.id) === selectedId));
  if (!it) { detailEl.hidden = true; document.body.classList.remove('lock'); setModal(false); return; }
  renderResult(detailBody, it, {});
  detailEl.hidden = false;
  document.body.classList.toggle('lock', !desktop.matches);
  setModal(!desktop.matches);
}
/** 휴대폰: 대화 상자로 띄우고 바깥을 막는다 · 데스크톱: 오른쪽 칸(대화 상자 아님) */
function setModal(on) {
  if (on) { detailEl.setAttribute('role', 'dialog'); detailEl.setAttribute('aria-modal', 'true'); if (!release) release = trapOutside(detailEl); }
  else { detailEl.removeAttribute('role'); detailEl.removeAttribute('aria-modal'); if (release) { release(); release = null; } }
}
function openDetail(id, opener) {
  selectedId = id; lastFocus = opener || null; paintDetail();
  if (!desktop.matches) { detailEl.scrollTop = 0; $('#detail-close').focus(); }
}
function closeDetail(silent) {
  if (desktop.matches && !silent) return;
  if (!desktop.matches) selectedId = null;
  detailEl.hidden = desktop.matches ? detailEl.hidden : true;
  document.body.classList.remove('lock');
  paintDetail(); // 바깥 막기를 먼저 풀어야 원래 단추로 초점을 돌릴 수 있다
  if (!silent && lastFocus && lastFocus.isConnected) lastFocus.focus();
}
$('#detail-close').addEventListener('click', () => closeDetail(false));
detailEl.addEventListener('click', (e) => { if (e.target === detailEl) closeDetail(false); });
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open && !detailEl.hidden) closeDetail(false); });
$('#detail-delete').addEventListener('click', async () => {
  if (selectedId == null) return;
  if (!window.confirm('이 기록을 삭제할까요? 되돌릴 수 없습니다.')) return;
  await deleteItem(selectedId); selectedId = null; document.body.classList.remove('lock');
  await render();
});
$('#btn-clear').addEventListener('click', async () => {
  if (!window.confirm(`이 기기에 저장된 판정 기록 ${items.length}건을 모두 삭제할까요? 되돌릴 수 없습니다.`)) return;
  await clearItems(); selectedId = null; document.body.classList.remove('lock');
  await render();
});
desktop.addEventListener('change', () => { if (open) render(); else document.body.classList.remove('lock'); });

export function showMine() { open = true; $('#judge-main').hidden = true; $('#judge-mine').hidden = false; render(); }
export function hideMine() {
  open = false; renderSeq++; selectedId = null; $('#judge-main').hidden = false; $('#judge-mine').hidden = true;
  detailEl.hidden = true; document.body.classList.remove('lock'); setModal(false);
}
loadMine().catch(() => {});
