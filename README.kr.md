# TreeDiff

[English](README.md) | **한국어**

![TreeDiff preview](preview.webp)

VS Code / Cursor에서 두 가지를 비교해서 **파일 목록**으로 보여주고, 파일을 누르면 VS Code 기본 diff editor를 여는 extension.

- **Commit ↔ Working Tree**: Source Control Graph에서 commit을 우클릭 → `Compare with Working Tree (TreeDiff)`
- **Folder ↔ Folder**: Explorer에서 폴더 두 개를 선택하고 우클릭 → `Compare Folders (TreeDiff)`

목록은 Activity Bar의 **TreeDiff** 아이콘 안의 `Changes` view에 나온다. 추가(A), 삭제(D), 변경(M), 이름 변경(R)이 git 색상으로 표시된다.

## 설치

Marketplace에는 올리지 않고 GitHub Release에 vsix를 올린다. Source Control Graph 메뉴가 쓰는 proposed API를 Marketplace extension은 쓸 수 없기 때문이다(아래 참고).

1. [Releases](https://github.com/iamssen/treediff/releases)에서 `treediff-<version>.vsix`를 받는다.
2. 설치한다.

```bash
code --install-extension treediff-0.0.1.vsix
```

```bash
cursor --install-extension treediff-0.0.1.vsix
```

### Source Control Graph 메뉴 켜기

Graph의 commit 우클릭 메뉴(`scm/historyItem/context`)는 VS Code의 **proposed API**다. 따로 허용하지 않으면 이 메뉴 항목만 안 보이고, 나머지 기능은 그대로 동작한다.

1. Command Palette → `Preferences: Configure Runtime Arguments`를 실행한다. `argv.json`이 열린다.
2. 다음 항목을 추가한다.

   ```jsonc
   "enable-proposed-api": ["iamssen.treediff"]
   ```

3. 에디터를 완전히 종료했다가 다시 연다. Reload Window로는 적용되지 않는다.

파일 위치: VS Code는 `~/.vscode/argv.json`, Cursor는 `~/.cursor/argv.json`.

> Cursor 3.33은 명령줄 인자 `--enable-proposed-api iamssen.treediff`로 실행했을 때 이 proposal을 거부하지 않았다(통합 테스트로 확인). `argv.json` 설정으로 켜지는지와 Graph 화면에 메뉴가 실제로 뜨는지는 아직 확인하지 않았다.

## 사용법

| 진입점 | 동작 |
| --- | --- |
| Source Control Graph → commit 우클릭 → `Compare with Working Tree (TreeDiff)` | 그 commit과 현재 working tree 비교 |
| Command Palette → `TreeDiff: Compare Commit with Working Tree...` | commit 목록에서 고르거나 branch, tag, hash를 직접 입력 |
| Explorer → 폴더 두 개 선택 → 우클릭 → `Compare Folders (TreeDiff)` | 선택한 두 폴더 비교 |
| Explorer → 폴더 우클릭 → `Select Folder for Compare` → 다른 폴더 우클릭 → `Compare with Selected Folder` | 멀리 떨어진 두 폴더 비교 |
| Command Palette → `TreeDiff: Compare Folders...` | 폴더 선택 다이얼로그로 비교. 워크스페이스 밖 폴더도 가능 |

`Changes` view 상단 버튼:

- **Refresh**: 다시 비교한다. Commit 비교는 working tree가 바뀌면 자동으로 다시 계산한다.
- **View as Tree / List**: 폴더 트리 보기와 평면 목록 보기를 전환한다.
- **Hide / Show Renames Without Content Changes**: 경로만 바뀌고 내용은 그대로인 rename을 숨기거나 보인다(비교가 열려 있으면 항상 보이고, rename이 없으면 비활성으로 표시된다). 보이는 상태에서는 이런 항목이 흐린 회색으로 표시된다.
- **Clear Comparison**: 비교를 지운다.

`...` 메뉴:

- **Open All Changes**: 전체 변경을 multi-diff editor 하나로 이어서 본다.
- **Swap Left and Right**: 왼쪽과 오른쪽을 바꾼다. 추가와 삭제도 함께 뒤집힌다.
- **Collapse All / Expand All**: 트리의 폴더를 모두 접거나 펼친다(트리 보기에서만).

## 설정

| 설정 | 기본값 | 설명 |
| --- | --- | --- |
| `treediff.viewMode` | `tree` | `tree` 또는 `list` |
| `treediff.hideUnchangedRenames` | `false` | 내용 변화 없는 rename을 숨긴다 |
| `treediff.folderCompare.excludeNames` | `[".git", "node_modules", ".DS_Store"]` | 폴더 비교에서 건너뛸 이름. 경로의 모든 segment에 대해 일치 여부를 본다 |
| `treediff.git.includeUntracked` | `true` | Commit 비교에 untracked 파일을 추가된 파일로 포함 |

<details>
<summary>개발</summary>

구현 코드와 npm 패키지는 `code/`에 있다. npm 명령은 `code/`에서 실행한다. 작업 방식은 shapeflow를 따르고, 지난 작업 기록은 `shape/closed/`에 있다.

```bash
cd code
```

```bash
npm install
```

```bash
npm run compile
```

VS Code에서 `F5`(Run Extension)를 누르면 Extension Development Host가 뜬다. 개발 모드에서는 stable VS Code라도 proposed API가 허용되지 않는다. 그래서 Graph 메뉴까지 보려면 `.vscode/launch.json`의 args에 `--enable-proposed-api=iamssen.treediff`가 들어 있어야 한다. 현재 설정에 이미 들어 있다.

통합 테스트는 설치된 VS Code나 Cursor로 실행한다. 테스트용 폴더와 git repo는 테스트가 임시 폴더에 직접 만든다.

```bash
VSCODE_TEST_EXECUTABLE="/Applications/Visual Studio Code.app/Contents/MacOS/Code" npm test
```

```bash
VSCODE_TEST_EXECUTABLE="/Applications/Cursor.app/Contents/MacOS/Cursor" npm test
```

</details>

<details>
<summary>릴리스</summary>

1. `code/package.json`의 `version`과 `code/CHANGELOG.md`를 갱신하고 commit한다.
2. 태그를 push한다. GitHub Actions(`.github/workflows/release.yml`)가 vsix를 빌드해서 Release에 첨부한다.

```bash
git tag v0.0.1
```

```bash
git push origin main v0.0.1
```

태그가 `code/package.json`의 version과 다르면 workflow가 실패한다.

Release를 만들지 않고 workflow만 확인하려면 Actions 화면에서 `Release` workflow를 수동 실행한다. lint와 패키징까지만 한다.

로컬에서 vsix만 만들려면 `code/`에서 `npm run package`를 실행한다.

</details>
