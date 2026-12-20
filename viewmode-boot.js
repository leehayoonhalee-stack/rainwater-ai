/* 컴퓨터(넓은 화면)의 ‘휴대폰 보기’: 저장된 선택이 휴대폰이면 데스크톱 화면을 불러오지 않고,
   이 화면 자체를 가운데 폭 430px · 화면 높이 전체의 휴대폰 배치(같은 쪽 ?view=phone)로 바꿔 보여 준다.
   팝업·어두운 배경·틀 없음. 양옆은 이 쪽의 배경색. 안쪽 머리의 ‘데스크톱 보기’를 누르면(viewmode.js → postMessage) 돌아간다.
   휴대폰·태블릿(html.mob: 각 쪽 머리 스크립트가 먼저 붙인다)은 viewport 를 바꾸는 방식이라 여기서 하지 않는다.
   <script src="./viewmode-boot.js" data-key data-phone data-desk data-bg data-title> — 머리 스크립트 바로 뒤, CSS 보다 앞에 둔다. */
(function () {
  try {
    var cs = document.currentScript, o = cs.dataset, d = document.documentElement;
    if (d.classList.contains('mob')) return;
    if (/[?&]view=phone(&|$)/.test(location.search) && window.parent !== window) return; // 이미 휴대폰 배치 안쪽
    if (localStorage.getItem(o.key) !== o.phone) return;
    window.stop(); // 뒤쪽(CSS·본문·스크립트)을 읽지 않는다 → 데스크톱 화면이 뒤에서 따로 돌지 않는다
    d.classList.add('vm-shell');
    document.title = o.title || document.title;
    var st = document.createElement('style');
    st.textContent = 'html,body{margin:0;height:100%;overflow:hidden;background:' + o.bg + '}'
      + 'body{display:flex;justify-content:center}'
      + 'iframe{display:block;flex:none;width:430px;max-width:100%;height:100vh;height:100dvh;border:0;background:' + o.bg + ';box-shadow:0 0 0 1px rgba(128,128,128,.22)}';
    document.head.appendChild(st);
    var b = document.body || d.appendChild(document.createElement('body'));
    var u = new URL(location.href); u.searchParams.set('view', 'phone'); u.searchParams.delete('w');
    var f = document.createElement('iframe');
    f.title = (o.title || '') + ' · 휴대폰 보기';
    f.src = u.pathname + u.search + u.hash;
    b.appendChild(f);
    addEventListener('message', function (e) {
      if (e.origin !== location.origin || e.source !== f.contentWindow || !e.data || e.data.type !== 'dalbit-view') return;
      if (e.data.act === 'desk') { try { localStorage.setItem(o.key, o.desk); } catch (e2) { /* 무시 */ } location.reload(); }
      else if (e.data.act === 'home') location.href = './#home';
    });
    f.addEventListener('load', function () { try { f.contentWindow.focus(); } catch (e3) { /* 무시 */ } });
  } catch (e) { /* 저장소를 못 쓰면 데스크톱 화면 그대로 */ }
})();
