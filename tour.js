// 30초 둘러보기: 주소 하나(금호동2가 1220-1)로 사진 → 판정 → 처리 결과 비교 → 추천 경로 → 관제 → 끝까지 잇는다.
//  · 앱 상태를 바꾸지 않는다: 주소(해시)·저장소·지도 화면을 건드리지 않고, 화면 위에 덮는 창 하나로만 보인다. 닫으면 연 단추로 돌아간다.
//  · AI 모델을 받지 않는다: 이미 공개된 신고 사진과 저장된 판정 결과만 쓴다.
//  · 5초 안팎마다 자동으로 넘어가고(이전·일시정지·다음·건너뛰기), 동작 줄이기 설정이면 자동으로 넘기지 않는다.
import { $, el, GRADES, chip, photoFrame, trapOutside } from './ui.js';
import { loadSd, routeStops, SD_SGG } from './data.js';
import { RegionMap } from './map.js';
import { initLayers } from './layers.js';
import { pickCase } from './home.js';

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const DUR = [5, 5, 5, 6, 5, 4]; // 초 (합 30)
const SD_CODES = ['11', SD_SGG];
let open = null, loading = false;
// 경로 지도는 한 번만 만들어 다시 쓴다 (RegionMap 은 창 전체에 포인터 감시를 단다)
let mapBox = null, mapLayers = null, mapRoute = null, mapWait = null;

/** 둘러보기 주소: 금호동2가 1220-1 (신고 2431번, 신고 당시 상 → 처리 결과 중). 자료가 바뀌어 없으면 홈 대표 사례 */
function tourPlace(sd) {
  return sd.places.find((p) => /금호동2가\s*1220-1$/.test(p.addr) && p.rep && p.repAfter) || pickCase(sd.places);
}
const short = (p) => p.addr.replace(/^서울(특별시)?\s*/, '').replace(/^성동구\s*/, '');

