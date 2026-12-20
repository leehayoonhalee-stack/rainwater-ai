// 빗물받이 5등급 판정 파이프라인 (브라우저용, typed array 만 사용)
// 명세: _ref/PIPELINE.md, 참조 구현: _ref/ref_pipeline.py 와 단계가 1:1 로 대응한다.
// 이 모듈은 DOM, canvas, onnxruntime 을 직접 쓰지 않는다. 모델 실행과 JPEG 재저장은 env 로 주입받는다.

export const PREP_MAX = 1024;
export const DET_SIZE = 640;
export const DET_STRIDE = 32;
export const DET_PAD = 114;
export const DET_NMS_CONF = 0.01;
export const CLS_SIZE = 384;
export const QUALITY_LONG = 720;
export const GATE = { det_conf: 0.42, sharp_min: 150, bright_min: 50, bright_max: 230, box_px720_min: 48 };
export const CLS_NAMES = ['capped', 'high', 'low', 'mid', 'unknown']; // 분류 모델 출력 순서
export const EN2KO = { high: '상', mid: '중', low: '하', capped: '마개', unknown: '판단불가' };
export const SHOW = { '마개': '덮개' };
const KO2EN = { '상': 'high', '중': 'mid', '하': 'low', '마개': 'capped', '판단불가': 'unknown' };
const RISK_BASE = { '상': 80, '마개': 70, '중': 50, '하': 15, '판단불가': null };
const RISK_ADJ = { high: 10, mid: 0, low: -10 };

// 파이썬 round(): 정확히 .5 면 짝수 쪽
export const pyRound = (x) => {
  const r = Math.round(x);
  return (Math.abs(x % 1) === 0.5 && r % 2 !== 0) ? r - 1 : r;
};
const pct = (x) => `${pyRound(x * 100)}%`; // f"{x:.0%}"

// ---------------------------------------------------------------- 화소 형식
export function rgbaToRgb(rgba, w, h) {
  const n = w * h, out = new Uint8Array(n * 3);
  for (let i = 0, j = 0, k = 0; i < n; i++, j += 4, k += 3) {
    out[k] = rgba[j]; out[k + 1] = rgba[j + 1]; out[k + 2] = rgba[j + 2];
  }
  return out;
}

export function rgbToRgba(rgb, w, h) {
  const n = w * h, out = new Uint8ClampedArray(n * 4);
  for (let i = 0, j = 0, k = 0; i < n; i++, j += 4, k += 3) {
    out[j] = rgb[k]; out[j + 1] = rgb[k + 1]; out[j + 2] = rgb[k + 2]; out[j + 3] = 255;
  }
  return out;
}

// ---------------------------------------------------------------- A. resizeAA (PIL 방식)
function aaCoeffs(inN, outN, kernel) {
  const sup0 = kernel === 'bilinear' ? 1.0 : 2.0;
  const scale = inN / outN;
  const fs = Math.max(scale, 1.0);
  const support = sup0 * fs;
  const kmax = Math.ceil(support) * 2 + 1;
  const start = new Int32Array(outN), len = new Int32Array(outN);
  const wts = new Float64Array(outN * kmax);
  const a = -0.5;
  for (let xx = 0; xx < outN; xx++) {
    const center = (xx + 0.5) * scale;
    const xmin = Math.max(Math.trunc(center - support + 0.5), 0);
    const xmax = Math.min(Math.trunc(center + support + 0.5), inN);
    const n = xmax - xmin, base = xx * kmax;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const t = Math.abs((xmin + i - center + 0.5) / fs);
      let wv;
      if (kernel === 'bilinear') wv = t < 1 ? 1 - t : 0;
      else wv = t < 1 ? ((a + 2) * t - (a + 3)) * t * t + 1 : (t < 2 ? (((t - 5) * t + 8) * t - 4) * a : 0);
      wts[base + i] = wv; sum += wv;
    }
    for (let i = 0; i < n; i++) wts[base + i] /= sum;
    start[xx] = xmin; len[xx] = n;
  }
  return { start, len, wts, kmax };
}

