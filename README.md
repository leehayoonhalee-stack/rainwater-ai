# 달빗 · 달리는 빗물받이

노면청소차 카메라로 빗물받이 막힘을 찾아, 비 오기 전에 막힌 곳부터 청소하게 돕는 시연 사이트입니다. (팀 물2수, 제13회 대학생 물환경 정책·기술 공모전 본선)

- 사이트: https://leehayoonhalee-stack.github.io/rainwater-ai/
- 발표용 QR 화면: https://leehayoonhalee-stack.github.io/rainwater-ai/#qr

## 구성
- 정적 웹(빌드 없음). 판정은 브라우저 안에서 onnxruntime-web 으로 하며, 사진은 서버로 보내지 않습니다.
- 학습한 모델 파일은 `models/det_dyn.b64.txt`, `models/cls.b64.txt` 에 두면 그대로 쓰입니다. (모델이 없으면 판정만 안 되고 나머지 화면은 동작)
- 개발용: 주소 끝에 `?mock=1` 을 붙이면 모델 없이 가짜 판정이 나옵니다.

## 라이선스·출처
- 검출 모델은 Ultralytics YOLO11 로 학습했으며 AGPL-3.0 을 따릅니다. 이 저장소의 코드와 모델 파일도 AGPL-3.0 으로 공개합니다.
- 행정구역 경계: vuski/admdongkor (통계청 SGIS, 공공누리 제1유형 출처표시)
- 도로: © OpenStreetMap contributors (ODbL)
- 신고 사진: 성동구 간편신고 지도(map.sd.go.kr) 공개 신고 사진. 신고인 개인정보는 담지 않았습니다.
- 강수량: Open-Meteo (CC BY 4.0)
- 글꼴: Pretendard Variable (orioncactus/pretendard 공식 릴리스 v1.3.9 의 `web/variable/woff2/PretendardVariable.woff2`, 수정하지 않은 원본 약 2.06MB). SIL Open Font License 1.1 · 예약 글꼴 이름 "Pretendard". 라이선스 전문: `fonts/OFL.txt`. 이 이름을 유지하려고 글자를 덜어 내지(서브셋) 않고 원본 그대로 씁니다.
