// 관제 대시보드 공용 부품: 확인 창(미리보기) · 알림 줄(실행 취소)
import { el } from './ui.js';

const btn = (cls, text) => { const b = el('button', cls, text); b.type = 'button'; return b; };

/**
 * 확인 창 (<dialog> showModal: 바깥은 막히고 Esc 로 닫힌다).
 * opts: { title, body: Node | Node[], actions: [{ label, kind: 'primary' | 'quiet' | 'ok' | 'danger', value }], wide }
 * 반환: Promise<value | null> (닫으면 null)
 */
export function modal({ title, body, actions = [{ label: '닫기', kind: 'quiet', value: null }], wide = false }) {
  return new Promise((resolve) => {
    const opener = document.activeElement;
    const d = el('dialog', 'o-dlg' + (wide ? ' wide' : ''));
    const h = el('h2', 'o-dlg-t', title); h.id = 'dlg-' + Math.random().toString(36).slice(2, 8);
    d.setAttribute('aria-labelledby', h.id);
    const b = el('div', 'o-dlg-b');
    for (const n of [].concat(body || [])) if (n) b.appendChild(typeof n === 'string' ? el('p', '', n) : n);
    const f = el('div', 'o-dlg-f');
    let result = null, done = false;
    // 'close' 이벤트는 브라우저에 따라 늦게(그리기 때) 오므로, 버튼을 누르면 바로 끝낸다. 두 번 끝나지 않게 막는다
    const finish = () => {
      if (done) return; done = true;
      if (d.open) d.close();
      d.remove();
      if (opener && opener.isConnected && opener.focus) opener.focus({ preventScroll: true });
      resolve(result);
    };
    for (const a of actions) {
      const x = btn('o-btn' + (a.kind === 'quiet' ? ' o-btn-q' : a.kind === 'ok' ? ' o-btn-ok' : a.kind === 'danger' ? ' o-btn-dz' : ''), a.label);
      x.addEventListener('click', () => { result = a.value === undefined ? a.label : a.value; finish(); });
      f.appendChild(x);
    }
    d.append(h, b, f);
    d.addEventListener('close', finish); // Esc 로 닫을 때
    d.addEventListener('click', (e) => { if (e.target === d) finish(); }); // 바깥(배경)을 누르면 닫기
    document.body.appendChild(d);
    d.showModal();
    const first = f.querySelector('.o-btn:not(.o-btn-q)') || f.querySelector('.o-btn');
    if (first) first.focus();
  });
}

/** 화면 아래 알림 줄. action: { label, fn } · ms 뒤 사라진다. 반환: 닫기 함수 */
let toastEl = null, toastTimer = 0, tickTimer = 0;
export function toast(text, { action = null, ms = 4000, tone = '' } = {}) {
  if (!toastEl) {
    toastEl = el('div', 'o-toast'); toastEl.setAttribute('role', 'status'); toastEl.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastEl);
  }
  clearTimeout(toastTimer); clearInterval(tickTimer);
  toastEl.className = 'o-toast' + (tone ? ' t-' + tone : '');
  toastEl.replaceChildren();
  const t = el('span', 'o-toast-t', text); toastEl.appendChild(t);
  const close = () => { clearTimeout(toastTimer); clearInterval(tickTimer); if (toastEl) toastEl.hidden = true; };
  if (action) {
    const end = Date.now() + ms;
    const b = btn('o-btn o-btn-s', action.label);
    const left = el('span', 'o-toast-n');
    const paint = () => { left.textContent = `${Math.max(0, Math.ceil((end - Date.now()) / 1000))}초`; };
    paint(); tickTimer = setInterval(paint, 500);
    b.addEventListener('click', () => { close(); action.fn(); });
    toastEl.append(left, b);
  }
  const x = btn('o-toast-x', '닫기'); x.addEventListener('click', close); toastEl.appendChild(x);
  toastEl.hidden = false;
  toastTimer = setTimeout(close, ms);
  return close;
}