const clampU8 = (v) => { const r = Math.floor(v + 0.5); return r < 0 ? 0 : (r > 255 ? 255 : r); };

/** RGB(3채널, interleaved) 를 PIL 과 같은 방식으로 리사이즈. 가로 먼저, 각 단계 뒤 uint8 반올림. */
export function resizeAA(src, w, h, ow, oh, kernel = 'bilinear') {
  let cur = src, cw = w;
  if (ow !== w) {
    const { start, len, wts, kmax } = aaCoeffs(w, ow, kernel);
    const out = new Uint8Array(h * ow * 3);
    for (let y = 0; y < h; y++) {
      const rowIn = y * w * 3;
      let o = y * ow * 3;
      for (let xx = 0; xx < ow; xx++) {
        const n = len[xx], wb = xx * kmax;
        let p = rowIn + start[xx] * 3, r = 0, g = 0, b = 0;
        for (let i = 0; i < n; i++, p += 3) {
          const wv = wts[wb + i];
          r += cur[p] * wv; g += cur[p + 1] * wv; b += cur[p + 2] * wv;
        }
        out[o++] = clampU8(r); out[o++] = clampU8(g); out[o++] = clampU8(b);
      }
    }
    cur = out; cw = ow;
  }
  if (oh !== h) {
    const { start, len, wts, kmax } = aaCoeffs(h, oh, kernel);
    const out = new Uint8Array(oh * cw * 3);
    const rowLen = cw * 3;
    const acc = new Float64Array(rowLen);
    for (let yy = 0; yy < oh; yy++) {
      acc.fill(0);
      const n = len[yy], wb = yy * kmax;
      for (let i = 0; i < n; i++) {
        const wv = wts[wb + i];
        let p = (start[yy] + i) * rowLen;
        for (let x = 0; x < rowLen; x++, p++) acc[x] += cur[p] * wv;
      }
      const o = yy * rowLen;
      for (let x = 0; x < rowLen; x++) out[o + x] = clampU8(acc[x]);
    }
    cur = out;
  }
  return cur === src ? src.slice() : cur;
}

// ---------------------------------------------------------------- B. resizeBilinear (OpenCV INTER_LINEAR 방식)
function linAxis(inN, outN) {
  const i0 = new Int32Array(outN), i1 = new Int32Array(outN), t = new Float64Array(outN);
  const s = inN / outN;
  for (let d = 0; d < outN; d++) {
    let f = (d + 0.5) * s - 0.5;
    let i = Math.floor(f); f -= i;
    if (i < 0) { i = 0; f = 0; }
    if (i >= inN - 1) { i = inN - 1; f = 0; }
    i0[d] = i; i1[d] = Math.min(i + 1, inN - 1); t[d] = f;
  }
  return { i0, i1, t };
}

/** ch = 1(흑백) 또는 3(RGB). AA 없음, 마지막에 한 번만 반올림. */
export function resizeBilinear(src, w, h, ch, ow, oh) {
  if (ow === w && oh === h) return src.slice();
  const X = linAxis(w, ow), Y = linAxis(h, oh);
  const out = new Uint8Array(ow * oh * ch);
  const rowLen = ow * ch;
  let rowA = new Float64Array(rowLen), rowB = new Float64Array(rowLen);
  let ia = -1, ib = -1;
  const hrow = (y, dst) => {
    const base = y * w * ch;
    for (let x = 0, o = 0; x < ow; x++) {
      const p0 = base + X.i0[x] * ch, p1 = base + X.i1[x] * ch, f = X.t[x], g = 1 - f;
      for (let c = 0; c < ch; c++) dst[o++] = src[p0 + c] * g + src[p1 + c] * f;
    }
  };
  for (let y = 0; y < oh; y++) {
    const y0 = Y.i0[y], y1 = Y.i1[y], f = Y.t[y], g = 1 - f;
    if (ia !== y0) {
      if (ib === y0) { const tmp = rowA; rowA = rowB; rowB = tmp; ia = ib; ib = -1; }
      else { hrow(y0, rowA); ia = y0; }
    }
    if (ib !== y1) {
      if (y1 === y0) { rowB.set(rowA); } else hrow(y1, rowB);
      ib = y1;
    }
    const o = y * rowLen;
    for (let x = 0; x < rowLen; x++) out[o + x] = clampU8(rowA[x] * g + rowB[x] * f);
  }
  return out;
}

