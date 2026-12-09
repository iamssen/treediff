# TreeDiff

**English** | [한국어](README.kr.md)

![TreeDiff preview](preview.webp)

A VS Code / Cursor extension that compares two things, shows the result as a **file list**, and opens VS Code's built-in diff editor when you click a file.

- **Commit ↔ Working Tree**: In the Source Control Graph, right-click a commit → `Compare with Working Tree (TreeDiff)`
- **Folder ↔ Folder**: In the Explorer, select two folders and right-click → `Compare Folders (TreeDiff)`

The list appears in the `Changes` view under the **TreeDiff** icon in the Activity Bar. Added (A), deleted (D), modified (M), and renamed (R) files are shown with git colors.

## Installation

This extension is not published to the Marketplace; the vsix is attached to a GitHub Release instead. The Source Control Graph menu relies on a proposed API that no Marketplace extension is currently allowed to use (see below).

1. Download `treediff-<version>.vsix` from [Releases](https://github.com/iamssen/treediff/releases).
2. Install it.

```bash
code --install-extension treediff-0.0.1.vsix
```

```bash
cursor --install-extension treediff-0.0.1.vsix
```

### Enabling the Source Control Graph menu

The commit context menu in the Graph (`scm/historyItem/context`) is a **proposed API** in VS Code. Unless you allow it, only this menu item is missing; everything else works as usual.

1. Run `Preferences: Configure Runtime Arguments` from the Command Palette. `argv.json` opens.
2. Add the following entry.

   ```jsonc
   "enable-proposed-api": ["iamssen.treediff"]
   ```

3. Quit the editor completely and reopen it. Reload Window is not enough.

File location: `~/.vscode/argv.json` for VS Code, `~/.cursor/argv.json` for Cursor.

> Cursor 3.33 did not reject this proposal when launched with the command-line argument `--enable-proposed-api iamssen.treediff` (confirmed by an integration test). We have not yet verified that the `argv.json` setting enables it, or that the menu actually appears in the Graph view.

## Usage

| Entry point | Action |
| --- | --- |
| Source Control Graph → right-click a commit → `Compare with Working Tree (TreeDiff)` | Compare that commit with the current working tree |
| Command Palette → `TreeDiff: Compare Commit with Working Tree...` | Pick from a commit list, or type a branch, tag, or hash |
| Explorer → select two folders → right-click → `Compare Folders (TreeDiff)` | Compare the two selected folders |
| Explorer → right-click a folder → `Select Folder for Compare` → right-click another folder → `Compare with Selected Folder` | Compare two folders that are far apart |
| Command Palette → `TreeDiff: Compare Folders...` | Compare using a folder picker dialog. Folders outside the workspace work too |

Buttons at the top of the `Changes` view:

- **Refresh**: Run the comparison again. A commit comparison is recomputed automatically when the working tree changes.
- **View as Tree / List**: Switch between a folder tree and a flat list.
- **Hide / Show Renames Without Content Changes**: Hide or show renames where only the path changed and the content is identical (always shown while a comparison is open, and disabled when there are no renames). While shown, such entries are dimmed gray.
- **Clear Comparison**: Clear the comparison.

`...` menu:

- **Open All Changes**: View all changes in a single multi-diff editor.
- **Swap Left and Right**: Swap the left and right sides. Additions and deletions are flipped as well.
- **Collapse All / Expand All**: Collapse or expand all folders in the tree (tree view only).

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `treediff.viewMode` | `tree` | `tree` or `list` |
| `treediff.hideUnchangedRenames` | `false` | Hide renames with no content changes |
| `treediff.folderCompare.excludeNames` | `[".git", "node_modules", ".DS_Store"]` | Names to skip in folder comparison. Every path segment is checked for a match |
| `treediff.git.includeUntracked` | `true` | Include untracked files as added files in commit comparison |

<details>
<summary>Development</summary>

The implementation and the npm package live in `code/`. Run npm commands from `code/`. Work follows shapeflow, and records of past work are in `shape/closed/`.

```bash
cd code
```

```bash
npm install
```

```bash
npm run compile
```

Press `F5` (Run Extension) in VS Code to launch the Extension Development Host. In development mode, proposed APIs are not allowed even on stable VS Code, so to see the Graph menu, `.vscode/launch.json` must include `--enable-proposed-api=iamssen.treediff` in its args. It is already set.

Integration tests run with an installed VS Code or Cursor. The tests create the test folders and git repos themselves in a temporary directory.

```bash
VSCODE_TEST_EXECUTABLE="/Applications/Visual Studio Code.app/Contents/MacOS/Code" npm test
```

```bash
VSCODE_TEST_EXECUTABLE="/Applications/Cursor.app/Contents/MacOS/Cursor" npm test
```

</details>

<details>
<summary>Release</summary>

1. Update `version` in `code/package.json` and `code/CHANGELOG.md`, then commit.
2. Push a tag. GitHub Actions (`.github/workflows/release.yml`) builds the vsix and attaches it to the Release.

```bash
git tag v0.0.1
```

```bash
git push origin main v0.0.1
```

The workflow fails if the tag differs from the version in `code/package.json`.

To check the workflow without creating a Release, run the `Release` workflow manually from the Actions page. It only runs lint and packaging.

To build just the vsix locally, run `npm run package` in `code/`.

</details>
