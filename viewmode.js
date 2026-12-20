// 보기 전환 단추 (예상 대시보드 · 관제 대시보드 공용): ‘휴대폰 보기’ ⇄ ‘데스크톱 보기’
// - 어느 화면이든 고른 값은 각 쪽이 넘긴 onSwitch(toDesk) 가 저장하고 새로고침한다.
//   · 휴대폰·태블릿(html.mob, 각 쪽 머리 스크립트가 붙인다): viewport 를 데스크톱 배치(축소) ⇄ 휴대폰 배치로 바꾼다.
//   · 컴퓨터(넓은 화면): 저장된 값이 휴대폰이면 viewmode-boot.js 가 이 화면 자체를 폭 430px 휴대폰 배치(?view=phone)로 바꿔 보여 준다.
// - 그 휴대폰 배치 안쪽(?view=phone 인 iframe): 단추는 ‘데스크톱 보기’로 보이고, 누르면 바깥에 알려 데스크톱 화면으로 돌아간다.
//   ‘달빗 홈’도 바깥 화면이 옮겨 간다.

const ICON_PHONE = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="2.5" width="11" height="19" rx="2.4"/><path d="M11 18.3h2"/></svg>';
const ICON_DESK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4.5" width="18" height="12" rx="1.5"/><path d="M9 20h6M12 16.5V20"/></svg>';
const MSG = 'dalbit-view';

/** 이 쪽이 컴퓨터 화면의 휴대폰 배치(iframe) 안에서 열렸는가 */
export const EMBED = (() => {
  try { return new URLSearchParams(location.search).get('view') === 'phone' && window.parent !== window && window.parent.location.origin === location.origin; } catch { return false; }
})();

/**
 * @param {HTMLButtonElement} btn
 * @param {{ isDesk: () => boolean, onSwitch: (toDesk: boolean) => void }} opt
 *   isDesk: 휴대폰·태블릿에서 지금 데스크톱 배치인가 · onSwitch: 바꿀 때(저장 + 새로고침)
 */
export function mountViewToggle(btn, { isDesk, onSwitch }) {
  if (!btn) return;
  const small = document.documentElement.classList.contains('mob');
  const showingDesk = () => (EMBED ? false : small ? isDesk() : true);
  btn.removeAttribute('aria-pressed');
  function paint() {
    const d = showingDesk(), label = d ? '휴대폰 보기' : '데스크톱 보기';
    btn.innerHTML = `${d ? ICON_PHONE : ICON_DESK}<span>${label}</span>`;
    btn.setAttribute('aria-label', label);
    btn.title = d ? '이 화면을 휴대폰 배치로 바꿔 보기' : '이 화면을 데스크톱 배치로 바꿔 보기' + (small ? ' · 두 손가락으로 확대' : '');
  }
  paint();
  btn.addEventListener('click', () => {
    if (EMBED) { post('desk'); return; }
    onSwitch(!showingDesk());
    paint();
  });
  if (EMBED) {
    // ‘달빗 홈’: 안쪽 화면만 옮겨 가지 않게 바깥 화면이 홈으로 간다
    addEventListener('click', (e) => {
      const a = e.target.closest?.('#hub-back');
      if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault(); e.stopImmediatePropagation();
      post('home');
    }, true);
  }
}

function post(act) { try { window.parent.postMessage({ type: MSG, act }, location.origin); } catch { /* 무시 */ } }