// ---------------------------------------------------------------- 2. prep 크기
export function thumbnailSize(w, h, m = PREP_MAX) {
  if (m >= w && m >= h) return [w, h];
  const aspect = w / h;
  const pick = (number, key) => {
    const lo = Math.floor(number), hi = Math.ceil(number);
    return Math.max(key(lo) <= key(hi) ? lo : hi, 1);
  };
  if (aspect <= 1) return [pick(m * aspect, (n) => Math.abs(aspect - n / m)), m];
  return [m, pick(m / aspect, (n) => (n === 0 ? 0 : Math.abs(aspect - m / n)))];
}

// ---------------------------------------------------------------- 3. 화질
export function quality(rgb, w, h) {
  const n = w * h;
  const gray = new Uint8Array(n);
  for (let i = 0, k = 0; i < n; i++, k += 3) gray[i] = clampU8(0.299 * rgb[k] + 0.587 * rgb[k + 1] + 0.114 * rgb[k + 2]);
  const k = QUALITY_LONG / Math.max(h, w);
  const qw = Math.max(1, Math.trunc(w * k)), qh = Math.max(1, Math.trunc(h * k));
  const g = resizeBilinear(gray, w, h, 1, qw, qh);
  const N = qw * qh;
  let sum = 0;
  for (let i = 0; i < N; i++) sum += g[i];
  const bright = sum / N;
  // 라플라시안(테두리 BORDER_REFLECT_101) 의 모분산
  let ls = 0, ls2 = 0;
  for (let y = 0; y < qh; y++) {
    const yu = (y === 0 ? (qh > 1 ? 1 : 0) : y - 1) * qw;
    const yd = (y === qh - 1 ? (qh > 1 ? qh - 2 : 0) : y + 1) * qw;
    const yc = y * qw;
    for (let x = 0; x < qw; x++) {
      const xl = x === 0 ? (qw > 1 ? 1 : 0) : x - 1;
      const xr = x === qw - 1 ? (qw > 1 ? qw - 2 : 0) : x + 1;
      const v = g[yu + x] + g[yd + x] + g[yc + xl] + g[yc + xr] - 4 * g[yc + x];
      ls += v; ls2 += v * v;
    }
  }
  const mean = ls / N;
  const sharp = ls2 / N - mean * mean;
  return { bright, sharp };
}

// ---------------------------------------------------------------- 4. 탐지
/** rect=true: det_dyn.onnx (32의 배수까지만 채움), false: det.onnx (640x640 고정) */
export function detPreprocess(rgb, w, h, rect = true) {
  const r = Math.min(DET_SIZE / h, DET_SIZE / w);
  const nw = Math.max(pyRound(w * r), 1), nh = Math.max(pyRound(h * r), 1);
  let dw = DET_SIZE - nw, dh = DET_SIZE - nh;
  if (rect) { dw %= DET_STRIDE; dh %= DET_STRIDE; }
  const left = pyRound(dw / 2 - 0.1) + 0, right = pyRound(dw / 2 + 0.1) + 0;
  const top = pyRound(dh / 2 - 0.1) + 0, bottom = pyRound(dh / 2 + 0.1) + 0;
  const CW = left + nw + right, CH = top + nh + bottom;
  const small = resizeBilinear(rgb, w, h, 3, nw, nh);
  const plane = CW * CH;
  const data = new Float32Array(3 * plane).fill(DET_PAD / 255);
  for (let y = 0; y < nh; y++) {
    let p = y * nw * 3, o = (top + y) * CW + left;
    for (let x = 0; x < nw; x++, p += 3, o++) {
      data[o] = small[p] / 255; data[plane + o] = small[p + 1] / 255; data[2 * plane + o] = small[p + 2] / 255;
    }
  }
  return { data, dims: [1, 3, CH, CW], meta: { left, top, gx: nw / w, gy: nh / h, w, h } };
}

