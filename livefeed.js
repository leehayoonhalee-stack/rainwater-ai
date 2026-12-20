// 실시간 판독 (재생 예시): 청소차 카메라 한 장면이 판정 기록이 되어 관제 화면에 올라가기까지를 단계별로 보여 준다.
//  - 성동구 신고 사진 중 주소가 공개된 신고(지도에 찍힌 점)만 쓴다. 등급·확률·빗물받이 상자·위험 점수는
//    data/seongdong.json 에 저장된 모델 판정 결과 그대로다 (여기서 새로 판정하지 않는다. 판정 모델도 받지 않는다).
//  - 청소차는 실제 도로망(routes.js 의 추천 경로 계산)으로 신고 지점을 이어 만든 가상 경로를 달린다. 실제 청소차 영상이 아니다.
//  - 시각·속도·전송 크기·통신 방식은 예시다. 발표 자료(11쪽 예시 대시보드)의 ‘노면청소차 블랙박스 영상 자동 판독’ 흐름을 따른다.
//  - 신고인 정보는 자료에 없고 보여 주지도 않는다.
// 쓰는 곳: 청소 지도(#map)의 ‘청소차 카메라’ — 휴대폰은 전체 화면 판독 화면, 데스크톱은 지도 위 작은 창(dock('pip')).
// 지도는 바깥(RegionMap)에서 받아 그 위에 차와 판독 표시를 얹는다.
import { el, GRADES, chip, pctText, num, placeName } from './ui.js';
import { project, unproject } from './map.js';
import { planRoute, loadGraph, SPEED_KMH } from './routes.js';

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const SVGNS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVGNS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); return e; };
const r3 = (v) => Math.round(v * 1000) / 1000;
const CAR = '청소차 1호';
const PHOTO_LABEL = '신고 사진'; // 사진을 보일 때: 강서구 영상·청소차·속도 표시를 쓰지 않는다
// 카메라 영상: 강서구 노면청소차 블랙박스 4채널 화면(강서구청 제공)을 휴대폰으로 찍은 것과, 그중 연석 쪽 채널만 잘라 낸 것
const VIEWS = {
  quad: { name: '전체', cam: '', src: 'media/fourch.mp4', poster: 'media/fourch.jpg' },
  side: { name: '연석 쪽', cam: '', src: 'media/sidecam.mp4', poster: 'media/sidecam.jpg' },
};
const media = (p) => new URL('./' + p, import.meta.url).href;
const clean = (t) => String(t || '').replace(/\s*\(.*?\)\s*/g, '').trim();
const kb = (n) => `${(n / 1024).toFixed(n < 10240 ? 1 : 0)}KB`;
const two = (n) => String(n).padStart(2, '0');
const clock = (d) => `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
const stamp = (d) => `${d.getFullYear()}.${two(d.getMonth() + 1)}.${two(d.getDate())} ${clock(d)}`;
const gps = (lat, lng) => `${lat.toFixed(5)}, ${lng.toFixed(5)}`;

/** 다섯 단계: 이름 · 한 줄 설명 (누르면 보인다). 등급 구간은 발표 자료 10쪽과 같다 */
export const STEPS = [
  { name: '장면 받기', why: '연석 쪽 카메라 영상에서 한 장면을 꺼내 시각과 위치(GPS)를 붙입니다.' },
  { name: '빗물받이 찾기', why: 'AI가 장면에서 빗물받이를 찾아 네모로 표시합니다. 없으면 버립니다.' },
  { name: '막힘 판정', why: '얼마나 가려졌는지 보고 상·중·하·덮개·판단 불가로 나눕니다.' },
  { name: '기록 만들기', why: '영상 대신 위치·등급과 작은 사진만 묶어 아주 작게 만듭니다.' },
  { name: '구청으로 전송', why: '구청 화면 지도에 점이 찍히고, 많이 막힌 곳부터 청소 순서에 들어갑니다.' },
];
const STEP_MS = [1000, 1250, 1450, 1650, 1500]; // 1배속에서 각 단계를 보여 주는 시간
const OTHER = { high: '상', mid: '중', low: '하' };

/**
 * createLiveFeed(root, opts)
 *  opts.getMap(): RegionMap (없으면 지도 표시 없이 화면만)
 *  opts.recs: 성동구 사진 기록 전체 (data.js sdRecord). 위치가 확인되고 미리 보기 사진이 있는 것만 쓴다
 *  opts.feedRows: ‘방금 들어온 판정’ 줄 수 · opts.onPick(rec): 그 줄을 눌렀을 때
 *  opts.onExpand(), opts.onCollapse(): 작은 창의 ‘크게’ · ‘접기’
 *  opts.compact: 카메라 화면만 보인다 (단계·기록·조작부는 숨김) · opts.onDeliver(rec): 한 장면의 판정이 끝날 때마다
 *  opts.onMedia('video' | 'photo'): 화면이 강서구 녹화 영상 ↔ 성동구 신고 사진으로 바뀔 때 (출처 표시를 바꾸라고)
 *  opts.driveOnly: 청소 지도 ‘차량 주행’ — 카메라 칸은 강서구 녹화 영상만 (신고 사진·판독 단계로 바꾸지 않는다).
 *    차는 신고 지점을 차례로 지나고, 지날 때마다 opts.onPass(rec) 를 부른다 (rec 은 그 지점의 성동구 신고 사진 기록).
 *    영상 속 장면을 판독한 것이 아니다. 작은 창의 ‘크게’ 단추도 없다
 * 반환: { place(), setActive(bool), dock('home' | 'pip' | 'none'), inspect(rec), ready: Promise }
 */
export function createLiveFeed(root, opts = {}) {
  const S = {
    ready: false, active: false, playing: !!opts.driveOnly || !reduceMotion.matches, speed: 1, seen: new Set(),
    pts: [], cum: [], stops: [], k: -1, s: 0, lap: 0, phase: 'idle', step: -1, cur: null, drive: null,
    timer: 0, raf: 0, tick: 0, pin: -1, doneIdx: 0, doneD: '', hits: [], car: null, feed: [], count: { high: 0, mid: 0, low: 0, etc: 0 },
    forced: new Map(), inspectOnce: false, crops: new Map(),
  };

  // ───────────── 화면 만들기 ─────────────
  root.replaceChildren();
  const box = el('div', 'lf' + (opts.compact ? ' lf-compact' : '')); // compact: 카메라 화면만 (예상 대시보드)
  S.view = 'quad';

  const cam = el('div', 'lf-cam');
  // role="img" 은 안의 단추(영상 재생)를 화면 읽기 프로그램에서 감추므로 group 으로 두고, 그림 요소는 각각 aria-hidden
  cam.setAttribute('role', 'group');
  // 영상 (주행 중): 처음에는 받지 않고(preload=none), 이 칸이 처음 화면에 보일 때 주소를 넣는다
  const vid = el('video', 'lf-vid');
  vid.muted = true; vid.defaultMuted = true; vid.loop = true; vid.playsInline = true; vid.preload = 'none';
  vid.setAttribute('muted', ''); vid.setAttribute('playsinline', ''); vid.setAttribute('aria-hidden', 'true'); vid.disablePictureInPicture = true;
  vid.poster = media(VIEWS.quad.poster);
  const chHl = el('i', 'lf-chhl'); chHl.setAttribute('aria-hidden', 'true'); 
  const back = el('img', 'lf-back'); back.alt = ''; back.setAttribute('aria-hidden', 'true');
  const ff = el('div', 'lf-ff');
  const img = el('img', 'lf-img'); img.alt = ''; img.decoding = 'async';
  const bx = el('div', 'lf-bx'); bx.hidden = true; bx.appendChild(el('span', '', '빗물받이'));
  ff.append(img, bx); ff.setAttribute('aria-hidden', 'true');
  const snap = el('i', 'lf-snap'); snap.setAttribute('aria-hidden', 'true'); // 장면을 꺼낼 때 한 번 번쩍
  const scan = el('i', 'lf-scan'); scan.setAttribute('aria-hidden', 'true');
  const hud = el('div', 'lf-hud'); hud.setAttribute('aria-hidden', 'true');
  const rec = el('span', 'lf-rec', '녹화 영상'); // 지난 녹화 영상을 다시 트는 시연이다 (REC·현재 시각처럼 실시간으로 읽히는 표시는 두지 않는다)
  const hTlTx = el('span', '', VIEWS.quad.cam);
  const hTl = el('span', 'lf-h tl'); hTl.append(rec, hTlTx);
  const hTr = el('span', 'lf-h tr', opts.driveOnly ? '1번 차량 · 가상 주행' : '가상 주행');
  const hBl = el('span', 'lf-h bl', `${CAR} · ${SPEED_KMH}km/h`);
  const hBr = el('span', 'lf-h br');
  hud.append(hTl, hTr, hBl, hBr);
  const verdict = el('div', 'lf-vd'); verdict.hidden = true; verdict.setAttribute('aria-hidden', 'true'); // 판정은 cam 의 aria-label 에 함께 적는다
  const pstep = el('div', 'lf-pstep'); pstep.setAttribute('aria-hidden', 'true'); // 작은 화면(지도 위)에서 지금 단계
  const vplay = el('button', 'lf-vplay'); vplay.type = 'button'; vplay.hidden = true; vplay.setAttribute('aria-label', '영상 재생');
  vplay.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z"/></svg>';
  const vw = el('div', 'lf-vw'); vw.append(vid, chHl); // 영상은 16:9 그대로 (판독 채널 표시 자리가 어긋나지 않게)
  cam.append(vw, back, ff, snap, scan, hud, verdict, pstep, vplay);
  const camHome = el('div', 'lf-camhome'); camHome.appendChild(cam);
  // 대시보드 사진은 단계 진행과 무관하게 실제로 로드된 뒤에만 상자를 보인다.
  const missing = opts.compact ? el('span', 'lf-no-photo', '사진 없음') : null;
  if (missing) { missing.hidden = true; cam.appendChild(missing); }

  // 영상 고르기 + 출처
  const src = el('div', 'lf-src');
  const vseg = el('div', 'lf-vseg'); vseg.setAttribute('role', 'group'); vseg.setAttribute('aria-label', '카메라 화면');
  const vBtns = {};
  for (const id of Object.keys(VIEWS)) {
    const b = el('button', 'lf-vb', VIEWS[id].name); b.type = 'button';
    b.setAttribute('aria-pressed', String(id === S.view));
    b.addEventListener('click', () => setView(id));
    vBtns[id] = b; vseg.appendChild(b);
  }
  const CAP_VIDEO = '녹화 영상 · 강서구청', CAP_PHOTO = '신고 사진';
  const capEl = el('small', 'lf-cap', opts.compact ? CAP_VIDEO : null);
  // 시민 앱: 두 출처 글을 같은 칸에 겹쳐 두고 보이는 것만 바꾼다 (글 길이가 달라도 줄 수·높이가 그대로라 아래가 흔들리지 않는다)
  const capV = opts.compact ? null : el('span', '', CAP_VIDEO), capP = opts.compact ? null : el('span', '', CAP_PHOTO);
  if (!opts.compact) {
    capEl.style.display = 'inline-grid';
    for (const c of [capV, capP]) { c.style.gridArea = '1 / 1'; capEl.appendChild(c); }
    capP.style.visibility = 'hidden'; capP.setAttribute('aria-hidden', 'true');
  }
  src.append(vseg, capEl);
  /** 시민 앱 카메라(compact 아님): 사진일 때 출처 줄을 바꾸고, 영상 전용 4채널 전환은 자리는 둔 채 숨겨 끈다 */
  function paintSrc(kind) {
    if (opts.compact) return; // 예상 대시보드는 dashboard.css 가 출처 줄을 따로 다룬다
    const photo = kind === 'photo';
    capV.style.visibility = photo ? 'hidden' : ''; capP.style.visibility = photo ? '' : 'hidden';
    if (photo) { capV.setAttribute('aria-hidden', 'true'); capP.removeAttribute('aria-hidden'); }
    else { capP.setAttribute('aria-hidden', 'true'); capV.removeAttribute('aria-hidden'); }
    vseg.style.visibility = photo ? 'hidden' : '';
    for (const b of Object.values(vBtns)) b.disabled = photo;
  }

  const steps = el('ol', 'lf-steps'); steps.setAttribute('aria-label', '판독 단계 (누르면 설명)');
  const stepBtns = STEPS.map((st, i) => {
    const li = el('li');
    const b = el('button', 'lf-st'); b.type = 'button';
    b.appendChild(el('b', '', String(i + 1)));
    b.appendChild(el('span', '', st.name));
    b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => { S.pin = S.pin === i ? -1 : i; paintWhy(); });
    li.appendChild(b); steps.appendChild(li);
    return b;
  });
  const why = el('p', 'lf-why'); why.setAttribute('aria-live', 'polite');
  const out = el('div', 'lf-out'); out.setAttribute('aria-live', 'polite');

  const link = el('div', 'lf-link'); link.setAttribute('aria-label', '청소차에서 구청으로 보내는 길');
  const lA = el('span', 'lf-end'); lA.appendChild(el('b', '', '청소차')); lA.appendChild(el('small', '', 'AI 판독'));
  const wire = el('span', 'lf-wire'); wire.appendChild(el('small', '', '무선 전송')); const pkt = el('i', 'lf-pkt'); wire.appendChild(pkt);
  const lB = el('span', 'lf-end'); lB.appendChild(el('b', '', '구청')); lB.appendChild(el('small', '', '지도·청소 순서'));
  link.append(lA, wire, lB);

  const ctl = el('div', 'lf-ctl');
  const bPlay = el('button', 'kbtn lf-play'); bPlay.type = 'button';
  const bNext = el('button', 'kbtn', '다음'); bNext.type = 'button';
  const bSpeed = el('button', 'kbtn lf-speed'); bSpeed.type = 'button';
  ctl.append(bPlay, bNext, bSpeed);

  const feedBox = el('div', 'lf-feed');
  const feedHead = el('div', 'lf-fh'); feedHead.appendChild(el('b', '', '방금 들어온 판정'));
  const feedCount = el('span', '', ''); feedHead.appendChild(feedCount);
  const feedList = el('ol', 'lf-fl');
  feedBox.append(feedHead, feedList);

  box.append(camHome, src, steps, why, out, link, ctl, feedBox);
  root.appendChild(box);
  const loading = el('p', 'lf-load', '준비 중…');
  out.appendChild(loading);

  // ───────────── 카메라 화면 자리: 'home' = 판독 화면 안 · 'pip' = 지도 위 작은 창(데스크톱) · 'none' = 닫힘 ─────────────
  const pip = el('div', 'lf-pip');
  const pipBar = el('div', 'lf-pbar');
  const pBig = el('button', 'lf-pb2 big'); pBig.type = 'button'; pBig.setAttribute('aria-label', '카메라 판독 크게 보기');
  pBig.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10V4h6M20 14v6h-6"/></svg>';
  const pMin = el('button', 'lf-pb2 min'); pMin.type = 'button'; pMin.setAttribute('aria-label', '카메라 끄기');
  pMin.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg><span>끄기</span>';
  pipBar.append(pBig, pMin); // 영상 아래 줄: [지금 단계] [크게] [접기] — 영상 위에 겹치지 않는다
  pip.append(pipBar);
  if (opts.driveOnly) { pBig.hidden = true; pip.classList.add('drv'); pstep.textContent = '강서구청 블랙박스 녹화'; }
  // 작은 창 옮기기: 아래 줄을 끌어 놓으면 가까운 네 귀퉁이 중 하나에 붙는다 (지도 맞춤 범위도 그 쪽을 비운다)
  let drag = null;
  pipBar.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    const r = pip.getBoundingClientRect();
    drag = { id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, moved: false };
    pipBar.setPointerCapture(e.pointerId);
  });
  pipBar.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const host = pip.parentNode && pip.parentNode.getBoundingClientRect();
    if (!host) return;
    drag.moved = true; pip.classList.add('drag');
    pip.style.left = (e.clientX - host.left - drag.dx) + 'px'; pip.style.top = (e.clientY - host.top - drag.dy) + 'px';
    pip.style.right = 'auto'; pip.style.bottom = 'auto';
  });
  const drop = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const moved = drag.moved; drag = null;
    pip.classList.remove('drag');
    if (!moved) return;
    const host = pip.parentNode.getBoundingClientRect(), r = pip.getBoundingClientRect();
    pip.style.left = pip.style.top = pip.style.right = pip.style.bottom = '';
    pip.classList.toggle('pl', r.left + r.width / 2 < host.left + host.width / 2);
    pip.classList.toggle('ptop', r.top + r.height / 2 < host.top + host.height / 2);
    if (opts.onMove) opts.onMove();
  };
  pipBar.addEventListener('pointerup', drop);
  pipBar.addEventListener('pointercancel', drop);
  /** 고른 지점이 작은 창 뒤에 있으면 창을 반대쪽으로 옮긴다. x, y: 지도 칸 기준 px */
  function avoid(x, y) {
    if (!pip.isConnected) return false;
    const host = pip.parentNode.getBoundingClientRect(), r = pip.getBoundingClientRect();
    const px = x + host.left, py = y + host.top;
    if (px < r.left - 16 || px > r.right + 16 || py < r.top - 16 || py > r.bottom + 16) return false;
    pip.classList.toggle('pl'); if (opts.onMove) opts.onMove();
    return true;
  }
  for (const t of ['wheel', 'pointerdown', 'pointerup', 'click', 'dblclick', 'gesturestart', 'gesturechange', 'gestureend', 'touchstart']) pip.addEventListener(t, (e) => e.stopPropagation());
  // pip 안 단추가 받은 click 은 위에서 멈추므로, 단추 click 은 각 단추에서 처리한다 (지도 누르기로 새지 않게)
  pBig.addEventListener('click', () => { if (opts.onExpand) opts.onExpand(); });
  pMin.addEventListener('click', () => { if (opts.onCollapse) opts.onCollapse(); });
  cam.addEventListener('click', (e) => { if (!opts.driveOnly && !vplay.contains(e.target) && cam.parentNode === pip && opts.onExpand) opts.onExpand(); });
  function dock(mode) {
    const m = opts.getMap && opts.getMap();
    if (mode === 'pip' && m && m.stage) {
      if (cam.parentNode !== pip) pip.insertBefore(cam, pipBar);
      if (pstep.parentNode !== pipBar) pipBar.insertBefore(pstep, pBig);
      if (pip.parentNode !== m.stage) m.stage.appendChild(pip);
    } else {
      if (cam.parentNode !== camHome) camHome.appendChild(cam);
      if (pstep.parentNode !== cam) cam.insertBefore(pstep, vplay);
      pip.remove();
    }
    box.classList.toggle('lf-pipped', mode === 'pip');
    syncVideo();
  }

  // ───────────── 지도 위 그림: 지나온 길 · 청소차 · 이번 주행에서 판독한 곳 ─────────────
  let gTrail = null, pDone = null, pLeg = null, carEl = null;
  function mapParts() {
    const m = opts.getMap && opts.getMap();
    if (!m) return null;
    if (!gTrail || !gTrail.isConnected) {
      gTrail = svg('g', { class: 'lf-trail' });
      pDone = svg('path', { class: 'done', d: '' }); pLeg = svg('path', { class: 'leg', d: '' });
      gTrail.append(pDone, pLeg);
      m.gExtra.appendChild(gTrail);
      carEl = el('span', 'lf-car'); carEl.setAttribute('aria-hidden', 'true');
      carEl.innerHTML = '<svg viewBox="0 0 24 24"><path d="M3 7.5h10.5v8H3zM13.5 10h4l3 3v2.5h-7z"/><circle cx="7" cy="17" r="1.8"/><circle cx="17" cy="17" r="1.8"/></svg><b>1호</b>';
      carEl.title = CAR;
      m.marks.appendChild(carEl);
      for (const h of S.hits) m.marks.appendChild(h.el);
    }
    return m;
  }
  /** 지도가 움직일 때마다 화면 자리를 다시 잡는다 (바깥의 onOverlays 에서 부른다) */
  function place() {
    const m = mapParts();
    if (!m || !m.vb || !m.size[0]) return;
    const [W, H] = m.size;
    const put = (node, x, y) => {
      const [px, py] = m.toPx(x, y);
      const outside = px < -20 || py < -20 || px > W + 20 || py > H + 20;
      node.hidden = outside;
      if (!outside) node.style.transform = `translate(${px.toFixed(1)}px, ${py.toFixed(1)}px)`;
    };
    if (S.car) put(carEl, S.car[0], S.car[1]); else carEl.hidden = true;
    for (const h of S.hits) put(h.el, h.x, h.y);
  }

  // ───────────── 경로: 신고 지점을 도로망으로 잇는다 ─────────────
  function pointAt(s) {
    const { cum, pts } = S;
    if (!pts.length) return [0, 0, 0];
    if (s <= 0) return [pts[0][0], pts[0][1], 0];
    let lo = 0, hi = cum.length - 1;
    if (s >= cum[hi]) return [pts[hi][0], pts[hi][1], hi];
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= s) lo = mid; else hi = mid; }
    const f = (s - cum[lo]) / ((cum[hi] - cum[lo]) || 1);
    return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * f, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * f, lo];
  }
  async function build() {
    const usable = (opts.recs || []).filter((r) => r.located && r.thumb && r.k === '신고당시' && r.codes && r.codes.sgg === '11200'); // 처리 결과 사진은 뺀다
    if (!usable.length) throw new Error('위치가 확인된 사진이 없습니다');
    const stops = usable.map((r) => ({ lat: r.lat, lng: r.lng, rank: 0, rec: r }));
    const [R, G] = await Promise.all([planRoute(stops), loadGraph()]);
    if (!R.pts || R.pts.length < 2 || !R.order.length) throw new Error('경로를 만들지 못했습니다');
    const pts = R.pts, cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    let from = 0;
    const list = [];
    for (const o of R.order) {
      const [x, y] = project(G.lng[o.stop.v], G.lat[o.stop.v]);
      let idx = -1;
      for (let j = from; j < pts.length; j++) if (Math.abs(pts[j][0] - x) < 1e-9 && Math.abs(pts[j][1] - y) < 1e-9) { idx = j; break; }
      if (idx < 0) { // 혹시 못 찾으면 가장 가까운 점
        let bd = Infinity;
        for (let j = from; j < pts.length; j++) { const d = Math.hypot(pts[j][0] - x, pts[j][1] - y); if (d < bd) { bd = d; idx = j; } }
      }
      from = idx;
      const recs = o.stop.items.map((it) => it.rec);
      list.push({ idx, s: cum[idx], recs, km: o.km });
    }
    S.pts = pts; S.cum = cum; S.stops = list;
    // 처음 몇 장면에 상·중·하가 고루 나오도록 시작 지점을 고른다 (모든 지점은 결국 다 지난다)
    let start = 0;
    const want = ['high', 'mid', 'low'];
    outer: for (let i = 0; i + 2 < list.length; i++) {
      for (const a of list[i].recs) for (const b of list[i + 1].recs) for (const c of list[i + 2].recs) {
        const ks = [a.key, b.key, c.key];
        if (want.every((k) => ks.includes(k))) { start = i; S.forced.set(i, a); S.forced.set(i + 1, b); S.forced.set(i + 2, c); break outer; }
      }
    }
    S.k = start - 1;
    S.doneIdx = start > 0 ? list[start - 1].idx : 0;
    S.s = S.cum[S.doneIdx];
    const p = pointAt(S.s); S.car = [p[0], p[1]];
  }

  // ───────────── 기록 크기 (예시 계산): 프레임 전체 JPEG 와 덮개 부분만 잘라 낸 작은 JPEG 를 실제로 만들어 잰다 ─────────────
  const blobOf = (im, sx, sy, sw, sh, dw, dh) => new Promise((res) => {
    try {
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(dw)); c.height = Math.max(1, Math.round(dh));
      c.getContext('2d').drawImage(im, sx, sy, sw, sh, 0, 0, c.width, c.height);
      c.toBlob((b) => res(b), 'image/jpeg', 0.7);
    } catch { res(null); }
  });
  function payloadOf(r) {
    return { t: new Date().toISOString(), car: CAR, lat: r.lat, lng: r.lng, dong: r.dong, grade: GRADES[r.key].name, p: r.p, risk: r.risk, box: r.box };
  }
  function cropOf(r) {
    if (S.crops.has(r.id)) return S.crops.get(r.id);
    const p = (async () => {
      const im = new Image(); im.decoding = 'async'; im.src = r.thumb;
      try { await im.decode(); } catch { return null; }
      const W = im.naturalWidth, H = im.naturalHeight;
      const whole = await blobOf(im, 0, 0, W, H, W, H);
      let part = null, url = '';
      if (r.box) {
        const [x0, y0, x1, y1] = r.box, pw = (x1 - x0) * 0.12, ph = (y1 - y0) * 0.12;
        const sx = Math.max(0, (x0 - pw) * W), sy = Math.max(0, (y0 - ph) * H);
        const sw = Math.min(W - sx, (x1 - x0 + 2 * pw) * W), sh = Math.min(H - sy, (y1 - y0 + 2 * ph) * H);
        const k = Math.min(1, 160 / Math.max(sw, sh));
        part = await blobOf(im, sx, sy, sw, sh, sw * k, sh * k);
        if (part) url = URL.createObjectURL(part);
      }
      const json = new TextEncoder().encode(JSON.stringify(payloadOf(r))).length;
      return { W, H, whole: whole ? whole.size : 0, part: part ? part.size : 0, json, url };
    })();
    S.crops.set(r.id, p);
    return p;
  }

  // ───────────── 그리기 ─────────────
  let mediaKind = '';
  function syncPhoto() {
    const photo = mediaKind === 'photo';
    ff.hidden = back.hidden = !photo || !img.complete || !img.naturalWidth;
    missing.hidden = !photo || !img.complete || !!img.naturalWidth;
  }
  if (missing) {
    img.addEventListener('load', syncPhoto);
    img.addEventListener('error', syncPhoto);
  }
  function paintCam() {
    const r = S.cur, driving = S.phase === 'drive' || !r;
    // 출처 표시: 영상(강서구청 녹화 · 가상 주행)과 사진(성동구 신고)을 섞지 않는다
    hTlTx.textContent = driving ? VIEWS[S.view].cam : PHOTO_LABEL;
    rec.hidden = !driving; hTr.hidden = !driving; hBl.hidden = !driving;
    cam.classList.toggle('photo', !driving);
    const kind = driving ? 'video' : 'photo';
    if (kind !== mediaKind) { mediaKind = kind; paintSrc(kind); if (opts.onMedia) opts.onMedia(kind); }
    cam.classList.toggle('drive', driving);
    cam.classList.toggle('quad', S.view === 'quad');
    ff.hidden = driving; back.hidden = driving;
    vw.hidden = !driving; chHl.hidden = S.view !== 'quad';
    const st = S.phase === 'step' ? S.step : -1;
    if (!opts.driveOnly) pstep.replaceChildren();
    if (st >= 2 && r) pstep.appendChild(chip(r.key)); // 단계 이름 글은 두지 않는다 (등급만)
    if (driving) {
      if (missing) missing.hidden = true;
      bx.hidden = true; verdict.hidden = true; scan.classList.remove('go');
      cam.setAttribute('aria-label', `${CAR} 카메라 영상: 주행 중, 빗물받이를 찾는 중`);
      syncVideo();
      return;
    }
    if (img.dataset.id !== r.id) {
      img.dataset.id = r.id;
      if (r.ar) ff.style.setProperty('--ar', String(r.ar));
      img.onload = () => { if (img.naturalWidth) ff.style.setProperty('--ar', String(img.naturalWidth / img.naturalHeight)); };
      img.src = r.thumb; back.src = r.thumb;
    }
    if (missing) syncPhoto();
    if (st === 0 && !reduceMotion.matches) { snap.classList.remove('go'); void snap.offsetWidth; snap.classList.add('go'); }
    if (r.box && st >= 1) {
      const [x0, y0, x1, y1] = r.box;
      bx.style.cssText = `left:${x0 * 100}%;top:${y0 * 100}%;width:${(x1 - x0) * 100}%;height:${(y1 - y0) * 100}%`;
      bx.classList.toggle('flip', y0 < 0.12);
      bx.classList.toggle('end', x0 > 0.62); // 오른쪽 끝 상자는 글씨를 오른쪽에 맞춘다
      bx.hidden = false;
    } else bx.hidden = true;
    ff.className = 'lf-ff' + (st >= 2 ? ` on c-${r.key}` : '');
    scan.classList.toggle('go', st === 1 && !reduceMotion.matches);
    if (st >= 2) {
      verdict.replaceChildren(el('b', '', GRADES[r.key].name));
      verdict.className = `lf-vd c-${r.key}`; verdict.hidden = false;
    } else verdict.hidden = true;
    cam.setAttribute('aria-label', `신고 사진 (${placeName(r)}): ${st >= 2 ? GRADES[r.key].name : '판정 중'}`);
    syncVideo();
  }
  // ───────────── 영상: 주행 중에만 재생. 화면 밖·탭 뒤·멈춤이면 멈춘다. 움직임 줄이기 설정이면 포스터만 두고 누르면 재생 ─────────────
  let vidLoaded = '', userPlay = false, autoBlocked = false;
  function loadVideo() {
    const v = VIEWS[S.view];
    if (vidLoaded === v.src) return;
    vidLoaded = v.src; vid.poster = media(v.poster); vid.src = media(v.src); vid.preload = 'auto';
  }
  function syncVideo() {
    const driving = S.phase === 'drive' || !S.cur;
    const onScreen = visible && !docHidden && S.active;
    const want = driving && onScreen && (reduceMotion.matches ? userPlay : S.playing);
    vplay.hidden = !((reduceMotion.matches && driving && !userPlay) || (autoBlocked && driving));
    if (want) {
      loadVideo();
      if (vid.paused) {
        const p = vid.play();
        // 자동 재생이 막히면(절전 모드 등) 재생 단추를 보여 누르면 다시 튼다
        if (p && p.then) p.then(() => { if (autoBlocked) { autoBlocked = false; vplay.hidden = true; } }, () => { autoBlocked = true; vplay.hidden = !driving; });
      }
    } else if (!vid.paused) vid.pause();
  }
  function setView(id) {
    if (!VIEWS[id] || S.view === id) return;
    S.view = id;
    for (const k in vBtns) vBtns[k].setAttribute('aria-pressed', String(k === id));
    const was = vidLoaded;
    vid.pause(); vid.poster = media(VIEWS[id].poster);
    if (was) { vidLoaded = ''; vid.removeAttribute('src'); vid.load(); }
    paintCam();
  }
  vplay.addEventListener('click', (e) => { e.stopPropagation(); userPlay = true; autoBlocked = false; if (!S.playing && !reduceMotion.matches) S.playing = true; syncVideo(); if (vid.paused) { const p = vid.play(); if (p && p.catch) p.catch(() => {}); } });

  function paintHud() {
    let lat, lng;
    if (S.phase !== 'drive' && S.cur && S.cur.located) { lat = S.cur.lat; lng = S.cur.lng; }
    else if (S.car) { const ll = unproject(S.car[0], S.car[1]); lat = ll.lat; lng = ll.lng; }
    const photo = S.phase !== 'drive' && S.cur;
    hBr.hidden = opts.driveOnly || (!!photo && !S.cur.located); // 차량 주행 작은 창은 짧게 (위치 글 없음) // 사진에는 청소차의 가상 위치를 붙이지 않는다
    hBr.textContent = lat != null ? `${photo ? '신고 위치' : '가상 위치'} ${gps(lat, lng)}` : '위치 –';
  }
  function paintSteps() {
    stepBtns.forEach((b, i) => {
      const st = S.phase === 'step' ? S.step : -1;
      b.classList.toggle('done', i < st);
      b.classList.toggle('now', i === st);
      b.setAttribute('aria-pressed', String(S.pin === i));
      if (i === st) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    });
  }
  function paintWhy() {
    paintSteps();
    const i = S.pin >= 0 ? S.pin : (S.phase === 'step' ? S.step : -1);
    why.replaceChildren();
    if (i < 0) { why.append(S.ready ? '다음 지점으로 이동 중 · 번호를 누르면 설명' : ''); return; }
    why.appendChild(el('b', '', `${i + 1}. ${STEPS[i].name}`));
    why.append(' ' + STEPS[i].why);
  }
  const kv = (dl, k, v) => { dl.appendChild(el('dt', '', k)); const dd = el('dd'); if (v instanceof Node) dd.appendChild(v); else dd.textContent = v; dl.appendChild(dd); };
  const placeText = (r) => placeName(r);
  function bar(frac, cls, label) {
    const b = el('span', 'lf-bar ' + cls); b.setAttribute('role', 'img'); b.setAttribute('aria-label', label);
    const i = el('i'); i.style.width = Math.max(0, Math.min(100, frac * 100)) + '%'; b.appendChild(i); return b;
  }
  function paintOut() {
    out.replaceChildren();
    const r = S.cur;
    if (!S.ready) { out.appendChild(loading); return; }
    if (S.phase !== 'step' || !r) {
      const p = el('p', 'lf-o0');
      p.append('주행 중 · AI가 빗물받이를 찾는 중');
      p.appendChild(el('small', '', `지금까지 ${num(S.seen.size)}곳 판독`));
      out.appendChild(p); return;
    }
    const st = S.step;
    if (st === 0) {
      const dl = el('dl', 'lf-kv');
      kv(dl, '카메라', `${CAR} · 연석 쪽`);
      kv(dl, '시각', clock(new Date()));
      kv(dl, '위치', placeText(r));
      if (r.located) kv(dl, 'GPS', gps(r.lat, r.lng));
      out.appendChild(dl);
    } else if (st === 1) {
      const row = el('div', 'lf-o1');
      if (r.box && r.dc != null) {
        row.appendChild(el('span', 'k', '빗물받이 찾음'));
        row.appendChild(bar(r.dc, 'acc', `빗물받이 탐지 점수 ${pctText(r.dc)}`));
        row.appendChild(el('b', '', pctText(r.dc)));
      } else {
        row.appendChild(el('span', 'k', '빗물받이를 확실히 못 찾음'));
        if (r.dc != null) { row.appendChild(bar(r.dc, 'mut', `빗물받이 탐지 점수 ${pctText(r.dc)}`)); row.appendChild(el('b', '', pctText(r.dc))); }
      }
      out.appendChild(row);
    } else if (st === 2) {
      const row = el('div', 'lf-o2 c-' + r.key);
      row.appendChild(chip(r.key));
      const t = el('span', 'k');
      if (r.key === 'unknown' && clean(r.why)) t.append(clean(r.why)); // 등급은 이름(칩)만
      row.appendChild(t);
      out.appendChild(row);
      if (r.key !== 'unknown' && r.p != null) {
        const pr = el('div', 'lf-prob');
        const seg = el('span', 'lf-pb'); seg.setAttribute('role', 'img');
        seg.setAttribute('aria-label', `${GRADES[r.key].name} 확률 ${pctText(r.p)}, 나머지 등급 합 ${pctText(1 - r.p)}`);
        const a = el('i', 'c-' + r.key); a.style.width = (r.p * 100) + '%'; seg.appendChild(a);
        pr.appendChild(seg);
        pr.appendChild(el('small', '', '모델의 등급 분류 점수'));
        pr.appendChild(el('b', '', pctText(r.p)));
        out.appendChild(pr);
      } else out.appendChild(el('p', 'lf-sub', GRADES.unknown.action));
    } else {
      out.appendChild(recordCard(r, st === 4));
    }
  }
  /** ④ 기록 카드: 시각 · 위치 · 등급 · 확률 · 위험 점수 · 잘라 낸 작은 사진 · 보내는 크기(예시) */
  function recordCard(r, sent) {
    const card = el('div', 'lf-card c-' + r.key + (sent ? ' sent' : ''));
    const th = el('span', 'lf-crop');
    if (r.box) {
      // 잘라 낸 사진이 아직 없을 때는 CSS 로 같은 부분을 보여 준다
      const [x0, y0, x1, y1] = r.box, w = x1 - x0, h = y1 - y0;
      th.style.backgroundImage = `url("${r.thumb}")`;
      th.style.backgroundSize = `${100 / w}% ${100 / h}%`;
      th.style.backgroundPosition = `${w < 1 ? (x0 / (1 - w)) * 100 : 0}% ${h < 1 ? (y0 / (1 - h)) * 100 : 0}%`;
    } else { th.style.backgroundImage = `url("${r.thumb}")`; th.style.backgroundSize = 'cover'; }
    card.appendChild(th);
    const body = el('div', 'lf-cb');
    const l1 = el('div', 'l1'); l1.appendChild(chip(r.key));
    if (sent) l1.appendChild(el('span', 'lf-ok', '구청 도착'));
    body.appendChild(l1);
    body.appendChild(el('div', 'l2', `${clock(new Date())} · ${placeText(r)}`));
    const sz = el('div', 'l3', '보내는 크기 계산 중');
    body.appendChild(sz);
    card.appendChild(body);
    cropOf(r).then((c) => {
      if (!c || !sz.isConnected) return;
      if (c.url) { th.style.backgroundImage = `url("${c.url}")`; th.style.backgroundSize = 'contain'; th.style.backgroundPosition = 'center'; }
      const send = c.part + c.json;
      sz.replaceChildren();
      sz.append('보내는 크기 ');
      sz.appendChild(el('b', '', `약 ${kb(send)}`));
      sz.append(` (장면 전체 ${kb(c.whole)})`);
    });
    return card;
  }
  function paintCtl() {
    const playing = S.playing;
    bPlay.textContent = playing ? '멈춤' : '재생';
    bPlay.setAttribute('aria-label', playing ? '재생 멈춤' : '재생 시작');
    bPlay.setAttribute('aria-pressed', String(!playing));
    bSpeed.textContent = `속도 ${S.speed}×`;
    bSpeed.setAttribute('aria-label', `재생 속도 ${S.speed}배, 누르면 ${S.speed === 1 ? 2 : 1}배`);
    const c = S.count;
    feedCount.textContent = S.seen.size ? `상 ${c.high} · 중 ${c.mid} · 하 ${c.low}` : '';
    for (const b of [bPlay, bNext, bSpeed]) b.disabled = !S.ready;
  }
  function paintFeed() {
    feedList.replaceChildren();
    const rows = opts.feedRows || 4;
    S.feed.slice(0, rows).forEach((f, i) => {
      const li = el('li', 'c-' + f.rec.key + (i === 0 ? ' new' : ''));
      const b = el('button', 'lf-fr'); b.type = 'button';
      const th = el('span', 'lf-ft');
      th.style.backgroundImage = `url("${f.url || f.rec.thumb}")`;
      b.appendChild(th);
      b.appendChild(chip(f.rec.key));
      b.appendChild(el('span', 'wh', placeName(f.rec, true)));
      b.setAttribute('aria-label', `${placeText(f.rec)}, 등급 ${GRADES[f.rec.key].name}. 지도에서 보기`);
      b.addEventListener('click', () => { if (opts.onPick) opts.onPick(f.rec); });
      li.appendChild(b); feedList.appendChild(li);
    });
  }
  function paintAll() { paintCam(); paintHud(); paintWhy(); paintOut(); paintCtl(); }

  // ───────────── ⑤ 관제 화면 반영: 지도 점 표시 · 숫자 · 목록 ─────────────
  function deliver(r) {
    const k = OTHER[r.key] ? r.key : 'etc';
    if (!S.inspectOnce && !S.seen.has(r.id)) { S.seen.add(r.id); S.count[k]++; } // 목록에서 골라 본 사진은 주행 집계에 넣지 않는다
    if (opts.onDeliver) opts.onDeliver(r);
    const entry = { rec: r, at: new Date(), url: '' };
    S.feed.unshift(entry); S.feed.length = Math.min(S.feed.length, 8);
    cropOf(r).then((c) => { if (c && c.url) { entry.url = c.url; paintFeed(); } });
    paintFeed(); paintCtl();
    // 전송: 연결선 위로 작은 점이 간다
    link.classList.remove('go'); void link.offsetWidth;
    if (!reduceMotion.matches) link.classList.add('go');
    // 지도: 이번 주행에서 판독한 곳 표시 (+ 방금 것은 퍼지는 고리)
    const m = mapParts();
    if (m && r.located) {
      const [x, y] = project(r.lng, r.lat);
      let h = S.hits.find((q) => q.id === r.id);
      if (!h) { h = { id: r.id, x, y, el: el('span', 'lf-hit') }; h.el.setAttribute('aria-hidden', 'true'); m.marks.appendChild(h.el); S.hits.push(h); }
      h.el.className = `lf-hit c-${r.key}`;
      for (const q of S.hits) if (q !== h) q.el.classList.remove('new');
      void h.el.offsetWidth; h.el.classList.add('new');
      place();
      fly(r, m, x, y);
    }
  }
  /** 지도에 이번 주행에서 지난 곳 표시 (+ 방금 것은 퍼지는 고리) */
  function markHit(r) {
    const m = mapParts();
    if (!m || !r || !r.located) return;
    const [x, y] = project(r.lng, r.lat);
    let h = S.hits.find((q) => q.id === r.id);
    if (!h) { h = { id: r.id, x, y, el: el('span', 'lf-hit') }; h.el.setAttribute('aria-hidden', 'true'); m.marks.appendChild(h.el); S.hits.push(h); }
    h.el.className = `lf-hit c-${r.key}`;
    for (const q of S.hits) if (q !== h) q.el.classList.remove('new');
    void h.el.offsetWidth; h.el.classList.add('new');
    place();
  }
  /** 기록 카드 자리에서 지도 위 그 점까지 작은 점이 날아간다 (둘 다 화면에 보일 때만) */
  function fly(r, m, x, y) {
    if (reduceMotion.matches || !m.vb) return;
    const from = (out.querySelector('.lf-crop') || cam).getBoundingClientRect();
    const st = m.stage.getBoundingClientRect();
    const [px, py] = m.toPx(x, y);
    const tx = st.left + px, ty = st.top + py;
    const vh = window.innerHeight, vw = window.innerWidth;
    const seen = (yy, xx) => yy > 0 && yy < vh && xx > 0 && xx < vw;
    if (!seen(from.top + from.height / 2, from.left + from.width / 2) || !seen(ty, tx) || px < 0 || py < 0 || px > m.size[0] || py > m.size[1]) return;
    const d = el('i', `lf-fly c-${r.key}`);
    document.body.appendChild(d);
    const fx = from.left + from.width / 2, fy = from.top + from.height / 2;
    const midX = (fx + tx) / 2, midY = Math.min(fy, ty) - 60;
    const a = d.animate([
      { transform: `translate(${fx}px, ${fy}px) scale(1.4)`, opacity: 0.2 },
      { transform: `translate(${midX}px, ${midY}px) scale(1.1)`, opacity: 1, offset: 0.5 },
      { transform: `translate(${tx}px, ${ty}px) scale(.7)`, opacity: 1 },
    ], { duration: 700 / S.speed, easing: 'cubic-bezier(.4,.1,.3,1)' });
    a.onfinish = () => d.remove(); a.oncancel = () => d.remove();
  }

  // ───────────── 지나온 길 그리기 ─────────────
  const segD = (a, b, first) => { let d = ''; for (let i = a; i <= b; i++) d += ((first && i === a) ? 'M' : 'L') + r3(S.pts[i][0]) + ' ' + r3(S.pts[i][1]); return d; };
  function paintLeg() {
    const m = mapParts(); if (!m) return;
    const p = pointAt(S.s);
    let d = S.doneIdx <= p[2] ? segD(S.doneIdx, p[2], true) : '';
    if (d) d += 'L' + r3(p[0]) + ' ' + r3(p[1]);
    pLeg.setAttribute('d', d);
  }
  function commitTrail(idx) {
    if (idx > S.doneIdx) S.doneD += segD(S.doneIdx, idx, !S.doneD);
    S.doneIdx = idx;
    const m = mapParts(); if (!m) return;
    pDone.setAttribute('d', S.doneD); pLeg.setAttribute('d', '');
  }

  // ───────────── 진행 ─────────────
  let visible = true, docHidden = document.hidden;
  const running = () => S.ready && S.playing && S.active && visible && !docHidden;
  function schedule(ms) { clearTimeout(S.timer); if (running()) S.timer = setTimeout(advance, ms / S.speed); }
  function pickRec(k) {
    if (S.forced.has(k)) { const r = S.forced.get(k); S.forced.delete(k); return r; }
    const rs = S.stops[k].recs;
    return rs[S.lap % rs.length];
  }
  function setStep(i) {
    S.phase = 'step'; S.step = i;
    if (i === 0 && S.pin >= 0) S.pin = -1; // 새 장면에서는 고정해 둔 설명을 푼다
    paintAll();
    if (i === 4) deliver(S.cur);
  }
  function advance() {
    if (!S.ready) return;
    if (S.phase === 'step' && S.step < 4) { setStep(S.step + 1); schedule(STEP_MS[S.step]); return; }
    if (S.inspectOnce) { S.inspectOnce = false; S.playing = false; sync(); return; }
    startDrive();
  }
  function startDrive() {
    let k1 = S.k + 1;
    if (k1 >= S.stops.length) { // 한 바퀴를 다 돌면 처음 지점부터 다시 (지나온 길과 판독 표시를 지운다)
      k1 = 0; S.lap++; S.doneD = ''; S.doneIdx = 0; S.s = 0; S.seen.clear(); S.count = { high: 0, mid: 0, low: 0, etc: 0 };
      for (const h of S.hits) h.el.remove();
      S.hits = [];
      if (pDone) pDone.setAttribute('d', '');
    }
    const to = S.stops[k1].s;
    // 화면에서 보는 시간: 거리에 따라 2.4~4초 (영상이 보이도록. 실제 주행 시간이 아니다)
    const metres = Math.max(0, to - S.s);
    const km = S.cum.length ? (metres / (S.cum[S.cum.length - 1] || 1)) * (S.stops[S.stops.length - 1].km || 1) : 0;
    const dur = Math.max(2400, Math.min(4000, 2000 + km * 1400));
    S.drive = { from: S.s, to, t: 0, dur, k1 };
    S.phase = 'drive'; S.step = -1; S.cur = null;
    paintAll();
    if (!running() || reduceMotion.matches) { S.s = to; arrive(); return; }
    driveLoop();
  }
  // 다음 그림 차례: requestAnimationFrame 이 멈춰 있는 곳(뒤에 놓인 창 등)에서도 0.06초 뒤에는 넘어간다
  let gen = 0;
  const stopFrames = () => { gen++; cancelAnimationFrame(S.raf); };
  function nextFrame(cb) {
    const my = gen; let done = false;
    const go = () => { if (done || my !== gen) return; done = true; cb(performance.now()); };
    S.raf = requestAnimationFrame(go); setTimeout(go, 60);
  }
  function driveLoop() {
    stopFrames();
    const D = S.drive; if (!D) return;
    let last = performance.now();
    const tick = (now) => {
      const dt = Math.min(80, now - last); last = now;
      D.t = Math.min(1, D.t + (dt * S.speed) / D.dur);
      const e = D.t < 0.5 ? 2 * D.t * D.t : 1 - Math.pow(-2 * D.t + 2, 2) / 2;
      S.s = D.from + (D.to - D.from) * e;
      const p = pointAt(S.s); S.car = [p[0], p[1]];
      place(); paintLeg();
      if (D.t >= 1) { arrive(); return; }
      if (running()) nextFrame(tick);
    };
    nextFrame(tick);
  }
  function arrive() {
    stopFrames();
    const D = S.drive; S.drive = null;
    S.k = D ? D.k1 : (S.k + 1) % S.stops.length;
    const stop = S.stops[S.k];
    S.s = stop.s;
    const p = pointAt(S.s); S.car = [p[0], p[1]];
    commitTrail(stop.idx); place();
    if (opts.driveOnly) { // 영상은 그대로 두고, 지나는 신고 지점만 바깥에 알린다
      const r = pickRec(S.k);
      S.phase = 'pause'; S.cur = null;
      markHit(r);
      if (opts.onPass) opts.onPass(r);
      schedule(reduceMotion.matches ? 2600 : 900);
      return;
    }
    S.cur = pickRec(S.k);
    cropOf(S.cur); // ④ 에서 쓸 작은 사진을 미리 만든다
    setStep(0);
    schedule(STEP_MS[0]);
  }
  function sync() {
    clearTimeout(S.timer); stopFrames();
    clearInterval(S.tick);
    paintCtl();
    box.dataset.run = running() ? 'on' : (S.playing ? 'wait' : 'off'); // 확인용: 재생 중인지 (화면 밖·탭 뒤면 wait)
    syncVideo();
    if (!S.ready || !S.active || !visible || docHidden) return;
    paintHud(); S.tick = setInterval(paintHud, 1000);
    if (!S.playing) return;
    if (S.phase === 'drive') driveLoop();
    else if (S.phase === 'idle') startDrive();
    else schedule(S.phase === 'step' ? Math.min(900, STEP_MS[S.step]) : 300);
  }

  // ───────────── 단추 ─────────────
  bPlay.addEventListener('click', () => { S.playing = !S.playing; S.inspectOnce = false; if (!S.playing) { userPlay = false; vid.pause(); } sync(); }); // 멈춤이면 손으로 튼 영상도 멈춘다
  bNext.addEventListener('click', () => {
    if (!S.ready) return;
    clearTimeout(S.timer); stopFrames();
    if (S.phase === 'drive') { S.s = S.drive ? S.drive.to : S.s; arrive(); }
    else advance();
  });
  bSpeed.addEventListener('click', () => { S.speed = S.speed === 1 ? 2 : 1; paintCtl(); if (running() && S.phase === 'step') schedule(STEP_MS[S.step]); });

  // 화면 밖이거나 탭이 뒤에 있으면 멈춘다 (지도 칸이 보이면 계속 달린다)
  const shown = new Set();
  const watched = [root, pip, ...(opts.watch || [])].filter(Boolean);
  if ('IntersectionObserver' in window) {
    visible = false;
    const io = new IntersectionObserver((ents) => {
      for (const e of ents) { if (e.isIntersecting) shown.add(e.target); else shown.delete(e.target); }
      const v = shown.size > 0;
      if (v !== visible) { visible = v; sync(); }
    }, { threshold: 0.12 });
    for (const w of watched) io.observe(w);
  }
  document.addEventListener('visibilitychange', () => { docHidden = document.hidden; sync(); });
  reduceMotion.addEventListener('change', () => { if (reduceMotion.matches && !opts.driveOnly) { S.playing = false; } sync(); });

  paintAll();
  const ready = build().then(() => {
    S.ready = true;
    paintAll(); place();
    sync();
  }).catch((e) => {
    out.replaceChildren(el('p', 'lf-load', `준비하지 못했습니다. (${String((e && e.message) || e)})`));
  });

  return {
    ready,
    place,
    /** 판독 화면이나 지도 위 작은 창이 보이는지 (차량 주행: 꺼지면 지도 위 차·지나온 길도 숨긴다) */
    setActive(v) {
      S.active = !!v;
      if (opts.driveOnly) { const m = mapParts(); if (m) { gTrail.style.display = v ? '' : 'none'; carEl.style.display = v ? '' : 'none'; for (const h of S.hits) h.el.style.display = v ? '' : 'none'; } }
      sync();
    },
    /** 차량 주행을 끌 때: 지나온 길과 지난 곳 표시를 지운다 (차는 멈춘 자리에서 다시 출발) */
    clearTrail() {
      for (const h of S.hits) h.el.remove();
      S.hits = []; S.doneD = ''; S.doneIdx = S.k >= 0 && S.stops[S.k] ? S.stops[S.k].idx : S.doneIdx;
      if (pDone) pDone.setAttribute('d', ''); if (pLeg) pLeg.setAttribute('d', '');
    },
    /** 주행 경로 전체를 감싸는 범위 (투영 좌표 [x0, y0, x1, y1]) */
    bounds() {
      if (!S.pts.length) return null;
      const xs = S.pts.map((p) => p[0]), ys = S.pts.map((p) => p[1]);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    },
    /** 바깥 조작부(예상 대시보드)에서 재생·속도·다음 장면 */
    setPlaying(v) { S.playing = !!v; S.inspectOnce = false; if (!S.playing) { userPlay = false; vid.pause(); } sync(); },
    setSpeed(n) { S.speed = n > 0 ? n : 1; paintCtl(); if (running() && S.phase === 'step') schedule(STEP_MS[S.step]); },
    next() { bNext.click(); },
    dock,
    avoid,
    /** 목록에서 고른 사진(위치 미상 포함)을 다섯 단계로 한 번 보여 주고 멈춘다 */
    inspect(r) {
      if (!S.ready || !r || !r.thumb) return;
      clearTimeout(S.timer); stopFrames();
      S.drive = null; S.cur = r; S.pin = -1;
      S.playing = true; S.inspectOnce = true;
      cropOf(r);
      setStep(0); paintCtl();
      if (!running() || reduceMotion.matches) { S.playing = reduceMotion.matches ? false : S.playing; }
      schedule(STEP_MS[0]);
    },
  };
}
