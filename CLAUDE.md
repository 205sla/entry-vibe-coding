# 엔트리 작품 제작

먼저 요청이 **환경 준비**, **새 작품**, **기존 작품 수정** 중 어디에 해당하는지 확인한다. 준비만 맡았으면 예제 검사 후 멈춘다. 제작을 맡았으면 최종 `.ent`를 만들고 요청대로 동작하는지 확인한다. 명령은 이 저장소 루트에서 실행한다.

## 환경 준비

처음 설치하거나 필요한 파일이 없을 때만 한다. `node -v`, `npm -v`, `git --version`으로 확인한다. Node 22 권장, 최소 20.9. 기존 도구를 보존하고 교체가 필요하면 먼저 묻는다. PowerShell에서 실행 정책에 막히면 `npm.cmd`와 `npx.cmd`를 쓴다. 다운로드·캐시 쓰기·브라우저 실행에 권한이 필요하면 해당 명령의 승인을 요청한다.

```sh
npm install
npm run setup
npx playwright install chromium
npm run verify:setup
```

마지막 명령은 구조 검사, 편집기 부팅 1건, 기존 예제의 실제 조작을 확인한다. 실패한 단계는 오류를 고치고 다시 실행한다. [설치 문제와 재검사](knowledge/17-cold-clone.md)

## 제작 사이클

1. **먼저 성공 조건을 적는다.** 예를 들어 버튼을 누르면 다음 쪽이 보이고, 다시 누르면 첫 쪽으로 돌아와야 한다. 성공과 실패를 각각 입력으로 재현한다. 점수가 있으면 한 번 성공할 때 변한 양을 잰다. 횟수 제한은 직전·해당 시점·그 뒤를 모두 본다. 순서가 중요하면 실제로 보여 준 순서를 읽어서 따라 한다. 수정할 때는 이전 최종본과 소스를 찾아 바꿀 조건과 유지할 동작을 나눈다.
2. **`games/작품명/spec.mjs`와 작품별 검사를 작성한다.** 실행 가능한 최소 예시는 [엽서 소스](examples/postcard/spec.mjs)와 [클릭 검사](examples/postcard/check.mjs)다. 필요한 부분만 참고한다. 장면, 구성, 그림, 알고리즘, 검사 도구는 자유롭게 고른다. [기존 그림·직접 그린 SVG·생성 이미지](knowledge/03-objects-and-assets.md) 중 쓸 수 있는 방식으로 완성한다.
3. **새 번호로 만든다.** 아래 `demo`를 실제 폴더명으로 바꾼다. `--next`는 정적 검사 후 다음 번호를 만든다. 기존 `.ent`와 증거는 보존한다. 폴더에 쓸 수 없다면 실제 오류나 명시된 권한 제한을 확인하고 필요한 승인을 요청한다.
4. **출력된 정확한 파일을 실행한다.** 관찰만 필요하면 `play-check`, 규칙을 확인할 때는 작품별 검사를 쓴다. 사용자가 지정한 검사도 실행한다. 실패하면 해당 동작을 고치고 새 번호로 다시 만든 뒤 변경한 동작과 기존 동작을 재검사한다.

```sh
node tools/make-ent.mjs games/demo/spec.mjs --next
node tools/play-check.mjs games/demo/demo_001.ent
node tools/check-project.mjs games/demo/demo_001.ent games/demo/check.mjs --roundtrip
```

`check.mjs`는 직접 작성한다. [입력·상태·화면·소리 검사법](knowledge/05-host-editor.md#작품별-입력-검사)을 참고한다. `verify.mjs`나 별도 도구로 같은 근거를 남겨도 된다. 작품이 짧으면 입력과 결과를 몇 줄로 검사하고, 장면·복제본·시간 조건이 많으면 실패·재시도·재진입까지 나눠 검사한다. 재시작 직후의 화면과 상태를 맨 처음과 비교한다.

## 자주 틀리는 곳

- 시작 버튼으로 처음 실행할 때는 `when.run()`을 쓴다. `when.sceneStart()`는 [장면을 전환할 때](knowledge/04-script-and-blocks.md#장면-전환) 실행된다.
- 무대 가운데는 (0, 0), x는 오른쪽으로 −240~240, y는 위쪽으로 −135~135다. 낙하는 `moveY(-3)`, 위치는 `coord('self', 'x')`로 읽는다. 표시 변수는 좌표를 생략하면 자동으로 배치된다. 직접 쓸 때는 y 방향이 반대다. `displayVariable('n', '개수', { stageX: -220, stageY: 110 })`은 왼쪽 위에 놓인다.
- `objects` 앞쪽이 위에 그려진다. 배경은 맨 뒤에 둔다. `show()`는 그 블록을 실행한 대상만 보인다. 스프라이트는 `obj`의 `stageWidth: 32`로 무대에서 보일 폭을 정할 수 있다. `textBox('label', '안녕', { x: 0, width: 220, align: 'left' })`에서 x는 상자 중심, 정렬은 상자 안의 글자 위치다. `textAlign`은 0 가운데, 1 왼쪽, 2 오른쪽이다.
- 누르는 동안 이동하려면 `repeat.inf([if_(isPressed('ArrowLeft'), [moveX(-4)])])`를 쓴다. 한 번 누르는 동작은 `when.keyPressed('Space')`로 받는다. DSL이 숫자 키 코드로 바꾼다.
- 제작 시 상수는 JS로 계산한다. 실행 중 세 값은 `sum(a, b, c)`, 글자는 `joinText(a, b, c)`로 합친다. `calc`와 `combine`은 한 번에 두 값만 받는다. 리스트는 1부터, 0/1 변수는 `cmp(getVar('flag'), '==', 1)`로 비교한다. [블록 작성법](knowledge/04-script-and-blocks.md)

## 검증 사다리

| 단계 | 언제 무엇을 확인하나 |
|---|---|
| L1 정적 | 빌드에 포함된다. 위치를 찾으려면 `node tools/make-ent.mjs games/demo/spec.mjs --check`를 실행한다. |
| L2 구조, L3 부팅·예제 | 처음엔 `npm run verify:setup`. 생성기·편집기·공용 도구를 바꿨다면 `npm run verify`도 실행한다. 기존 예제의 통과로 새 작품을 판정할 수 없다. |
| L4 최종 작품 | 실제 입력으로 시작부터 결과까지 진행한다. `play-check`의 첫 장면 관찰과 규칙 검사를 구분한다. 캡처를 직접 열어 점수판·안내가 보이고 가림이나 잘림이 없는지 확인하고 편집기 저장본을 다시 연다. 상태를 주입한 구간 검사는 따로 밝힌다. |
| L5 직접 확인 | `npm start`로 사람이 열어 보거나 대상 편집기에서 확인한 경우에만 기록한다. |

소리가 있으면 [소리 검증](knowledge/15-audio-verification.md)에 따라 실제 재생 신호와 의도한 소리의 연결을 확인한다. 제작용 엔진은 `setup`이 가져온 배포본을 쓴다. 엔진을 빌드하거나 패치하지 말고 편집기 호스트와 제작 도구에서 해결한다.

**전달할 때** 최신 파일 경로, 시작·조작법, 직접 확인한 조건, 미확인 범위와 이유를 짧게 적는다. 환경이 막혀도 가능한 검사를 마친다. [문제별 찾아보기](knowledge/README.md)와 [실패 사례](knowledge/lessons.md)는 필요할 때만 펼친다.
