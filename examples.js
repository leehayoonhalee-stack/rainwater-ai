// 미리 판정해 둔 예시: 성동구 신고 사진 중 등급이 잘 보이는 사진 몇 장을 골라, data/seongdong.json 에 저장된
// 판정 결과(등급·확률·빗물받이 상자·위험 점수)를 그대로 보여 준다. 판정 모델을 받지 않으므로 바로 뜬다.
// 사진은 미리 보기 이미지(data/thumbs/)가 있는 것 중에서 골랐다 (밝고 빗물받이가 화면 가운데에 크게 보이는 것).
import { el, GRADES, chip } from './ui.js';
import { loadSd, DASH_ACTION } from './dash.js';

/** 고른 사진 (파일 이름 = data/seongdong.json 의 f). 판정 값은 파일에서 읽는다 */
const PICKS = [
  { f: '20260921_신고2170_처리결과_01.jpg', title: '낙엽이 쌓여 막힘' },
  { f: '20260929_신고2197_처리결과_02.jpg', title: '일부 막힘' },
  { f: '20261006_신고2229_처리결과_01.jpg', title: '덮개를 씌움' },
  { f: '20260226_신고1311_처리결과_02.jpg', title: '둥근 맨홀 뚜껑' },
];
const KIND = { '신고당시': '신고 당시 사진', '처리결과': '처리 결과 사진' };

let exP = null;
/** 예시 목록: [{ rec(지도 기록), title, result(renderResult 에 넘길 판정 기록) }] */
export function loadExamples() {
  if (!exP) {
    exP = loadSd().then((sd) => PICKS.map((pk) => {
      const r = sd.recs.find((x) => x.f === pk.f.normalize('NFC'));
      if (!r || !r.thumb) return null;
      const unknown = r.key === 'unknown';
      return {
        rec: r, title: pk.title,
        result: {
          gradeKey: r.key, grade: GRADES[r.key].name, prob: unknown ? null : r.p, probs: null, gated: unknown,
          reasons: unknown ? (r.whys && r.whys.length ? r.whys : []) : [], risk: { level: r.lvl, score: r.risk },
          detConf: r.dc != null ? r.dc : 0, bbox: r.box, thumb: r.thumb, ms: null,
        },
        kind: KIND[r.k] || '',
      };
    }).filter(Boolean));
    exP.catch(() => { exP = null; });
  }
  return exP;
}

/** 예시 고르기 단추 줄. onPick(example, button) */
export function renderExampleStrip(box, list, onPick) {
  box.replaceChildren();
  for (const ex of list) {
    const b = el('button', `exb c-${ex.rec.key}`); b.type = 'button';
    b.setAttribute('aria-pressed', 'false');
    b.setAttribute('aria-label', `예시: ${ex.title}. 판정 ${GRADES[ex.rec.key].name}, ${DASH_ACTION[ex.rec.key]}. 누르면 판정 결과를 봅니다`);
    const fig = el('span', 'exf');
    const img = el('img'); img.src = ex.rec.thumb; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
    fig.appendChild(img);
    fig.appendChild(chip(ex.rec.key));
    b.appendChild(fig);
    b.appendChild(el('span', 'ext', ex.title));
    b.addEventListener('click', () => {
      for (const x of box.querySelectorAll('.exb')) x.setAttribute('aria-pressed', String(x === b));
      onPick(ex, b);
    });
    box.appendChild(b);
  }
}
