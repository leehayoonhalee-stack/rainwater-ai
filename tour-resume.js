// 둘러보기 이어 보기: 홈 · 예상 대시보드 · 관제 대시보드를 같은 탭으로 넘나드는 동안 진행 중인 둘러보기를 이어 간다.
// 진행 중이 아니면 tour.js 를 받지 않는다. 뒤로 가기(BFCache)로 돌아온 쪽도 다시 맞춘다.
const KEY = 'dalbit.tour';
function active() {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    return !!(v && Number.isInteger(v.i) && Date.now() - v.at < 10 * 60 * 1000);
  } catch { return false; }
}
function check() {
  if (active()) import('./tour.js').then((m) => m.resumeTour()).catch((e) => console.warn(e));
  else if (window.__dalbitTourUi) import('./tour.js').then((m) => m.stopTour()).catch(() => {}); // 끝난 둘러보기의 덮개가 남은 채 복원된 쪽
}
check();
addEventListener('pageshow', (e) => { if (e.persisted) check(); });
