// 사진 디코드 도우미 (메인 스레드와 워커 공용). EXIF 회전을 적용한다.
export async function decodeBlob(blob) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); } catch { /* 다음 방법 */ }
    try { return await createImageBitmap(blob); } catch { /* 다음 방법 */ }
  }
  if (typeof Image === 'undefined') throw new Error('사진을 열 수 없습니다');
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise((res, rej) => {
      img.onload = res;
      img.onerror = () => rej(new Error('사진을 열 수 없습니다'));
      img.src = url;
    });
    return img; // 요즘 브라우저는 <img> 에도 EXIF 회전을 적용한다
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

export function sourceSize(src) {
  return [src.naturalWidth || src.width, src.naturalHeight || src.height];
}

/** 긴 변이 maxLong 을 넘지 않게 맞춘 크기 */
export function fitSize(w, h, maxLong) {
  const k = Math.min(1, maxLong / Math.max(w, h));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

function shrinkOnCanvas(src, w, h) {
  const off = typeof OffscreenCanvas !== 'undefined';
  let c;
  if (off) c = new OffscreenCanvas(w, h);
  else { c = document.createElement('canvas'); c.width = w; c.height = h; }
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, h);
  return (off && c.transferToImageBitmap) ? c.transferToImageBitmap() : c;
}

/**
 * 판정에 넘길 사진을 연다. 긴 변이 maxLong(기본 2048)보다 큰 사진은 디코드하면서 바로 줄인다.
 *   hint: 이미 알고 있는 사진 크기 {w, h} (회전 적용 후). 있으면 createImageBitmap 의 크기 조절 옵션으로 한 번에 줄인다.
 *   반환: { src(ImageBitmap | canvas | img), width, height, srcWidth, srcHeight, how }
 * 큰 사진 전체를 getImageData 로 읽는 일은 없다.
 */
export async function decodeForJudge(blob, maxLong = 2048, hint = null) {
  if (hint && hint.w && hint.h && Math.max(hint.w, hint.h) > maxLong && typeof createImageBitmap === 'function') {
    const [rw, rh] = fitSize(hint.w, hint.h, maxLong);
    try {
      const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image', resizeWidth: rw, resizeHeight: rh, resizeQuality: 'high' });
      if (bmp.width === rw && bmp.height === rh) return { src: bmp, width: rw, height: rh, srcWidth: hint.w, srcHeight: hint.h, how: 'decode-resize' };
      if (bmp.close) bmp.close(); // 옵션을 무시하는 브라우저: 아래 방법으로
    } catch { /* 옵션을 모르는 브라우저: 아래 방법으로 */ }
  }
  const full = await decodeBlob(blob);
  const [w, h] = sourceSize(full);
  if (!w || !h) throw new Error('빈 사진');
  if (Math.max(w, h) <= maxLong) return { src: full, width: w, height: h, srcWidth: w, srcHeight: h, how: 'as-is' };
  const [rw, rh] = fitSize(w, h, maxLong);
  const small = shrinkOnCanvas(full, rw, rh);
  if (full.close) full.close();
  return { src: small, width: rw, height: rh, srcWidth: w, srcHeight: h, how: 'canvas' };
}
