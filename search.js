// 주소·동 검색: 성동구 공개 신고 자료(장소 주소)와 행정동 이름에서만 찾는다. 바깥 주소 검색 API 는 쓰지 않는다.
//  - normalizeQuery(q): NFC 로 합치고, 공백을 지우고, 여러 가지 하이픈(‐ - ‒ – — −)은 '-' 로, 가운뎃점(· ・ ㆍ • .)은 '·' 로 맞춘다.
//    비교할 때는 '-'·'·' 까지 뺀 열쇠로도 한 번 더 본다 (금호2·3가동 = 금호2.3가동 = 금호23가동, 1220-1 = 1220–1).
//  - searchPlaces(places, q): 장소 주소에서 찾는다. 정확히 같은 주소 → 주소가 그 말로 시작 → 주소에 포함 → 행정동에 포함 순, 같은 순위면 places 순서(우선순위).
//  - searchDongs(places, q, features): 행정동 이름(지도 경계 자료) · 주소의 법정동(금호동2가 → 금호2가 도 같이)에서 찾아 행정동 단위로 묶는다.
//  - createSearch(...): 청소 지도 화면의 검색 (휴대폰 = 검색 화면, 데스크톱 = 왼쪽 목록 위 검색창). 관제는 searchPlaces · normalizeQuery 만 가져다 쓴다.
// 검색어는 저장하지 않는다. ‘최근 본 장소’는 이 화면을 연 동안에만 기억한다.

const HYPHENS = /[‐‑‒–—―−﹣－-]/g;
const DOTS = /[·・ㆍ•∙⋅.,，、]/g;
const PREFIX = /^(서울특별시|서울시|서울)?(성동구)?/;

/** 검색어·주소를 같은 꼴로: { k1: 공백 없앰·기호 통일, k2: 기호까지 뺌 } 중 k1 문자열을 돌려준다 */
export function normalizeQuery(q) {
  return String(q || '').normalize('NFC').toLowerCase().replace(/\s+/g, '').replace(HYPHENS, '-').replace(DOTS, '·').replace(PREFIX, '');
}
const loose = (k) => k.replace(/[-·]/g, '');
/** 법정동 별칭: ‘금호동2가’ → ‘금호2가’ (사람들이 흔히 ‘동’을 빼고 쓴다) */
const alias = (k) => k.replace(/동(\d+가)/g, '$1');
function keys(text) {
  const k1 = normalizeQuery(text);
  const a1 = alias(k1);
  return [k1, a1, loose(k1), loose(a1)];
}
const shortAddr = (a) => String(a || '').normalize('NFC').replace(/^서울특별시\s*/, '').replace(/^성동구\s+/, '');

/**
 * 장소 주소 검색. 반환: [{ place, exact, rank }] (rank 가 클수록 앞)
 *  rank: 100 정확히 같은 주소 · 90 번지가 정확히 같음 · 80 주소가 검색어로 시작 · 60 주소에 포함 · 40 행정동 이름에 포함
 */
export function searchPlaces(places, q) {
  const q1 = normalizeQuery(q);
  if (!q1) return [];
  const q2 = loose(q1), qa = alias(q1), qa2 = loose(qa);
  const out = [];
  (places || []).forEach((p, i) => {
    const [k1, a1, l1, la] = keys(shortAddr(p.addr));
    let rank = 0;
    if (k1 === q1 || a1 === qa || (q2.length >= 3 && (l1 === q2 || la === qa2))) rank = 100;
    else if (/^\d/.test(q1) && k1.endsWith(q1) && !/\d|-/.test(k1.charAt(k1.length - q1.length - 1))) rank = 90; // 번지만 정확히 (1220-1)
    else if (k1.startsWith(q1) || a1.startsWith(qa) || (q2.length >= 2 && (l1.startsWith(q2) || la.startsWith(qa2)))) rank = 80;
    else if (k1.includes(q1) || a1.includes(qa) || (q2.length >= 2 && (l1.includes(q2) || la.includes(qa2)))) rank = 60;
    else {
      const [d1, , dl] = keys(p.dong || '');
      if (d1.includes(q1) || (q2.length >= 2 && dl.includes(q2))) rank = 40;
    }
    if (rank) out.push({ place: p, exact: rank === 100, rank, i });
  });
  return out.sort((a, b) => b.rank - a.rank || a.i - b.i).map(({ place, rank }) => ({ place, exact: rank >= 90, rank }));
}

