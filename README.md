# 엔트리 바이브코딩

원하는 작품을 한두 문장으로 설명하면 AI 코딩 도우미가 이 저장소에서 엔트리 작품 파일(`.ent`)을 만듭니다. 완성된 파일을 편집기에서 열면 그림과 블록을 직접 고칠 수 있습니다.

[복사할 요청과 설치 안내](https://xn--o01b54khubg9qb1j.xn--oy2b95t44j.org/) · [영상으로 따라 하기](https://www.youtube.com/watch?v=BsLaQeJpaKE) · [AI 도우미 작업 지침](AGENTS.md) · [기술 자료](knowledge/README.md)

## 처음이라면

1. 빈 폴더를 AI 코딩 도우미에서 열고 안내 페이지의 **환경 준비** 문구를 붙여 넣으세요. 도우미가 내려받은 `entry-vibe-coding` 폴더 안에 `AGENTS.md`와 `CLAUDE.md`가 있습니다.
2. 준비가 끝나면 그 폴더에서 **게임 만들기** 예시를 붙여 넣거나 직접 설명하세요. 예를 들어 “빗방울을 누르면 서로 다른 음이 나는 악기를 만들어 줘. 소리가 날 때마다 물결이 퍼지면 좋겠어.”처럼 요청할 수 있습니다.
3. 답변에서 마지막 `.ent` 파일과 조작법을 찾으세요. 로컬 편집기나 [엔트리 오프라인](https://playentry.org/download/offline)에서 열어 실행해 보세요. 로컬 편집기, 공식 오프라인 앱, 공식 웹은 버전과 지원 기능에 차이가 있습니다.

다음 대화에서도 같은 저장소 폴더를 여세요. “빗방울 악기에 낮은 음을 하나 더 넣어 줘. 이전 파일은 남겨 줘.”처럼 어느 작품에서 무엇을 바꿀지 알려 주세요. 소스와 이전 파일을 보관하면 수정 전후를 비교할 수 있습니다.

**AI 도우미**는 새로 받은 직후 [AGENTS.md](AGENTS.md)와 [CLAUDE.md](CLAUDE.md)를 직접 읽으세요. 영상에서 말하는 제작 사이클, 검증 사다리와 `play-check`가 그곳에 있습니다.

## 직접 설치하기

Node 22 권장(최소 20.9), npm, Git, tar가 필요합니다. 이미 저장소를 받았다면 해당 폴더에서 세 번째 줄부터 실행하세요. Windows PowerShell에서 실행 정책 오류가 나면 `npm.cmd`와 `npx.cmd`를 쓰세요.

```sh
git clone https://github.com/205sla/entry-vibe-coding.git
cd entry-vibe-coding
npm install
npm run setup
npx playwright install chromium
npm run verify:setup
```

`setup`은 빌드된 엔트리 엔진과 편집기 파일을 내려받습니다. 다른 저장소를 옆에 둘 필요가 없습니다. `verify:setup`은 이 폴더의 패키지가 `package.json`의 요구 버전에 맞는지 먼저 검사합니다. 이어서 브라우저에서 편집기를 열고 기존 예제의 공과 패들이 움직이는지 확인합니다. [다운로드·글꼴·브라우저 문제 해결](knowledge/17-cold-clone.md)

직접 편집하려면 `npm start`를 실행하고 [로컬 편집기](http://localhost:3000/editor.html)에서 **파일 열기**를 누르세요. 정지한 뒤 **내 컴퓨터에 저장**으로 새 파일을 받고 다시 열어 보세요. 자동 검사는 자체 서버를 열고 닫으므로 따로 `npm start`를 실행할 필요가 없습니다.

## 작은 작품 하나 만들어 보기

[엽서 소스](examples/postcard/spec.mjs)는 마우스로 편지를 누르면 문장이 바뀌고 다시 누르면 첫 쪽으로 돌아오는 예제입니다. [검사 파일](examples/postcard/check.mjs)에서 클릭과 두 문장을 어떻게 확인하는지 볼 수 있습니다.

```sh
node tools/make-ent.mjs examples/postcard/spec.mjs --next
node tools/check-project.mjs examples/postcard/postcard_001.ent examples/postcard/check.mjs --roundtrip
```

두 번째부터는 첫 명령이 출력한 새 번호를 쓰세요. 검사한 파일의 해시, 실제 입력, 관찰한 값, 화면과 저장본이 `test-results/projects/` 아래 실행별 폴더에 남습니다. `.mjs`는 실행 코드이므로 본인이 작성했거나 내용을 확인한 파일만 사용하세요.

## 언제 어떤 검사를 할까요?

| 작업 | 확인할 내용 |
|---|---|
| 처음 설치, 업데이트, 설치 복구 | `npm run verify:setup`으로 설치와 예제 조작을 확인합니다. |
| 한 작품을 만들거나 수정 | `--next`가 구조를 검사합니다. `play-check`로 움직임을 관찰하고, [작품별 검사](knowledge/05-host-editor.md#작품별-입력-검사)로 실제 입력과 결과를 대조합니다. |
| 생성기, 호스트, 공용 도구 변경 | `npm run verify`로 구조, lint, 링크, 브라우저, 런타임 검사를 실행합니다. [전체 검사와 CI](knowledge/17-cold-clone.md#재발-방지-검사) |

업데이트 전에는 `git status --short --branch`로 현재 브랜치와 작업 중인 파일을 확인하세요. 작업이 없는 `main`에서만 `git pull --ff-only`로 받아 위 설치·확인을 반복하세요. 작업 중인 파일이 있거나 병합이 필요하면 그대로 보존하고 새 폴더에 최신판을 받는 방법도 있습니다.

## 제작할 때 찾아볼 곳

- [제작과 검증 순서](CLAUDE.md) · [블록 함수](tools/lib/spec-dsl.mjs) · [짧은 예제 모음](tests/fixtures/README.md)
- [오브젝트와 그림](knowledge/03-objects-and-assets.md) · [블록과 함수](knowledge/04-script-and-blocks.md) · [소리 확인](knowledge/15-audio-verification.md)
- [편집기와 테스트](knowledge/05-host-editor.md) · [실행 중 주의점](knowledge/07-runtime-quirks.md) · [기술 자료 목차](knowledge/README.md)

## 엔트리 원본(entryjs)

엔진 배포본은 직접 빌드하거나 수정하지 않습니다. [설치 스크립트](scripts/setup.mjs)가 파일을 구성하고 [편집기 호스트](public/js/editor.js)가 부팅과 프로젝트 교체를 맡습니다. [서버](server.js)는 파일을 읽고 내보내며 프로젝트별 그림과 소리를 제공합니다. [검사 도구](tools/lib/editor-harness.mjs)는 실제 파일 열기와 저장을 사용합니다.

## 라이선스

이 저장소의 코드·문서와 저장소 도구로 만든 그림·소리는 [MIT 라이선스](LICENSE)로 배포합니다. 커서, 회귀 검사용 `known-good.ent`, `npm run setup`이 받는 엔트리 엔진과 모듈 등 출처나 조건이 다른 파일은 [NOTICE.md](NOTICE.md)에서 확인하세요.
