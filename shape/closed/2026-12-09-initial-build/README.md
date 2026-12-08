# treediff 첫 구현 (0.0.1)

shapeflow를 적용하기 전에 진행한 첫 구현의 기록이다. 당시 `docs/decisions.md`에 있던 결정 기록을 shapeflow 전환 때 이 디렉토리로 옮겼다. 아래의 파일 경로(`src/...`, `package.json` 등)는 `code/`로 옮기기 전 기준이다.
지금도 유효한 제약은 `code/SPEC.md`로 옮겼다.

## 의뢰

- VS Code·Cursor extension을 만든다.
  1. Source Control Graph에서 commit을 골라 현재 working tree와 diff한다.
  2. 되면 좋은 것: Explorer에서 폴더 두 개를 골라 폴더 diff를 한다.
  3. UI: 양쪽의 파일 차이(추가·삭제·변경) 목록이 있고, 파일을 누르면 VS Code의 diff를 연다. 한 화면을 위아래로 나눌 필요 없이, 목록 화면과 diff 화면이 따로 있어도 된다.
- Graph 우클릭 메뉴(proposed API)를 일반 배포에서 쓸 수 없으면 개인용으로 쓰고, GitHub repo의 tag Release에 vsix만 올린다.
- 사용자가 자리를 비운 동안 진행했다. 실행이 막히는 문제가 아니면 알아서 정하고, 결정사항은 문서로 남긴다.

## 종결 메모

- 2026-12-09 `v0.0.1`을 GitHub Release로 배포했다. Release workflow의 action은 그 뒤 v7로 올리고 수동 실행(dry run)을 추가했다(1번 항목).
- 2026-12-09 shapeflow 형식으로 전환하면서 이 기록을 `shape/closed/`로 옮겼다.

## 1. 배포: Marketplace 대신 GitHub Release의 vsix

- Source Control Graph의 commit 우클릭 메뉴(`scm/historyItem/context`)는 proposed API(`contribSourceControlHistoryItemMenu`)다.
  - 근거: VS Code `main` 브랜치의 `src/vs/workbench/services/actions/common/menusExtensionPoint.ts`.
- proposed API는 다음 두 경우에만 쓸 수 있다.
  - 에디터의 `product.json` allowlist(`extensionEnabledApiProposals`)에 올라간 extension
  - 사용자가 `--enable-proposed-api <id>`를 직접 켠 경우
  - 이 Mac의 VS Code 1.149와 Cursor 3.33의 `product.json`에는 이 proposal을 허용받은 extension이 하나도 없었다.
- 따라서 Marketplace에 올려도 일반 사용자에게는 Graph 메뉴가 뜨지 않는다. 개인용으로 쓰기로 하고, 배포는 v* 태그를 push하면 GitHub Actions가 vsix를 Release에 첨부하는 방식으로 정했다.
  - 2026-12-09 `v0.0.1` 태그로 실제 실행해서 Release와 vsix 첨부까지 확인했다.
  - 그때 `actions/checkout@v4`, `actions/setup-node@v4`가 Node.js 20 대상이라는 경고가 나와서 둘 다 v7(`node24`)로 올렸다.
  - setup-node 문서가 배포 workflow에는 cache poisoning 위험 때문에 `package-manager-cache: false`를 권장해서 npm 캐시를 껐다.
  - Actions 화면에서 수동 실행(`workflow_dispatch`)하면 태그 검사와 Release 생성을 건너뛰는 dry run이 된다. Release를 만들지 않고 workflow를 확인하려고 추가했다.
- 사용자 쪽 활성화 방법은 `argv.json`의 `"enable-proposed-api": ["iamssen.treediff"]`이다.
  - 근거: `src/mainImpl.ts`가 이 키를 읽어 `--enable-proposed-api`로 넘긴다.
