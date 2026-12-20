// 안전신문고 신고 문구 만들기: 내가 판정한 사진(상·중·덮개)에서만. 글을 만들어 복사만 한다.
//  - 어디로도 보내지 않는다. 안전신문고는 링크로 열기만 하고, 사진 첨부·제출은 사용자가 그 사이트에서 직접 한다.
//  - 이름·전화번호는 넣지 않는다. 위치는 저장한 위치의 행정동까지만 적고 번지·도로명은 만들지 않는다.
//  - 좌표(위도·경도)는 사용자가 ‘좌표 넣기’를 켤 때만 넣는다.
//  - AI 점수는 적지 않는다. 실제 접수 결과를 모르므로 ‘신고 완료’라고 표시하지 않는다.
import { el, GRADES } from './ui.js';
import { makeDialog, fixTime, isFixed } from './correction.js';

export const SAFETY_URL = 'https://www.safetyreport.go.kr/';
export const SHARE_KEYS = ['high', 'mid', 'capped'];
export const canShare = (rec) => !!rec && SHARE_KEYS.includes(rec.gradeKey);

/** 위치 → { text, level }  level: 'dong'(행정동까지) · 'none'(위치 없음) */
export function placeOf(loc) {
  if (!loc) return { text: '', level: 'none' };
  const names = [loc.sido, loc.sgg, loc.dong].filter(Boolean);
  if (!names.length) return { text: '', level: 'none' };
  return { text: names.join(' ') + (loc.dong ? ' 부근' : ''), level: 'dong' };
}
/** 좌표를 넣을 수 있는지 (동 중심으로 고른 위치는 실제 지점이 아니라서 넣지 않는다) */
export function coordsOf(loc) {
  if (!loc || loc.lat == null || loc.lng == null || loc.prec === 'dong') return null;
  return { lat: loc.lat, lng: loc.lng, est: !!loc.est || loc.src === 'video' };
}
/** 등급별 기본 문구 (막힘의 원인은 모르므로 ‘이물질’로만 적는다) */
export function bodyText(key) {
  if (key === 'high') return '빗물받이가 낙엽·쓰레기 등 이물질로 절반 이상 막혀 있는 것으로 보여 비가 올 때 배수에 지장이 우려됩니다.\n현장 확인 및 필요한 조치를 요청드립니다.';
  if (key === 'mid') return '빗물받이 일부가 낙엽·쓰레기 등 이물질로 막혀 있는 것으로 보입니다.\n현장 확인 및 점검을 요청드립니다.';
  if (key === 'capped') return '빗물받이 위가 덮개(깔판 등)로 가려져 있어 빗물이 잘 들어가는지 확인하기 어렵습니다.\n덮개를 설치한 목적과 배수 상태를 현장에서 확인해 주시기 바랍니다.';
  return '';
}
/** 복사할 글 */
export function composeReport({ place, time, body, coords }) {
  const lines = [];
  lines.push(`위치: ${place || '(위치를 적어 주세요)'}`);
  if (coords) lines.push(`좌표: 위도 ${coords.lat.toFixed(5)}, 경도 ${coords.lng.toFixed(5)}${coords.est ? ' (추정)' : ''}`);
  if (time) lines.push(`발견 시각: ${time}`);
  lines.push('', body || '');
  return lines.join('\n').trim();
}

