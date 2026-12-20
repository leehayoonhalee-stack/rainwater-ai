// 관제 대시보드 왼쪽 위 '판정 시연' 칸: 성동구 과거 신고 사진을 한 장씩 띄우고
// 스캔 → 빗물받이 상자 → 위치 → 등급 순으로 보여 준 뒤 다음 사진으로 넘어간다.
//  - 등급·상자는 data/seongdong.json 에 저장된 모델 판정 그대로다 (여기서 새로 판정하지 않는다).
//  - 상자 좌표가 없는 사진은 상자를 그리지 않는다.
//  - 실시간이 아니다: '시연' 꼬리표를 단다.
//  - 누르면 그 장소를 연다. 마우스를 올리거나 초점이 있으면 지금 사진에서 멈춘다.
import { el, GRADES, placeName, cropRect } from './ui.js';

const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const PIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5a7 7 0 0 0-7 7c0 5 7 12 7 12s7-7 7-12a7 7 0 0 0-7-7z"/><circle cx="12" cy="9.5" r="2.6"/></svg>';
// 단계 시각 (ms): 스캔 시작 · 상자 · 위치 · 등급 · 물러남 · 다음
const T = { scan: 150, box: 1500, pin: 2000, grade: 2500, out: 5200, next: 5600 };
const TR = { show: 200, out: 6400, next: 6800 }; // 움직임 줄이기: 한 번에 나타나고 사라진다