/**
 * 행정동 검색. features: 지도 행정동 경계 [{ code, name }] (없으면 장소 자료의 행정동만).
 * 반환: [{ code, name, n(이 동의 장소 수), via(법정동으로 찾았으면 그 이름) }]
 */
export function searchDongs(places, q, features = []) {
  const q1 = normalizeQuery(q);
  if (!q1) return [];
  const q2 = loose(q1), qa = alias(q1);
  const by = new Map();
  const add = (code, name, via) => {
    if (!code && !name) return;
    const id = code || name;
    let d = by.get(id);
    if (!d) by.set(id, (d = { code: code || null, name, n: 0, via: '' }));
    if (via && !d.via) d.via = via;
  };
  for (const f of features || []) {
    const [k1, , l1] = keys(f.name);
    if (k1.includes(q1) || (q2.length >= 2 && l1.includes(q2))) add(f.code, f.name);
  }
  for (const p of places || []) {
    const [d1, , dl] = keys(p.dong || '');
    if (d1.includes(q1) || (q2.length >= 2 && dl.includes(q2))) add(p.codes && p.codes.dong, p.dong);
    // 주소의 법정동 (예: 금호동2가 · 성수동1가 · 행당동)
    const legal = (shortAddr(p.addr).split(/\s+/)[0] || '');
    if (/[동가]$/.test(legal)) {
      const [g1, ga, gl] = keys(legal);
      const hit = g1 === q1 || ga === qa || g1.startsWith(q1) || ga.startsWith(qa) || (q2.length >= 2 && gl.startsWith(q2));
      if (hit && !/\d+-?\d*$/.test(q1)) add(p.codes && p.codes.dong, p.dong, legal);
    }
  }
  for (const d of by.values()) d.n = (places || []).filter((p) => (d.code ? p.codes && p.codes.dong === d.code : p.dong === d.name)).length;
  return [...by.values()].sort((a, b) => (normalizeQuery(a.name) === q1 ? -1 : 0) - (normalizeQuery(b.name) === q1 ? -1 : 0) || b.n - a.n || a.name.localeCompare(b.name, 'ko'));
}

// ───────────── 화면: 청소 지도 검색 ─────────────
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const NAME = { high: '상', mid: '중', low: '하', capped: '덮개', unknown: '판단 불가' };

/**
 * createSearch({ view, slot, desktop, getPlaces, getFeatures, isShown, onPlace, onDong, onClearFilter, onOpen })
 *  view: 지도 화면(#view-map) — 휴대폰 검색 화면을 여기에 덮는다 · slot: 데스크톱 검색창 자리(목록 위)
 *  isShown(p): 지금 필터에서 지도에 보이는지 · onPlace(p) · onDong(code, name) · onClearFilter(): 필터를 모두 풀기
 * 반환: { open(opener), close(restoreFocus), isOpen() }
 */
