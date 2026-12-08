# shapeflow 형식으로 전환

## 의뢰

- treediff 프로젝트를 shapeflow 형식으로 전환한다.
- 시도해 보고 문제가 있으면 현재 구조를 유지한다.

## 바뀐 구조

```
treediff/
  README.md            # 사람의 진입점. vsix의 README로도 쓴다
  AGENTS.md            # shapeflow 안내, 구조, 검증 명령, 배포 규칙
  LICENSE
  .github/ .vscode/ .gitignore
  shape/
    shapeflow/         # 이 작업
    closed/
      2026-12-09-initial-build/   # 첫 구현 기록 (이전 docs/decisions.md)
  code/                # npm 패키지이자 extension 루트
    package.json package-lock.json tsconfig.json eslint.config.mjs .vscode-test.mjs .vscodeignore
    CHANGELOG.md SPEC.md
    README.md -> ../README.md, LICENSE -> ../LICENSE   (symlink)
    src/ media/
```

- `code/` 안의 구조와 상대 경로는 그대로다. import, tsconfig, lint·test 설정은 바꾸지 않았다.
- 실제로 고친 참조
  - `.vscode/launch.json`: `extensionDevelopmentPath`와 `outFiles`를 `code/` 아래로
  - `.vscode/tasks.json`: npm `watch` task에 `"path": "code"`
  - `.vscode/settings.json`: `out` → `code/out`
  - `.github/workflows/release.yml`: `defaults.run.working-directory: code`
  - `code/.vscodeignore`: 루트에만 있는 항목(`.github`, `docs`, `AGENTS.md` 등)을 빼고 `SPEC.md`를 제외 목록에 추가
  - README: 설치 이유 링크, 개발·릴리스 절의 경로

## 결정

- **README와 LICENSE는 루트에 두고 `code/`에 symlink를 둔다.**
  - vsce는 패키지 폴더 밖 파일을 읽지 못한다. `vsce package --readme-path ../README.md`는 `could not be found`로 실패했다.
  - `code/`에 LICENSE가 없으면 `LICENSE, LICENSE.md, or LICENSE.txt not found` 경고가 나고 vsix에 빠진다.
  - symlink로 두면 vsix에 둘 다 들어가고, README의 상대 링크는 vsce가 저장소 루트 기준 GitHub URL로 바꾼다. GitHub의 license 감지도 루트 LICENSE로 그대로 된다.
- **`docs/decisions.md`는 둘로 나눴다.**
  - 지금도 유효한 제약(proposed API, Graph 인자, git diff와 rename, Cursor git API 차이, 폴더 비교 규칙, 테스트 조건)은 `code/SPEC.md`로 옮겼다. SPEC은 `shape/`를 근거로 삼지 않는다.
  - 결정 과정과 검증 기록은 원래 의뢰와 함께 `shape/closed/2026-12-09-initial-build/README.md`로 옮겼다. 종결일은 첫 commit과 v0.0.1 Release를 한 2026-12-09로 잡았다.
- **안내 파일은 `AGENTS.md`로 했다.** 이 기기의 다른 shapeflow 프로젝트(exocortex, market, me)가 모두 `AGENTS.md`를 쓴다.
- **`CHANGELOG.md`는 `code/`로 옮겼다.** vsix에 들어가는 extension 파일이라서다.

## 검증

2026-12-09, `build/shapeflow` 브랜치의 working tree에서.

| 검증 | 결과 |
|---|---|
| `code/`에서 `npm run compile`, `npm run lint` | 통과 |
| 통합 테스트, VS Code 1.149 | 24건 통과. `Loading development extension at .../treediff/code` |
| 통합 테스트, Cursor 3.33 | 24건 통과 |
| git이 추적할 파일만 복사한 폴더에서 workflow 단계(`npm ci`, lint, `vsce package`) | 통과. vsix 12개 파일로 전환 전과 같은 구성, `SPEC.md` 제외, README·LICENSE 포함 |

확인하지 못한 것:

- `F5`(Run Extension). launch·tasks 설정의 경로만 고쳤고 실제로 띄워 보지 않았다.
- GitHub Actions에서의 실행. 이 브랜치를 commit·push하지 않아서 workflow를 원격에서 돌리지 않았다.

## 종결 메모

- 2026-12-09 종결. 종결 전에 `AGENTS.md`의 검증 명령을 다시 실행했다: compile·lint 통과, 통합 테스트 VS Code 24건·Cursor 24건 통과, `npm run package`로 vsix 12개 파일 생성.
- 의뢰서와 달라진 점은 없다. 위 "확인하지 못한 것"(`F5` 실행, GitHub Actions 실행)은 종결 시점에도 그대로 남아 있다. Actions는 main을 push한 뒤 Release workflow를 수동 실행(dry run)하면 확인할 수 있다.
