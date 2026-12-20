// 판정 모델 파일 목록 (크기·주소·캐시 이름). engine.js 와 화면(app.js)이 같이 쓴다.
// 이 파일은 가볍다: onnxruntime 을 불러오지 않으므로 화면에서 "몇 MB 받는지", "이미 받아 두었는지"를 모델을 받지 않고 알 수 있다.
export const ASSET_CACHE = 'dalbit-assets-v1';
export const ASSETS = [
  { key: 'runtime', url: new URL('./vendor/ort-wasm-simd-threaded.wasm', import.meta.url).href, size: 11210254 },
  { key: 'det', url: new URL('./models/det_dyn.b64.txt', import.meta.url).href, size: 14298584, b64: true },
  { key: 'cls', url: new URL('./models/cls.b64.txt', import.meta.url).href, size: 29078204, b64: true },
];
export const TOTAL_BYTES = ASSETS.reduce((s, a) => s + a.size, 0);

/** 모델 파일이 이 기기 캐시에 모두 있는지 (있으면 판정 화면을 열 때 바로 준비해도 내려받기가 없다) */
export async function assetsCachedLight() {
  try {
    if (typeof caches === 'undefined' || !(await caches.has(ASSET_CACHE))) return false;
    const cache = await caches.open(ASSET_CACHE);
    for (const a of ASSETS) { if (!(await cache.match(a.url))) return false; }
    return true;
  } catch { return false; }
}
