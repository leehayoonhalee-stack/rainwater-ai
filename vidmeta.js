// 영상 파일(MP4·MOV)에 담긴 촬영 위치만 읽는다. 다른 정보는 읽지 않는다. 파일은 이 기기 안에서만 읽는다.
//  - 안드로이드·일반 MP4/MOV: moov › udta › ©xyz  ("+37.5634+127.0369/")
//  - 아이폰 MOV, ffmpeg use_metadata_tags: moov › meta › keys(…location…) + ilst
// 위치가 없거나 읽지 못하면 null.
const MOOV_MAX = 64 * 1048576; // moov 가 이보다 크면 읽지 않는다

const fourcc = (v, o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

/** ISO 6709 글자 → { lat, lng } */
export function parseIso6709(s) {
  const m = /([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/.exec(String(s || ''));
  if (!m) return null;
  const lat = parseFloat(m[1]), lng = parseFloat(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  return { lat, lng };
}

/** 상자 목록 [{ type, at(상자 머리 시작), start(본문 시작), end }] */
function boxes(v, start, end) {
  const out = [];
  let o = start;
  while (o + 8 <= end) {
    let len = v.getUint32(o), hl = 8;
    const type = fourcc(v, o + 4);
    if (len === 1) { if (o + 16 > end) break; len = Number(v.getBigUint64(o + 8)); hl = 16; } else if (len === 0) len = end - o;
    if (len < hl || o + len > end) break;
    out.push({ type, at: o, start: o + hl, end: o + len });
    o += len;
  }
  return out;
}
const text = (v, a, b) => new TextDecoder('utf-8').decode(new Uint8Array(v.buffer, v.byteOffset + a, Math.max(0, b - a))).replace(/\0+$/, '');

function fromUdta(v, b) {
  for (const c of boxes(v, b.start, b.end)) {
    if (c.type === '©xyz' && c.end - c.start > 4) {
      const n = v.getUint16(c.start);
      const r = parseIso6709(text(v, c.start + 4, Math.min(c.end, c.start + 4 + n)));
      if (r) return r;
    }
    if (c.type === 'meta') { const r = fromMeta(v, c); if (r) return r; }
  }
  return null;
}
function fromMeta(v, b) {
  let s = b.start;
  if (s + 4 <= b.end && v.getUint32(s) === 0) s += 4; // ISO 방식(버전·플래그 4바이트)
  const kids = boxes(v, s, b.end);
  const keys = kids.find((k) => k.type === 'keys'), ilst = kids.find((k) => k.type === 'ilst');
  if (!keys || !ilst || keys.end - keys.start < 8) return null;
  const n = v.getUint32(keys.start + 4), names = [];
  let o = keys.start + 8;
  for (let i = 0; i < n && o + 8 <= keys.end; i++) {
    const len = v.getUint32(o); if (len < 8 || o + len > keys.end) break;
    names.push(text(v, o + 8, o + len)); o += len;
  }
  const want = names.findIndex((k) => /location/i.test(k)) + 1; // 1부터 센다
  if (!want) return null;
  for (const it of boxes(v, ilst.start, ilst.end)) {
    if (v.getUint32(it.at + 4) !== want) continue; // 상자 이름 자리에 열쇠 번호가 들어 있다
    for (const d of boxes(v, it.start, it.end)) if (d.type === 'data' && d.end - d.start > 8) { const r = parseIso6709(text(v, d.start + 8, d.end)); if (r) return r; }
  }
  return null;
}
function fromMoov(v, start, end) {
  try {
    for (const b of boxes(v, start, end)) {
      if (b.type === 'udta') { const r = fromUdta(v, b); if (r) return r; }
      if (b.type === 'meta') { const r = fromMeta(v, b); if (r) return r; }
    }
  } catch { /* 깨진 상자: 아래 글자 찾기로 넘어간다 */ }
  // 구조를 못 따라간 파일: ©xyz 글자를 직접 찾는다
  const u8 = new Uint8Array(v.buffer, v.byteOffset + start, end - start);
  for (let i = 4; i + 8 < u8.length; i++) {
    if (u8[i] === 0xA9 && u8[i + 1] === 0x78 && u8[i + 2] === 0x79 && u8[i + 3] === 0x7A) {
      const r = parseIso6709(text(v, start + i + 8, Math.min(end, start + i + 48)));
      if (r) return r;
    }
  }
  return null;
}

/** File → { lat, lng } | null */
export async function readVideoLocation(file) {
  try {
    if (!file || !file.slice) return null;
    const size = file.size;
    let off = 0;
    for (let guard = 0; off + 8 <= size && guard < 64; guard++) {
      const h = new DataView(await file.slice(off, off + 16).arrayBuffer());
      let len = h.getUint32(0), hl = 8;
      const type = fourcc(h, 4);
      if (len === 1 && h.byteLength >= 16) { len = Number(h.getBigUint64(8)); hl = 16; } else if (len === 0) len = size - off;
      if (len < hl) return null;
      if (type === 'moov') {
        if (len > MOOV_MAX) return null;
        const v = new DataView(await file.slice(off, off + len).arrayBuffer());
        return fromMoov(v, hl, v.byteLength);
      }
      off += len;
    }
  } catch { /* 읽지 못하면 위치 없음 */ }
  return null;
}
