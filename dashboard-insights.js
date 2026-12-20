// 순수 집계: 지도·재생·내 사진의 기준을 한곳에서 유지한다.
export function gradeCounts(records) {
  const counts = { high: 0, mid: 0, low: 0, capped: 0, unknown: 0 };
  for (const r of records) counts[r.key] = (counts[r.key] || 0) + 1;
  return counts;
}

export function unknownReasons(records) {
  const counts = new Map();
  for (const r of records) {
    if (r.key !== 'unknown') continue;
    const raw = r.whys?.length ? r.whys : r.why ? [r.why] : r.item?.reasons?.length ? r.item.reasons : ['모델이 등급을 정하지 못함'];
    for (const reason of new Set(raw.map((w) => String(w).replace(/\s*\(.*?\)\s*/g, '').trim()).filter(Boolean))) counts.set(reason, (counts.get(reason) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko')).slice(0, 3);
}

/** data.js pairsOf와 동일: 같은 신고번호, 신고 당시·처리 결과 각각 정확히 한 장.
 * 덮개·판단 불가는 직접 막힘 비교에서 제외한다(sd.s.pairs.direct 기준).
 * 본 재생은 신고 당시만 지도에 쌓고, 같은 신고의 저장된 처리 결과를 함께 읽어 비교한다. */
export function replayPairs(records, judged) {
  const by = new Map();
  for (const r of records) {
    if (r.mine || !r.rn || !['신고당시', '처리결과'].includes(r.k)) continue;
    if (!by.has(r.rn)) by.set(r.rn, { at: [], after: [] });
    by.get(r.rn)[r.k === '신고당시' ? 'at' : 'after'].push(r);
  }
  const level = { high: 3, mid: 2, low: 1 };
  const out = { better: 0, same: 0, worse: 0, other: 0, pairs: [], latest: null, n: 0 };
  const seen = new Set();
  for (const r of judged) {
    if (r.mine || r.k !== '신고당시' || !r.rn || seen.has(r.rn)) continue;
    seen.add(r.rn);
    const pair = by.get(r.rn);
    if (!pair || pair.at.length !== 1 || pair.after.length !== 1) continue;
    const at = pair.at[0], after = pair.after[0];
    const a = level[at.key], b = level[after.key];
    const result = a == null || b == null ? 'other' : b < a ? 'better' : b > a ? 'worse' : 'same';
    out[result]++; out.n++; out.latest = { at, after, result };
    out.pairs.push(out.latest);
  }
  return out;
}

// 관제 쪽 URL 계약을 바꿀 때는 이 함수만 수정한다. place는 주소를 우선한다.
export function opsHref(kind, value) {
  return `./ops.html?${kind === 'dong' ? 'dong' : 'place'}=${encodeURIComponent(value)}`;
}
