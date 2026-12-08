# AGENTS.md

VS Code·Cursor extension treediff. 사용법과 설치는 [README.md](README.md), 코드로 알 수 없는 제약은 [code/SPEC.md](code/SPEC.md)에 있다.

## shapeflow

- 이 프로젝트는 shapeflow(Shape → Build → Close)를 따른다.
- main에서 코드 변경을 요청받았을 때, 그것이 버그 수정 같은 작은 변경이 아니라 무엇을 만들지 정해야 하는 작업이면 바로 구현하지 않는다. Shape로 정리하고 `/shapeflow:build`를 쓰도록 권한다. 사용자가 그대로 진행하라고 하면 따른다.
- `shape/{id}/`는 진행 중인 구상이고, `shape/closed/`는 요청할 때만 읽는다.
- `build/{id}` 브랜치에서는 `shape/{id}/README.md`가 의뢰서다.
- SPEC은 `shape/`를 근거로 삼지 않는다.

## 구조

- `code/`가 npm 패키지이자 extension 루트다. `package.json`, tsconfig, lint·test 설정, `src/`, `media/`가 여기 있고, npm 명령은 `code/`에서 실행한다.
- 루트에는 사람의 진입점(`README.md`)과 도구가 저장소 루트에서 찾는 것(`.vscode/`, `.github/`, `.gitignore`, `LICENSE`)만 둔다.
- `code/README.md`와 `code/LICENSE`는 루트 파일의 symlink다. vsce가 패키지 폴더 밖을 읽지 못해서다. 실제 내용은 루트 파일을 고친다.

## 검증

`code/`에서 실행한다.

```bash
npm run compile && npm run lint
```

```bash
VSCODE_TEST_EXECUTABLE="/Applications/Visual Studio Code.app/Contents/MacOS/Code" npx vscode-test
```

```bash
VSCODE_TEST_EXECUTABLE="/Applications/Cursor.app/Contents/MacOS/Cursor" npx vscode-test
```

```bash
npm run package
```

## 배포

- `v*` 태그를 push하면 `.github/workflows/release.yml`이 vsix를 GitHub Release에 올린다. 태그 push는 곧 배포이므로 사용자가 요청할 때만 한다.
- 태그는 `code/package.json`의 `version`과 같아야 한다. version과 `code/CHANGELOG.md`를 먼저 갱신한다.
