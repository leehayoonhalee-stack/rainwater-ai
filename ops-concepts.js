/* 관제 대시보드 흰색 시안 고르기 (검토용). CSS 보다 먼저 실행해 깜빡임을 막는다.
   ?c=1..5 또는 아래 띠에서 고른다. ?c=0 은 기존 어두운 화면. 고른 값은 이 기기에만 기억한다. */
(function () {
  var KEY = 'dalbit.ops.concept';
  var LIST = [['0', '기존(어두움)'], ['c1', '1 행정 표준 · 기본 3칸'], ['c2', '2 남색 머리띠 · 지도 우선'], ['c3', '3 물빛 · 지표 세로줄'], ['c4', '4 문서형 · 목록 중심'], ['c5', '5 회색 구획 · 알림 우선'], ['c6', '6 예상 대시보드형 · 스크롤 소개']];
  var BG = { c1: '#FFFFFF', c2: '#0E2747', c3: '#FFFFFF', c4: '#FFFFFF', c5: '#E6EAEF', c6: '#F3F5F7' };
  var d = document.documentElement;
  function read() {
    var m = /[?&]c=([0-6])(&|$)/.exec(location.search), v = null;
    if (m) v = m[1] === '0' ? '0' : 'c' + m[1];
    try { if (v) localStorage.setItem(KEY, v); else v = localStorage.getItem(KEY); } catch (e) { /* 무시 */ }
    return v && v !== '0' && BG[v] ? v : '0';
  }
  function apply(v) {
    var on = v !== '0';
    d.setAttribute('data-theme', on ? 'light' : 'dark');
    // 시안 6 은 예상 대시보드와 같은 밝은 화면을 그대로 쓰고(각진 업무 화면 규칙을 얹지 않는다), 스크롤 소개를 켠다
    if (on && v !== 'c6') d.setAttribute('data-concept', v); else d.removeAttribute('data-concept');
    // 스크롤에 따라 칸이 나타나는 소개는 쓰지 않는다: 모든 칸이 처음부터 보인다 (검토용 ?story=1 일 때만 켠다)
    if (v === 'c6' && /[?&]story=1(&|$)/.test(location.search)) d.setAttribute('data-story', '1'); else d.removeAttribute('data-story');
    var cs = document.querySelector('meta[name="color-scheme"]'); if (cs) cs.setAttribute('content', on ? 'light' : 'dark');
    var tc = document.querySelector('meta[name="theme-color"]'); if (tc) tc.setAttribute('content', on ? BG[v] : '#0B1119');
    var bs = document.querySelectorAll('.cc-sw button');
    for (var i = 0; i < bs.length; i++) bs[i].setAttribute('aria-pressed', String(bs[i].value === v));
  }
  var REVIEW = /[?&]review=1(&|$)/.test(location.search);   // 시안 고르기 띠는 검토할 때만 (?review=1)
  var cur = REVIEW ? read() : 'c6';   // 확정: 시안 6 (밝은 화면 + 스크롤 소개)
  apply(cur);
  document.addEventListener('DOMContentLoaded', function () {
    if (!REVIEW) return;
    var bar = document.createElement('div');
    bar.className = 'cc-sw'; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', '화면 시안 고르기');
    var t = document.createElement('span'); t.textContent = '시안'; bar.appendChild(t);
    LIST.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button'; b.value = it[0]; b.textContent = it[1];
      b.addEventListener('click', function () {
        var was = cur;
        cur = it[0];
        try { localStorage.setItem(KEY, cur); } catch (e) { /* 무시 */ }
        if ((was === 'c6') !== (cur === 'c6')) { location.replace(location.pathname + '?c=' + (cur === '0' ? '0' : cur.slice(1))); return; }   // 스크롤 소개는 새로 열어야 켜지고 꺼진다
        apply(cur);
      });
      bar.appendChild(b);
    });
    document.body.appendChild(bar);
    apply(cur);

    /* 맨 위 한 줄 요약: 지표 4칸에 이미 있는 값을 읽어 한 문장으로 잇는다 (새 숫자를 만들지 않는다) */
    var kp = document.getElementById('o-kpis');
    if (!kp) return;
    var sum = document.createElement('p');
    sum.className = 'cc-sum'; sum.setAttribute('aria-hidden', 'true');
    var last = null;
    function txt(id, sel) { var e = kp.querySelector('[data-id="' + id + '"] ' + sel); return e ? e.textContent.replace(/\s+/g, ' ').trim() : ''; }
    function esc(t) { return t.replace(/[&<>]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]; }); }
    function draw() {
      var pri = txt('pri', '.v'), prog = txt('prog', '.v'), route = txt('route', '.s'), rain = txt('rain', '.v');
      if (!pri || !prog) { if (sum.parentNode) sum.parentNode.removeChild(sum); last = null; return; }   // 가상 운행 중에는 지표가 바뀌므로 뺀다
      var n = parseInt(pri, 10) || 0;
      var h = '<span class="k">지금 할 일</span>'
        + '<span class="m' + (n ? ' hot' : '') + '">' + (n ? '상 등급 ' + esc(pri) + '이 아직 배정 전입니다' : '먼저 배정할 상 등급이 없습니다') + '</span>'
        + '<span class="d">점검 완료 <b>' + esc(prog) + '</b></span>'
        + (route ? '<span class="d">남은 경로 <b>' + esc(route) + '</b></span>' : '')
        + (rain ? '<span class="d">강수 <b>' + esc(rain) + '</b></span>' : '');
      if (h !== last) { sum.innerHTML = h; last = h; }
      if (sum.parentNode !== kp || kp.firstChild !== sum) kp.insertBefore(sum, kp.firstChild);   // 지표 칸 안 첫 줄: 화면 높이 계산에 함께 잡힌다
    }
    new MutationObserver(draw).observe(kp, { childList: true, subtree: true, characterData: true });
    draw();
  });
})();
