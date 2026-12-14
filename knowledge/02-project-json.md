# `temp/project.json` 스키마

tar 내부에 있는 유일한 JSON 파일. 프로젝트의 모든 상태가 여기 담긴다.

## 최상위 키

[`entryjs/src/class/project.js:76`](https://github.com/entrylabs/entryjs/blob/53e121523760f15961cd14ab7cb93563a79eaab3/src/class/project.js#L76) `Entry.getStartProject()`와
playentry.org 에서 내보낸 실제 작품 `.ent`(저장소 밖의 로컬 파일)에서 관찰한 내용을 합쳤다.

### 필수

| 키 | 타입 | 비고 |
|----|------|------|
| `name` | string | 프로젝트 이름 |
| `scenes` | array | 장면이 하나 이상 필요하다. 각 장면에는 서로 다른 문자열 [id](#scene)가 있다. |
| `variables` | array | 변수·리스트·타이머·대답 공용 배열 |
| `objects` | array | 오브젝트 |
| `speed` | number | 초당 틱 (기본 60) |

### 필수에 가까운 것 (없으면 로드 중 크래시)

| 키 | 타입 | 비고 |
|----|------|------|
| `interface` | object | `{ canvasWidth, object }`. `object`는 **초기 선택 오브젝트 id**. null이면 `addChildAt(undefined)` 크래시 |
| `functions` | array | 사용자 함수. 기본 `[]` |
| `messages` | array | 신호. 기본 `[]` |
| `tables` | array | 데이터분석 테이블. 기본 `[]` |
| `expansionBlocks` | array | 확장 블록 사용 목록. 기본 `[]` |
| `aiUtilizeBlocks` | array | 인공지능 활용. 기본 `[]` |
| `hardwareLiteBlocks` | array | 실과형 하드웨어. 기본 `[]` |
| `externalModules` | array | 외부 블록 모듈. 기본 `[]` |
| `externalModulesLite` | array | 외부 Lite 모듈. 기본 `[]` |
| `isPracticalCourse` | boolean | 실과 과정 여부. 기본 `false` |

### 선택 (있으면 쓰이지만 없어도 됨)

| 키 | 타입 | 비고 |
|----|------|------|
| `category` | string | 분류 태그 (`game`, `art`, ...) |
| `parent` | string | 부모 프로젝트 ID (리믹스). 우리는 쓰지 않음 |
| `learning` | ID | AI Learning 모델 ID. 공식 [project-data typedef](https://github.com/entrylabs/docs/blob/master/source/entryjs/typedef/2024-03-15-project-data.md) 명시. `Entry.aiLearning.load(project.learning)`로 사용 ([`entryjs/src/util/utils.js:51`](https://github.com/entrylabs/entryjs/blob/53e121523760f15961cd14ab7cb93563a79eaab3/src/util/utils.js#L51)) |

### playentry.org 전용 (커뮤니티 메타데이터, 우리는 쓰지 않음)

`childCnt`, `comment`, `isopen`, `likeCnt`, `recentLikeCnt`, `visit` — 레퍼런스 파일에는 있지만
편집기 로드에는 영향 없음.

## Scene

```json
{ "id": "ab12", "name": "장면 1" }
```

| 필드 | 비고 |
|------|------|
| `id` | 장면마다 다른 문자열. 명세에서 생략하면 생성기가 정한다. 호스트 편집기는 다른 작품을 열기 전에 `Entry.clearProject()`로 기존 장면을 지운다. [자세한 배경](07-runtime-quirks.md#entryclearproject--loadproject-전-필수) |
| `name` | 표시명 |

`objects[*].scene`은 이 `id` 중 하나와 반드시 일치.

명세에는 `play`처럼 짧은 id를 쓰면 된다. [생성기](../lib/project-data.js)가 파일을 완성할 때 `entry_vibe_coding_v1_205_play`로 바꾸고 오브젝트 소속과 사용자 함수 안의 이동 블록까지 연결한다. 표시명과 순서는 유지한다. `205_play`도 온전한 원래 id이므로 접두사 뒤에 그대로 남는다. 이미 완성된 id를 우선하고, 충돌하는 다른 장면에만 `_2`부터 빈 번호를 붙인다. 검증 스크립트에서 `const { play } = await resolveSceneIds(page, ['play'])`로 [현재 파일의 실제 id](../tools/lib/verify-harness.mjs)를 구할 수 있다.

`_entryVibeCoding`의 `developer`는 제작 도구 개발자다. [고정된 다섯 필드](../lib/project-data.js)만 기록하며 작품의 제작자와 소유권은 그대로다. 재다운로드로 이 정보가 사라져도 장면 id가 남으면 로컬 저장 시 복원한다. 구형 id는 일반 저장에서 유지한다. 같은 편집 세션에서 새로 추가하거나 복제한 장면도 처리한다. 표시와 메타데이터가 모두 사라진 파일을 새로 열면 출처를 추측하지 않는다.

편집하다 이동 대상 장면을 지우면 블록에는 이전 id가 남을 수 있다. 로컬 편집기는 미완성 작품도 저장하며 다시 연결할 블록 수를 알려 준다. 해당 블록에서 이동할 장면을 선택하고 다시 저장한다. 생성과 일괄 변환은 대상이 없으면 오류로 멈춘다.

기존 작품의 변환은 `node tools/migrate-scenes.mjs --dry-run`으로 대응표를 확인하고 `--write`로 적용한다. 파일 경로를 생략하면 Git 추적 파일을 조사한다. [변환 도구](../tools/migrate-scenes.mjs)는 하네스 표시나 검토한 [원본 SHA-256](../tools/lib/legacy-archives.json)이 있는 파일만 다루며 참조와 자산을 대조한다. `--json`으로 파일별 결과와 해시를 볼 수 있다.

> **참고**: Entry 내장 `Entry.loadProject()` (no args) starter는 scene id를
> `"7dwq"`로 하드코딩 ([`entryjs/src/class/project.js:82`](https://github.com/entrylabs/entryjs/blob/53e121523760f15961cd14ab7cb93563a79eaab3/src/class/project.js#L82)).
> 하지만 이 건 Entry가 내부적으로 쓰는 초기 프로젝트일 뿐 우리 `.ent`에 강제되는 값이 아니다.
> playentry.org에 업로드된 실제 작품들의 scene id도 제각각이다 (장면 편집 과정에서 id 변경).

## Variable / List / Timer / Answer / Slide

같은 `variables` 배열에 `variableType` 필드로 구분.
공식 [variable-data typedef](https://github.com/entrylabs/docs/blob/master/source/entryjs/typedef/2024-03-15-variable-data.md)
기준 전체 필드:

```json
{
  "id": "abcd",
  "variableType": "variable",    // variable | list | timer | answer | slide
  "name": "점수",
  "value": "0",                  // 문자열
  "minValue": 0,                 // slide 전용: 최솟값
  "maxValue": 100,               // slide 전용: 최댓값
  "visible": true,
  "x": 10, "y": 10,              // 표시 변수는 오른쪽과 아래가 +
  "width": 100,                  // list 모니터 가로
  "height": 120,                 // list 모니터 세로
  "isCloud": false,
  "isRealTime": false,           // (선택)
  "cloudDate": false,            // (선택)
  "object": null,                // 지역 변수면 오브젝트 id
  "array": []                    // list 전용: [{"data":"값"},...]
}
```

일반 표시 변수의 `x`와 `y`를 모두 생략하면 생성기가 엔트리의 자동 배치를 사용한다. 한 곳에 여러 개를 올려놓지 않아도 된다. 정확한 위치를 정할 때는 `displayVariable('n', '개수', { stageX: -220, stageY: 110 })`처럼 무대 좌표로 지정할 수 있다. [0 좌표와 y 방향](quick-reference.md#변수-좌표-함정)을 확인한다.

| `variableType` | 전용 필드 | 설명 |
|----------------|-----------|------|
| `variable` | — | 일반 변수 |
| `list` | `array`, `width`, `height` | 리스트. 요소는 `{"data": "값"}` 객체 |
| `timer` | — | 타이머(초) |
| `answer` | — | 대답 (묻고 기다리기 블록 결과) |
| `slide` | `minValue`, `maxValue` | 슬라이더 변수 — 무대 위에서 사용자가 드래그로 조절 |

### 공유 리스트 (`isCloud: true`)

리스트(혹은 변수)에 `isCloud: true`를 세팅하면 **playentry.org 계정의 클라우드에 저장**되어
같은 프로젝트를 여러 사람/여러 세션이 공유한다. 대표 용도: **랭킹/스코어보드**.

```json
{ "id": "ranking", "name": "🏆 랭킹",
  "variableType": "list", "visible": true, "isCloud": true,
  "x": 90, "y": 20, "width": 170, "height": 210, "array": [], ... }
```

- 오프라인(이 저장소의 MYentry-game 편집기)에서는 브라우저 세션 범위에서만 유효.
  `.ent` 파일 자체에는 초기 `array`만 저장됨 — 실행 중 추가된 값은 `isCloud: false` 리스트와 동일하게
  세션 종료 시 사라짐.
- playentry.org에 업로드하면 서버가 리스트 내용을 계정별로 유지.
- 클라우드 변수/리스트는 실시간 변경 동기화가 기본 — `isRealTime: true` 추가 시 다른 세션의 업데이트도 받음.

### Timer / Answer (Entry 기본 프로젝트에 항상 존재)

```json
{ "name": "타이머", "id": "brih", "visible": false, "value": "0",
  "variableType": "timer", "x": 134, "y": -70, "array": [], "object": null, "isCloud": false }
{ "name": "대답",   "id": "1vu8", "visible": false, "value": "0",
  "variableType": "answer", "x": 150, "y": -100, "array": [], "object": null, "isCloud": false }
```

우리 `make-ent.mjs`는 이 둘을 자동 추가하지 않는다. 필요하면 spec에서 명시.
(TODO: 자동 추가가 맞는지 확인 필요 — Entry가 기본 프로젝트에는 넣지만 사용자 프로젝트 요구사항인지 불명)

## interface

공식 [interface-state typedef](https://github.com/entrylabs/docs/blob/master/source/entryjs/typedef/2024-03-15-interface-state.md):

```json
{ "canvasWidth": 640, "menuWidth": 280, "object": "<objects[0].id>" }
```

- `canvasWidth`: 스테이지 영역 폭. 기본 640.
- `menuWidth`: 블록 메뉴 영역 폭. 공식 필드 — 생략 가능.
- `object`: **현재 선택된 오브젝트의 id**. null 또는 존재하지 않는 id면 로드 중 `addChildAt(undefined)` 크래시. make-ent는 자동으로 `objects[0].id` 채움 ([lessons.md](lessons.md)).

## 전체 예시 (최소)

```json
{
  "name": "테스트",
  "scenes": [{ "id": "ab12", "name": "장면 1" }],
  "variables": [],
  "objects": [ /* ... Object 섹션 참조 ... */ ],
  "functions": [], "messages": [], "tables": [],
  "expansionBlocks": [], "aiUtilizeBlocks": [], "hardwareLiteBlocks": [],
  "externalModules": [], "externalModulesLite": [],
  "isPracticalCourse": false,
  "interface": { "canvasWidth": 640, "object": "<objects[0].id>" },
  "speed": 60
}
```
