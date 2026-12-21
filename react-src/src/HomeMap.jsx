import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { HugeiconsIcon } from '@hugeicons/react';
import { Add01Icon, MinusSignIcon, Target02Icon, AiBrain01Icon, Alert02Icon, Image01Icon, Cancel01Icon } from '@hugeicons/core-free-icons';
import PinCluster from './PinCluster.jsx';
import './HomeMap.css';

const BIG = new Set(['motorway', 'trunk', 'primary', 'secondary']);
const ROAD_PX = { motorway: 5.2, trunk: 4.6, primary: 4, secondary: 3.3, tertiary: 2.3, minor: 1.5, service: 0.9 };
const ROAD_MIN_S = { motorway: 0, trunk: 0, primary: 0, secondary: 0.9, tertiary: 1.7, minor: 2.6, service: 4.2 };
const TILT = 46, TURN = -8, S_MAX = 18;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const tiltOf = s => ({ a: TILT * (1 - smooth(1.5, 4.2, s)), b: TURN * (1 - smooth(1.5, 4.2, s)) });
const rad = d => (d * Math.PI) / 180;
const reduceMq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

/** 플레인 좌표(u,v) ↔ 화면: screen = A·(u,v) + 중심. A = rotateX(a)·rotateZ(b) 의 z=0 평면 사영 */
function mat(a, b) {
  const cb = Math.cos(rad(b)), sb = Math.sin(rad(b)), ca = Math.cos(rad(a));
  return { m11: cb, m12: -sb, m21: sb * ca, m22: cb * ca };
}
function inv(M, x, y) {
  const det = M.m11 * M.m22 - M.m12 * M.m21;
  return [(M.m22 * x - M.m12 * y) / det, (-M.m21 * x + M.m11 * y) / det];
}