/** out: [1, 5, N] float32. 확신도 최대 박스 하나만 본다(NMS 불필요). */
export function detDecode(out, dims, meta) {
  const N = dims[2];
  let best = 0, conf = -Infinity;
  const c0 = 4 * N;
  for (let i = 0; i < N; i++) { const v = out[c0 + i]; if (v > conf) { conf = v; best = i; } }
  if (!(conf > DET_NMS_CONF)) return { conf, box: null };
  const cx = out[best], cy = out[N + best], bw = out[2 * N + best], bh = out[3 * N + best];
  const W = meta.w, H = meta.h;
  const clip = (v, m) => Math.min(Math.max(v, 0), m);
  const x0 = (cx - bw / 2 - meta.left) / meta.gx, x1 = (cx + bw / 2 - meta.left) / meta.gx;
  const y0 = (cy - bh / 2 - meta.top) / meta.gy, y1 = (cy + bh / 2 - meta.top) / meta.gy;
  return { conf, box: [clip(x0, W) / W, clip(y0, H) / H, clip(x1, W) / W, clip(y1, H) / H] };
}

// ---------------------------------------------------------------- 6. 분류 전처리
export function clsPreprocess(rgb, w, h) {
  let nw, nh;
  if (w <= h) { nw = CLS_SIZE; nh = Math.trunc(CLS_SIZE * h / w); }
  else { nw = Math.trunc(CLS_SIZE * w / h); nh = CLS_SIZE; }
  const r = resizeAA(rgb, w, h, nw, nh, 'bilinear');
  const top = pyRound((nh - CLS_SIZE) / 2), left = pyRound((nw - CLS_SIZE) / 2);
  const plane = CLS_SIZE * CLS_SIZE;
  const data = new Float32Array(3 * plane);
  for (let y = 0; y < CLS_SIZE; y++) {
    let p = ((top + y) * nw + left) * 3, o = y * CLS_SIZE;
    for (let x = 0; x < CLS_SIZE; x++, p += 3, o++) {
      data[o] = r[p] / 255; data[plane + o] = r[p + 1] / 255; data[2 * plane + o] = r[p + 2] / 255;
    }
  }
  return { data, dims: [1, 3, CLS_SIZE, CLS_SIZE] };
}

// ---------------------------------------------------------------- 7. 위험도
export function riskOf(gradeCode, confidence = 'mid') {
  const base = RISK_BASE[gradeCode];
  if (base === null || base === undefined) return { level: '확인필요', score: 30 };
  const score = Math.max(0, Math.min(100, base + (RISK_ADJ[confidence] ?? 0)));
  return { level: score >= 65 ? '높음' : (score >= 40 ? '중간' : '낮음'), score };
}

// ---------------------------------------------------------------- 전체
/**
 * 디코드된 RGBA 화소(EXIF 회전이 이미 적용된 것)를 받아 판정한다.
 * env.detect(Float32Array, dims)  -> Promise<{data: Float32Array, dims: number[]}>   탐지 모델 output0
 * env.classify(Float32Array, dims)-> Promise<Float32Array(5)>                        분류 모델 output0 (이미 softmax)
 * env.jpegRoundtrip(rgba, w, h)   -> Promise<Uint8ClampedArray rgba>  (없으면 재저장 생략)
 * env.rect (기본 true), env.alwaysClassify (기본 false: 판단불가면 분류를 돌리지 않음)
 */
