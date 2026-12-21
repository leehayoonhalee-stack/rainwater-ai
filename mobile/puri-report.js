// 푸리가 설명하는 리포트: 현황 5장면 + AI 성능 6장면. tools 로 puri-report.html 에서 만든 파일이다.
const PART = ["<section class=\"sc\">\n    <span class=\"sc-no\"><i>1</i>등급이 뭐예요?</span>\n    <div class=\"say\">\n      <div class=\"puri\" aria-hidden=\"true\"><div class=\"nod\"><span class=\"sp wave\"></span></div></div>\n      <p class=\"bub\">AI는 <b>얼마나 막혔는지</b> 다섯 가지로 나눠요.</p>\n    </div>\n    <div class=\"grades\" id=\"grades\"></div>\n  </section>\n\n  <section class=\"sc\">\n    <span class=\"sc-no\"><i>2</i>어떤 등급이 많아요?</span>\n    <div class=\"say\">\n      <div class=\"puri\" aria-hidden=\"true\"><div class=\"nod\"><span class=\"sp talk\"></span></div></div>\n      <p class=\"bub\"><b>10장 중 4장</b>은 가서 확인해야 해요.</p>\n    </div>\n    <div class=\"ten\" id=\"ten\" aria-hidden=\"true\"></div>\n    <div class=\"stack\" id=\"stack\" role=\"img\" aria-label=\"등급별 사진 수: 상 228장, 중 152장, 하 538장, 덮개 60장, 판단 불가 91장\"></div>\n    <div class=\"leg\" id=\"leg\"></div>\n  </section>\n\n  <section class=\"sc\">\n    <span class=\"sc-no\"><i>3</i>언제 많이 들어와요?</span>\n    <div class=\"say\">\n      <div class=\"puri\" aria-hidden=\"true\"><div class=\"nod\"><span class=\"sp point\"></span></div></div>\n      <p class=\"bub\"><b>5월</b>에 가장 많았어요. 3월과 10~11월도 많아요.</p>\n    </div>\n    <div class=\"months\" id=\"months\" role=\"img\" aria-label=\"월별 사진 수. 2026년 5월 156장으로 가장 많고, 3월 133장, 11월 132장, 10월 102장 순\"></div>\n    <div class=\"mlab\" id=\"mlab\" aria-hidden=\"true\"></div>\n  </section>\n\n  <section class=\"sc\">\n    <span class=\"sc-no\"><i>4</i>처리한 뒤엔 어떻게 됐어요?</span>\n    <div class=\"say\">\n      <div class=\"puri\" aria-hidden=\"true\"><div class=\"nod\"><span class=\"sp talk\"></span></div></div>\n      <p class=\"bub\">처리 뒤에도 <b>10건 중 7건</b>은 등급이 그대로였어요.</p>\n    </div>\n    <div class=\"three\">\n      <div class=\"th up\"><span class=\"ic\" aria-hidden=\"true\">↑</span><span class=\"k\">나아짐</span><span class=\"v\">15<em>건</em></span><span class=\"s\">13%</span></div>\n      <div class=\"th eq\"><span class=\"ic\" aria-hidden=\"true\">=</span><span class=\"k\">그대로</span><span class=\"v\">76<em>건</em></span><span class=\"s\">66%</span></div>\n      <div class=\"th dn\"><span class=\"ic\" aria-hidden=\"true\">↓</span><span class=\"k\">나빠짐</span><span class=\"v\">25<em>건</em></span><span class=\"s\">22%</span></div>\n    </div>\n    <div class=\"split\" aria-hidden=\"true\"><i style=\"flex:15\"></i><i style=\"flex:76\"></i><i style=\"flex:25\"></i></div>\n    <p class=\"note\">비교할 수 있는 신고 116건 기준</p>\n  </section>\n\n  <section class=\"sc\">\n    <span class=\"sc-no\"><i>5</i>왜 판단을 못 한 사진이 있어요?</span>\n    <div class=\"say\">\n      <div class=\"puri\" aria-hidden=\"true\"><div class=\"nod\"><span class=\"sp idle\"></span></div></div>\n      <p class=\"bub\">91장은 AI가 <b>잘 모르겠다</b>고 솔직하게 말했어요.</p>\n    </div>\n    <div class=\"why\" id=\"why\"></div>\n    <p class=\"tips-h\">이렇게 찍으면 AI가 잘 알아봐요</p>\n    <div class=\"tips\">\n      <div>빗물받이를 가운데에</div>\n      <div>가까이서 크게</div>\n      <div>밝을 때</div>\n    </div>\n  </section>", "<section class=\"sc\">\n    <span class=\"sc-no\"><i>6</i>AI는 어떻게 일해요?</span>\n    <div class=\"say\">\n      <div class=\"puri\" aria-hidden=\"true\"><div class=\"nod\"><span class=\"sp point\"></span></div></div>\n      <p class=\"bub\">AI 둘이 나눠서 일해요. 하나는 <b>찾고(탐지)</b>, 하나는 <b>등급을 매겨요(분류)</b>.</p>\n    </div>\n    <div class=\"flow\">\n      <div class=\"fl\"><svg viewBox=\"0 0 120 84\" aria-hidden=\"true\"><rect x=\"0\" y=\"0\" width=\"120\" height=\"84\" rx=\"10\" fill=\"#C9D3DD\"/><path d=\"M0 46h120v28a10 10 0 0 1-10 10H10A10 10 0 0 1 0 74z\" fill=\"#8D99A6\"/><rect x=\"36\" y=\"42\" width=\"50\" height=\"28\" rx=\"4\" fill=\"#4B535D\"/><path d=\"M44 47v18M52 47v18M60 47v18M68 47v18M76 47v18\" stroke=\"#2A2F36\" stroke-width=\"3.2\" stroke-linecap=\"round\"/><g transform=\"translate(46 60) rotate(25) scale(0.62)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#D9822B\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(58 63) rotate(-40) scale(0.62)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#E3A32C\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(70 59) rotate(70) scale(0.62)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#B5651D\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(78 64) rotate(-15) scale(0.55)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#9AA63A\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(98 74) rotate(40) scale(0.5)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#D9822B\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(20 70) rotate(-60) scale(0.5)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#E3A32C\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g></svg><b>사진 한 장</b><span>차량이나 휴대폰으로 찍은 길 사진</span></div>\n      <i class=\"arr\" aria-hidden=\"true\">↓</i>\n      <div class=\"fl\"><svg viewBox=\"0 0 120 84\" aria-hidden=\"true\"><rect x=\"0\" y=\"0\" width=\"120\" height=\"84\" rx=\"10\" fill=\"#C9D3DD\"/><path d=\"M0 46h120v28a10 10 0 0 1-10 10H10A10 10 0 0 1 0 74z\" fill=\"#8D99A6\"/><rect x=\"36\" y=\"42\" width=\"50\" height=\"28\" rx=\"4\" fill=\"#4B535D\"/><path d=\"M44 47v18M52 47v18M60 47v18M68 47v18M76 47v18\" stroke=\"#2A2F36\" stroke-width=\"3.2\" stroke-linecap=\"round\"/><g transform=\"translate(46 60) rotate(25) scale(0.62)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#D9822B\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(58 63) rotate(-40) scale(0.62)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#E3A32C\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(70 59) rotate(70) scale(0.62)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#B5651D\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(78 64) rotate(-15) scale(0.55)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#9AA63A\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(98 74) rotate(40) scale(0.5)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#D9822B\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(20 70) rotate(-60) scale(0.5)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#E3A32C\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><rect x=\"29\" y=\"35\" width=\"64\" height=\"42\" rx=\"4\" fill=\"none\" stroke=\"#f1b81a\" stroke-width=\"4\"/></svg><b><em>①</em> 탐지 · 어디에 있나</b><span>사진에서 빗물받이 자리에 네모를 쳐요</span><strong>107장 중 102장에서 찾음</strong></div>\n      <i class=\"arr\" aria-hidden=\"true\">↓ 네모 안만 잘라서</i>\n      <div class=\"fl\"><svg viewBox=\"0 0 120 84\" aria-hidden=\"true\"><rect x=\"0\" y=\"0\" width=\"120\" height=\"84\" rx=\"10\" fill=\"#B9C0CA\"/><rect x=\"8\" y=\"8\" width=\"104\" height=\"68\" rx=\"7\" fill=\"#59616C\"/><rect x=\"15\" y=\"14\" width=\"6.5\" height=\"56\" rx=\"3.2\" fill=\"#2B3038\"/><rect x=\"27\" y=\"14\" width=\"6.5\" height=\"56\" rx=\"3.2\" fill=\"#2B3038\"/><rect x=\"39\" y=\"14\" width=\"6.5\" height=\"56\" rx=\"3.2\" fill=\"#2B3038\"/><rect x=\"51\" y=\"14\" width=\"6.5\" height=\"56\" rx=\"3.2\" fill=\"#2B3038\"/><rect x=\"63\" y=\"14\" width=\"6.5\" height=\"56\" rx=\"3.2\" fill=\"#2B3038\"/><rect x=\"75\" y=\"14\" width=\"6.5\" height=\"56\" rx=\"3.2\" fill=\"#2B3038\"/><rect x=\"87\" y=\"14\" width=\"6.5\" height=\"56\" rx=\"3.2\" fill=\"#2B3038\"/><rect x=\"99\" y=\"14\" width=\"6.5\" height=\"56\" rx=\"3.2\" fill=\"#2B3038\"/><path d=\"M8 46q26-10 52 0t52-2v25a7 7 0 0 1-7 7H15a7 7 0 0 1-7-7z\" fill=\"#6B4A2A\" opacity=\".5\"/><g transform=\"translate(24 50) rotate(20) scale(1.15)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#D9822B\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(42 58) rotate(-35) scale(1.15)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#B5651D\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(60 48) rotate(60) scale(1.15)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#E3A32C\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(80 60) rotate(-10) scale(1.15)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#8C5A2B\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(98 52) rotate(40) scale(1.15)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#C9712A\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(33 66) rotate(-60) scale(1.15)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#9AA63A\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(70 66) rotate(15) scale(1.15)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#D9822B\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g><g transform=\"translate(52 64) rotate(100) scale(1.15)\"><path d=\"M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z\" fill=\"#B5651D\"/><path d=\"M0-7V8\" stroke=\"rgba(60,35,10,.45)\" stroke-width=\"1\" stroke-linecap=\"round\"/></g></svg><b><em>②</em> 분류 · 얼마나 막혔나</b><span>잘라 낸 사진을 보고 상·중·하·덮개로 나눠요</span><strong>91장 중 62장이 사람과 일치</strong></div>\n    </div>\n    <p class=\"why2\">왜 둘로 나눠요? 길 사진에는 차·사람·건물도 같이 찍혀요. <b>빗물받이만 잘라서</b> 보면 등급을 더 정확히 매길 수 있어요.</p>\n    <div class=\"spec\">\n      <div><span>탐지 모델</span><b>YOLO11n</b></div>\n      <div><span>분류 모델</span><b>YOLO11s-cls</b></div>\n      <div><span>학습 장비</span><b>RTX 3060 Ti</b></div>\n    </div>\n  </section>\n\n  <section class=\"sc\">\n    <span class=\"sc-no\"><i>7</i>AI는 얼마나 잘 맞혀요?</span>\n    <div class=\"say\">\n      <div class=\"puri\" aria-hidden=\"true\"><div class=\"nod\"><span class=\"sp talk\"></span></div></div>\n      <p class=\"bub\">점검이 필요한 사진 <b>3장 중 2장</b>을 찾아내요.</p>\n    </div>\n    <div class=\"ai\" id=\"ai\"></div>\n    <p class=\"note\">시험 사진 107장 · 등급 일치는 전체 기준 62.6%</p>\n  </section>\n\n  <section class=\"sc\">\n    <span class=\"sc-no\"><i>8</i>찾기는 어떻게 배웠어요?</span>\n    <div class=\"say\">\n      <div class=\"puri\" aria-hidden=\"true\"><div class=\"nod\"><span class=\"sp talk\"></span></div></div>\n      <p class=\"bub\"><b>없는 사진</b>도 같이 보여 줬더니 더 잘 찾아요.</p>\n    </div>\n    <div class=\"steps\" id=\"det\"></div>\n  </section>\n\n  <section class=\"sc\">\n    <span class=\"sc-no\"><i>9</i>등급 매기기는 어떻게 배웠어요?</span>\n    <div class=\"say\">\n      <div class=\"puri\" aria-hidden=\"true\"><div class=\"nod\"><span class=\"sp idle\"></span></div></div>\n      <p class=\"bub\"><b>일곱 번</b> 배우면서 59장에서 <b>67장</b>까지 올랐어요.</p>\n    </div>\n    <div class=\"climb\" id=\"climb\" role=\"img\" aria-label=\"등급까지 맞힌 사진 수: 3차 59장, 5차 62장, 6차 64장, 7차 67장 (시험 사진 107장 중)\"></div>\n    <div class=\"hist\" id=\"hist\"></div>\n    <p class=\"note\">시험 사진 107장 중 등급까지 맞힌 수 · 1·2·4차는 재는 방법이 달라 참고만</p>\n  </section>\n\n  <section class=\"sc\">\n    <span class=\"sc-no\"><i>10</i>어떤 등급이 어려워요?</span>\n    <div class=\"say\">\n      <div class=\"puri\" aria-hidden=\"true\"><div class=\"nod\"><span class=\"sp point\"></span></div></div>\n      <p class=\"bub\">\"하\"는 거의 다 맞히고, <b>\"중\"이 제일 어려워요.</b></p>\n    </div>\n    <div class=\"hit\" id=\"hit\"></div>\n  </section>\n\n  <section class=\"sc\">\n    <span class=\"sc-no\"><i>11</i>시험은 공정했어요?</span>\n    <div class=\"say\">\n      <div class=\"puri\" aria-hidden=\"true\"><div class=\"nod\"><span class=\"sp cheer\"></span></div></div>\n      <p class=\"bub\"><b>시험 사진은 배울 때 쓰지 않았어요.</b></p>\n    </div>\n    <div class=\"fair\">\n      <div><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M5 12.5l4.5 4.5L19 7.5\"/></svg><b>시험 사진 107장</b><span>따로 보관</span></div>\n      <div><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M5 12.5l4.5 4.5L19 7.5\"/></svg><b>같은 신고 사진</b><span>함께 제외</span></div>\n      <div><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><path d=\"M5 12.5l4.5 4.5L19 7.5\"/></svg><b>정답은 사람이</b><span>팀이 직접 판정</span></div>\n      <div><svg viewBox=\"0 0 24 24\" aria-hidden=\"true\"><rect x=\"6\" y=\"11\" width=\"12\" height=\"9\" rx=\"2\"/><path d=\"M9 11V8a3 3 0 0 1 6 0v3\"/></svg><b>사진은 기기 안에서</b><span>전송 없음</span></div>\n    </div>\n  </section>"];
// ── 손질: 탐지·분류 비율, 찍는 요령, 자세히 보기(표) · 장면마다 제목만 보이고 누르면 아래로 펼쳐진다 ──
const TIP = (d, t) => `<div><svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>${t}</div>`;
const FIX = [
  ['<strong>107장 중 102장에서 찾음</strong>', '<strong><em>95.3%</em><span>107장 중 102장에서 찾음</span></strong>'],
  ['<strong>91장 중 62장이 사람과 일치</strong>', '<strong><em>68.1%</em><span>91장 중 62장이 사람과 일치</span></strong>'],
  ['<div>빗물받이를 가운데에</div>', TIP('<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="12" cy="12" r="2.6"/>', '가운데에')],
  ['<div>가까이서 크게</div>', TIP('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5M11 8.5v5M8.5 11h5"/>', '가까이 크게')],
  ['<div>밝을 때</div>', TIP('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8"/>', '밝을 때')],
  ['<div class="steps" id="det"></div>', '<div class="steps" id="det"></div>\n    <details class="more"><summary>자세히 보기</summary><div class="tw"><table class="tb" id="det-t"></table></div><p class="note">자리 정확도는 찾은 네모가 실제 자리와 맞는 정도(mAP50)예요. 잘못 찾음은 빗물받이가 없는 사진 37장에서 잰 값이에요.</p></details>'],
  ['<div class="hist" id="hist"></div>', '<div class="hist" id="hist"></div>\n    <details class="more"><summary>자세히 보기</summary><div class="tw"><table class="tb" id="cls-t"></table></div><p class="note">* 1·2·4차는 재는 방법이 달라 참고만 해요. 5차부터는 여러 번 배운 뒤 검증 점수로만 고르고, 시험 사진은 마지막에 한 번만 채점했어요.</p></details>'],
];
const opened = new Set(); // 펼쳐 둔 장면 번호 (탭을 오가도 그대로)
function shape(html) {
  for (const [a, b] of FIX) html = html.split(a).join(b);
  return html.replace(/<section class="sc">\s*<span class="sc-no"><i>(\d+)<\/i>([\s\S]*?)<\/span>([\s\S]*?)<\/section>/g, (m, n, t, body) => {
    const on = opened.has(n);
    return `<section class="sc${on ? ' open' : ''}"><button type="button" class="sc-h" data-sc="${n}" aria-expanded="${on}" aria-controls="sc-b${n}"><span class="sc-no"><i>${n}</i>${t}</span><svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button><div class="sc-b" id="sc-b${n}"${on ? '' : ' hidden'}>${body}</div></section>`;
  });
}
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('.pr .sc-h'); if (!b) return;
  const n = b.dataset.sc, sec = b.parentElement, body = sec.querySelector('.sc-b'), on = body.hidden;
  on ? opened.add(n) : opened.delete(n);
  body.hidden = !on; sec.classList.toggle('open', on); b.setAttribute('aria-expanded', String(on));
});
export const PURI_TABS = ['현황', 'AI 성능'];
/** 리포트 탭 본문 (i: 0 현황 · 1 AI 성능). 두 묶음을 모두 넣고 하나만 보인다 */
export function puriHtml(i) {
  return '<div class="pr-tabs" role="tablist">' + PURI_TABS.map((t, n) => `<button type="button" role="tab" data-key="rtab" data-id="${n}" aria-selected="${n === i}">${t}</button>`).join('') + '</div>' +
    PART.map((h, n) => `<div class="pr" role="tabpanel"${n === i ? '' : ' hidden'}>${shape(h)}</div>`).join('');
}
/** 그래프·그림 채우기 (puriHtml 을 화면에 넣은 뒤 한 번) */
export function mountPuri() {

  var $ = function (id) { return document.getElementById(id); };
  var h = function (tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

  // 등급: 사이트 리포트와 같은 값 (사진 1,069장)
  var G = [
    { k: 'high', n: '상', c: 228, m: '많이 막힘', a: '먼저 확인', f: 0.85 },
    { k: 'mid', n: '중', c: 152, m: '일부 막힘', a: '정기 점검', f: 0.45 },
    { k: 'low', n: '하', c: 538, m: '막힘 적음', a: '지켜보기', f: 0.1 },
    { k: 'cap', n: '덮개', c: 60, m: '덮개로 가려짐', a: '이유 확인', f: -1 },
    { k: 'unk', n: '판단 불가', c: 91, m: '알기 어려움', a: '다시 찍기', f: -2 }
  ];
  var TOTAL = 1069;
  var COL = { high: '#d0479a', mid: '#f1b81a', low: '#3a6fdc', cap: '#2c8a62', unk: '#8b91a1' };

  // 빗물받이 그림: 쇠살 위에 낙엽이 쌓인 정도 (상 = 거의 덮임, 중 = 절반쯤, 하 = 한두 장). 덮개 = 고무판, 판단 불가 = 흐린 사진
  var LEAF = ['#D9822B', '#B5651D', '#E3A32C', '#8C5A2B', '#C9712A', '#9AA63A'];
  var SPOT = {
    high: [[20,22,20],[38,18,-35],[57,24,60],[76,19,-10],[96,25,40],[27,40,-60],[46,38,15],[65,43,-25],[85,40,70],[103,46,-45],[18,58,35],[37,60,-15],[56,62,50],[75,60,-70],[94,64,10],[49,50,95],[70,30,120],[30,30,150]],
    mid:  [[24,50,20],[42,58,-35],[60,48,60],[80,60,-10],[98,52,40],[33,66,-60],[70,66,15],[52,64,100]],
    low:  [[92,62,25],[30,60,-40]]
  };
  function leaf(x, y, r, c, k) {
    return '<g transform="translate(' + x + ' ' + y + ') rotate(' + r + ') scale(' + k + ')"><path d="M0-9C7-7 7 6 0 9C-7 6-7-7 0-9Z" fill="' + c + '"/><path d="M0-7V8" stroke="rgba(60,35,10,.45)" stroke-width="1" stroke-linecap="round"/></g>';
  }
  function drain(g) {
    var s = '<svg viewBox="0 0 120 84" aria-hidden="true"><rect x="0" y="0" width="120" height="84" rx="10" fill="#B9C0CA"/><rect x="8" y="8" width="104" height="68" rx="7" fill="#59616C"/>';
    for (var i = 0; i < 8; i++) s += '<rect x="' + (15 + i * 12) + '" y="14" width="6.5" height="56" rx="3.2" fill="#2B3038"/>';
    if (g.f === -1) {   // 덮개: 고무판이 쇠살을 가림
      s += '<rect x="5" y="6" width="110" height="72" rx="6" fill="#3B4048"/><g stroke="#565C66" stroke-width="2">';
      for (var a = 0; a < 7; a++) s += '<path d="M' + (12 + a * 16) + ' 10v64"/>';
      s += '</g><rect x="5" y="6" width="110" height="72" rx="6" fill="none" stroke="#23272D" stroke-width="2"/>';
    } else if (g.f === -2) {   // 판단 불가: 어둡고 흐린 사진
      s += '<rect x="0" y="0" width="120" height="84" rx="10" fill="#1E2330" opacity=".72"/><text x="60" y="56" text-anchor="middle" font-size="42" font-weight="800" fill="#E6EAF2" font-family="sans-serif">?</text>';
    } else {
      var sp = SPOT[g.k] || [];
      if (g.k === 'high') s += '<rect x="8" y="8" width="104" height="68" rx="7" fill="#6B4A2A" opacity=".55"/>';   // 젖은 흙
      if (g.k === 'mid') s += '<path d="M8 46q26-10 52 0t52-2v25a7 7 0 0 1-7 7H15a7 7 0 0 1-7-7z" fill="#6B4A2A" opacity=".5"/>';
      for (var n = 0; n < sp.length; n++) s += leaf(sp[n][0], sp[n][1], sp[n][2], LEAF[n % LEAF.length], g.k === 'low' ? 0.85 : 1.15);
      if (g.k === 'high') s += '<rect x="60" y="50" width="16" height="5" rx="2" fill="#F1ECE2" transform="rotate(-20 68 52)"/><rect x="72" y="46.5" width="5" height="5" rx="1" fill="#D08A3C" transform="rotate(-20 68 52)"/>';   // 담배꽁초
    }
    return s + '</svg>';
  }
  G.forEach(function (g) {
    $('grades').appendChild(h('div', 'gr', drain(g) + '<span class="chip g-' + g.k + '">' + g.n + '</span><span class="m">' + g.m + '</span><span class="a">' + g.a + '</span>'));
    var seg = h('i', 'g-' + g.k, g.c / TOTAL > 0.12 ? g.n : ''); seg.style.flex = g.c + ' 1 0'; $('stack').appendChild(seg);
    $('leg').appendChild(h('div', '', '<span class="chip g-' + g.k + '">' + g.n + '</span><b>' + g.c.toLocaleString('ko-KR') + '장</b>' + (100 * g.c / TOTAL).toFixed(1) + '%'));
  });
  for (var i = 0; i < 10; i++) $('ten').appendChild(h('i', i < 4 ? 'on' : '', i < 4 ? '점검' : ''));

  // 월별 사진 수 (사이트 리포트의 선 그래프와 같은 값)
  var M = [['11', 2, "'25"], ['12', 44], ['1', 40, "'26"], ['2', 61], ['3', 133], ['4', 73], ['5', 156], ['6', 73], ['7', 65], ['8', 56], ['9', 61], ['10', 102], ['11', 132], ['12', 71]];
  var mx = 156;
  M.forEach(function (m) {
    var big = m[1] >= 100, col = h('div', 'mo' + (big ? ' big' : ''));
    var bar = h('i'); bar.style.height = Math.max(2, 100 * m[1] / mx * 0.88) + '%'; col.appendChild(bar);
    var lab = h('b', '', String(m[1])); lab.style.bottom = 'calc(' + Math.max(2, 100 * m[1] / mx * 0.88) + '% + 3px)'; col.appendChild(lab);
    $('months').appendChild(col);
    $('mlab').appendChild(h('span', big ? 'big' : '', m[0] + (m[2] ? '' : '')));
  });

  // 판단 불가 사유 (사진 91장)
  var IC = {
    q: '<svg viewBox="0 0 24 24"><path d="M9 9a3 3 0 1 1 4.5 2.6c-.9.5-1.5 1.2-1.5 2.4M12 18h.01"/></svg>',
    s: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/></svg>',
    w: '<svg viewBox="0 0 24 24"><path d="M3 9c3-3 6 3 9 0s6 3 9 0M3 15c3-3 6 3 9 0s6 3 9 0"/></svg>',
    m: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M4 8V4h4M20 8V4h-4M4 16v4h4M20 16v4h-4"/></svg>',
    n: '<svg viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>'
  };
  [['q', '등급을 정하기 어려움', 56], ['s', '빗물받이를 못 찾음', 24], ['w', '흔들림·흐림', 5], ['m', '너무 작게 찍힘', 4], ['n', '너무 어두움', 2]].forEach(function (r) {
    var row = h('div', 'wy', '<span class="e" aria-hidden="true">' + IC[r[0]] + '</span><span class="t">' + r[1] + '</span><span class="b"><i style="width:' + (100 * r[2] / 56) + '%"></i></span><span class="n">' + r[2] + '<em>장</em></span>');
    $('why').appendChild(row);
  });

  // AI 성능 (시험 사진 107장 · 사이트 리포트와 같은 값)
  function dots(ok, n) { var s = '<span class="dots" aria-hidden="true">'; for (var i = 0; i < n; i++) s += '<i' + (i < ok ? ' class="ok"' : '') + '></i>'; return s + '</span>'; }
  [['점검 필요한 사진 찾기', '54장 중 36장', dots(2, 3), '66.7'],
   ['"점검 필요" 판정이 맞은 비율', '39장 중 33장', dots(8, 10), '84.6'],
   ['등급까지 일치', '판단 가능한 91장 중 62장', dots(7, 10), '68.1']].forEach(function (r) {
    $('ai').appendChild(h('div', 'ar', '<div><span class="q">' + r[0] + '</span><span class="d">' + r[1] + '</span>' + r[2] + '</div><div class="pc">' + r[3] + '<em>%</em></div>'));
  });

  // 찾기(탐지) 학습 1~3차: 시험 사진 107장 중 찾은 수 (사이트 리포트와 같은 값)
  [[1, '있는 사진만 봄', 92], [2, '없는 사진도 섞음', 103], [3, '없는 사진 더 추가<u>지금</u>', 102]].forEach(function (r) {
    $('det').appendChild(h('div', 'st' + (r[0] === 3 ? ' now' : ''), '<span class="n">' + r[0] + '차</span><span class="w">' + r[1] + '</span><span class="v">' + r[2] + '<em>/ 107장</em></span><div class="b"><i style="width:' + (100 * r[2] / 107) + '%"></i></div>'));
  });
  // 등급 매기기(분류) 학습: 같은 방법으로 잰 3·5·6·7차만 막대로
  [[3, 59], [5, 62], [6, 64], [7, 67]].forEach(function (r) {
    var c = h('div', 'cl' + (r[0] === 7 ? ' now' : '')), hh = (r[1] - 50) / 17 * 78 + 20;
    var bar = h('i'); bar.style.height = hh + '%'; c.appendChild(bar);
    var b = h('b', '', r[1] + '장'); b.style.bottom = 'calc(' + hh + '% + 4px)'; c.appendChild(b);
    c.appendChild(h('span', '', r[0] + '차')); $('climb').appendChild(c);
  });
  [[1, '처음 배움', '참고만', 'ref'], [2, '다른 사진으로 배워 봄', '참고만', 'ref'],
   [3, '고르는 방법을 바로잡음', '59장', ''], [4, '3등급으로 줄여 봄', '참고만', 'ref'],
   [5, '여러 번 배움', '62장', ''], [6, '정답을 다시 매김', '64장', ''], [7, '정답을 한 번 더 다듬음<u>지금</u>', '67장', 'now']].forEach(function (r) {
    $('hist').appendChild(h('div', 'hi ' + r[3], '<span class="n">' + r[0] + '차</span><span>' + r[1] + '</span><span class="r">' + r[2] + '</span>'));
  });
  // 자세히 보기 표 (사이트 리포트의 학습 단계 표와 같은 값)
  var pc = function (a, b) { return (100 * a / b).toFixed(1) + '%'; };
  $('det-t').innerHTML = '<thead><tr><th>학습</th><th>한 일</th><th>찾은 사진</th><th>자리 정확도</th><th>잘못 찾음</th></tr></thead><tbody>' +
    [[1, '12월 17일', '빗물받이가 있는 사진 959장으로 첫 학습', 92, '94.3%', 0],
     [2, '12월 18일', '없는 사진 281장을 섞어, 없는 곳을 잘못 찾지 않게 함', 103, '95.0%', 0],
     [3, '12월 18일', '검수를 통과한 없는 사진 124장을 더 넣음', 102, '95.6%', 1]].map(function (r) {
      return '<tr' + (r[0] === 3 ? ' class="now"' : '') + '><th>' + r[0] + '차<small>' + r[1] + '</small></th><td class="w">' + r[2] + '</td><td><b>' + pc(r[3], 107) + '</b><small>' + r[3] + ' / 107장</small></td><td><b>' + r[4] + '</b></td><td>' + r[5] + '장<small>37장 중</small></td></tr>';
    }).join('') + '</tbody>';
  $('cls-t').innerHTML = '<thead><tr><th>학습</th><th>한 일</th><th>5등급 일치</th><th>점검 필요 발견</th></tr></thead><tbody>' +
    [[1, '12월 17일', '차량 시점 사진 959장으로 첫 학습', '61.7%*', '77.8%*', 'ref'],
     [2, '12월 17일', '신고 사진 287장으로 따로 학습', '78.0%*', '84.5%*', 'ref'],
     [3, '12월 17일', '시험 사진을 보지 않고 모델을 고르도록 바로잡음', [59, 107], [35, 54], ''],
     [4, '12월 18일', '상·중·하 3등급으로 줄여 학습해 봄', '–', '72.2%*', 'ref'],
     [5, '12월 21일', '설정을 손질하고 여러 번 학습해 검증 점수로 고름', [62, 107], [34, 54], ''],
     [6, '12월 21일', '학습 사진 959장의 정답을 다시 매김', [64, 107], [34, 54], ''],
     [7, '12월 21일', '학습 사진 959장의 정답을 한 번 더 다시 매김', [67, 107], [36, 54], 'now']].map(function (r) {
      var cell = function (v) { return typeof v === 'string' ? '<b>' + v + '</b>' : '<b>' + pc(v[0], v[1]) + '</b><small>' + v[0] + ' / ' + v[1] + '장</small>'; };
      return '<tr' + (r[5] ? ' class="' + r[5] + '"' : '') + '><th>' + r[0] + '차<small>' + r[1] + '</small></th><td class="w">' + r[2] + '</td><td>' + cell(r[3]) + '</td><td>' + cell(r[4]) + '</td></tr>';
    }).join('') + '</tbody>';
  // 등급별: 사람이 매긴 등급 중 AI가 같은 등급으로 본 사진 수 (시험 사진 107장)
  [['high', '상', 13, 18], ['mid', '중', 11, 32], ['low', '하', 36, 37], ['cap', '덮개', 2, 4], ['unk', '판단 불가', 5, 16]].forEach(function (r) {
    $('hit').appendChild(h('div', 'ht', '<span><span class="chip g-' + r[0] + '">' + r[1] + '</span></span><span class="b"><i style="width:' + (100 * r[2] / r[3]) + '%;background:' + COL[r[0]] + '"></i></span><span class="n">' + r[3] + '장 중 ' + r[2] + '장<em>' + Math.round(100 * r[2] / r[3]) + '%</em></span>'));
  });

}