export function createSearch(o) {
  const recent = []; // 최근 본 장소 (이 화면을 연 동안만)
  const panel = el('div', 'sx'); panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', '주소·동 검색'); panel.hidden = true;
  const bar = el('div', 'sx-bar');
  const back = el('button', 'sx-back'); back.type = 'button'; back.setAttribute('aria-label', '검색 닫기');
  back.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  const field = el('div', 'sx-field');
  const icon = el('span', 'sx-ic'); icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/></svg>';
  const input = el('input', 'sx-in'); input.type = 'search'; input.placeholder = '주소 또는 동 검색'; input.autocomplete = 'off'; input.spellcheck = false;
  input.setAttribute('enterkeyhint', 'search'); input.setAttribute('aria-label', '주소 또는 동 검색 (성동구 공개 신고 자료)');
  const clear = el('button', 'sx-x'); clear.type = 'button'; clear.setAttribute('aria-label', '검색어 지우기'); clear.hidden = true;
  clear.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>';
  field.append(icon, input, clear);
  bar.append(back, field);
  const scope = el('p', 'sx-scope', '성동구 공개 신고 자료에서 검색');
  const res = el('div', 'sx-res'); res.setAttribute('role', 'region'); res.setAttribute('aria-live', 'polite'); res.setAttribute('aria-label', '검색 결과');
  panel.append(bar, scope, res);
  let docked = null; // 데스크톱: slot 안에 상시
  let opener = null; // 휴대폰 검색 화면을 연 단추 (닫으면 돌아간다)

  function mount() {
    const want = o.desktop.matches ? 'desk' : 'mob';
    if (docked === want) return;
    // 휴대폰 검색 화면이 열린 채 데스크톱으로 넓어지거나 그 반대일 때: 열린 상태(sx-open)·초점 기억을 먼저 지운다
    const wasOpen = o.view.classList.contains('sx-open');
    o.view.classList.remove('sx-open');
    opener = null;
    if (wasOpen && o.onOpen) o.onOpen(false);
    docked = want;
    if (want === 'desk') { o.slot.appendChild(panel); panel.hidden = false; panel.classList.add('docked'); res.hidden = !input.value; scope.hidden = true; input.placeholder = '주소·동 검색 (성동구 공개 신고 자료)'; }
    else { o.view.appendChild(panel); panel.classList.remove('docked'); panel.hidden = true; res.hidden = false; scope.hidden = false; input.placeholder = '주소 또는 동 검색'; }
  }
  o.desktop.addEventListener('change', mount);

  function chipEl(key) { const c = el('span', `chip g-${key}`, NAME[key] || ''); return c; }
  function placeBtn(p, extra) {
    const b = el('button', 'sx-it'); b.type = 'button';
    b.appendChild(chipEl(p.key));
    const t = el('span', 'sx-t');
    t.appendChild(el('b', '', shortAddr(p.addr)));
    const meta = [p.dong, `신고 ${p.reports}건`].filter(Boolean).join(' · ');
    const m = el('span', '', meta);
    t.appendChild(m);
    const off = !o.isShown(p);
    if (off) t.appendChild(el('em', 'sx-off', '현재 필터 밖의 장소'));
    b.appendChild(t);
    b.setAttribute('aria-label', `${shortAddr(p.addr)}, ${p.dong || ''}, ${NAME[p.key]} 등급, 신고 ${p.reports}건${off ? ', 현재 필터 밖의 장소 (누르면 필터를 풀고 봅니다)' : ''}${extra || ''}`);
    b.addEventListener('click', () => pick(p));
    return b;
  }
  function pick(p) {
    if (!o.isShown(p) && o.onClearFilter) o.onClearFilter();
    const i = recent.indexOf(p); if (i >= 0) recent.splice(i, 1);
    recent.unshift(p); if (recent.length > 5) recent.pop();
    close(false);
    o.onPlace(p);
  }
  function paint() {
    const q = input.value;
    clear.hidden = !q;
    res.replaceChildren();
    if (docked === 'desk') res.hidden = !q.trim();
    const places = o.getPlaces();
    scope.textContent = `성동구 공개 신고 자료에서 검색 · 지도에 오른 ${places.length}곳과 행정동`;
    if (!normalizeQuery(q)) {
      if (recent.length) {
        res.appendChild(el('h3', 'sx-h', '최근 본 장소'));
        const ul = el('ul', 'sx-list');
        for (const p of recent) { const li = el('li'); li.appendChild(placeBtn(p)); ul.appendChild(li); }
        res.appendChild(ul);
      } else res.appendChild(el('p', 'sx-empty', '예: 금호, 금호동2가, 금호2·3가동, 1220-1'));
      return;
    }
    const dongs = searchDongs(places, q, o.getFeatures ? o.getFeatures() : []);
    const hits = searchPlaces(places, q);
    if (!dongs.length && !hits.length) { res.appendChild(el('p', 'sx-empty', `‘${q.trim()}’ 에 맞는 주소·동이 없습니다. 공개 자료에서 위치가 확인된 ${places.length}곳만 찾습니다.`)); return; }
    if (dongs.length) {
      res.appendChild(el('h3', 'sx-h', `행정동 ${dongs.length}곳`));
      const ul = el('ul', 'sx-list');
      for (const d of dongs.slice(0, 6)) {
        const li = el('li');
        const b = el('button', 'sx-it sx-dong'); b.type = 'button';
        const ic = el('span', 'sx-di'); ic.setAttribute('aria-hidden', 'true');
        ic.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 21s-6.5-6.1-6.5-11a6.5 6.5 0 0 1 13 0c0 4.9-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/></svg>';
        const t = el('span', 'sx-t'); t.appendChild(el('b', '', d.name));
        t.appendChild(el('span', '', `${d.via ? `${d.via} 포함 · ` : ''}장소 ${d.n}곳 · 누르면 이 동을 확대`));
        b.append(ic, t);
        b.setAttribute('aria-label', `${d.name}${d.via ? ` (${d.via} 포함)` : ''}, 장소 ${d.n}곳. 지도에서 이 동 확대`);
        b.addEventListener('click', () => { close(false); o.onDong(d.code, d.name); });
        li.appendChild(b); ul.appendChild(li);
      }
      res.appendChild(ul);
    }
    if (hits.length) {
      res.appendChild(el('h3', 'sx-h', `장소 ${hits.length}곳`));
      const ul = el('ul', 'sx-list');
      for (const h of hits.slice(0, 30)) { const li = el('li'); li.appendChild(placeBtn(h.place, h.exact ? ', 정확히 일치' : '')); ul.appendChild(li); }
      res.appendChild(ul);
    }
  }
  input.addEventListener('input', paint);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const f = res.querySelector('.sx-it'); if (f) { e.preventDefault(); f.click(); } }
    else if (e.key === 'ArrowDown') { const f = res.querySelector('.sx-it'); if (f) { e.preventDefault(); f.focus(); } }
    else if (e.key === 'Escape') { e.preventDefault(); if (input.value) { input.value = ''; paint(); } else close(true); }
  });
  res.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Escape') return;
    const items = [...res.querySelectorAll('.sx-it')], i = items.indexOf(document.activeElement);
    e.preventDefault();
    if (e.key === 'Escape') { input.focus(); return; }
    if (e.key === 'ArrowUp' && i <= 0) { input.focus(); return; }
    const n = items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]; if (n) n.focus();
  });
  clear.addEventListener('click', () => { input.value = ''; paint(); input.focus(); });
  back.addEventListener('click', () => close(true));
  for (const t of ['wheel', 'pointerdown', 'gesturestart']) panel.addEventListener(t, (e) => e.stopPropagation());
  // 데스크톱: 결과 칸 바깥을 누르면 결과만 닫는다
  document.addEventListener('pointerdown', (e) => { if (docked === 'desk' && !panel.contains(e.target)) res.hidden = true; }, { capture: true });
  input.addEventListener('focus', () => { if (docked === 'desk') { paint(); res.hidden = !input.value.trim() && !recent.length; } });

  function open(from) {
    mount();
    if (docked === 'desk') { input.focus(); input.select(); paint(); return; }
    opener = from || document.activeElement;
    panel.hidden = false; o.view.classList.add('sx-open');
    paint();
    input.focus({ preventScroll: true });
    if (o.onOpen) o.onOpen(true);
  }
  function close(restore) {
    if (docked === 'desk') { res.hidden = true; if (restore) input.blur(); return; }
    if (panel.hidden) return;
    panel.hidden = true; o.view.classList.remove('sx-open');
    if (o.onOpen) o.onOpen(false);
    if (restore && opener && opener.isConnected) opener.focus({ preventScroll: true });
  }
  mount();
  return { open, close, isOpen: () => (docked === 'desk' ? !res.hidden : !panel.hidden), input };
}
