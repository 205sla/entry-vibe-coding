# `.ent` 포맷 빠른 레퍼런스

> 이 문서는 **요약**입니다. 각 항목별 상세는 같은 디렉터리의 다른 `*.md` 파일을 보세요 ([README](README.md) 목차).

`.ent` = **gzip + ustar tar**. 내부에 `temp/project.json` + 해시 샤딩된 에셋들.

작품을 만들 때는 [제작 사이클](../CLAUDE.md#제작-사이클)과 [엽서 소스](../examples/postcard/spec.mjs)부터 본다. 이 문서는 파일 안쪽을 직접 살펴볼 때 쓴다.

## 30초 요약

```
<your>.ent  ≡  gzip(tar([
    temp/                           ← dir (mode 000755)
    temp/<XX>/                      ← dir (level-1)
    temp/project.json               ← 프로젝트 JSON 본체
    temp/<XX>/<YY>/                 ← dir (level-2)
    temp/<XX>/<YY>/image/           ← dir (level-3)
    temp/<XX>/<YY>/thumb/
    temp/<XX>/<YY>/sound/
    temp/<XX>/<YY>/image/<hash>.png
    temp/<XX>/<YY>/thumb/<hash>.png
    temp/<XX>/<YY>/sound/<hash>.mp3
]), { memLevel: 6 })
```

- **tar 포맷**: npm `tar.c({portable: true})` 출력과 바이트 동일. 디렉터리 mode `000755`,
  파일 mode `000644`, uid/gid/uname/gname NUL, 디렉터리 mtime NUL.
- **해시**: `uid(8) + puid.generate()` 공식 알고리즘, 32자 base36 (`[0-9a-z]`).
- **샤딩**: `d1 = hash[0:2]`, `d2 = hash[2:4]` → `temp/<d1>/<d2>/...`
- **이미지 생성 정책**: PNG로 래스터라이즈하고 96px PNG thumb을 만든다. 외부 작품의 SVG는 별도 해석한다([이미지 형식](03-objects-and-assets.md#외부-작품을-읽을-때는-svg도-보존한다)).

## project.json 최소 유효 shape

```json
{
  "name": "my game",
  "scenes": [{ "id": "ab12", "name": "장면 1" }],
  "variables": [],
  "objects": [
    {
      "id": "o1",
      "name": "object",
      "script": "[[]]",
      "selectedPictureId": "p1",
      "objectType": "sprite",
      "rotateMethod": "free",
      "scene": "ab12",
      "sprite": { "pictures": [/* ... */], "sounds": [] },
      "entity": { /* x, y, regX, regY, scaleX, scaleY, direction, width, height, visible */ },
      "lock": false
    }
  ],
  "functions": [], "messages": [], "tables": [],
  "expansionBlocks": [], "aiUtilizeBlocks": [], "hardwareLiteBlocks": [],
  "externalModules": [], "externalModulesLite": [],
  "isPracticalCourse": false,
  "interface": { "canvasWidth": 640, "menuWidth": 280, "object": "o1" },
  "speed": 60
}
```

놓치면 크래시 나는 것들:
- **사용자 `.ent` 로드 전 반드시 `Entry.clearProject()`** — 이게 scene id/version을 초월해서 매끄러운 로드를 보장하는 핵심 ([`07-runtime-quirks.md §clearProject`](07-runtime-quirks.md#entryclearproject--loadproject-전-필수))
- `interface.object`는 `objects[0].id` — null이면 `addChildAt(undefined)`
- `script`는 JSON.stringify된 문자열, 최소 `"[[]]"`
- scene id는 4자 영숫자 아무거나 — `"7dwq"` 강제 아님 (2026-04-24 정정)

## 블록 규칙 (요약)

- `params` 슬롯 개수는 레지스트리 `paramCount`와 일치해야 함 ([`../tools/block-registry.json`](../tools/block-registry.json))
- 값 래퍼 블록(`number`, `text`, `True`, `False`, `get_variable` 등)은 **leaf** — 재귀 정규화 금지
- Dropdown 필드 값은 **bare string** (블록으로 감싸지 말 것) — `"mouse"`, `"player"`, `"EQUAL"` 등

## 변수 좌표 함정

- **`x === 0` 또는 `y === 0` → bin-packer 폴백** ([`variable.js:136`](https://github.com/entrylabs/entryjs/blob/53e121523760f15961cd14ab7cb93563a79eaab3/src/class/variable/variable.js#L136) truthy check). 그리드/원형 배치 시 ±1 시프트나 0.5 오프셋으로 회피. 자세히는 [`07-runtime-quirks.md`](07-runtime-quirks.md) "변수 좌표 x=0 또는 y=0".
- **Variable y > 0 = 화면 아래** (entity 와 부호 반대). entity 는 `setY` 에서 반전하지만 variable 은 안 함. 원형 배치 시 `y = cy - r*cos(θ)` (cos 앞 마이너스). 자세히는 [`07-runtime-quirks.md`](07-runtime-quirks.md) "Variable Y vs Entity Y".

## 어디를 더 읽을지

| 더 깊게 알려면 | |
|---|---|
| 바이너리 포맷 (tar/gzip 헤더 바이트) | [`01-binary-format.md`](01-binary-format.md) |
| project.json 스키마 + 변수/리스트/interface | [`02-project-json.md`](02-project-json.md) |
| Object·Entity·Picture·Sound 필드 | [`03-objects-and-assets.md`](03-objects-and-assets.md) |
| 블록 타입 레퍼런스 + params 구조 + 필드 vs 블록 | [`04-script-and-blocks.md`](04-script-and-blocks.md) |
| 편집기(entryjs) 오프라인 호스팅 | [`05-host-editor.md`](05-host-editor.md) |
| 소리가 안 남 / WAV·MP3 실제 출력 검사 / 웹 404 | [`15-audio-verification.md`](15-audio-verification.md) · 로컬 서버 실행 후 `node games/audio-check/verify.mjs` |
| 엔진별 관찰 기록 (반복·논리 연산·키 이벤트 등) | [`07-runtime-quirks.md`](07-runtime-quirks.md) |
| 과거에 해결한 버그 요약 (가드 링크) | [`lessons.md`](lessons.md) |
| 엔트리랩스 공식 문서 인덱스 | [`00-official-sources.md`](00-official-sources.md) |
| 날짜별 학습 로그 | [`CHANGELOG.md`](CHANGELOG.md) |

## 생성 툴

`node tools/make-ent.mjs games/demo/spec.mjs --next`는 정적 검사 후 다음 번호를 만든다. JSON 입력도 가능하다. 원시 블록은 [필드와 블록 슬롯](04-script-and-blocks.md), 실행은 [입력 검사](05-host-editor.md#작품별-입력-검사)를 참고한다.
