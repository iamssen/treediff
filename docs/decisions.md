# 결정사항

2026-12-08 첫 구현(0.0.1) 때 정한 내용이다. 각 항목에 근거로 삼은 것과 아직 확인하지 않은 것을 함께 적었다.

## 1. 배포: Marketplace 대신 GitHub Release의 vsix

- Source Control Graph의 commit 우클릭 메뉴(`scm/historyItem/context`)는 proposed API(`contribSourceControlHistoryItemMenu`)다.
  - 근거: VS Code `main` 브랜치의 `src/vs/workbench/services/actions/common/menusExtensionPoint.ts`.
- proposed API는 다음 두 경우에만 쓸 수 있다.
  - 에디터의 `product.json` allowlist(`extensionEnabledApiProposals`)에 올라간 extension
  - 사용자가 `--enable-proposed-api <id>`를 직접 켠 경우
  - 이 Mac의 VS Code 1.149와 Cursor 3.33의 `product.json`에는 이 proposal을 허용받은 extension이 하나도 없었다.
- 따라서 Marketplace에 올려도 일반 사용자에게는 Graph 메뉴가 뜨지 않는다. 개인용으로 쓰기로 하고, 배포는 v* 태그를 push하면 GitHub Actions가 vsix를 Release에 첨부하는 방식으로 정했다.
- 사용자 쪽 활성화 방법은 `argv.json`의 `"enable-proposed-api": ["iamssen.treediff"]`이다.
  - 근거: `src/mainImpl.ts`가 이 키를 읽어 `--enable-proposed-api`로 넘긴다.
- 허용하지 않은 상태에서 어떻게 되는지 실제로 돌려서 확인했다.
  - extension은 정상 동작하고 Graph 메뉴 항목만 빠진다.
  - 로그에는 `CANNOT USE these API proposals`, `scm/historyItem/context is a proposed menu identifier`가 찍힌다.
  - 통합 테스트 3건은 그 상태에서도 모두 통과했다.

## 2. Graph 메뉴 없이도 쓸 수 있는 진입점을 둔다

- `TreeDiff: Compare Commit with Working Tree...`(Command Palette, Changes view의 `...` 메뉴, 빈 view의 welcome 버튼)를 추가했다.
  - commit 목록(최근 500개)에서 고르거나, branch, tag, hash를 직접 입력할 수 있다.
- proposed API가 막혀 있거나 Cursor에서 argv.json 설정이 먹지 않아도 핵심 기능은 쓸 수 있게 하려는 것이다.

## 3. Graph 메뉴 인자는 순서가 아니라 모양으로 해석한다

- VS Code는 메뉴 명령에 `(SourceControl, SourceControlHistoryItem)`을 넘긴다.
  - 근거: `scmHistoryViewPane.ts`가 `arg: provider, shouldForwardArgs: true`와 `getActionsContext: () => historyItem`을 쓴다.
  - git extension의 `git.graph.compareRef`도 `(repository, historyItem)`으로 받는다.
- proposed API라 형태가 바뀔 수 있다. 그래서 인자를 순서로 읽지 않고, `rootUri`가 `Uri`인 객체와 `id` 문자열을 가진 history item 객체를 찾는 방식으로 해석한다(`parseHistoryItemArgs`).
- 실제 Graph 화면에서 우클릭해 확인하지는 않았다. 테스트는 같은 모양의 인자로 명령을 직접 호출하는 방식으로만 했다.

## 4. UI: 목록은 TreeView, diff는 VS Code 기본 diff editor

- 목록은 Activity Bar에 전용 컨테이너(`TreeDiff` → `Changes`)를 둔 TreeView로 만들었다.
  - Webview 대신 TreeView를 고른 이유: 테마, 파일 아이콘, git 색상 decoration을 그대로 쓸 수 있다.
- 파일을 클릭하면 `vscode.diff`로 diff editor가 preview 탭으로 열린다.
- 위·아래 분할 화면은 만들지 않았다. 원래 요청한 "목록 화면이 따로 있고, 누르면 diff 화면" 구조와 같다.
- `Open All Changes`는 `vscode.changes`(multi-diff editor)로 전체를 한 번에 연다.
- 비교는 하나만 유지한다. 새 비교를 시작하면 이전 비교는 사라진다. 비교 기록은 만들지 않았다.
- 보기 방식은 tree(단일 자식 폴더는 SCM view처럼 `a/b`로 합침)와 list 두 가지이고, `treediff.viewMode` 설정으로 저장한다.

## 5. 한쪽에 파일이 없을 때

- `treediff-empty:` scheme의 빈 문서를 넣어 diff를 연다. 경로를 유지해서 언어 모드가 맞게 잡힌다.
- 추가나 삭제된 파일도 diff editor로 일관되게 연다. 파일만 따로 열고 싶으면 항목의 `Open File` 버튼을 쓴다.

## 6. Commit ↔ Working Tree 계산 방식

