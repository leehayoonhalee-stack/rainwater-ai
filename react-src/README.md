# 달빗 React 섬

홈 지도(핀 클러스터)와 리포트 세부 항목 칩(젤리 라디오)을 만드는 React 소스입니다. 사이트는 빌드 없는 정적 페이지라서, 아래 명령으로 만든 결과물을 `../react/`에 두고 그대로 커밋합니다.

```
cd react-src
npm install
npm run build
```

- `src/PinCluster.jsx`, `src/JellyRadio.jsx`: 제공받은 컴포넌트를 옮긴 것입니다(한국어 문구, 지도 마커용 조정).
- `src/HomeMap.jsx`: 확대·이동이 되는 성동구 지도와 핀 상세 카드.
- 진입점: `src/home-map.jsx`(홈), `src/report-chips.jsx`(리포트).
- 홈 지도 자료 준비·핀 연결은 `../miniature.js`, 리포트 연결은 `../report-select.js`가 맡습니다.
