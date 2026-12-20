// 영상 판정: 영상을 이 기기 안에서 열어 1–2초마다 한 장면씩 같은 판정 모델에 넣는다 (영상은 어디로도 보내지 않는다).
// 이어진 장면에서 같은 자리에 보이는 빗물받이는 한 곳으로 묶고, 가장 잘 보인 장면의 판정을 그곳의 등급으로 쓴다.
// 결과: 영상 + 시간 막대(빗물받이마다 등급 색 표시) + 목록. 누르면 그 장면으로 옮겨 상자와 등급을 보여 준다.
// 빗물받이마다 한 건씩 저장한다(가장 잘 보인 장면의 작은 사진만, 영상은 저장하지 않는다).
import { GATE } from './pipeline.js';
import { addItem, updateItem, persistent } from './db.js';
import { el, GRADES, ORDER, chip, renderResult } from './ui.js';
import { fitSize } from './imgutil.js';
import { drawScaled, recordOf } from './batch.js';
import { RouteConfirm, clock, placeText } from './locconfirm.js';
import { readVideoLocation } from './vidmeta.js';
import './correction.js'; // 판정 수정 · 신고 문구 (renderResult 훅)

const MAX_FRAMES = 300;
const FRAME_LONG = 1024; // 판정 파이프라인 입력 크기(PREP_MAX)

/** 영상 길이에 맞춘 장면 간격(초) */
export function sampleStep(dur) {
  const base = dur <= 60 ? 0.5 : (dur <= 180 ? 1 : 2);
  return Math.max(base, dur / MAX_FRAMES);
}
const iou = (a, b) => {
  const x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]), x1 = Math.min(a[2], b[2]), y1 = Math.min(a[3], b[3]);
  const i = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  const u = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - i;
  return u > 0 ? i / u : 0;
};
const near = (a, b) => iou(a, b) > 0.05 || Math.hypot((a[0] + a[2] - b[0] - b[2]) / 2, (a[1] + a[3] - b[1] - b[3]) / 2) < 0.35;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** 장면 점수: 빗물받이 확신 × 크기 × 선명함. 판단 불가가 아닌 장면을 먼저 고른다 */
function frameScore(r) {
  const size = r.boxPx != null ? clamp(r.boxPx / 120, 0.3, 1) : 1;
  const sharp = r.sharp != null ? clamp(r.sharp / GATE.sharp_min, 0.3, 1) : 1;
  const light = r.bright != null && (r.bright < GATE.bright_min || r.bright > GATE.bright_max) ? 0.6 : 1;
  return (r.gated ? 0 : 1) + r.detConf * size * sharp * light;
}

/** 장면 묶기: frames = [{ t, r }] (시간 순) → 빗물받이 목록 */
export function groupFrames(frames, step) {
  const maxGap = Math.max(step * 2.2, 1.2);
  const groups = [];
  let cur = null;
  for (const f of frames) {
    const box = f.r.bbox || f.r.detBox;
    if (!(f.r.detConf >= GATE.det_conf) || !box) continue;
    if (cur && f.t - cur.last.t <= maxGap && near(cur.last.box, box)) cur.frames.push(f);
    else { cur = { frames: [f] }; groups.push(cur); }
    cur.last = { t: f.t, box };
  }
  return groups.map((g) => {
    let best = g.frames[0];
    for (const f of g.frames) if (frameScore(f.r) > frameScore(best.r)) best = f;
    return { t: best.t, t0: g.frames[0].t, t1: g.frames[g.frames.length - 1].t, key: best.r.gradeKey, r: best.r, best };
  });
}