- 파일 목록은 git extension API의 `repository.diffWith(ref)`로 얻는다.
  - 내부적으로 `git diff --name-status --diff-filter=ADMR <ref>`를 실행한다(근거: git extension `git.ts`의 `diffFiles`).
  - staged와 unstaged 변경이 모두 포함된다.
- 왼쪽 내용은 `api.toGitUri(uri, ref)`(`git:` scheme)로 읽는다. 테스트에서 commit 시점 내용이 맞게 나오는 것을 확인했다.
- untracked 파일은 `git diff`에 포함되지 않는다. 그래서 `repository.state`의 `workingTreeChanges`와 `untrackedChanges`에서 UNTRACKED 항목을 골라 "추가됨"으로 넣는다.
  - `treediff.git.includeUntracked`로 끌 수 있다.
- `diffWith`는 rename 감지 옵션을 넘기지 않는다. 그래서 이름 변경은 보통 삭제 + 추가 두 항목으로 나온다. git extension API의 한계라 그대로 두었다.
- repository 상태가 바뀌면 750ms debounce 후 자동으로 다시 계산한다. view가 안 보일 때는 표시만 해 두고, 다시 보일 때 계산한다.

## 7. 폴더 비교 방식

- `vscode.workspace.fs`로 양쪽을 재귀 탐색한다. 같은 상대 경로끼리 크기를 먼저 비교하고, 크기가 같으면 바이트 단위로 비교한다(동시 16개).
- 같은 파일은 목록에서 뺀다. 첨부한 첫 번째 스크린샷처럼 차이만 보여준다.
- 제외 규칙은 glob이 아니라 이름 목록(`treediff.folderCompare.excludeNames`)으로 정했다. 경로의 어느 segment든 일치하면 건너뛴다.
  - 의존성 없이 충분하다고 판단했다. glob이 필요해지면 바꾼다.
- symlink로 연결된 폴더는 순환할 수 있어서 따라가지 않는다.
- 폴더 비교는 자동 refresh를 하지 않는다. Refresh 버튼으로 다시 계산한다.
- Explorer 다중 선택에서는 VS Code가 넘겨준 선택 배열의 첫 번째를 왼쪽으로 둔다. 순서가 마음에 안 들면 Swap 버튼을 쓴다.
- 대용량 폴더에서 성능은 측정하지 않았다.

## 8. 프로젝트 구성

- 기존 `ai-context-tools`와 같은 구성을 썼다: npm, `tsc`(bundler 없음), ESLint(typescript-eslint), `@vscode/vsce`, `@vscode/test-cli`.
  - 런타임 의존성은 없다.
- `engines.vscode`는 `^1.90.0`, `@types/vscode`는 `1.90.0`에 고정했다.
  - Cursor 3.33이 VS Code 1.147 기반이라(`product.json`의 `vscodeVersion`) 여유가 있다.
  - `vscode.changes`나 `TreeView.badge` 같은 API가 이 범위 안에 있다.
- git extension 타입은 VS Code 저장소의 `extensions/git/src/api/git.d.ts`를 그대로 복사했다(`src/typings/git.d.ts`, MIT).
- 통합 테스트는 설치된 VS Code(`VSCODE_TEST_EXECUTABLE`)로 실행하고, `--enable-proposed-api iamssen.treediff`를 넘긴다.
  - built-in git extension이 필요해서 `--disable-extensions`는 쓰지 않는다.

## 검증한 것

`src/test/extension.test.ts` 통합 테스트 3건을 설치된 VS Code 1.149로 돌렸고 모두 통과했다.

- 폴더 비교
  - 추가, 삭제, 크기 차이, 같은 크기의 내용 차이를 구분한다.
  - `node_modules`를 제외한다.
  - diff 탭의 양쪽 URI가 맞고, 빈 쪽은 빈 문서로 열린다.
  - swap하면 추가와 삭제가 뒤집힌다.
  - tree 모드에서 폴더를 합치고 정렬하며, list 모드에서는 경로를 description으로 보여준다.
  - A/D/M/R 배지가 붙는다.
- 폴더가 두 개가 아닌 선택은 무시한다.
- Commit 비교
  - 두 commit 이후의 committed, staged, unstaged, untracked, 삭제 변경을 모두 잡는다.
  - `git:` URI로 열린 왼쪽 내용이 commit 시점과 같다.

proposed API를 끈 상태에서도 같은 3건이 통과했다.

## 아직 확인하지 않은 것

- 화면. 테스트는 API 수준(TreeItem, 탭 입력, 문서 내용)에서만 확인했다. 이 세션에는 화면 캡처 권한이 없어서 실제 렌더링은 보지 못했다.
- 실제 Source Control Graph에서 우클릭 메뉴가 뜨는지. 테스트는 명령을 직접 호출했다.
- Cursor에서의 동작 전체: argv.json의 proposed API 허용, Graph 메뉴, 설치.
- GitHub Actions release workflow. 아직 원격 저장소가 없어서 돌려보지 않았다. YAML 문법만 확인했다.
- 대용량 폴더와 바이너리 파일에서의 동작.
