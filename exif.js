// JPEG 사진의 EXIF 에서 촬영 위치(GPS 위도·경도)만 읽는다. 다른 정보는 읽지 않는다.
// JPEG 가 아니거나(PNG·HEIC 등) 위치가 없으면 null. 파일은 앞부분(최대 256KB)만 이 기기 안에서 읽는다.
export async function readGps(file) {
  try {
    if (!file || !file.slice) return null;
    const buf = await file.slice(0, 262144).arrayBuffer();
    return parseJpegGps(new DataView(buf));
  } catch { return null; }
}

export function parseJpegGps(v) {
  if (v.byteLength < 4 || v.getUint16(0) !== 0xFFD8) return null; // JPEG 시작 표시가 아니면 끝
  let o = 2;
  while (o + 4 <= v.byteLength) {
    if (v.getUint8(o) !== 0xFF) return null;
    const marker = v.getUint8(o + 1);
    if (marker === 0xD9 || marker === 0xDA) return null; // 사진 자료가 시작되면 더 볼 것이 없다
    const len = v.getUint16(o + 2);
    if (marker === 0xE1 && o + 10 <= v.byteLength && v.getUint32(o + 4) === 0x45786966 && v.getUint16(o + 8) === 0) { // "Exif\0\0"
      return readTiffGps(v, o + 10, Math.min(v.byteLength, o + 2 + len));
    }
    o += 2 + len;
  }
  return null;
}

function readTiffGps(v, t, end) {
  if (t + 8 > end) return null;
  const bo = v.getUint16(t);
  if (bo !== 0x4949 && bo !== 0x4D4D) return null;
  const le = bo === 0x4949;
  const u16 = (p) => v.getUint16(p, le), u32 = (p) => v.getUint32(p, le);
  if (u16(t + 2) !== 42) return null;
  const ifd = (off) => {
    const p = t + off; if (off < 8 || p + 2 > end) return null;
    const n = u16(p), tags = new Map();
    for (let i = 0; i < n; i++) {
      const e = p + 2 + i * 12; if (e + 12 > end) break;
      tags.set(u16(e), { type: u16(e + 2), count: u32(e + 4), at: e + 8 });
    }
    return tags;
  };
  const ifd0 = ifd(u32(t + 4)); if (!ifd0) return null;
  const gp = ifd0.get(0x8825); if (!gp) return null; // GPS 정보 묶음 위치
  const gps = ifd(u32(gp.at)); if (!gps) return null;
  const ascii = (tag) => { const e = gps.get(tag); return e && e.type === 2 ? String.fromCharCode(v.getUint8(e.at)) : ''; };
  const dms = (tag) => {
    const e = gps.get(tag); if (!e || e.type !== 5 || e.count < 3) return null; // 유리수 3개: 도, 분, 초
    const p = t + u32(e.at); if (p + 24 > end) return null;
    const r = (i) => { const d = u32(p + i * 8 + 4); return d ? u32(p + i * 8) / d : 0; };
    return r(0) + r(1) / 60 + r(2) / 3600;
  };
  let lat = dms(2), lng = dms(4);
  if (lat == null || lng == null) return null;
  if (ascii(1).toUpperCase() === 'S') lat = -lat;
  if (ascii(3).toUpperCase() === 'W') lng = -lng;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  return { lat, lng };
}