/** 판정 표시 사진(축소본 위에 등급색 상자 + 아래 띠: 등급·‘AI 추정’·날짜)을 JPEG 로 만들어 이 기기에 내려받는다. 어디로도 보내지 않는다 */
export async function savePhoto(rec) {
  if (!rec || !rec.thumb) return false;
  const img = new Image();
  img.src = rec.thumb;
  await img.decode();
  const W = img.naturalWidth, H = img.naturalHeight, band = Math.max(40, Math.round(W * 0.09));
  const c = document.createElement('canvas'); c.width = W; c.height = H + band;
  const g = c.getContext('2d');
  g.fillStyle = '#FFFFFF'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, W, H);
  // 등급 색: 화면과 같은 토큰(--c)을 읽는다
  const probe = el('span', 'c-' + rec.gradeKey); probe.hidden = true; document.body.appendChild(probe);
  const col = getComputedStyle(probe).getPropertyValue('--c').trim() || '#E5484D'; probe.remove();
  const gr = GRADES[rec.gradeKey];
  const font = getComputedStyle(document.body).fontFamily || 'sans-serif';
  if (rec.bbox && rec.bbox.length === 4) {
    const [x0, y0, x1, y1] = rec.bbox;
    const lw = Math.max(2, Math.round(W / 160));
    g.strokeStyle = col; g.lineWidth = lw;
    g.strokeRect(x0 * W, y0 * H, (x1 - x0) * W, (y1 - y0) * H);
    const t = `${gr.name} ${gr.plain}`, fs = Math.max(12, Math.round(W / 30));
    g.font = `700 ${fs}px ${font}`;
    const tw = g.measureText(t).width + fs * 0.8, th = fs * 1.5;
    const ty = y0 * H - th >= 0 ? y0 * H - th : Math.min(H - th, y1 * H);
    g.fillStyle = col; g.fillRect(x0 * W - lw / 2, ty, tw, th);
    g.fillStyle = '#FFFFFF'; g.textBaseline = 'middle'; g.fillText(t, x0 * W - lw / 2 + fs * 0.4, ty + th / 2);
  }
  const fs2 = Math.max(12, Math.round(band * 0.36));
  g.fillStyle = '#191F28'; g.font = `700 ${fs2}px ${font}`; g.textBaseline = 'middle';
  g.fillText(`${isFixed(rec) ? '직접 고친 판정' : 'AI 추정'}: ${gr.name} · ${gr.plain}`, fs2 * 0.6, H + band / 2);
  g.fillStyle = '#6B7684'; g.font = `500 ${Math.round(fs2 * 0.85)}px ${font}`; g.textAlign = 'right';
  g.fillText(`${fixTime(rec.ts).slice(0, 10)} · 달빗 · 실제와 다를 수 있음`, W - fs2 * 0.6, H + band / 2);
  const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
  if (!blob) return false;
  const d = new Date(rec.ts || Date.now()), p2 = (n) => String(n).padStart(2, '0');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `dalbit_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}_${rec.gradeKey}.jpg`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}

async function copyText(text, manual) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* 아래 수동 복사로 */ }
  // 예전 방식: 보이는 글상자를 선택해 복사 명령을 보낸다. 안 되면 사용자가 직접 복사한다.
  manual.hidden = false; manual.value = text; manual.focus(); manual.select();
  try { return document.execCommand('copy'); } catch { return false; }
}