- 허용하지 않은 상태에서 어떻게 되는지 실제로 돌려서 확인했다.
  - extension은 정상 동작하고 Graph 메뉴 항목만 빠진다.
  - 로그에는 `CANNOT USE these API proposals`, `scm/historyItem/context is a proposed menu identifier`가 찍힌다.
  - 통합 테스트 24건은 그 상태에서도 모두 통과했다.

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
- `diffWith`는 rename 감지 옵션을 따로 넘기지 않지만, git 기본값(`diff.renames=true`, git 2.9부터)으로 rename이 감지된다.
  - `git mv`처럼 index에 올라간 이동은 "이름 변경" 한 항목으로 나온다(`← 원래 경로` 표시, 왼쪽은 원래 경로의 commit 시점 내용).
  - index에 올리지 않고 옮긴 파일은 삭제 + untracked 추가 두 항목으로 나온다. 새 경로가 git에 아직 추적되지 않기 때문이다.
  - git 2.56.1에서 테스트로 확인했다. 사용자가 `diff.renames=false`로 설정했다면 결과가 다를 수 있다.
- repository 상태가 바뀌면 750ms debounce 후 자동으로 다시 계산한다. view가 안 보일 때는 표시만 해 두고, 다시 보일 때 계산한다.

## 7. 폴더 비교 방식

- `vscode.workspace.fs`로 양쪽을 재귀 탐색한다. 같은 상대 경로끼리 크기를 먼저 비교하고, 크기가 같으면 바이트 단위로 비교한다(동시 16개).
- 같은 파일은 목록에서 뺀다. 첨부한 첫 번째 스크린샷처럼 차이만 보여준다.
- 제외 규칙은 glob이 아니라 이름 목록(`treediff.folderCompare.excludeNames`)으로 정했다. 경로의 어느 segment든 일치하면 건너뛴다.
  - 의존성 없이 충분하다고 판단했다. glob이 필요해지면 바꾼다.
- symlink로 연결된 폴더는 순환할 수 있어서 따라가지 않는다.
- 폴더 비교는 자동 refresh를 하지 않는다. Refresh 버튼으로 다시 계산한다.
- Explorer 다중 선택에서는 VS Code가 넘겨준 선택 배열의 첫 번째를 왼쪽으로 둔다. 순서가 마음에 안 들면 Swap 버튼을 쓴다.
- 대용량 폴더: 파일 5,000개(차이 14개) + 20MB 파일 2개(하나는 마지막 바이트만 다름)를 이 Mac에서 0.35~0.5초 안에 비교했다(통합 테스트 로그). 더 큰 폴더나 네트워크 파일시스템은 측정하지 않았다.

## 8. 프로젝트 구성

- 기존 `ai-context-tools`와 같은 구성을 썼다: npm, `tsc`(bundler 없음), ESLint(typescript-eslint), `@vscode/vsce`, `@vscode/test-cli`.
  - 런타임 의존성은 없다.
- `engines.vscode`는 `^1.90.0`, `@types/vscode`는 `1.90.0`에 고정했다.
  - Cursor 3.33이 VS Code 1.147 기반이라(`product.json`의 `vscodeVersion`) 여유가 있다.
  - `vscode.changes`나 `TreeView.badge` 같은 API가 이 범위 안에 있다.
- git extension 타입은 VS Code 저장소의 `extensions/git/src/api/git.d.ts`를 그대로 복사했다(`src/typings/git.d.ts`, MIT).
- 통합 테스트는 설치된 VS Code나 Cursor(`VSCODE_TEST_EXECUTABLE`)로 실행하고, `--enable-proposed-api iamssen.treediff`를 넘긴다.
  - 테스트 파일: `unit.test.ts`(인자 해석, swap, decoration), `folder.test.ts`, `git.test.ts`. 공통 함수는 `helpers.ts`.
  - git 테스트 동안에만 `git.openRepositoryInParentFolders`를 `always`로 바꾸고, 끝나면 원래 값으로 돌린다. 이유는 9번 항목.
  - built-in git extension이 필요해서 `--disable-extensions`는 쓰지 않는다.

## 9. Cursor의 git API 차이

- Cursor 3.33의 git extension은 `api.openRepository(uri)`에서 `openIfParent`를 넘기지 않는다. VS Code 1.149는 `{ openIfClosed: true, openIfParent: true }`를 넘긴다.
  - 근거: 두 앱의 `extensions/git/dist/main.js`를 직접 비교했다.
  - 그래서 Cursor에서는 워크스페이스 밖 repo를 `openRepository`로 열 수 없다(`git.openRepositoryInParentFolders`가 기본값 `prompt`일 때). Git 로그에는 `rev-parse --show-toplevel`까지만 찍히고 조용히 `null`이 돌아온다.