export async function judgePixels(rgba, width, height, env) {
  const rect = env.rect !== false;
  const now = () => performance.now();
  const t = {}; let t0 = now();
  const lap = (k) => { const n = now(); t[k] = (t[k] || 0) + (n - t0); t0 = n; };
  // 2. prep
  let rgb = rgbaToRgb(rgba, width, height);
  let [W, H] = thumbnailSize(width, height);
  if (W !== width || H !== height) rgb = resizeAA(rgb, width, height, W, H, 'bicubic');
  lap('prep');
  if (env.jpegRoundtrip) {
    const back = await env.jpegRoundtrip(rgbToRgba(rgb, W, H), W, H);
    rgb = rgbaToRgb(back, W, H);
  }
  lap('jpeg');
  // 3. 화질
  const { bright, sharp } = quality(rgb, W, H);
  lap('quality');
  // 4. 탐지
  const dp = detPreprocess(rgb, W, H, rect);
  lap('detPre');
  const dout = await env.detect(dp.data, dp.dims);
  lap('det');
  const { conf: detConf, box } = detDecode(dout.data, dout.dims, dp.meta);
  // 5. 게이트
  const reasons = [];
  let bboxInt = null, boxPx = null;
  if (box) {
    boxPx = (box[2] - box[0]) * W * 720 / Math.max(W, H);
    if (detConf >= GATE.det_conf) bboxInt = box.map((v) => Math.trunc(v * 1000));
    else reasons.push(`빗물받이를 확실히 찾지 못함(확신 ${pct(detConf)})`);
    if (bboxInt && boxPx < GATE.box_px720_min) reasons.push(`빗물받이가 너무 작음(가로 ${pyRound(boxPx)}px)`);
  } else reasons.push('빗물받이를 찾지 못함');
  if (bright < GATE.bright_min) reasons.push('너무 어두움');
  if (bright > GATE.bright_max) reasons.push('너무 밝음');
  if (sharp < GATE.sharp_min) reasons.push('흔들리거나 흐림');
  // 6. 분류
  let probs = null, probArr = null;
  if (env.alwaysClassify || reasons.length === 0) {
    t0 = now();
    const cp = clsPreprocess(rgb, W, H);
    lap('clsPre');
    probArr = Array.from(await env.classify(cp.data, cp.dims));
    lap('cls');
    probs = {};
    CLS_NAMES.forEach((n, i) => { probs[n] = probArr[i]; });
  }
  let gradeCode, confidence, reason, present, prob = null;
  const gated = reasons.length > 0;
  if (gated) {
    gradeCode = '판단불가'; confidence = 'low'; reason = '판단불가: ' + reasons.join(', '); present = bboxInt !== null;
  } else {
    let bi = 0;
    for (let i = 1; i < probArr.length; i++) if (probArr[i] > probArr[bi]) bi = i;
    gradeCode = EN2KO[CLS_NAMES[bi]]; prob = probArr[bi];
    confidence = prob >= 0.7 ? 'high' : (prob >= 0.45 ? 'mid' : 'low');
    reason = `내 학습 모델 판정(등급 확률 ${pct(prob)}, 위치 확신 ${pct(detConf)})`;
    present = true;
  }
  return {
    present,
    bbox: bboxInt ? bboxInt.map((v) => v / 1000) : null,
    detConf,
    sharp,
    bright,
    grade: SHOW[gradeCode] ?? gradeCode,   // 화면 표시 이름: 상 / 중 / 하 / 덮개 / 판단불가
    probs,                                  // {capped, high, low, mid, unknown} 또는 null(분류를 돌리지 않음)
    confidence,
    reasons,
    risk: riskOf(gradeCode, confidence),
    // 부가 정보
    gradeCode, gradeKey: KO2EN[gradeCode], prob, gated, capped: gradeCode === '마개', reason,
    detBox: box, boxPx, size: [W, H], srcSize: [width, height],
    t, // 단계별 걸린 시간(ms): prep, jpeg, quality, detPre, det, clsPre, cls
  };
}