/** 신고 문구 화면 */
export function openShare(rec) {
  if (!canShare(rec)) return;
  const opener = document.activeElement;
  const { d, body } = makeDialog('sh', '신고 내용 작성');
  const pl = placeOf(rec.loc), co = coordsOf(rec.loc);
  const field = (label, input, hint) => {
    const w = el('div', 'sh-f');
    const id = 'sh-' + Math.random().toString(36).slice(2, 8); input.id = id;
    const l = el('label', 'sh-l', label); l.htmlFor = id;
    w.append(l, input);
    if (hint) { const h = el('p', 'sh-hint', hint); h.id = id + '-h'; input.setAttribute('aria-describedby', h.id); w.appendChild(h); }
    body.appendChild(w);
    return input;
  };
  const g = GRADES[rec.gradeKey];
  const tag = el('p', 'sh-tag'); tag.append('내 판정: ', el('b', '', `${g.name} · ${g.plain}`)); body.appendChild(tag);

  const place = el('input', 'sh-in'); place.type = 'text'; place.value = pl.text; place.autocomplete = 'off';
  place.placeholder = '예: 서울특별시 성동구 행당1동 ○○ 앞';
  field('위치', place, pl.level === 'none' ? '위치를 확인하지 않은 기록입니다. 장소를 직접 적어 주세요.' : '행정동까지만 적었습니다. 건물·가게 이름 등 정확한 장소를 덧붙여 주세요.');
  let useCo = false;
  if (co) {
    const w = el('label', 'sh-co');
    const cb = el('input'); cb.type = 'checkbox';
    cb.addEventListener('change', () => { useCo = cb.checked; update(); });
    w.append(cb, el('span', '', co.est ? '좌표 넣기 (영상 경로로 추정한 값)' : '좌표 넣기 (위도·경도)'));
    body.appendChild(w);
  }
  const time = el('input', 'sh-in'); time.type = 'text'; time.value = fixTime(rec.ts); time.inputMode = 'numeric';
  field('발견 시각', time, '판정한 시각입니다. 실제로 본 시각과 다르면 고쳐 주세요.');
  const text = el('textarea', 'sh-ta'); text.rows = 5; text.value = bodyText(rec.gradeKey);
  field('내용', text);

  const note = el('p', 'sh-note', '신고 내용만 복사됩니다. 사진 첨부와 최종 제출은 안전신문고에서 직접 진행해 주세요.');
  body.appendChild(note);
  // 사진 저장 (이 기기에 내려받기만 한다) · 제출 순서 안내
  const ph = el('div', 'sh-photo');
  const pbtn = el('button', 'btn btn-secondary btn-small', '판정 표시 사진 저장'); pbtn.type = 'button';
  const pst = el('span', 'sh-pst'); pst.setAttribute('role', 'status');
  ph.append(pbtn, pst);
  if (!rec.thumb) pbtn.disabled = true;
  body.appendChild(ph);
  body.appendChild(el('p', 'sh-hint', '저장되는 사진은 판정에 쓴 축소본에 AI 표시를 더한 것입니다. 원본 사진은 휴대폰 사진첩에 그대로 있습니다.'));
  pbtn.addEventListener('click', async () => {
    pbtn.disabled = true; pst.textContent = '';
    let ok = false;
    try { ok = await savePhoto(rec); } catch { ok = false; }
    pbtn.disabled = false;
    pst.textContent = ok ? '사진을 이 기기에 저장했습니다 (다운로드 폴더).' : '사진을 만들지 못했습니다.';
  });
  const steps = el('div', 'sh-steps');
  steps.appendChild(el('h3', '', '안전신문고 제출 순서'));
  const ol = el('ol');
  for (const t of [
    '안전신문고에서 신고 유형을 고릅니다 (예: 생활불편, 도로·시설물 관련 신고). 메뉴 이름은 사이트에 따라 다를 수 있습니다.',
    '위치를 지정하고, 복사한 신고 문구를 내용 칸에 붙여 넣습니다.',
    '사진 첨부에서 원본 사진이나 방금 저장한 판정 표시 사진을 고른 뒤, 내용을 확인하고 직접 제출합니다.',
  ]) ol.appendChild(el('li', '', t));
  steps.appendChild(ol);
  body.appendChild(steps);
  const st = el('p', 'sh-st'); st.setAttribute('role', 'status'); body.appendChild(st);
  const manual = el('textarea', 'sh-manual'); manual.readOnly = true; manual.rows = 7; manual.hidden = true;
  manual.setAttribute('aria-label', '복사할 신고 문구');
  body.appendChild(manual);

  const btns = el('div', 'xd-btns sh-btns');
  const copy = el('button', 'btn btn-primary', '신고 문구 복사'); copy.type = 'button';
  const open = el('a', 'btn btn-secondary', '안전신문고 열기 ↗'); open.href = SAFETY_URL; open.target = '_blank'; open.rel = 'noopener noreferrer';
  open.setAttribute('aria-label', '안전신문고 열기 (새 창)');
  btns.append(copy, open);
  body.appendChild(btns);

  const compose = () => composeReport({ place: place.value.trim(), time: time.value.trim(), body: text.value.trim(), coords: useCo ? co : null });
  function update() { st.textContent = ''; if (!manual.hidden) manual.value = compose(); }
  for (const i of [place, time, text]) i.addEventListener('input', update);
  copy.addEventListener('click', async () => {
    const t = compose();
    const ok = await copyText(t, manual);
    if (ok) { st.textContent = '신고 문구를 복사했습니다. 안전신문고에 붙여 넣어 주세요.'; st.className = 'sh-st ok'; }
    else {
      manual.hidden = false; manual.value = t; manual.focus(); manual.select();
      st.textContent = '자동으로 복사하지 못했습니다. 아래 글을 길게 누르거나 전체 선택해 복사해 주세요.'; st.className = 'sh-st bad';
    }
  });
  d.addEventListener('close', () => { if (opener && opener.isConnected) opener.focus({ preventScroll: true }); });
  d.showModal();
  text.focus(); text.setSelectionRange(0, 0); text.scrollTop = 0;
}