/** createJudge(root, { onOpen(place, opener) }) → { update(places), destroy() } */
export function createJudge(root, opts = {}) {
  const S = { pool: [], i: -1, cur: null, timers: [], hold: false, vis: true, gen: 0, sig: '' };

  const btn = el('button', 'oj-stage'); btn.type = 'button';
  const ph = el('div', 'oj-ph');
  const img = el('img', 'oj-img'); img.alt = ''; img.decoding = 'async';
  ph.appendChild(img);
  const grid = el('i', 'oj-grid'), scan = el('i', 'oj-scan');
  const vf = el('i', 'oj-vf'); // 화면 네 귀퉁이
  const bx = el('span', 'oj-bx');
  for (const c of ['a', 'b', 'd', 'e']) bx.appendChild(el('i', 'c ' + c));
  bx.appendChild(el('b', '', '빗물받이'));
  const demo = el('span', 'oj-demo', '시연');
  const loc = el('span', 'oj-loc'); const pin = el('span', 'oj-pin'); pin.innerHTML = PIN; const addr = el('span', 'oj-addr');
  loc.append(pin, addr);
  const stamp = el('span', 'oj-stamp');
  for (const n of [grid, scan, vf, bx, demo, loc, stamp]) n.setAttribute('aria-hidden', 'true');
  btn.append(ph, grid, scan, vf, bx, demo, loc, stamp);
  root.replaceChildren(btn);

  btn.addEventListener('click', () => { if (S.cur && opts.onOpen) opts.onOpen(S.cur, btn); });
  const setHold = (v) => { S.hold = v; };
  btn.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') setHold(true); });
  btn.addEventListener('pointerleave', () => setHold(btn.matches(':focus-visible')));
  btn.addEventListener('focus', () => setHold(true));
  btn.addEventListener('blur', () => setHold(false));
  const io = 'IntersectionObserver' in window ? new IntersectionObserver((es) => { S.vis = es.some((e) => e.isIntersecting); }) : null;
  if (io) io.observe(btn);
  const paused = () => S.hold || !S.vis || document.hidden || document.documentElement.classList.contains('o-sim');

  const clear = () => { for (const t of S.timers) clearTimeout(t); S.timers = []; };
  const at = (ms, fn) => { S.timers.push(setTimeout(fn, ms)); };
  const setPh = (n) => { btn.dataset.ph = String(n); };

  /** 사진을 칸 비율에 맞게 자르고 상자 자리를 다시 잰다 */
  function lay(p) {
    const r = p.rep, w = btn.clientWidth || 1, h = btn.clientHeight || 1;
    const fAr = w / h, srcAr = r.ar || (img.naturalWidth / img.naturalHeight) || 4 / 3;
    const c = cropRect(srcAr, fAr, r.box || null, 0.5);
    img.style.width = (100 / c.w) + '%'; img.style.height = (100 / c.h) + '%';
    img.style.left = (-100 * c.x / c.w) + '%'; img.style.top = (-100 * c.y / c.h) + '%';
    if (r.box) {
      const [x0, y0, x1, y1] = r.box;
      bx.style.left = (100 * (x0 - c.x) / c.w) + '%'; bx.style.top = (100 * (y0 - c.y) / c.h) + '%';
      bx.style.width = (100 * (x1 - x0) / c.w) + '%'; bx.style.height = (100 * (y1 - y0) / c.h) + '%';
      bx.classList.toggle('flip', (y0 - c.y) / c.h < 0.16);
    }
  }
  const ro = 'ResizeObserver' in window ? new ResizeObserver(() => { if (S.cur) lay(S.cur); }) : null;
  if (ro) ro.observe(btn);

  const load = (url) => new Promise((res) => { const i = new Image(); i.decoding = 'async'; i.onload = () => res(true); i.onerror = () => res(false); i.src = url; });

  async function next() {
    clear();
    const gen = ++S.gen;
    if (!S.pool.length) { S.cur = null; setPh(0); btn.hidden = true; return; }
    btn.hidden = false;
    // 멈춤 중이면 기다린다 (지금 사진을 그대로 둔다)
    while (paused()) { await new Promise((r) => setTimeout(r, 400)); if (gen !== S.gen) return; }
    let p = null;
    for (let k = 0; k < Math.min(S.pool.length, 6); k++) {
      S.i = (S.i + 1) % S.pool.length;
      const cand = S.pool[S.i];
      if (await load(cand.rep.thumb)) { p = cand; break; }
      if (gen !== S.gen) return;
    }
    if (gen !== S.gen) return;
    if (!p) { at(3000, next); return; }
    S.cur = p;
    const r = p.rep, g = GRADES[r.key] || GRADES.unknown;
    img.src = r.thumb;
    bx.hidden = !r.box;
    lay(p);
    addr.textContent = placeName(r, true);
    stamp.textContent = g.name;
    stamp.className = `oj-stamp g-${r.key}` + (g.name.length > 1 ? ' long' : '');
    btn.className = `oj-stage c-${r.key}`;
    btn.setAttribute('aria-label', `시연 판정: ${placeName(r, true)}, AI 판정 ${g.name}. 누르면 장소를 엽니다`);
    setPh(0);
    void btn.offsetWidth; // 단계 0 을 한 번 그린 뒤 시작해야 애니메이션이 다시 돈다
    if (reduce.matches) {
      at(TR.show, () => setPh(4));
      at(TR.out, () => holdThen(gen, () => { setPh(5); at(TR.next - TR.out, next); }));
    } else {
      at(T.scan, () => setPh(1));
      at(T.box, () => setPh(2));
      at(T.pin, () => setPh(3));
      at(T.grade, () => setPh(4));
      at(T.out, () => holdThen(gen, () => { setPh(5); at(T.next - T.out, next); }));
    }
  }
  /** 마우스·초점이 있으면 결과 화면에서 멈췄다가 풀리면 이어 간다 */
  function holdThen(gen, fn) {
    if (gen !== S.gen) return;
    if (paused()) { at(400, () => holdThen(gen, fn)); return; }
    fn();
  }

  return {
    /** 지금 거르기의 장소 목록. 사진이 있는 곳만, 최근 신고부터 */
    update(places) {
      const pool = places.filter((p) => p.rep && p.rep.thumb)
        .sort((a, b) => String(b.rep.rdate || b.rep.d || '').localeCompare(String(a.rep.rdate || a.rep.d || '')));
      const sig = pool.map((p) => p.addr).join('|');
      if (sig === S.sig) return;
      S.sig = sig; S.pool = pool; S.i = -1;
      next();
    },
    destroy() { clear(); S.gen++; if (io) io.disconnect(); if (ro) ro.disconnect(); root.replaceChildren(); },
  };
}
