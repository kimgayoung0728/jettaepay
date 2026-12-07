# 제때페이 (JettaePay)

> **재촉 없는 월급날, 월급 잘 주는 사장님이 손해 보지 않도록**
> 알바생 위치 인증 출퇴근부터 주휴수당 자동 계산, 월급날 정시 지급 및 사장님 지정 카드 결제일 유연 정산까지 연결하는 소상공인 급여 자동 정산 웹 앱(PWA)입니다.

---

## 1. 라이브 데모 및 배포 주소

* **서비스 메인 (온보딩 및 1분 바로 체험):** https://kimgayoung0728.github.io/jettaepay/
* **사장님 화면 (독립 체험):** https://kimgayoung0728.github.io/jettaepay/owner.html
* **알바생 화면 (독립 체험):** https://kimgayoung0728.github.io/jettaepay/worker.html
* **사장님 급여 결제 (토스페이먼츠 v2 테스트 연동):** https://kimgayoung0728.github.io/jettaepay/pay.html
* **2대 기기 실시간 양방향 동기화 시연 모드:**
  * 사장님 기기: `https://kimgayoung0728.github.io/jettaepay/owner.html?sync=on`
  * 알바생 기기: `https://kimgayoung0728.github.io/jettaepay/worker.html?sync=on`
* **Phase 1 알바생 공고 Split A/B 테스트 페이지:** https://kimgayoung0728.github.io/jettaepay/ab.html
* **공개 데이터베이스 (Google Sheets):** https://docs.google.com/spreadsheets/d/1m4UmBaDKbjwpJXB9SDbTx3UFtsN-0G2uyHguvfuQLPM/edit?usp=sharing

---

## 2. 프로젝트 배경 및 문제 정의

* **문제 상황:** 소상공인 매장에서 알바생은 월급날이 지나도 사장님에게 직접 월급을 재촉해야 하는 심리적 부담을 겪고, 성실하게 월급을 제때 주는 사장님은 구인 공고에서 '급여 확실'이라고 적어도 다른 매장과 차별화되지 못합니다.
* **핵심 해결책:** 출퇴근 기록을 위치 기반으로 투명하게 공유하고, 주휴수당 포함 급여 명세를 월급날 3일 전 자동 생성하며, 월급날에는 시스템이 정시에 지급(모의 지급)하고 사장님은 본인이 지정한 카드 결제일에 유연하게 정산하는 구조를 구현했습니다.

---

## 3. 핵심 기능 (Core Features)

1. **매장 반경 100m 위치 인증 출퇴근 (GPS + 하버사인 공식)**
   * 브라우저 Geolocation API로 현재 좌표를 받아 매장 좌표와의 직선 거리를 하버사인(Haversine) 공식으로 계산하고, 반경 100m 이내 여부를 판정해 `tab_work` 시트에 기록합니다. (실내 시연을 위한 매장 위치 보정 버튼 포함)
2. **사장님 / 알바생 양방향 실시간 요청 및 다중 월 스케줄 관리**
   * 알바생은 추가 근무, 근무 기록 수정, 예정 일정 변경(서술식), 일반 요청, 근무 종료 요청을 보낼 수 있습니다.
   * `?sync=on` 시연 모드에서는 5초 주기로 `tab_work` 및 `tab_request`를 동기화하여, 사장님 승인/반려(사유 포함) 및 스케줄 변경 사항이 상대방 기기 상단 인앱 알림 배너와 달력/요청함에 자동 반영됩니다.
   * 2026년 10월부터 2027년 3월 이후까지 모든 월 이동과 고정 스케줄 자동 생성을 지원합니다.
3. **자동 정산 사이클 시연 (시연용 타임머신)**
   * 설정 탭의 시연용 타임머신으로 `D-3 명세 생성(주휴수당 포함)` -> `D-1 무응답 자동 승인` -> `D-day 모의 지급` -> `결제일 결제 알림` 흐름과 이메일 알림(`MailApp`)을 즉시 확인할 수 있습니다.
4. **토스페이먼츠 v2 공식 결제위젯 연동 (테스트 모드)**
   * `pay.html`에서 토스페이먼츠 v2 표준 SDK 테스트 키(`test_gck_docs_...`)로 실제 결제창 호출 및 결제 완료 영수증, `tab_pay` 시트 적재까지 연동했습니다. (실제 금액은 청구되지 않습니다.)
5. **모바일 PWA 환경 및 행동 데이터 트래킹**
   * `manifest.json` 및 `100dvh` 레이아웃을 적용해 iOS Safari / Android Chrome에서 '홈 화면에 추가' 시 앱처럼 실행됩니다.
   * UTM 파라미터 유지, 페이지별 체류 시간(`stay_10s`, `stay_30s`, `stay_60s`), 버튼 클릭 이벤트, 설정 탭 정식 출시 알림 이메일 신청(앞 2글자 외 마스킹 처리)이 `tab_event` 시트에 자동 수집됩니다.

---

## 4. 기술 스택 및 아키텍처

