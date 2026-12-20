// 판정 엔진: 모델 내려받기(진행률 + 캐시), onnxruntime-web 세션, 사진 → RGBA → pipeline.js
// 워커(worker.js)와 메인 스레드(워커를 못 쓰는 브라우저, selftest) 양쪽에서 같은 코드를 쓴다.
import * as ort from './vendor/ort.wasm.min.mjs';
import { judgePixels } from './pipeline.js';
import { decodeBlob } from './imgutil.js';

import { ASSET_CACHE, ASSETS, TOTAL_BYTES } from './assets.js'; // 파일 목록은 가벼운 assets.js 에 둔다 (화면이 모델 없이 크기를 알도록)
export { ASSET_CACHE, ASSETS, TOTAL_BYTES };
const PRESHRINK_LONG = 2048; // 긴 변이 이보다 큰 사진은 canvas(GPU)로 먼저 줄인다. 그다음 1024 단계는 pipeline.js 가 정확한 방식으로 한다.
const now = () => performance.now();

async function openCache() {
  try { return (typeof caches !== 'undefined') ? await caches.open(ASSET_CACHE) : null; } catch { return null; }
}

/** 캐시에 모두 들어 있는지(내려받기 없이 바로 쓸 수 있는지) */
export async function assetsCached() {
  const cache = await openCache();
  if (!cache) return false;
  for (const a of ASSETS) { if (!(await cache.match(a.url))) return false; }
  return true;
}

async function fetchAsset(asset, cache, onBytes) {
  if (cache) {
    try {
      const hit = await cache.match(asset.url);
      if (hit) {
        const buf = await hit.arrayBuffer();
        if (buf.byteLength === asset.size) { onBytes(asset.size, true); return buf; }
        await cache.delete(asset.url); // 잘린 파일
      }
    } catch { /* 캐시를 못 읽으면 네트워크로 */ }
  }
  let res;
  try { res = await fetch(asset.url, { cache: 'no-cache' }); } catch { throw new Error('내려받기 실패 (인터넷 연결 끊김)'); }
  // 404: 사이트에 모델 파일이 없다 (화면은 ‘모델 파일 없음’으로 구분한다)
  if (!res.ok) throw new Error(res.status === 404 ? 'AI 판정 파일 없음 (404)' : `내려받기 실패 (${res.status})`);
  let buf;
  if (res.body && res.body.getReader) {
    const reader = res.body.getReader();
    const out = new Uint8Array(asset.size);
    let got = 0, extra = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (got + value.length <= out.length) out.set(value, got);
      else extra = true;
      got += value.length;
      onBytes(value.length, false);
    }
    if (extra || got !== asset.size) throw new Error('내려받은 파일 크기가 맞지 않습니다');
    buf = out.buffer;
  } else {
    buf = await res.arrayBuffer();
    if (buf.byteLength !== asset.size) throw new Error('내려받은 파일 크기가 맞지 않습니다');
    onBytes(buf.byteLength, false);
  }
  if (cache) {
    try {
      await cache.put(asset.url, new Response(buf.slice(0), {
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(asset.size) },
      }));
    } catch { /* 저장 공간 부족 등: 캐시 없이 계속 */ }
  }
  return buf;
}

// ---------------------------------------------------------------- canvas 도우미 (워커/메인 공용)
function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}
function canvasToJpeg(canvas, q) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type: 'image/jpeg', quality: q });
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('JPEG 변환 실패'))), 'image/jpeg', q));
}
/**
 * ImageBitmap / HTMLImageElement / canvas → RGBA.
 * 긴 변이 maxLong(기본 2048)보다 크면 canvas 로 먼저 줄여서, 큰 사진 전체를 getImageData 로 읽지 않는다.
 * 1024px 이하 사진(자체 시험 사진 포함)은 손대지 않고 그대로 읽는다.
 */
export function sourceToRGBA(src, maxLong = PRESHRINK_LONG) {
  const sw = src.naturalWidth || src.width, sh = src.naturalHeight || src.height;
  if (!sw || !sh) throw new Error('사진 크기를 알 수 없습니다');
  let w = sw, h = sh, preShrunk = false;
  if (maxLong > 0 && Math.max(sw, sh) > maxLong) {
    const k = maxLong / Math.max(sw, sh);
    w = Math.max(1, Math.round(sw * k)); h = Math.max(1, Math.round(sh * k)); preShrunk = true;
  }
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); // 투명 배경은 흰색으로
  ctx.drawImage(src, 0, 0, w, h);
  const id = ctx.getImageData(0, 0, w, h);
  c.width = c.height = 1;
  return { data: id.data, width: w, height: h, preShrunk };
}