function svgIcon(d) { const s = el('span', 'tr-ic'); s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`; return s; }

/** 단계별 화면 */
function steps(sd, p) {
  const r = p.rep, a = p.repAfter, g = GRADES[r.key], ga = a ? GRADES[a.key] : null;
  const name = short(p);
  const s1 = () => {
    const w = el('div', 'tr-card tr-hero');
    w.appendChild(photoFrame(r.thumb, { ar: r.ar, box: r.box, key: r.key, frameAr: 4 / 5, zoom: false, alt: `${name} 신고 당시 사진` }));
    const c = el('div', 'tr-cap');
    const l1 = el('span', 'tr-l1'); l1.append(chip(r.key), el('b', '', g.plain), el('span', '', '지난 신고 당시'));
    c.append(l1, el('strong', 'tr-addr', name), el('span', 'tr-meta', `${p.dong || ''} · 신고 ${r.rn}번`));
    w.appendChild(c);
    return w;
  };
  const s2 = () => {
    const w = el('div', 'tr-card tr-zoom');
    w.appendChild(photoFrame(r.thumb, { ar: r.ar, box: r.box, key: r.key, frameAr: 1, zoom: false, boxLabel: `${g.name} · ${g.plain}`, alt: `${name} 빗물받이 부분 확대` }));
    const res = el('div', 'tr-res');
    res.appendChild(el('span', 'tr-eb', 'AI 추정 결과'));
    const l = el('span', 'tr-l1'); l.append(chip(r.key), el('b', '', g.plain)); res.appendChild(l);
    res.appendChild(el('span', 'tr-meta', `권장: ${g.action}`));
    res.appendChild(el('span', 'tr-note', '사진 상태에 따라 실제 막힘 정도와 다를 수 있습니다'));
    w.appendChild(res);
    return w;
  };
  const s3 = () => {
    const w = el('div', 'tr-card tr-cmp');
    const mk = (rec, label, gg) => {
      const f = el('figure', 'tr-fig');
      f.appendChild(photoFrame(rec.thumb, { ar: rec.ar, box: rec.box, key: rec.key, frameAr: 4 / 5, zoom: false, alt: `${name} ${label} 사진` }));
      const cap = el('figcaption'); cap.append(el('span', '', label), chip(rec.key)); f.appendChild(cap);
      f.appendChild(el('span', 'tr-meta', gg.plain));
      return f;
    };
    const row = el('div', 'tr-pair');
    row.appendChild(mk(r, '신고 당시', g));
    if (a) row.appendChild(mk(a, '처리 결과', ga));
    w.appendChild(row);
    w.appendChild(el('p', 'tr-meta', `두 사진 모두 신고 ${r.rn}번 · ${p.status ? '공개 신고 ' + p.status : '공개 신고'}`));
    return w;
  };
  const s4 = () => {
    const w = el('div', 'tr-card tr-route');
    if (!mapBox) {
      mapBox = el('div', 'mini-box tr-map');
      mapWait = el('p', 'tr-meta tr-wait', '경로 계산 중…');
    }
    w.append(mapBox, mapWait);
    return w;
  };
  const s5 = () => {
    const w = el('div', 'tr-card tr-ops');
    const h = el('div', 'tr-ops-h'); h.append(svgIcon('<rect x="3.5" y="4.5" width="17" height="12" rx="2"/><path d="M8 20h8M12 16.5V20"/>'), el('b', '', '관제 대시보드'));
    w.appendChild(h);
    const row = el('div', 'tr-ops-row');
    row.append(chip(p.key), el('span', 'tr-ops-a', name), el('span', 'tr-ops-tag', '점검 후보'));
    w.appendChild(row);
    w.appendChild(el('p', 'tr-meta', `${p.dong || ''} · 이 주소 신고 ${p.addrReports || p.reports || 1}건 · 반경 50m 신고 ${p.near || 0}건`));
    w.appendChild(el('p', 'tr-body', '관제 대시보드에서 이 주소를 점검 후보로 봅니다. 담당자가 점검 주기와 결과를 기록합니다.'));
    const lk = el('a', 'tr-link', '관제 대시보드 새 창으로 보기'); lk.href = './ops.html'; lk.target = '_blank'; lk.rel = 'noopener';
    w.appendChild(lk);
    return w;
  };
  const s6 = (close) => {
    const w = el('div', 'tr-card tr-end');
    w.appendChild(el('b', 'tr-end-t', '둘러보기를 마쳤습니다'));
    w.appendChild(el('p', 'tr-body', '내 사진으로 직접 판정해 보거나, 청소 지도에서 이 주소를 다시 볼 수 있습니다.'));
    const b1 = el('a', 'btn btn-primary', '내 사진 판정하기'); b1.href = '#judge';
    const b2 = el('a', 'btn btn-secondary', '청소 지도 보기'); b2.href = `#map-place-${p.id}`;
    for (const b of [b1, b2]) b.addEventListener('click', () => close(false));
    const row = el('div', 'tr-end-b'); row.append(b1, b2);
    w.appendChild(row);
    return w;
  };
  return [
    { make: s1, text: `${name}. 지난 신고 당시 사진입니다.` },
    { make: s2, text: `AI가 빗물받이를 찾아 ‘${g.plain}(${g.name})’으로 추정했습니다.` },
    { make: s3, text: a ? `같은 신고 ${r.rn}번의 처리 결과 사진은 ‘${ga.plain}(${ga.name})’입니다.` : '처리 결과 사진이 없는 신고입니다.' },
    { make: s4, text: '추천 경로를 계산하는 중입니다.', route: true },
    { make: s5, text: '관제 대시보드에서 이 주소를 점검 후보로 봅니다.' },
    { make: s6, text: '내 사진 판정 또는 청소 지도 보기로 이어집니다.', end: true },
  ];
}

