/* 관제 대시보드 '스크롤 소개' (시안 6 · 검토용).
   화면을 붙잡아 두고, 스크롤한 만큼 칸이 정해진 순서로 들어온다. 처음 보는 사람이 화면을 읽는 순서를 따라가게 한다.
   새 숫자나 내용은 만들지 않는다: 이미 있는 칸을 순서대로 드러내고 한 줄 설명만 붙인다. */
(function () {
  var d = document.documentElement;
  if (!d.hasAttribute('data-story')) return;

  /* 나타나는 순서. from = 들어오는 방향과 거리(px): 칸마다 달라서 깊이가 느껴진다 */
  var STEPS = [
    { sel: '#o-kpis', from: [0, -70], t: '지금 상황을 숫자 네 개로', b: '급한 곳이 몇 곳인지, 점검이 얼마나 끝났는지, 남은 경로와 비 소식을 먼저 봅니다.' },
    { sel: '#o-queue', from: [-150, 30], t: '점검 목록: 급한 순서대로', b: 'AI가 사진을 보고 매긴 등급으로 줄을 세웁니다. 맨 위 사진은 판정 과정을 보여 주는 시연입니다.' },
    { sel: '#o-mapp', from: [0, 170], t: '점검 지도: 어디에 있는지', b: '목록의 장소가 지도에 찍힙니다. 가상 운행을 누르면 청소차와 탐지 차량의 하루를 볼 수 있습니다.' },
    { sel: '.o-sit', from: [150, -20], t: '알림: 지금 처리할 일', b: '미배정, 여러 날 신고된 곳처럼 먼저 챙길 일을 알려 줍니다. 강수 대응·차량·지역 분석도 여기서 봅니다.' },
    { sel: '#o-cam', from: [150, 90], t: '시연 영상: 차량이 찍은 화면', b: '차량 카메라가 실제로 찍은 영상입니다(강서구청 제공). 이런 영상에서 빗물받이를 찾습니다.' },
    { sel: '.o-bar', kids: true, from: [0, -40], t: '거르기: 동과 등급으로 골라 보기', b: '동이나 등급을 고르면 목록·지도·숫자가 함께 바뀝니다.' }
  ];
  var N = STEPS.length;

  function off() { d.classList.add('sc-off'); }
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // 1분 둘러보기(tour.js)로 들어온 경우: 둘러보기가 칸을 직접 가리키고 누르므로 스크롤 소개는 켜지 않는다 (칸이 숨겨져 있으면 누를 수 없다)
  var touring = false; try { touring = !!sessionStorage.getItem('dalbit.tour'); } catch (e) { /* 무시 */ }
  if (touring || reduce || d.classList.contains('mob') || window.innerWidth < 1280) { off(); return; }

  document.addEventListener('DOMContentLoaded', function () {
    var work = document.getElementById('o-work'), top = document.querySelector('.o-top'), bar = document.querySelector('.o-bar');
    if (!work || !top || !bar) { off(); return; }

    // 붙잡아 둘 틀: #o-work 를 감싸고 그 아래에 스크롤 거리를 둔다 (아래 분석 칸은 이 틀이 끝난 뒤 올라온다)
    var pin = document.createElement('div'); pin.className = 'sc-pin';
    work.parentNode.insertBefore(pin, work); pin.appendChild(work);
    var space = document.createElement('div'); space.className = 'sc-space'; space.setAttribute('aria-hidden', 'true'); pin.appendChild(space);

    var hero = document.createElement('div'); hero.className = 'sc-hero'; hero.setAttribute('aria-hidden', 'true');
    hero.innerHTML = '<span class="e">관제 대시보드 · 처음 보는 분을 위한 소개</span>'
      + '<h2>비 오기 전,<br>어디부터 점검할지 한 화면에서</h2>'
      + '<p>차량이 찍은 사진을 AI가 판정하고, 급한 곳부터 목록과 지도에 올립니다. 아래로 스크롤하면 화면이 읽는 순서대로 하나씩 나타납니다.</p>'
      + '<ol class="flow"><li><b>1</b>상황 숫자</li><li><b>2</b>점검 목록</li><li><b>3</b>지도</li><li><b>4</b>알림</li><li><b>5</b>영상</li><li><b>6</b>거르기</li></ol>'
      + '<span class="dn"><i></i>아래로 스크롤</span>';
    // 첫 소개 화면은 쓰지 않는다: 처음부터 상황 숫자가 보이고, 스크롤하면 다음 칸이 나타난다

    var num = document.createElement('div'); num.className = 'sc-num'; num.setAttribute('aria-hidden', 'true'); document.body.appendChild(num);

    var cap = document.createElement('div'); cap.className = 'sc-cap out'; cap.setAttribute('role', 'status');
    cap.innerHTML = '<span class="n"></span><h3></h3><p></p><span class="r"><span class="dots"></span><button type="button">건너뛰기</button></span>';
    document.body.appendChild(cap);
    var capN = cap.querySelector('.n'), capT = cap.querySelector('h3'), capB = cap.querySelector('p'), dots = cap.querySelector('.dots');
    for (var i = 0; i < N; i++) dots.appendChild(document.createElement('i'));

    var again = document.createElement('button'); again.type = 'button'; again.className = 'sc-again'; again.hidden = true; again.textContent = '화면 소개 다시 보기';
    document.body.appendChild(again);

    var stepPx = 1, pinTop = 0, shown = -2;
    function els(s) {
      var e = document.querySelector(s.sel); if (!e) return [];
      if (!s.kids) return [e];
      var out = [];
      (function walk(n) {   // display: contents 인 묶음은 투명도가 먹지 않으므로 그 안의 칸을 대신 쓴다
        for (var i = 0; i < n.children.length; i++) { var c = n.children[i]; if (getComputedStyle(c).display === 'contents') walk(c); else out.push(c); }
      })(e);
      return out;
    }
    function measure() {
      stepPx = Math.max(420, Math.round(window.innerHeight * 0.72));
      space.style.height = (stepPx * N) + 'px';
      d.style.setProperty('--sc-top', (top.offsetHeight + bar.offsetHeight + 10) + 'px');
      pinTop = pin.getBoundingClientRect().top + window.scrollY - (top.offsetHeight + bar.offsetHeight + 10);
    }
    function ease(x) { return 1 - Math.pow(1 - x, 3); }
    function clamp(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }

    function frame() {
      raf = 0;
      var y = Math.max(0, window.scrollY - pinTop), t = y / stepPx + 1;   // t: 0 = 첫 화면, 1..N = 각 칸, N+ = 끝
      // 첫 화면 문구: 칸보다 느리게 올라가며 사라진다
      var h = clamp(t / 0.8);
      hero.style.opacity = String(1 - h);
      hero.style.transform = 'translate3d(0,' + (-y * 0.45).toFixed(1) + 'px,0)';
      hero.style.visibility = h >= 1 ? 'hidden' : '';
      // 칸: 자기 차례 직전 반 구간에 걸쳐 들어온다
      for (var i = 0; i < N; i++) {
        var s = STEPS[i], p = clamp((t - (i + 0.35)) / 0.6), e = ease(p), list = els(s);
        for (var k = 0; k < list.length; k++) {
          var el = list[k], lag = s.kids ? clamp((t - (i + 0.35) - k * 0.05) / 0.6) : p, ee = s.kids ? ease(lag) : e;
          el.classList.add('sc-t');
          if (ee >= 1) { el.style.opacity = ''; el.style.transform = ''; }
          else {
            el.style.opacity = ee.toFixed(3);
            el.style.transform = 'translate3d(' + (s.from[0] * (1 - ee)).toFixed(1) + 'px,' + (s.from[1] * (1 - ee)).toFixed(1) + 'px,0) scale(' + (0.965 + 0.035 * ee).toFixed(4) + ')';
          }
        }
      }
      // 아래 리포트 칸: 화면에 들어오는 만큼 하나씩 올라온다. 옆 칸끼리 거리가 달라 서로 다른 속도로 보인다
      var vh = window.innerHeight;
      for (var r = 0; r < rep.length; r++) {
        var re = rep[r], top0 = re.getBoundingClientRect().top - (re._ty || 0);
        var rp = ease(clamp((vh * 0.97 - top0) / (vh * 0.36)));
        if (rp >= 1) { re.style.opacity = ''; re.style.transform = ''; re._ty = 0; }
        else { re._ty = (1 - rp) * (70 + (r % 3) * 45); re.style.opacity = rp.toFixed(3); re.style.transform = 'translate3d(0,' + re._ty.toFixed(1) + 'px,0)'; }
      }
      // 지금 단계: 설명 카드와 테두리, 뒤의 큰 숫자
      var c = t < 0.55 ? -1 : Math.min(N, Math.floor(t - 0.55)), done = t >= N + 0.55;
      if (c >= 0 && c < N && !done) {
        var f = t - 0.55 - c;                                   // 이 단계 안에서 0..1
        num.textContent = String(c + 1).padStart(2, '0');
        num.style.opacity = (0.055 * Math.sin(Math.PI * clamp(f))).toFixed(3);
        num.style.transform = 'translate3d(0,' + ((0.5 - f) * 120).toFixed(1) + 'px,0)';   // 칸과 다른 속도로 흐른다
      } else num.style.opacity = '0';
      if (c !== shown || done !== wasDone) {
        for (var j = 0; j < N; j++) { var l2 = els(STEPS[j]); for (var m = 0; m < l2.length; m++) l2[m].classList.toggle('sc-cur', j === c && !done && !STEPS[j].kids); }
        var kb = document.querySelector('.o-bar'); if (kb) kb.classList.toggle('sc-cur', c === N - 1 && !done);
        if (c >= 0 && c < N && !done) {
          capN.textContent = String(c + 1); capT.textContent = STEPS[c].t; capB.textContent = STEPS[c].b;
          for (var q = 0; q < N; q++) dots.children[q].classList.toggle('on', q <= c);
          cap.classList.remove('out');
        } else cap.classList.add('out');
        d.classList.toggle('sc-done', done);
        again.hidden = !done;
        shown = c; wasDone = done;
      }
    }
    var raf = 0, wasDone = null;
    function tick() { if (!raf) raf = requestAnimationFrame(frame); }

    cap.querySelector('button').addEventListener('click', function () { window.scrollTo({ top: pinTop + stepPx * (N - 0.3), behavior: 'smooth' }); });
    again.addEventListener('click', function () { window.scrollTo({ top: 0, behavior: 'smooth' }); });
    window.addEventListener('scroll', tick, { passive: true });
    window.addEventListener('resize', function () { measure(); tick(); });
    new ResizeObserver(function () { measure(); tick(); }).observe(bar);

    // 아래 리포트 칸 (홈 → 리포트에서 보던 그래프를 관제 화면 아래에 잇는다)
    var ana = document.getElementById('o-ana'), rep = [];
    if (ana) {
      var ah = ana.querySelector('.o-anah');
      if (ah) {
        ah.textContent = '리포트';
        var lead = document.createElement('p'); lead.className = 'sc-lead';
        lead.textContent = '지금까지 쌓인 신고 사진을 그래프로 봅니다. 최근 판정 사진, 등급 원그래프, 월별 추이 선, 신고 전후 비교, 판단 불가 사유, AI 성능 순서입니다.';
        ah.parentNode.insertBefore(lead, ah.nextSibling);
        rep.push(ah, lead);
      }
      rep = rep.concat(Array.prototype.slice.call(ana.querySelectorAll('.o-feed, .o-cards > section')));
      for (var ri = 0; ri < rep.length; ri++) rep[ri].classList.add('sc-t', 'sc-r');
    }

    measure(); frame();
    d.classList.add('sc-ready');
    // 필터 줄의 칸은 스크립트가 늦게 채우기도 한다: 채워질 때마다 다시 맞춘다
    new MutationObserver(tick).observe(bar, { childList: true });
  });
})();