async function jpegRoundtrip(rgba, w, h) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.putImageData(new ImageData(rgba, w, h), 0, 0);
  const blob = await canvasToJpeg(c, 0.88);
  const bmp = await decodeBlob(blob);
  ctx.drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  return ctx.getImageData(0, 0, w, h).data;
}

// ---------------------------------------------------------------- 엔진
/**
 * createEngine({onProgress}) → { judgeSource(src, opts), judgeRGBA(rgba, w, h, opts), info }
 * onProgress({loaded, total, fromCache, phase}) phase: 'download' | 'init'
 */
export async function createEngine({ onProgress = () => {} } = {}) {
  const cache = await openCache();
  let loaded = 0, allCached = true;
  const bufs = {};
  const tStart = now();
  // 세 파일을 한꺼번에 받는다 (하나씩 받을 때보다 첫 방문이 빨라진다)
  await Promise.all(ASSETS.map(async (a) => {
    bufs[a.key] = await fetchAsset(a, cache, (n, fromCache) => {
      loaded += n; if (!fromCache) allCached = false;
      onProgress({ loaded: Math.min(loaded, TOTAL_BYTES), total: TOTAL_BYTES, fromCache: allCached, phase: 'download' });
    });
  }));
  const tLoaded = now();
  onProgress({ loaded: TOTAL_BYTES, total: TOTAL_BYTES, fromCache: allCached, phase: 'init' });
  for (const a of ASSETS) if (a.b64) bufs[a.key] = b64ToBuf(bufs[a.key]);

  ort.env.wasm.numThreads = 1;      // GitHub Pages 는 교차 출처 격리가 없어 스레드를 쓸 수 없다
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = new URL('./vendor/', import.meta.url).href;
  ort.env.wasm.wasmBinary = bufs.runtime; // 직접 넘겨서 MIME(application/wasm) 에 기대지 않는다
  ort.env.logLevel = 'error';
  const so = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
  let det, cls;
  try {
    det = await ort.InferenceSession.create(new Uint8Array(bufs.det), so);
    cls = await ort.InferenceSession.create(new Uint8Array(bufs.cls), so);
  } catch (e) { throw new Error(`초기화 실패 (${String((e && e.message) || e).slice(0, 80)})`); }
  bufs.det = bufs.cls = null;
  const detIn = det.inputNames[0], detOut = det.outputNames[0];
  const clsIn = cls.inputNames[0], clsOut = cls.outputNames[0];
  const tReady = now();

  const baseEnv = {
    rect: true,
    detect: async (data, dims) => {
      const out = (await det.run({ [detIn]: new ort.Tensor('float32', data, dims) }))[detOut];
      return { data: out.data, dims: out.dims };
    },
    classify: async (data, dims) => (await cls.run({ [clsIn]: new ort.Tensor('float32', data, dims) }))[clsOut].data,
    jpegRoundtrip,
  };

  async function judgeRGBA(rgba, w, h, opts = {}) {
    const t0 = now();
    const env = { ...baseEnv, alwaysClassify: !!opts.alwaysClassify };
    if (opts.jpeg === false) env.jpegRoundtrip = null;
    const r = await judgePixels(rgba, w, h, env);
    r.ms = now() - t0;
    return r;
  }
  /** opts.maxLong: 미리 줄이는 긴 변(기본 2048, 0 이면 줄이지 않음 — 속도 비교용) */
  async function judgeSource(src, opts = {}) {
    const t0 = now();
    const px = sourceToRGBA(src, opts.maxLong === undefined ? PRESHRINK_LONG : opts.maxLong);
    if (src.close) src.close();
    const tRgba = now() - t0;
    const r = await judgeRGBA(px.data, px.width, px.height, opts);
    r.preShrunk = px.preShrunk;
    r.ms = now() - t0;
    r.t = { rgba: tRgba, ...(r.t || {}), total: r.ms }; // 단계별 걸린 시간(ms)
    return r;
  }
  return {
    judgeRGBA, judgeSource,
    info: { fromCache: allCached, detInput: 'dynamic', loadMs: Math.round(tLoaded - tStart), initMs: Math.round(tReady - tLoaded) },
  };
}

export { decodeBlob };

// 미리보기 전용: 모델을 base64 글자 파일로 받아 원래 바이트로 되돌린다
function b64ToBuf(buf) {
  const src = new Uint8Array(buf), n = src.length;
  const pad = (src[n - 1] === 61 ? 1 : 0) + (src[n - 2] === 61 ? 1 : 0);
  const out = new Uint8Array(n / 4 * 3 - pad);
  const dec = new TextDecoder('latin1'); const STEP = 4 * 65536; let o = 0;
  for (let i = 0; i < n; i += STEP) {
    const bin = atob(dec.decode(src.subarray(i, Math.min(n, i + STEP))));
    for (let j = 0; j < bin.length; j++) out[o++] = bin.charCodeAt(j);
  }
  return out.buffer;
}
