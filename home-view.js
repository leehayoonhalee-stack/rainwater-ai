// 홈 앱(홈 · AI 판정 · 리포트)의 보기 전환 단추: 머리줄 오른쪽 위 ‘휴대폰 보기’ ⇄ ‘데스크톱 보기’ (관제 대시보드와 같은 방식, viewmode.js)
//  · 컴퓨터: ‘휴대폰 보기’를 고르면 viewmode-boot.js 가 이 화면을 가운데 폭 430px 휴대폰 배치로 보여 준다.
//  · 휴대폰·태블릿: ‘데스크톱 보기’를 고르면 index.html 머리 스크립트가 1280 배치를 축소해 보여 준다.
//  고른 값은 localStorage 한 칸(dalbit.home.desk: '1' 데스크톱 · '0' 휴대폰)에만 적고 새로고침한다.
import { mountViewToggle, EMBED } from './viewmode.js';
const KEY = 'dalbit.home.desk';
const btn = document.querySelector('#top-view');
function setDesk(on) {
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { return; } // 저장하지 못하면 바꾸지 않는다
  location.reload();
}
if (btn) mountViewToggle(btn, { isDesk: () => document.documentElement.classList.contains('desk'), onSwitch: setDesk });
if (EMBED) {
  // 컴퓨터의 휴대폰 배치 안에서 관제 대시보드로 갈 때는 바깥 화면이 옮겨 간다 (안쪽 틀에만 열리지 않게)
  addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href^="./ops.html"]');
    if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault(); e.stopImmediatePropagation();
    try { window.parent.location.href = new URL(a.getAttribute('href'), location.href).href; } catch { location.href = a.href; }
  }, true);
}
