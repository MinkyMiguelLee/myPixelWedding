# 방명록 서버 저장 구조 (Netlify Functions + Netlify Blobs)

## 폴더 구조 (이 구조 그대로 사이트 루트에 있어야 함)
```
pixel-wedding/
├─ index.html                 ← 청첩장 (프론트)
├─ images/                    ← 사진
├─ netlify.toml               ← publish="." / functions="netlify/functions"
├─ package.json               ← dependencies: @netlify/blobs
└─ netlify/functions/
   └─ guestbook.mjs           ← API (GET/POST/DELETE /api/guestbook)
```

## 데이터 흐름
브라우저 → `/api/guestbook` → Function(guestbook.mjs) → Netlify Blobs(store `wedding`, key `guestbook.json`)
- GET: 전체 하객 목록 (삭제 토큰 해시는 제외)
- POST: 이름/메시지/캐릭터 검증 후 저장, 서버가 위치(position)를 배정, 본인용 deleteToken 1회 반환
- DELETE /api/guestbook/:id: `Authorization: Bearer <deleteToken>` 일치 시에만 삭제 (토큰은 작성 기기 localStorage 에 저장)
- 관리자 삭제: 방명록 구경 화면 메시지 상자 오른쪽 위 희미한 ♥ → 비밀번호. Netlify 환경변수 `GUESTBOOK_ADMIN_PASSWORD` 와 같아야 한다. 확인은 `POST /api/guestbook/auth` 이고, 삭제는 `Authorization: Bearer master:<비밀번호의 SHA-256 hex>` 이다. 비밀번호는 저장소에 넣지 않는다.
- 동시 작성 충돌은 etag 낙관적 락(최대 5회 재시도)으로 처리, 최대 300명

## 배포 방법 (중요)
**드래그&드롭 배포는 Functions 를 배포하지 않습니다.** 아래 둘 중 하나로 배포하세요.
1. GitHub 연동: 이 폴더를 저장소에 push → Netlify "Import from Git" (Build command 비움, Publish directory `.`). 빌드 시 package.json 의 의존성이 자동 설치됩니다.
2. Netlify CLI: `npm i` → `npx netlify-cli deploy --prod` (처음엔 `netlify link`로 기존 사이트 연결)

## 배포 체크리스트 (관리자 삭제 / 502 방지)
1. 수정한 파일을 **반드시 커밋 후 push** (`git add -A && git commit -m "fix guestbook" && git push`). 커밋되지 않은 수정은 Netlify 에 배포되지 않는다.
2. Netlify → Site configuration → Environment variables 에 `GUESTBOOK_ADMIN_PASSWORD` 추가 (Functions 범위 포함).
3. **환경변수는 추가/변경 후 새로 배포(Deploys → Trigger deploy → Deploy site)해야 함수에 반영된다.**
4. 확인: `/api/guestbook` 이 `{"guests":[...]}` 를 반환하는지, 방명록 저장 시 502 가 없는지.
- 삭제 API 응답: 성공 200 / 권한 없음 403 / 이미 없는 글 404. 함수 내부 예외는 502 대신 `500 {"error":"server"}` 로 응답하고 Netlify 함수 로그에 원인이 남는다.
- BGM: 우측 상단 ♪ 버튼을 누르면 팝업이 열리고 BGM ON/OFF 와 볼륨 슬라이더(0~100)를 조절한다. 바깥을 누르거나 Esc 로 닫는다. 볼륨은 기기에 저장된다. (iOS Safari 는 시스템이 YouTube 음량 조절을 막아 슬라이더가 동작하지 않을 수 있다 — 기기 음량 버튼 사용)

## 확인
- `https://사이트주소/api/guestbook` 접속 → `{"guests":[]}` 가 보이면 정상
- 사이트 대시보드 → Blobs 에서 `wedding` 스토어의 `guestbook.json` 확인 가능
- API 가 없으면(로컬 파일로 열기 등) 자동으로 브라우저 localStorage 데모 모드로 동작합니다.