// ── 개발용 가짜 판정 (?mock): 몇 초마다 빗물받이가 지나가는 것처럼 만든다. 실제 모델 결과가 아니다 ──
function rng(seed) { let s = seed >>> 0 || 1; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function mockPlan(dur, seed) {
  const rnd = rng(seed), plan = [];
  let t = 1.5 + rnd() * 2;
  while (t < dur - 0.6) {
    const len = 1.2 + rnd() * 1.6;
    const w = [0.22, 0.24, 0.3, 0.12, 0.12]; let x = rnd(), key = 'low';
    for (let i = 0; i < ORDER.length; i++) { if (x < w[i]) { key = ORDER[i]; break; } x -= w[i]; }
    plan.push({ t0: t, t1: Math.min(dur, t + len), key, x: 0.12 + rnd() * 0.5 });
    t += len + 2.5 + rnd() * 4;
  }
  return plan;
}
function mockFrame(plan, t) {
  const d = plan.find((p) => t >= p.t0 && t <= p.t1);
  const base = { sharp: 180, bright: 120, confidence: 'high', t: {}, ms: 0 };
  if (!d) return { ...base, present: false, bbox: null, detBox: null, detConf: 0.05, gated: true, gradeKey: 'unknown', grade: GRADES.unknown.name, probs: null, prob: null, reasons: ['빗물받이를 찾지 못함'], risk: { level: '확인필요', score: 30 } };
  const u = (t - d.t0) / Math.max(0.1, d.t1 - d.t0), sz = 0.14 + 0.16 * u;
  const cx = d.x + 0.08 * u, cy = 0.5 + 0.3 * u;
  const box = [cx - sz / 2, cy - sz / 3, cx + sz / 2, cy + sz / 3].map((v) => clamp(v, 0, 1));
  const key = d.key, gated = key === 'unknown';
  const raw = Object.fromEntries(ORDER.map((k) => [k, k === key ? 4 : 0.3 + ((k.length * 7 + Math.round(d.t0 * 10)) % 10) / 10]));
  const sum = Object.values(raw).reduce((a, b) => a + b, 0);
  const probs = Object.fromEntries(ORDER.map((k) => [k, raw[k] / sum]));
  const score = { high: 85, mid: 60, capped: 70, low: 25, unknown: 30 }[key];
  return {
    ...base, present: true, bbox: box, detBox: box, detConf: 0.55 + 0.4 * Math.sin(Math.PI * u), boxPx: sz * 720, sharp: gated ? 90 : 180,
    gated, gradeKey: key, grade: GRADES[key].name, probs: gated ? null : probs, prob: gated ? null : probs[key],
    reasons: gated ? ['흔들리거나 흐림'] : [], risk: { level: gated ? '확인필요' : (score >= 65 ? '높음' : (score >= 40 ? '중간' : '낮음')), score },
  };
}

function once(target, ok, bad, ms = 8000) {
  return new Promise((res, rej) => {
    const t = setTimeout(() => { off(); res(false); }, ms);
    const a = () => { off(); res(true); }, b = () => { off(); rej(new Error('영상 오류')); };
    const off = () => { clearTimeout(t); target.removeEventListener(ok, a); if (bad) target.removeEventListener(bad, b); };
    target.addEventListener(ok, a); if (bad) target.addEventListener(bad, b);
  });
}
async function seekTo(v, t) { if (Math.abs(v.currentTime - t) < 0.001) return; const p = once(v, 'seeked', 'error'); v.currentTime = t; await p; }

/**
 * createVideoJudge(host, { getEngine, mock, onSaved, onBusy })
 *  반환: { run(file), reset(), busy() }
 */
export function createVideoJudge(host, { getEngine, mock = false, onSaved = () => {}, onBusy = () => {} } = {}) {
  const sec = el('section', 'pn vj'); sec.hidden = true;
  const ph = el('div', 'ph'); const meta = el('span');
  ph.append(el('h2', '', '영상 판정'), meta);
  const pb = el('div', 'pb');
  const player = el('div', 'vj-player');
  const video = el('video'); video.controls = true; video.playsInline = true; video.preload = 'metadata'; video.setAttribute('playsinline', '');
  const box = el('div', 'vj-box'); box.hidden = true; const boxLab = el('span'); box.appendChild(boxLab);
  player.append(video, box);
  const tl = el('div', 'vj-tl');
  const track = el('div', 'vj-track'); track.setAttribute('role', 'group'); track.setAttribute('aria-label', '영상 시간 막대');
  const scanned = el('div', 'vj-scan'); const head = el('div', 'vj-head'); const mks = el('div', 'vj-mks');
  track.append(scanned, mks, head);
  const tlab = el('div', 'vj-tlab'); const tA = el('span', '', '0:00'), tB = el('span', '', '');
  tlab.append(tA, tB);
  tl.append(track, tlab);
  const run = el('div', 'vj-run');
  const status = el('p', 'vj-status'); status.setAttribute('aria-live', 'polite');
  const stopBtn = el('button', 'btn btn-quiet btn-small', '그만하기'); stopBtn.type = 'button';
  run.append(status, stopBtn);
  const bar = el('div', 'bar'); const fill = el('i'); bar.appendChild(fill);
  bar.setAttribute('role', 'progressbar'); bar.setAttribute('aria-label', '영상 판정 진행'); bar.setAttribute('aria-valuemin', '0'); bar.setAttribute('aria-valuemax', '100');
  const note = el('p', 'vj-note'); note.hidden = true;
  const sum = el('div', 'vj-sum');
  const list = el('ol', 'vj-list');
  pb.append(player, tl, run, bar, note, sum, list);
  sec.append(ph, pb);
  const det = el('section', 'pn vj-det'); det.hidden = true;
  const dph = el('div', 'ph'); const dh = el('h2', '', '장면'); dph.appendChild(dh);
  const dbody = el('div', 'pb'); det.append(dph, dbody);
  host.append(sec, det);
  const route = new RouteConfirm(host, {
    onSeek: (d) => { select(d); if (window.matchMedia('(max-width: 1023px)').matches) sec.scrollIntoView({ block: 'start', behavior: 'smooth' }); },
    onPlaced: (placed) => placedOnRoute(placed),
    onDecide: (res) => saveRoute(res),
  });

  host.insertBefore(route.el, det); // 지도는 목록 바로 아래, 고른 장면은 그 아래
  let S = null, runId = 0, url = null, probe = null, placeTok = 0;
  /** 장면을 뽑던 숨은 영상: 디코더와 버퍼를 바로 놓아 준다 */
  function dropProbe(p) {
    if (!p) return;
    try { p.pause(); p.removeAttribute('src'); p.load(); } catch { /* 무시 */ }
    p.remove();
    if (probe === p) probe = null;
  }

  function reset() {
    runId++;
    if (S && S.running) { S.running = false; onBusy(false); }
    S = null;
    try { video.pause(); } catch { /* 무시 */ }
    video.removeAttribute('src'); video.load();
    dropProbe(probe);
    if (url) { URL.revokeObjectURL(url); url = null; }
    sec.hidden = true; det.hidden = true; route.reset();
    list.replaceChildren(); mks.replaceChildren(); sum.replaceChildren(); box.hidden = true;
  }
  stopBtn.addEventListener('click', () => { if (S && S.running) { S.cancel = true; stopBtn.disabled = true; status.textContent = '멈추는 중…'; } });

  // ── 시간 막대 ──
  const pct = (t) => (S && S.dur ? clamp(100 * t / S.dur, 0, 100) : 0);
  video.addEventListener('timeupdate', () => {
    head.style.left = pct(video.currentTime) + '%';
    if (S && S.sel && Math.abs(video.currentTime - S.sel.t) > 0.3) box.hidden = true;
  });
  video.addEventListener('play', () => { box.hidden = true; });
  video.addEventListener('seeked', () => { if (S && S.sel && Math.abs(video.currentTime - S.sel.t) <= 0.3) placeBox(); });
  track.addEventListener('click', (e) => {
    if (!S || !S.dur || e.target.closest('.vj-mk')) return;
    const r = track.getBoundingClientRect();
    video.currentTime = clamp((e.clientX - r.left) / r.width, 0, 1) * S.dur;
  });
  new ResizeObserver(() => { if (!box.hidden) placeBox(); }).observe(player);

  function placeBox() {
    const d = S && S.sel; if (!d || !d.r.bbox || !S.vw) { box.hidden = true; return; }
    const cw = video.clientWidth, ch = video.clientHeight, s = Math.min(cw / S.vw, ch / S.vh);
    const ox = (cw - S.vw * s) / 2, oy = (ch - S.vh * s) / 2, [x0, y0, x1, y1] = d.r.bbox;
    box.style.cssText = `left:${ox + x0 * S.vw * s}px;top:${oy + y0 * S.vh * s}px;width:${(x1 - x0) * S.vw * s}px;height:${(y1 - y0) * S.vh * s}px`;
    box.className = `vj-box c-${d.key}` + (y0 < 0.12 ? ' flip' : '');
    boxLab.textContent = `${GRADES[d.key].name} · ${GRADES[d.key].plain}`;
    box.hidden = false;
  }

  // ── 목록 ──
  function paintList() {
    const ds = S.drains;
    mks.replaceChildren(); list.replaceChildren();
    for (const d of ds) {
      const g = GRADES[d.key];
      const m = el('button', `vj-mk c-${d.key}`); m.type = 'button';
      m.style.left = pct(d.t) + '%';
      m.setAttribute('aria-label', `${clock(d.t)} ${g.name} ${g.plain}`);
      m.setAttribute('aria-pressed', String(S.sel === d));
      m.addEventListener('click', () => select(d));
      mks.appendChild(m);
      const li = el('li');
      const b = el('button', 'vj-row' + (S.sel === d ? ' on' : '')); b.type = 'button';
      b.setAttribute('aria-pressed', String(S.sel === d));
      b.append(el('span', 'vj-t', clock(d.t)), chip(d.key), el('span', 'vj-pl', g.plain));
      const loc = d.loc ? placeText(d.loc) : (d.place || '');
      if (loc) b.appendChild(el('span', 'vj-loc', loc + (d.loc && !d.loc.est ? '' : ' (추정)')));
      b.addEventListener('click', () => select(d, true));
      li.appendChild(b); list.appendChild(li);
    }
    sum.replaceChildren();
    if (ds.length) {
      const c = {}; for (const d of ds) c[d.key] = (c[d.key] || 0) + 1;
      sum.appendChild(el('strong', '', `빗물받이 ${ds.length}곳`));
      for (const k of ORDER) if (c[k]) { const s = el('span', 'bt-sum-i'); s.append(chip(k), el('b', '', String(c[k]))); sum.appendChild(s); }
    } else if (!S.running) sum.appendChild(el('strong', '', '빗물받이를 찾지 못했습니다'));
  }
  function select(d, user = false) {
    if (!S) return;
    S.sel = d;
    video.pause();
    if (Math.abs(video.currentTime - d.t) <= 0.001) placeBox(); else video.currentTime = d.t;
    for (const b of list.querySelectorAll('.vj-row')) { const on = b.parentElement === list.children[S.drains.indexOf(d)]; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
    for (const [i, m] of [...mks.children].entries()) m.setAttribute('aria-pressed', String(S.drains[i] === d));
    det.hidden = false;
    dh.textContent = `${clock(d.t)} 장면`;
    // 장면마다 판정 수정 · 신고 문구 (저장된 장면만, correction.js). 수정하면 시간 막대·목록 색도 수정값으로
    renderResult(dbody, d.rec || recordOf(d.r, d.thumb), { photo: d.thumb, footer: d.id != null, saved: d.saved, onFix: () => { d.key = d.rec.gradeKey; paintList(); if (S && S.sel === d) select(d); onSaved(); } });
    route.select(d);
    if (user && window.matchMedia('(max-width: 1023px)').matches) player.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  // ── 지나간 길 ──
  function placedOnRoute(placed) {
    if (!S) return;
    const my = runId, cur = S, tok = ++placeTok;
    for (const p of placed) p.drain.est = p.ll;
    Promise.all(placed.map((p) => import('./map.js').then(({ locate }) => locate(p.ll.lat, p.ll.lng)).catch(() => null))).then((rs) => {
      if (my !== runId || S !== cur || tok !== placeTok) return; // 그 사이 새 영상이나 새 길
      rs.forEach((r, i) => { placed[i].drain.place = r && r.dong ? r.dong.name : (r && r.sgg ? r.sgg.name : ''); });
      paintList();
    });
  }
  async function saveRoute(res) {
    if (!S) return;
    if (res.ok) for (const p of res.placed) { p.drain.loc = p.loc; if (p.drain.rec) p.drain.rec.loc = p.loc; }
    else for (const d of S.drains) { d.loc = null; if (d.rec) d.rec.loc = null; }
    paintList();
    const jobs = (res.ok ? res.placed.map((p) => [p.drain, p.loc]) : S.drains.map((d) => [d, null]))
      .filter(([d]) => d.id != null).map(([d, loc]) => updateItem(d.id, { loc }));
    if (!jobs.length) return 'fail'; // 판정 기록을 저장하지 못한 경우
    try { const oks = await Promise.all(jobs); if (oks.some((x) => !x)) return 'fail'; onSaved(); return (await persistent()) ? 'ok' : 'mem'; } catch { return 'fail'; }
  }

  // ── 판정 ──
  async function analyse(file, my) {
    const t0 = performance.now();
    const pv = probe = el('video'); pv.muted = true; pv.playsInline = true; pv.preload = 'auto'; pv.setAttribute('playsinline', '');
    pv.className = 'vj-probe'; pv.src = url;
    document.body.appendChild(pv);
    try { return await scan(file, my, pv, t0); } finally { dropProbe(pv); }
  }
  async function scan(file, my, probe, t0) {
    try { if (!(probe.readyState >= 1)) await once(probe, 'loadedmetadata', 'error', 15000); } catch { throw new Error('open'); }
    if (my !== runId) return;
    const dur = probe.duration, vw = probe.videoWidth, vh = probe.videoHeight;
    if (!Number.isFinite(dur) || !dur || !vw || !vh) throw new Error('open');
    Object.assign(S, { dur, vw, vh });
    meta.textContent = `길이 ${clock(dur)}`; tB.textContent = clock(dur);
    try { await probe.play(); probe.pause(); } catch { /* 일부 브라우저는 재생 없이도 된다 */ }
    if (my !== runId) return;
    const step = sampleStep(dur), times = [];
    for (let t = Math.min(0.2, dur / 2); t < dur; t += step) times.push(Math.min(t, dur - 0.05));
    if (dur > 600) { note.hidden = false; note.textContent = `긴 영상이라 ${Math.round(step)}초마다 한 장면씩 봅니다`; }
    const [cw, ch] = fitSize(vw, vh, FRAME_LONG);
    const canvas = document.createElement('canvas'); canvas.width = cw; canvas.height = ch;
    const ctx = canvas.getContext('2d', { willReadFrequently: false });
    let eng = null;
    if (!mock) { status.textContent = 'AI 준비 중'; eng = await getEngine(); if (my !== runId) return; }
    else eng = await getEngine();
    const plan = mock ? mockPlan(dur, file.size + Math.round(dur * 1000)) : null;
    const frames = [], bestThumb = new Map();
    let tJudge = 0;
    for (let i = 0; i < times.length; i++) {
      if (my !== runId) return;
      if (S.cancel) break;
      const t = times[i];
      await seekTo(probe, t);
      if (my !== runId) return;
      if (S.cancel) break;
      ctx.drawImage(probe, 0, 0, cw, ch);
      const tj = performance.now();
      let r;
      if (mock) { await new Promise((res) => setTimeout(res, 40)); r = mockFrame(plan, t); } else r = await eng.judge(canvas);
      tJudge += performance.now() - tj;
      if (my !== runId) return;
      const f = { t, r };
      frames.push(f);
      if (r.detConf >= GATE.det_conf && (r.bbox || r.detBox)) {
        // 그룹 안에서 더 나은 장면일 수 있으니 작은 사진을 남겨 둔다 (가벼운 480px)
        bestThumb.set(f, drawScaled(canvas, 480).toDataURL('image/jpeg', 0.8));
      }
      S.scanT = t;
      S.drains = groupFrames(frames, step).map((d) => ({ ...d, thumb: bestThumb.get(d.best) }));
      // 묶음에서 빠진 장면의 사진은 버린다
      const keep = new Set(S.drains.map((d) => d.best));
      for (const k of [...bestThumb.keys()]) if (!keep.has(k) && frames.indexOf(k) < frames.length - 3) bestThumb.delete(k);
      const left = (times.length - i - 1) * ((performance.now() - t0) / (i + 1));
      status.textContent = `장면 ${i + 1}/${times.length} 살펴보는 중` + (i >= 2 && left > 20000 ? ` · 약 ${Math.ceil(left / 60000)}분 남음` : '');
      fill.style.width = Math.round(100 * (i + 1) / times.length) + '%'; bar.setAttribute('aria-valuenow', String(Math.round(100 * (i + 1) / times.length)));
      scanned.style.width = pct(t) + '%';
      paintList();
    }
    S.frames = frames.length; S.total = times.length; S.ms = Math.round(performance.now() - t0); S.judgeMs = Math.round(tJudge);
  }

  async function runVideo(file) {
    if (S && S.running) return false;
    reset();
    const my = ++runId;
    S = { running: true, cancel: false, drains: [], sel: null, dur: 0, vw: 0, vh: 0, scanT: 0, runTs: Date.now() };
    url = URL.createObjectURL(file);
    video.src = url;
    sec.hidden = false; det.hidden = true;
    run.hidden = false; bar.hidden = false; stopBtn.hidden = false; stopBtn.disabled = false; note.hidden = true;
    fill.style.width = '0%'; bar.setAttribute('aria-valuenow', '0'); scanned.style.width = '0%'; head.style.left = '0%'; meta.textContent = ''; tB.textContent = '';
    status.textContent = '영상 여는 중';
    onBusy(true);
    const metaP = readVideoLocation(file);
    let failed = null;
    try { await analyse(file, my); } catch (e) { failed = e; }
    if (my !== runId) return true;
    const cur = S; // 저장하는 동안 새 영상으로 S 가 바뀌었는지 확인하려고 잡아 둔다
    const done = () => { if (cur.running) { cur.running = false; onBusy(false); } };
    bar.hidden = true; stopBtn.hidden = true;
    if (failed) {
      done();
      status.textContent = failed.message === 'open' ? '이 영상을 열 수 없습니다. MP4 영상을 골라 주세요.' : `판정하지 못했습니다. (${failed.message || failed})`;
      status.classList.add('bad');
      return true;
    }
    status.classList.remove('bad');
    status.textContent = S.cancel ? `${clock(S.scanT)}까지 살펴봤습니다` : `${S.frames}장면 살펴봄`;
    // 빗물받이마다 한 건씩 저장. 저장이 끝날 때까지 판정 중(busy)으로 두어 새 사진·영상을 받지 않는다
    for (const d of cur.drains) {
      const rec = recordOf(d.r, d.thumb, { src: 'video', vt: Math.round(d.t * 10) / 10, vdur: Math.round(cur.dur * 10) / 10, vrun: cur.runTs, ...(mock ? { mock: true } : {}) });
      d.rec = rec; d.saved = true;
      try { rec.id = await addItem(rec); d.id = rec.id; } catch { d.saved = false; }
      if (my !== runId || S !== cur) { done(); return true; } // 그 사이 초기화됨
    }
    done();
    if (my !== runId || S !== cur) return true;
    if (S.drains.some((d) => d.saved)) onSaved();
    paintList();
    window.__dalbit = Object.assign(window.__dalbit || {}, { video: { frames: S.frames, of: S.total, ms: S.ms, judgeMs: S.judgeMs, drains: S.drains.length, dur: S.dur } });
    if (S.drains.length) {
      select(S.drains[0]);
      const gps = await metaP;
      if (my !== runId) return true;
      route.start({ dur: S.dur, meta: gps, drains: S.drains });
    }
    return true;
  }

  return { run: runVideo, reset, busy: () => !!(S && S.running) };
}
