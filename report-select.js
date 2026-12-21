// 리포트 화면 세부 항목 선택: 현황·AI 성능 각각 카드 이름을 칩(JellyRadio, react/report-chips.js)으로 보여 주고
// 고른 항목 하나만 아래에 보인다. 카드는 report.js 가 그린 그대로 두고 hidden 만 바꾼다.
const AI_NAME = { 'ai-sub': '점검 필요 판정 일치율 · 등급 일치율' }; // 이 카드는 제목이 없고 두 막대의 이름만 있다
const $ = (s, r = document) => r.querySelector(s);
const cleanName = (t) => String(t || '').replace(/\s+/g, ' ').trim();

let chips = null, mod = null, host = null;
const picked = { now: null, ai: null };

function cardsOf(seg) {
  if (seg === 'ai') return [...document.querySelectorAll('#rp-ai .ai-grid > section')].map((c, i) => {
    const k = [...c.classList].find((x) => AI_NAME[x]);
    const h = c.querySelector('h2:not(.visually-hidden), summary');
    return { el: c, id: 'ai' + i, label: (k && AI_NAME[k]) || cleanName(h && h.textContent) || `항목 ${i + 1}` };
  });
  return [...document.querySelectorAll('#rp-now section.card')].map((c, i) => {
    const h = c.querySelector('h2');
    return { el: c, id: 'now' + i, label: cleanName(h && h.textContent) || `항목 ${i + 1}` };
  }).sort((a, b) => (+a.el.style.order || 0) - (+b.el.style.order || 0));
}

function refresh() {
  const seg = $('#rp-ai') && !$('#rp-ai').hidden ? 'ai' : 'now';
  const list = cardsOf(seg).filter((c) => c.el.isConnected);
  if (!host || !list.length) { if (host) host.hidden = true; return; }
  host.hidden = false;
  let cur = list.find((c) => c.id === picked[seg]) || list[0];
  picked[seg] = cur.id;
  for (const c of list) c.el.hidden = c !== cur;
  // 카드 하나만 보일 때: 두 열 배치를 풀고 가운데 한 장으로
  for (const g of [$('#rp-now'), $('#rp-ai .ai-grid')]) if (g) g.classList.add('rp-single');
  const props = {
    items: list.map((c) => ({ value: c.id, label: c.label })), value: cur.id, ariaLabel: seg === 'ai' ? 'AI 성능 세부 항목' : '현황 세부 항목',
    onChange: (v) => { picked[seg] = v; refresh(); },
  };
  if (chips) chips.update(props);
  else if (mod) chips = mod.mountChips(host, props);
}

let queued = 0;
const later = () => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; refresh(); }); };

function init() {
  const seg = $('#view-report .rp-seg');
  if (!seg || host) return;
  host = document.createElement('div'); host.id = 'rp-chips'; host.className = 'rp-chips'; host.hidden = true;
  seg.after(host);
  const link = document.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('./react/report-chips.css', import.meta.url).href; document.head.appendChild(link);
  import('./react/report-chips.js').then((m) => { mod = m; later(); }).catch((e) => console.warn(e));
  const mo = new MutationObserver(later);
  mo.observe($('#rp-now'), { childList: true, subtree: false, attributes: true, attributeFilter: ['hidden'] });
  mo.observe($('#rp-ai'), { attributes: true, attributeFilter: ['hidden'] });
  const grid = $('#rp-ai .ai-grid'); if (grid) mo.observe(grid, { childList: true });
  for (const col of document.querySelectorAll('#rp-now .rp-col')) mo.observe(col, { childList: true });
  later();
}
init();