- 실사용 영향은 작다고 판단했다.
  - Graph에 보이는 repo는 이미 열려 있으므로 `getRepository`로 바로 찾는다. `openRepository`는 그 경우가 아닐 때의 fallback이다.
  - Command Palette 진입점은 이미 열린 repo(`api.repositories`) 중에서 고른다.
- 코드는 바꾸지 않았고, 테스트에서만 위 설정을 켠다.

## 검증한 것

2026-12-09 기준. 통합 테스트 24건을 다음 세 조합으로 돌렸고 모두 통과했다.

- VS Code 1.149, proposed API 허용
- VS Code 1.149, proposed API 미허용 (로그에 proposal 거부만 찍히고 Graph 메뉴만 빠짐)
- Cursor 3.33, proposed API 허용 (로그에 proposal 거부 없음)

테스트가 확인하는 내용:

- Graph 메뉴 인자 해석
  - extHost가 넘기는 `SourceControl`, `SourceControlHistoryItem` 모양
  - 순서가 바뀌거나 배열로 감싸인 경우
  - `displayId`나 `subject`가 없는 경우, SourceControl을 commit으로 잘못 읽지 않는지
  - 인자가 없거나 repo가 아닌 경로일 때 기존 비교를 유지하는지
- 폴더 비교
  - 추가, 삭제, 크기 차이, 같은 크기의 내용 차이, 바이너리 파일
  - 공백, 한글, `#`, `%`, `?`가 들어간 이름에서 diff와 빈 쪽 문서가 맞게 열리는지
  - 한쪽은 파일이고 다른 쪽은 같은 이름의 폴더인 경우, tree item id가 겹치지 않는지
  - 같은 폴더는 차이 없음으로 나오고, 빈 폴더 차이는 무시
  - Select for Compare → Compare with Selected 흐름, 두 폴더가 아닌 선택 거부(폴더 1개, 폴더+파일, 폴더 3개)
  - 제외 설정을 바꾸면 다시 계산하고, 되돌리면 원래대로
  - swap 뒤 diff 방향, Open File이 존재하는 쪽을 여는지, Clear 뒤 빈 상태에서 view 명령이 무시되는지
  - 파일 5,000개 + 20MB 파일 2개
- Commit 비교
  - committed, staged, unstaged, untracked, 삭제 변경, `.gitignore`로 무시한 파일 제외
  - staged rename과 index에 올리지 않은 이동
  - 한글과 공백이 들어간 경로, 깊은 폴더
  - hash 외에 tag, branch, `main~1`, `HEAD~1` ref, 없는 ref는 에러
  - working tree가 바뀌면 자동으로 다시 계산
  - untracked 설정을 끄고 켰을 때
  - swap 뒤 라벨과 diff 방향
- 배포
  - 깨끗한 clone에서 workflow 단계(`npm ci`, lint, 태그와 version 비교, `vsce package`)를 로컬로 실행해 vsix가 만들어졌다. 태그가 version과 다르면 검사에서 걸렸다.
  - vsix에는 `out/*.js`, `package.json`, README, CHANGELOG, LICENSE, 아이콘만 들어간다(테스트 코드와 소스 제외).
  - 만든 vsix를 VS Code와 Cursor CLI로 임시 extensions 폴더에 설치했고 `iamssen.treediff@0.0.1`로 잡혔다. 평소 쓰는 extensions 폴더에는 설치하지 않았다.

## 아직 확인하지 않은 것

- 화면. 테스트는 API 수준(TreeItem, 탭 입력, 문서 내용)에서만 확인했다. 실제 렌더링(아이콘, 배지 색, 진행 표시줄)은 보지 못했다.
- 실제 Source Control Graph에서 우클릭 메뉴가 뜨는지. 테스트는 명령을 직접 호출했다.
  - Cursor 워크벤치 코드에 `scm/historyItem/context` 메뉴 id가 등록되어 있는 것까지만 확인했다.
- Cursor에서 `argv.json`의 `enable-proposed-api`가 먹는지. 테스트는 명령줄 인자로 넘겼다.
- Command Palette의 commit 선택 QuickPick 조작. 같은 ref 처리 경로(`GitWorkingTreeComparison`)는 테스트했지만 QuickPick 입력 자체는 자동화하지 않았다.
- CI에서는 통합 테스트를 돌리지 않는다(화면이 필요해서). Release workflow는 lint와 패키징만 한다.
