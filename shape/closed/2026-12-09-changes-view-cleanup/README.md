# Changes view 정리

## 의뢰

Changes view를 쓰면서 불편했던 세 가지를 고친다.

1. **Activity Bar 아이콘의 숫자 배지를 없앤다.** 변경 파일 개수가 알림 개수처럼 보여서 불필요하게 주의를 끈다.
2. **내용이 바뀌지 않은 rename(단순 경로 이동)을 숨기는 필터를 둔다.** 필터를 끄고 보이는 상태에서는 이런 항목을 흐린 회색으로 dim 처리해서 실제 수정이 있는 파일과 구분한다.
3. **view 상단 toolbar를 정리한다.** 자주 쓰는 것만 남기고 나머지는 `...` 메뉴로 보낸다. 전체 접기에 대응하는 전체 펼치기도 둔다.

## 현재 상태 (코드를 읽고 확인한 것)

- 배지는 `ChangesView.render()`의 `treeView.badge`가 만든다(`code/src/changesView.ts`).
- toolbar의 `navigation` 그룹에 Open All Changes, Swap, Refresh, View as List/Tree, Clear가 있다(`code/package.json`의 `view/title`).
- 맨 앞의 collapse 아이콘은 `createTreeView`의 `showCollapseAll: true`가 만든 built-in이다.
- `...` 메뉴에는 Compare Commit…, Compare Folders…가 `1_new` 그룹으로 있다.
- rename은 git 비교에서만 생긴다(`Status.INDEX_RENAMED` → `kind: 'renamed'`). 폴더 비교에는 rename이 없다.
- rename 항목은 내용이 바뀐 것도(R087 등) 같은 `renamed`로 들어온다. 현재는 "경로만 바뀐 것"과 "경로도 바뀌고 내용도 바뀐 것"을 구분하지 않는다.

## 결정

### 1. 배지 제거

- `treeView.badge`를 설정하는 코드를 없앤다. 대체 표시는 두지 않는다.
- 개수 정보는 이미 목록에 보이므로 잃는 것이 없다.

### 2. 경로만 바뀐 rename 필터와 dim

- **"내용 변화 없는 rename"의 정의:** `kind`가 `renamed`이고 왼쪽(commit)과 오른쪽(working tree)의 내용이 바이트 단위로 같은 항목. git의 유사도(R100)에 기대지 않고 실제 내용을 비교한다. `diffWith`가 유사도를 주지 않고, working tree의 미커밋 수정까지 반영한 결과여야 하기 때문이다.
- 판정은 `DiffEntry`에 필드(예: `contentUnchanged`)로 싣는다. git 비교의 `load()`에서 rename 항목에 대해서만 계산한다. `swapEntry`는 이 값을 그대로 유지한다.
- **필터:** toolbar에 토글을 하나 둔다. 켜면 내용 변화 없는 rename을 목록에서 뺀다. 토글 상태는 `treediff.viewMode`처럼 설정(`treediff.hideUnchangedRenames`, 기본 `false`)에 저장하고, 아이콘은 상태별로 둘로 나눠서(viewAsTree/viewAsList와 같은 방식) 현재 상태를 알 수 있게 한다.
- **dim:** 필터가 꺼져 있어 보이는 상태에서, 내용 변화 없는 rename은 파일 decoration 색을 `disabledForeground`로 한다. `R` 배지는 유지한다. 이름 색만 흐려진다.
- 필터로 숨기면 폴더에 남는 항목이 없을 수 있다. 빈 폴더는 만들지 않는다(필터를 먼저 적용하고 tree를 만든다).
- 파일 수 비교, "No differences." 메시지, `Open All Changes`는 필터 적용 후 목록 기준이다. 필터 때문에 비면 "No differences." 대신 "All changes are hidden by the filter." 같은 안내를 보여준다.

### 3. toolbar 재배치

| 위치 | 항목 |
|---|---|
| 상단 아이콘 | Refresh, View as List/Tree, Clear Comparison, 위의 필터 토글 |
| `...` 메뉴 | Compare Commit…, Compare Folders…(기존), 구분선, Open All Changes, Swap Left and Right, Collapse All, Expand All |

- built-in collapse 아이콘이 상단에 계속 남지 않도록 `showCollapseAll`을 끄고, Collapse All을 우리 명령(`treediff.collapseAll`)으로 `...` 메뉴에 둔다. 구현은 built-in 명령 `workbench.actions.treeView.treediff.changes.collapseAll`을 호출한다.
- `treediff.expandAll`을 새로 둔다. tree 모드에서 모든 폴더를 펼친다. TreeView API에는 전체 펼치기가 없으므로 `reveal(node, { expand })`로 폴더를 펼치거나, 폴더 항목의 `id`를 바꿔서 `Expanded` 상태로 다시 그리게 하는 방식 중 구현하면서 더 단순한 쪽을 고른다. list 모드에서는 의미가 없으므로 메뉴에서 숨긴다(`treediff.viewMode == tree`).
- 새 명령은 모두 Command Palette에도 노출한다(`when`은 `treediff.hasComparison` 기준).

## 범위 밖

- 내용 변화 없는 `modified`(mode만 바뀐 파일 등)의 dim. 이번에는 rename만 다룬다.
- 폴더 비교에서의 이동 감지.
- 필터를 rename 외의 종류(A/D/M)로 확장하는 것.

## 완료 기준

- 비교를 열어도 Activity Bar 아이콘에 숫자가 없다.
- 순수 rename(`git mv`만 한 파일)이 필터를 켜면 사라지고, 끄면 회색으로 보인다. rename + 내용 수정이 있는 파일은 필터를 켜도 남고 dim되지 않는다.
- 상단에는 Refresh, View 전환, Clear, 필터만 보이고, `...`에 Open All Changes, Swap, Collapse All, Expand All이 있다.
- Collapse All 뒤에 Expand All로 모든 폴더가 다시 펼쳐진다.
- 통합 테스트에 rename 판정(순수 rename vs 수정 동반), 필터, 명령 등록을 추가하고 기존 테스트가 통과한다.
- `code/SPEC.md`에는 코드로 알 수 없는 제약(예: 내용 동일 판정을 유사도가 아니라 바이트 비교로 하는 이유)이 생기면 반영한다. `README.md`·`CHANGELOG.md`의 toolbar 관련 설명을 고친다.

## 종결 메모

의뢰서와 달라지거나 구현하면서 정한 것.

- 필터 토글은 처음에 rename이 있을 때만 나타나게 했다가, 기능이 있는지 알 수 없다는 지적으로 항상 보이게 바꿨다. rename이 없으면 `enablement: treediff.hasRenames`로 비활성(회색) 처리한다.
- Expand All은 폴더 항목의 `id`에 세대 번호를 넣는 방식으로 했다(`reveal`은 쓰지 않았다).
- 상단 아이콘 순서는 Refresh, View as Tree/List, 필터, Clear Comparison이다. 필터 아이콘은 `$(filter)`(숨김 꺼짐), `$(filter-filled)`(숨김 켜짐).
- 버전은 `0.0.2`로 올렸다(태그와 배포는 하지 않았다).
- 확인: 컴파일, lint, 통합 테스트(VS Code·Cursor 각 26건), 패키징. Cursor에 `0.0.2` vsix를 설치해 사용자가 직접 써 보았다. toolbar 배치와 dim 색의 실제 모습은 Agent가 화면으로 확인하지 않았다.
- 한계: git에 올리지 않고 그냥 옮긴 파일은 삭제 + 추가로 나와서 이 필터가 적용되지 않는다. 짝짓기는 하지 않았다.