/** 경로 지도 (4단계): 처음 한 번 만들고, 이 주소의 순번만 표시한다 */
async function ensureRoute(sd, p, onText) {
  const say = (t) => { if (mapWait) mapWait.textContent = t; };
  const done = (R) => {
    const i = R.order.findIndex((o) => o.stop.items[0].rec === p);
    const t = i >= 0 ? `추천 경로 ${R.order.length}곳 중 ${i + 1}번째로 들릅니다. 전체 약 ${Math.round(R.km)}km.` : `추천 경로 ${R.order.length}곳, 전체 약 ${Math.round(R.km)}km.`;
    say(`출발 성동구청(예시) · ${R.order.length}곳 · ${R.km.toFixed(1)}km`);
    onText(t);
    if (mapLayers) setTimeout(() => mapLayers.markStop(p.id), 0);
  };
  if (mapRoute) { done(mapRoute); return; }
  if (mapLayers) return; // 계산 중
  const rmap = new RegionMap(mapBox, { mode: 'browse', base: { codes: SD_CODES, sidoName: '서울특별시' }, prefetchRoads: false, label: '추천 경로 미리 보기' });
  mapBox.inert = true;
  mapLayers = initLayers({
    rmap, info: false, declutter: 'sel', getStops: () => routeStops(sd.places), onStop: () => {},
    onRoute: (st) => {
      if (st.busy) return;
      if (st.err || !st.route || !st.route.order) { say('경로를 계산하지 못했습니다'); return; }
      mapRoute = st.route;
      const b = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [x, y] of st.route.pts || []) { b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); }
      if (isFinite(b[0])) rmap.setFocus(b);
      if (open && open.isRouteStep()) done(mapRoute);
    },
  });
  rmap.o.onOverlays = () => mapLayers.place();
  await rmap.go(SD_CODES, { instant: true });
  mapLayers.set('route', true);
}

