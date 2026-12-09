# treediff 명세

코드만 읽어서는 알 수 없는 제약과 이유만 둔다. 경로는 `code/` 기준이다.

## 배포와 proposed API

- Source Control Graph의 commit 우클릭 메뉴(`scm/historyItem/context`)는 proposed API `contribSourceControlHistoryItemMenu`다. 에디터 `product.json`의 allowlist에 오르거나 사용자가 `--enable-proposed-api iamssen.treediff`를 켠 경우에만 메뉴가 생긴다. VS Code 1.149와 Cursor 3.33의 allowlist에는 이 proposal을 쓰는 extension이 없다.
- 그래서 Marketplace에 올리지 않고 GitHub Release에 vsix만 올린다. 사용자는 `argv.json`의 `"enable-proposed-api": ["iamssen.treediff"]`로 켠다.
- proposal을 허용하지 않아도 extension은 정상 동작하고 Graph 메뉴만 빠진다. 그래서 같은 기능을 Command Palette(`treediff.compareCommitWithWorkingTree`)로도 제공한다. 이 진입점을 없애지 않는다.
- `engines.vscode`는 `^1.90.0`, `@types/vscode`는 `1.90.0`에 고정한다. Cursor 3.33이 VS Code 1.147 기반이므로, 최신 VS Code에만 있는 API를 쓰지 않도록 타입으로 막는다.
- vsce는 패키지 폴더(`code/`) 밖의 파일을 읽지 못한다(`--readme-path ../README.md`도 거부한다). 그래서 `code/README.md`와 `code/LICENSE`는 저장소 루트 파일을 가리키는 symlink다. vsix의 README는 루트 README이고, README의 상대 링크는 vsce가 `repository` URL 기준(저장소 루트)으로 바꾼다.

## Source Control Graph 메뉴 인자

- VS Code는 메뉴 명령에 `(SourceControl, SourceControlHistoryItem)`을 넘긴다(`scmHistoryViewPane.ts`). proposed API라서 형태가 바뀔 수 있어, 순서가 아니라 모양(`rootUri`가 `Uri`인 객체, `id`와 `parentIds`·`subject`·`message` 중 하나를 가진 객체)으로 찾는다.
- 실제 Graph 화면에서 우클릭해 확인한 적은 없다. 테스트는 같은 모양의 인자로 명령을 호출한다.

## Commit ↔ Working Tree

- 목록은 git extension API의 `repository.diffWith(ref)`(`git diff --name-status -z --diff-filter=ADMR <ref>`)로 얻는다. staged와 unstaged 변경이 모두 들어간다.
- untracked 파일은 `git diff`에 없으므로 `repository.state`의 `workingTreeChanges`·`untrackedChanges`에서 UNTRACKED를 골라 추가로 넣는다. git extension 설정(`git.untrackedChanges`)에 따라 둘 중 한쪽에만 들어 있다.
- rename 항목의 "내용 변화 없음"(`contentUnchanged`)은 유사도(R100)가 아니라 commit 쪽 blob(`repository.buffer`)과 working tree 파일의 바이트를 비교해 정한다. `diffWith`가 유사도를 주지 않고, 오른쪽이 미커밋 수정이 반영된 working tree라서 index 기준 유사도와 어긋날 수 있다.
- rename은 git 기본값 `diff.renames=true`일 때만 감지된다. index에 올라간 이동(`git mv`)은 rename 한 항목, index에 올리지 않은 이동은 삭제 + untracked 추가 두 항목이다.
- Cursor의 git API `openRepository`는 VS Code와 달리 `openIfParent`를 넘기지 않는다. 그래서 Cursor에서는 워크스페이스 밖 repo를 열지 못한다(`git.openRepositoryInParentFolders`가 기본값 `prompt`일 때 조용히 `null`). Graph에 보이는 repo는 이미 열려 있으므로 `getRepository`가 먼저 찾고, `openRepository`는 fallback이다.

## 폴더 비교

- 제외 규칙(`treediff.folderCompare.excludeNames`)은 glob이 아니라 경로 segment 이름이다.
- symlink로 연결된 폴더는 순환할 수 있어서 따라가지 않는다. 파일 차이가 없는 빈 폴더는 차이로 보지 않는다.
- 폴더 비교는 파일 변경을 감시하지 않는다. 다시 계산하려면 Refresh를 누른다. 설정이 바뀌면 다시 계산한다.

## Changes view

- Expand All은 TreeView API에 없어서 폴더 항목의 `id`에 세대 번호를 넣고 올리는 방식으로 만든다. `id`가 바뀐 항목은 VS Code가 새 항목으로 보고 `Expanded` 상태로 그린다. Collapse All은 built-in 명령 `workbench.actions.treeView.treediff.changes.collapseAll`을 부른다(`showCollapseAll`을 켜면 상단 아이콘이 고정되어 `...`로 옮길 수 없다).
- 내용 변화 없는 rename의 dim은 file decoration 색(`disabledForeground`)으로 한다. TreeItem에는 항목을 흐리게 하는 속성이 없다.

## 테스트와 CI

- 통합 테스트는 `VSCODE_TEST_EXECUTABLE`로 설치된 VS Code나 Cursor에서 돌린다. built-in git extension이 필요해서 `--disable-extensions`를 쓰지 않는다.
- git 테스트는 Cursor 때문에 실행 중에만 `git.openRepositoryInParentFolders`를 `always`로 바꾸고 끝나면 되돌린다.
- CI(Release workflow)는 화면이 없어서 통합 테스트를 돌리지 않는다. lint와 패키징만 한다.