| 구분 | 기술 및 서비스 |
| :--- | :--- |
| **Frontend** | HTML5, CSS3 (Tailwind CSS CDN), Vanilla JavaScript, PWA (`manifest.json`) |
| **Location** | Browser Geolocation API, Haversine Distance Formula (100m radius) |
| **Backend / API** | Google Apps Script Web App (`doGet` REST-style JSON API, `MailApp`) |
| **Database** | Google Sheets (`tab_store`, `tab_worker`, `tab_work`, `tab_pay`, `tab_request`, `tab_event`, `tab_ab`) |
| **Payment** | Toss Payments v2 Standard SDK (Test Client Key, 실제 청구 없음) |
| **Hosting** | GitHub Pages (`kimgayoung0728.github.io/jettaepay`) |

---

## 5. 폴더 및 파일 구조

```text
jettaepay/
├── index.html        # 진입점, 역할 선택, 당근 스타일 5단계 온보딩 및 1분 바로 체험
├── owner.html        # 사장님 앱 (홈 요약, 요청 승인/반려, 알바생 관리, 다중 월 달력, 설정/타임머신)
├── worker.html       # 알바생 앱 (GPS 출퇴근, 급여 영수증, 다중 월 달력, 요청함, 설정/타임머신)
├── pay.html          # 사장님 급여 결제 페이지 (토스페이먼츠 v2 결제위젯 테스트 연동)
├── ab.html           # Phase 1 알바생 공고 50:50 무작위 Split A/B 테스트 페이지
├── manifest.json     # 모바일 PWA 설치(홈 화면에 추가) 매니페스트
└── README.md         # 프로젝트 소개 및 실행 가이드
```

*(보안상 구글 시트 URL과 알림 수신 이메일이 포함된 `Code.gs` 백엔드 원본은 공개 저장소에 포함하지 않고 Apps Script 웹 앱으로 배포해 연동했습니다.)*

---

## 6. 로컬 실행 및 평가자 시연 가이드

### A. 웹 브라우저에서 바로 실행 (설치 불필요)
1. [제때페이 메인](https://kimgayoung0728.github.io/jettaepay/)에 접속합니다.
2. 로그인 없이 하단의 **[사장님 바로 체험]** 또는 **[알바생 바로 체험]**을 클릭합니다.
3. 모바일에서 앱처럼 보려면 브라우저 공유 메뉴에서 **홈 화면에 추가**를 선택합니다.

### B. 로컬 PC에서 실행하기
```bash
git clone https://github.com/kimgayoung0728/jettaepay.git
cd jettaepay
# Python 내장 서버 또는 VS Code Live Server로 실행
python3 -m http.server 8000
```
브라우저에서 `http://localhost:8000`으로 접속합니다. (별도 환경변수 설정 없이 테스트용 Apps Script 백엔드와 토스페이먼츠 테스트 키가 연결되어 즉시 동작합니다.)

### C. 핵심 시나리오 2분 시연 순서
1. **2대 기기(또는 탭 2개) 열기:** 한쪽은 `owner.html?sync=on`, 다른 한쪽은 `worker.html?sync=on`을 엽니다.
2. **출퇴근 및 요청 연동:** 알바생 화면에서 **[출근하기]**(위치 인증) 또는 요청함에서 **[추가 근무 요청]**을 보냅니다. -> 5초 내 사장님 화면 상단에 알림 배너가 뜨고 목록에 추가됩니다.
3. **사장님 승인 및 달력 반영:** 사장님 화면에서 해당 요청을 **[승인]**하거나 달력에서 일정을 수정합니다. -> 5초 내 알바생 화면에 알림 배너가 뜨고 요청함/달력에 반영됩니다.
4. **자동 정산 및 결제 시연:** 사장님 **[설정] -> [시연용 타임머신]**에서 `D-3 명세 생성` -> `D-1 자동 승인` -> `D-day 모의 지급` -> `결제일 결제 알림`을 눌러 `pay.html`에서 토스페이먼츠 테스트 결제를 완료합니다.

---

## 7. 검증 실험 요약 (Phase 1 & Phase 2)

* **Phase 1 (알바생 공고 50:50 Split A/B 테스트, `tab_ab`):**
  * 에브리타임 유입 정제 표본 110명(A그룹 일반 공고 56명, B그룹 제때페이 사용 매장 배지 54명) 분석 결과, B그룹 지원 클릭률이 **22.2%(12/54)**로 A그룹 **8.9%(5/56)** 대비 **2.5배** 높았으며 단측 피셔 정확검정 기준 통계적으로 유의했습니다(**p = 0.0472**).
* **Phase 2 (A/B 증거 기반 사장님 유입 및 MVP 체험 검증, `tab_event`):**
  * Phase 1 결과(2.5배 상승)를 근거로 인스타그램 타겟 광고(`utm=insta_ad2`) 및 자영업자 채널에 MVP 체험 링크를 배포해 실제 체험 전환율, 체류 시간, 정식 출시 알림 신청을 측정합니다.

---

## 8. 한계 및 향후 계획

* **금융 라이선스 제약:** 실제 계좌 송금(지급 대행)과 카드 자동결제(빌링)는 전자금융업 라이선스 및 사업자 계약이 필요하므로, 본 MVP에서는 토스페이먼츠 테스트 결제창 연동 및 모의 지급 기록으로 구현했습니다.
* **백그라운드 푸시 제약:** 현재 실시간 알림은 앱 실행 중 5초 주기 동기화 인앱 배너 및 이메일 알림으로 동작하며, 정식 출시 시 Firebase Cloud Messaging(FCM) 기반 OS 네이티브 푸시로 확장할 예정입니다.