export async function startTour({ opener } = {}) {
  if (open) { open.focus(); return; }
  if (loading) return; // 자료를 받는 동안 다시 눌러도 창을 하나만 연다
  loading = true;
  let sd;
  try { sd = await loadSd(); } finally { loading = false; }
  if (open) { open.focus(); return; }
  const p = tourPlace(sd);
  if (!p || !p.rep) return;

  const back = el('div', 'tour');
  back.setAttribute('role', 'dialog'); back.setAttribute('aria-modal', 'true'); back.setAttribute('aria-labelledby', 'tour-t');
  const head = el('div', 'tour-h');
  const t = el('h2', '', '30초 둘러보기'); t.id = 'tour-t';
  const tag = el('span', 'tour-tag', '공개 신고 자료 예시');
  const x = el('button', 'tour-x'); x.type = 'button'; x.setAttribute('aria-label', '둘러보기 닫기');
  x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
  head.append(t, tag, x);
  const stage = el('div', 'tour-st');
  const bar = el('div', 'tour-bar');
  const prog = el('div', 'tour-prog'); prog.setAttribute('aria-hidden', 'true');
  const segs = DUR.map(() => { const s = el('span', 'tour-seg'); s.appendChild(el('i')); prog.appendChild(s); return s; });
  const line = el('p', 'tour-line'); line.setAttribute('aria-live', 'polite');
  const ct = el('span', 'tour-ct'); const tx = el('span', 'tour-tx');
  line.append(ct, tx);
  const ctl = el('div', 'tour-ctl');
  const mkB = (cls, label, icon) => { const b = el('button', 'tour-b ' + cls); b.type = 'button'; b.innerHTML = icon ? `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>` : ''; b.appendChild(el('span', '', label)); return b; };
  const bPrev = mkB('pv', '이전', '<path d="m14.5 6-6 6 6 6"/>');
  const bPause = mkB('pa', '일시정지', '<path d="M9 6v12M15 6v12"/>');
  const bNext = mkB('nx', '다음', '<path d="m9.5 6 6 6-6 6"/>');
  const bSkip = mkB('sk', '건너뛰기');
  ctl.append(bPrev, bPause, bNext);
  bar.append(prog, line, ctl, bSkip);
  back.append(head, stage, bar);
  document.body.appendChild(back);
  document.documentElement.classList.add('tour-on');
  const release = trapOutside(back);
  const prevFocus = opener || document.activeElement;

  const S = steps(sd, p);
  let i = 0, paused = reduceMotion.matches, timer = 0, t0 = 0, left = 0;
  const auto = () => !reduceMotion.matches;

  const fill = (k, frac, animate) => {
    const bar = segs[k].firstChild;
    bar.style.transition = 'none';
    bar.style.width = (frac * 100) + '%';
    if (animate) { void bar.offsetWidth; bar.style.transition = `width ${left}ms linear`; bar.style.width = '100%'; }
  };
  const stopTimer = () => { clearTimeout(timer); timer = 0; };
  const run = () => {
    stopTimer();
    if (paused || !auto() || S[i].end) { fill(i, S[i].end ? 1 : 1 - left / (DUR[i] * 1000), false); return; }
    t0 = performance.now();
    fill(i, 1 - left / (DUR[i] * 1000), true);
    timer = setTimeout(() => go(i + 1), left);
  };
  const paintPause = () => {
    const can = auto() && !S[i].end;
    bPause.disabled = !can;
    bPause.querySelector('span').textContent = !auto() ? '수동 넘김' : (paused ? '계속 보기' : '일시정지');
    bPause.querySelector('svg').innerHTML = paused || !auto() ? '<path d="M8 5.5v13l10-6.5z"/>' : '<path d="M9 6v12M15 6v12"/>';
    bPause.setAttribute('aria-pressed', String(paused && auto()));
  };
  const setText = (k, text) => { if (k === i) tx.textContent = text; S[k].text = text; };
  function go(k) {
    if (k >= S.length) k = S.length - 1;
    if (k < 0) k = 0;
    i = k; left = DUR[i] * 1000;
    segs.forEach((s, j) => { s.firstChild.style.transition = 'none'; s.firstChild.style.width = j < i ? '100%' : '0%'; });
    const node = S[i].make(close);
    stage.replaceChildren(node);
    ct.textContent = `${i + 1} / ${S.length}`;
    tx.textContent = S[i].text;
    bPrev.disabled = i === 0;
    bNext.disabled = i === S.length - 1;
    bSkip.querySelector('span').textContent = S[i].end ? '닫기' : '건너뛰기';
    if (S[i].route) ensureRoute(sd, p, (text) => setText(3, text)).catch(() => { if (mapWait) mapWait.textContent = '지도를 불러오지 못했습니다'; });
    paintPause();
    run();
  }
  function togglePause() {
    if (!auto() || S[i].end) return;
    if (paused) { paused = false; } else { left = Math.max(0, left - (performance.now() - t0)); paused = true; const b = segs[i].firstChild; b.style.transition = 'none'; b.style.width = (100 * (1 - left / (DUR[i] * 1000))) + '%'; }
    paintPause(); run();
  }
  function close(refocus = true) {
    if (!back.isConnected) return;
    stopTimer();
    document.removeEventListener('keydown', onKey, true);
    reduceMotion.removeEventListener('change', onMotion);
    document.removeEventListener('visibilitychange', onVis);
    if (mapBox) mapBox.remove(); // 지도는 다음 둘러보기에서 다시 쓴다
    back.remove(); release();
    document.documentElement.classList.remove('tour-on');
    open = null;
    if (refocus && prevFocus && prevFocus.isConnected) prevFocus.focus({ preventScroll: true });
  }
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowRight' && !e.target.closest('a')) { e.preventDefault(); go(i + 1); }
    else if (e.key === 'ArrowLeft' && !e.target.closest('a')) { e.preventDefault(); go(i - 1); }
    else if (e.key === 'Tab') {
      const f = [...back.querySelectorAll('a[href], button:not([disabled])')].filter((n) => n.offsetParent);
      if (!f.length) return;
      const k = f.indexOf(document.activeElement); e.preventDefault(); f[(k + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
    }
  };
  const onMotion = () => { paused = reduceMotion.matches; paintPause(); run(); };
  document.addEventListener('keydown', onKey, true);
  reduceMotion.addEventListener('change', onMotion);
  bPrev.addEventListener('click', () => go(i - 1));
  bNext.addEventListener('click', () => go(i + 1));
  bPause.addEventListener('click', togglePause);
  bSkip.addEventListener('click', () => close());
  x.addEventListener('click', () => close());
  // 다른 탭으로 가면 멈춘다 (돌아와서 이어 본다)
  const onVis = () => { if (document.hidden && !paused && auto()) togglePause(); };
  document.addEventListener('visibilitychange', onVis);

  open = { focus: () => x.focus(), isRouteStep: () => !!S[i].route, close };
  go(0);
  x.focus({ preventScroll: true });
  return close;
}