export default function HomeMap({ geo, pins, onPhoto, labels = {} }) {
  const hostRef = useRef(null);
  const [size, setSize] = useState(null); // 실제 크기를 잰 뒤에만 그린다 (잘못된 크기로 처음 배율을 정하지 않게)
  const sz = size || { W: 800, H: 520 };
  const [view, setView] = useState(null); // {cx, cy, m}
  const [dragging, setDragging] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [selected, setSelected] = useState(null);
  const [peek, setPeek] = useState(null);
  const [touched, setTouched] = useState(false);
  const viewRef = useRef(null); viewRef.current = view;
  const sizeRef = useRef(size); sizeRef.current = size;
  const tweenRef = useRef(0);

  const bb = geo.bbox;
  const bw = bb[2] - bb[0], bh = bb[3] - bb[1];
  const base = useMemo(() => {
    const { W, H } = size || { W: 800, H: 520 };
    const m0 = Math.min((1.02 * W) / bw, (1.12 * H) / (bh * Math.cos(rad(TILT))));
    return { m0, cx: (bb[0] + bb[2]) / 2, cy: (bb[1] + bb[3]) / 2 };
  }, [size, bw, bh, bb]);

  // 호스트 크기
  useEffect(() => {
    const el = hostRef.current;
    const read = () => { if (el.clientWidth > 0 && el.clientHeight > 0) setSize((o) => (o && o.W === el.clientWidth && o.H === el.clientHeight ? o : { W: el.clientWidth, H: el.clientHeight })); };
    const ro = new ResizeObserver(read);
    ro.observe(el);
    read();
    return () => ro.disconnect();
  }, []);
  useEffect(() => { if (size && !view) setView({ cx: base.cx, cy: base.cy, m: base.m0 }); }, [size, base, view]);

  const s = view ? view.m / base.m0 : 1;
  const { a, b } = tiltOf(s);
  const M = mat(a, b);
  const PW = (size?.W || 800) * 2.2, PH = (size?.H || 520) * 3;

  const limit = useCallback((v) => {
    const mm = clamp(v.m, base.m0 * 0.85, base.m0 * S_MAX);
    const padX = bw * 0.08, padY = bh * 0.08;
    return { m: mm, cx: clamp(v.cx, bb[0] - padX, bb[2] + padX), cy: clamp(v.cy, bb[1] - padY, bb[3] + padY) };
  }, [base, bb, bw, bh]);

  const zoomAt = useCallback((factor, sx, sy, animate) => {
    const v = viewRef.current; if (!v) return;
    const { W, H } = sizeRef.current || { W: 800, H: 520 };
    const m2 = clamp(v.m * factor, base.m0 * 0.85, base.m0 * S_MAX);
    const s1 = v.m / base.m0, s2 = m2 / base.m0;
    // 커서 아래의 지도 점을 고정한다 (기울기는 새 배율 기준으로 계산)
    const A1 = mat(tiltOf(s1).a, tiltOf(s1).b), A2 = mat(tiltOf(s2).a, tiltOf(s2).b);
    const [u1, v1] = inv(A1, sx - W / 2, sy - H / 2);
    const qx = v.cx + u1 / v.m, qy = v.cy + v1 / v.m;
    const [u2, v2] = inv(A2, sx - W / 2, sy - H / 2);
    const next = limit({ m: m2, cx: qx - u2 / m2, cy: qy - v2 / m2 });
    if (!animate || reduceMq.matches) { cancelAnimationFrame(tweenRef.current); setView(next); return; }
    const from = v, t0 = performance.now(), dur = 260;
    cancelAnimationFrame(tweenRef.current);
    const step = (t) => {
      const k = clamp((t - t0) / dur, 0, 1), e = 1 - Math.pow(1 - k, 3);
      setView({ m: from.m * Math.pow(next.m / from.m, e), cx: from.cx + (next.cx - from.cx) * e, cy: from.cy + (next.cy - from.cy) * e });
      if (k < 1) tweenRef.current = requestAnimationFrame(step);
    };
    tweenRef.current = requestAnimationFrame(step);
  }, [base, limit]);

  const flyTo = useCallback((x, y, mTarget) => {
    const v = viewRef.current; if (!v) return;
    const next = limit({ m: mTarget ?? v.m, cx: x, cy: y });
    if (reduceMq.matches) { setView(next); return; }
    const from = v, t0 = performance.now(), dur = 420;
    cancelAnimationFrame(tweenRef.current);
    const step = (t) => {
      const k = clamp((t - t0) / dur, 0, 1), e = 1 - Math.pow(1 - k, 3);
      setView({ m: from.m * Math.pow(next.m / from.m, e), cx: from.cx + (next.cx - from.cx) * e, cy: from.cy + (next.cy - from.cy) * e });
      if (k < 1) tweenRef.current = requestAnimationFrame(step);
    };
    tweenRef.current = requestAnimationFrame(step);
  }, [limit]);

  // 휠 · 핀치 · 드래그 · 더블클릭
  useEffect(() => {
    const el = hostRef.current;
    const rectXY = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const onWheel = (e) => {
      e.preventDefault();
      setTouched(true);
      const [x, y] = rectXY(e);
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0024)), x, y, false);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    const ptrs = new Map();
    let last = null, pinch = null, moved = 0;
    const down = (e) => {
      if (e.target.closest('button, a, .hm-detail, .pin-marker')) return;
      el.setPointerCapture?.(e.pointerId);
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      last = [e.clientX, e.clientY]; moved = 0;
      if (ptrs.size === 2) { const [p, q] = [...ptrs.values()]; pinch = Math.hypot(p[0] - q[0], p[1] - q[1]); }
      cancelAnimationFrame(tweenRef.current);
    };
    const move = (e) => {
      if (!ptrs.has(e.pointerId)) return;
      ptrs.set(e.pointerId, [e.clientX, e.clientY]);
      const v = viewRef.current; if (!v) return;
      if (ptrs.size === 2 && pinch) {
        const [p, q] = [...ptrs.values()];
        const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
        const r = el.getBoundingClientRect();
        zoomAt(d / pinch, (p[0] + q[0]) / 2 - r.left, (p[1] + q[1]) / 2 - r.top, false);
        pinch = d; setTouched(true); moved = 99; return;
      }
      if (ptrs.size === 1 && last) {
        const dx = e.clientX - last[0], dy = e.clientY - last[1];
        moved += Math.abs(dx) + Math.abs(dy);
        if (moved > 4) { setDragging(true); setTouched(true); }
        last = [e.clientX, e.clientY];
        const s0 = v.m / base.m0, { a: aa, b: bb2 } = tiltOf(s0), A = mat(aa, bb2);
        const [du, dv] = inv(A, dx, dy);
        setView(limit({ m: v.m, cx: v.cx - du / v.m, cy: v.cy - dv / v.m }));
      }
    };
    const up = (e) => {
      ptrs.delete(e.pointerId); pinch = null;
      if (ptrs.size === 0) { last = null; setDragging(false); if (moved <= 4 && !e.target.closest('button, a, .hm-detail, .pin-marker')) { setOpenId(null); setSelected(null); } }
    };
    const dbl = (e) => { if (e.target.closest('button, a, .hm-detail, .pin-marker')) return; const [x, y] = rectXY(e); zoomAt(2.2, x, y, true); setTouched(true); };
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('dblclick', dbl);
    return () => {
      el.removeEventListener('wheel', onWheel); el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); el.removeEventListener('dblclick', dbl);
    };
  }, [zoomAt, limit, base]);

  const keys = (e) => {
    if (e.target.closest('.pin-marker')) return;
    const { W, H } = sizeRef.current || { W: 800, H: 520 };
    if (e.key === '+' || e.key === '=') { zoomAt(1.6, W / 2, H / 2, true); e.preventDefault(); }
    else if (e.key === '-') { zoomAt(1 / 1.6, W / 2, H / 2, true); e.preventDefault(); }
    else if (e.key === '0') { flyTo(base.cx, base.cy, base.m0); e.preventDefault(); }
    else if (e.key === 'Escape') { setOpenId(null); setSelected(null); }
  };

  // ───────── 계산: 핀 → 플레인 좌표 → 클러스터 ─────────
  const m = view?.m ?? base.m0, cx = view?.cx ?? base.cx, cy = view?.cy ?? base.cy;
  const clusters = useMemo(() => {
    const pts = pins.map(p => ({ p, u: (p.x - cx) * m, v: (p.y - cy) * m })).sort((q, r) => r.p.score - q.p.score);
    const R = 46, out = [], used = new Set();
    const lim = Math.max(PW, PH) * 0.6;
    for (const it of pts) {
      if (used.has(it.p.id)) continue;
      const g = [it]; used.add(it.p.id);
      for (const jt of pts) {
        if (used.has(jt.p.id)) continue;
        if (Math.hypot(jt.u - it.u, jt.v - it.v) < R) { g.push(jt); used.add(jt.p.id); }
      }
      const u = g.reduce((s0, t) => s0 + t.u, 0) / g.length, v = g.reduce((s0, t) => s0 + t.v, 0) / g.length;
      if (Math.abs(u) > lim || Math.abs(v) > lim) continue;
      out.push({ id: g.map(t => t.p.id).join('+'), pins: g.map(t => t.p), u, v });
    }
    return out;
  }, [pins, cx, cy, m, PW, PH]);

  // ───────── 라벨 ─────────
  const toUV = (x, y) => [(x - cx) * m, (y - cy) * m];
  const labelItems = useMemo(() => {
    const out = [], grid = new Set();
    const names = new Map(); // 같은 이름은 멀리 떨어져 있을 때만 다시 쓴다 (도로 하나가 여러 조각이라 이름이 겹쳐 나온다)
    const put = (kind, text, x, y, extra = {}) => {
      const [u, v] = toUV(x, y);
      if (Math.abs(u) > sz.W * 0.75 || Math.abs(v) > sz.H * 1.1) return;
      const key = Math.round(u / 74) + ',' + Math.round(v / 20);
      if (grid.has(key)) return;
      if (kind === 'road') { const q = names.get(text) || []; if (q.some(([a2, b2]) => Math.hypot(a2 - u, b2 - v) < 260)) return; q.push([u, v]); names.set(text, q); }
      grid.add(key); out.push({ kind, text, u, v, ...extra });
    };
    for (const lm of geo.landmarks || []) put('lm', lm.name, lm.x, lm.y);
    for (const d of geo.dong) put('dong', d.name, d.lp[0], d.lp[1]);
    if (s >= 2.2 && geo.roads?.named) {
      for (const n of geo.roads.named) {
        const cls = geo.roads.cls[n.c];
        if (!BIG.has(cls) && s < 4.2) continue;
        if (s < ROAD_MIN_S[cls] + 1) continue;
        const mid = n.pts[Math.floor(n.pts.length / 2)];
        put('road', n.n, mid[0], mid[1]);
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geo, cx, cy, m, PW, PH, s]);

  if (!view || !size) return <div ref={hostRef} className="hm" />;

  // SVG 뷰박스 (플레인 전체 = 지도 단위로 환산)
  const vbW = PW / m, vbH = PH / m;
  const viewBox = `${cx - vbW / 2} ${cy - vbH / 2} ${vbW} ${vbH}`;
  const px = (n) => n / m; // 화면 px → 지도 단위
  const slab = [];
  const thick = clamp(5 * (1 - smooth(2, 5, s) * 0.6), 2, 5);
  for (let i = 4; i >= 1; i--) slab.push(i);
  // 라벨·핀은 3D 판 밖의 평면 위층에 둔다: 판 위 좌표 (u,v) 를 같은 사영으로 화면에 옮긴다 (똑바로 서 있고 판에 묻히지 않는다)
  const at = (u, v) => ({ left: sz.W / 2 + M.m11 * u + M.m12 * v, top: sz.H / 2 + M.m21 * u + M.m22 * v });
  const seen = (pos) => pos.left > -90 && pos.left < sz.W + 90 && pos.top > -90 && pos.top < sz.H + 90;
  const preview = peek ?? pins.find(p => p.id === selected) ?? null;
  const flat = a < 3;

  const onSelect = (id) => {
    setSelected(id);
    const p = pins.find(q => q.id === id);
    if (p) flyTo(p.x, p.y);
  };

  return (
    <div ref={hostRef} className={`hm${dragging ? ' dragging' : ''}${flat ? ' flat' : ''}`} tabIndex={0} role="application" aria-label={labels.map || '성동구 지도'} onKeyDown={keys}>
      <div className="hm-plane" style={{ width: PW, height: PH, marginLeft: -PW / 2, marginTop: -PH / 2, transform: `rotateX(${a}deg) rotateZ(${b}deg)` }}>
        <svg className="hm-svg" viewBox={viewBox} preserveAspectRatio="none" aria-hidden="true" style={{ width: PW, height: PH }}>
          <defs>
            <clipPath id="hm-clip"><path d={geo.dong.map(d => d.d).join('')} /></clipPath>
          </defs>
          <rect x={cx - vbW / 2} y={cy - vbH / 2} width={vbW} height={vbH} fill="#e4e1db" />
          <path d={geo.osm.water} fill="#aec6f2" />
          <g>{slab.map(i => <path key={i} d={geo.dong.map(d => d.d).join('')} transform={`translate(0 ${px(i * thick * 0.55)})`} fill={i === 1 ? '#a39d93' : '#b7b2a9'} />)}</g>
          <g>{geo.dong.map((d, i) => <path key={d.code} d={d.d} fill={['#f9f7f4', '#f4f1ed', '#fbfaf8'][i % 3]} stroke="#c9c4bb" strokeWidth="1.1" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />)}</g>
          <g clipPath="url(#hm-clip)">
            <path d={geo.osm.green} fill="#dfe8d3" />
            <path d={geo.osm.water} fill="#a5bff0" stroke="#86a4e6" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            <path d={geo.osm.lines} fill="none" stroke="#8fb0ee" strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinecap="round" />
          </g>
          {geo.roads && (
            <g clipPath="url(#hm-clip)" fill="none" strokeLinecap="round" strokeLinejoin="round">
              {[...geo.roads.cls.keys()].reverse().map(c => {
                const cls = geo.roads.cls[c];
                if (s < ROAD_MIN_S[cls]) return null;
                const w = (ROAD_PX[cls] || 1) * (1 + 0.45 * Math.log2(Math.max(1, s)));
                const big = BIG.has(cls);
                return (
                  <g key={cls}>
                    {big && <path d={geo.roads.d[c]} stroke="#b9b3a9" strokeWidth={w + 1.8} vectorEffect="non-scaling-stroke" />}
                    <path d={geo.roads.d[c]} stroke={big ? '#ffffff' : '#d3cec6'} strokeWidth={w} vectorEffect="non-scaling-stroke" />
                  </g>
                );
              })}
            </g>
          )}
          <path d={geo.dong.map(d => d.d).join('')} fill="none" stroke="#ffffff" strokeWidth="2.4" vectorEffect="non-scaling-stroke" opacity=".9" />
        </svg>

      </div>

      <div className="hm-over">
        {labelItems.map((l, i) => { const pos = at(l.u, l.v); if (!seen(pos)) return null; return (
          <span key={l.kind + i + l.text} className={`hm-lbl hm-${l.kind}`} style={pos}>{l.kind === 'lm' && <i />}{l.text}</span>
        ); })}

        {clusters.map(c => {
          const pos = at(c.u, c.v); if (!seen(pos)) return null;
          const style = { ...pos, zIndex: openId === c.id ? 40 : 10 };
          if (c.pins.length === 1) {
            const p = c.pins[0];
            return (
              <div key={c.id} className="hm-pinwrap" style={style}>
                <button type="button" className={`hm-pin${selected === p.id ? ' on' : ''}`} style={{ background: p.color }} aria-label={p.title} aria-pressed={selected === p.id}
                  onPointerEnter={e => { if (e.pointerType !== 'touch') setPeek(p); }} onPointerLeave={() => setPeek(null)} onFocus={() => setPeek(p)} onBlur={() => setPeek(null)}
                  onClick={e => { e.stopPropagation(); setOpenId(null); onSelect(p.id); }}>
                  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11A6.5 6.5 0 0 1 12 3.5 6.5 6.5 0 0 1 18.5 10C18.5 15.4 12 21 12 21z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" /><circle cx="12" cy="10" r="2.2" fill="currentColor" /></svg>
                </button>
              </div>
            );
          }
          return (
            <div key={c.id} className="hm-pinwrap" style={style}>
              <PinCluster pins={c.pins} value={selected} open={openId === c.id}
                onOpenChange={o => setOpenId(o ? c.id : null)} onChange={onSelect} onPeek={p => setPeek(p)} radius={c.pins.length > 4 ? 78 : 66} />
            </div>
          );
        })}
      </div>

      <div className="hm-ctl" role="group" aria-label="지도 조작">
        <button type="button" aria-label="확대" onClick={() => zoomAt(1.7, sz.W / 2, sz.H / 2, true)}><HugeiconsIcon icon={Add01Icon} size={18} /></button>
        <button type="button" aria-label="축소" onClick={() => zoomAt(1 / 1.7, sz.W / 2, sz.H / 2, true)}><HugeiconsIcon icon={MinusSignIcon} size={18} /></button>
        <button type="button" aria-label="처음 위치로" onClick={() => flyTo(base.cx, base.cy, base.m0)}><HugeiconsIcon icon={Target02Icon} size={18} /></button>
      </div>
      {!touched && <p className="hm-hint">휠·두 손가락으로 확대 · 끌어서 이동</p>}

      {preview && (
        <div className="hm-detail" role="status" aria-live="polite">
          <div className="hm-d-head">
            <b>{preview.title}</b>
            <span>{[preview.dong, preview.reports ? `신고 ${preview.reports}건` : '', preview.last].filter(Boolean).join(' · ')}</span>
            {selected === preview.id && <button type="button" className="hm-d-x" aria-label="닫기" onClick={() => { setSelected(null); setPeek(null); }}><HugeiconsIcon icon={Cancel01Icon} size={14} /></button>}
          </div>
          <div className="hm-d-row">
            <span className="hm-d-ic" style={{ background: preview.color }}><HugeiconsIcon icon={AiBrain01Icon} size={16} /></span>
            <span className="hm-d-k">AI 판정</span>
            <span className="hm-d-v"><b style={{ color: preview.colorInk }}>{preview.gradeName}</b> {preview.plain}{preview.conf != null && <small> · 확신 {Math.round(preview.conf * 100)}%</small>}</span>
          </div>
          <div className="hm-d-row">
            <span className="hm-d-ic hm-d-risk"><HugeiconsIcon icon={Alert02Icon} size={16} /></span>
            <span className="hm-d-k">위험 판정도</span>
            <span className="hm-d-v">
              <span className="hm-meter" aria-hidden="true"><i style={{ width: `${clamp(preview.score, 0, 100)}%`, background: preview.color }} /></span>
              <b>{preview.score}</b><small>/100{preview.risk ? ` · ${preview.risk}` : ''}</small>
            </span>
          </div>
          {preview.hasPhoto && (
            <button type="button" className="hm-d-photo" onClick={(e) => onPhoto?.(preview.id, e.currentTarget)}>
              <span className="hm-d-ic"><HugeiconsIcon icon={Image01Icon} size={16} /></span>
              <span>실제 사진 보기</span>
              {preview.thumb && <img src={preview.thumb} alt="" width="44" height="33" loading="lazy" />}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
