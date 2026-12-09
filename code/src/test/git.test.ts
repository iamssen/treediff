import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { ChangeDecorationProvider } from '../changesView';
import { GitWorkingTreeComparison } from '../gitComparison';
import {
	activeDiffInput,
	commitAll,
	entry,
	getExports,
	getGit,
	git,
	initRepo,
	kinds,
	openRepository,
	setConfig,
	text,
	waitFor,
	write,
} from './helpers';

/** Source Control Graph 메뉴가 넘기는 것과 같은 모양의 인자로 비교를 연다. */
async function compareFromGraph(rootUri: vscode.Uri, hash: string, subject = 'commit'): Promise<void> {
	await vscode.commands.executeCommand(
		'treediff.compareHistoryItemWithWorkingTree',
		{ id: 'git', label: 'Git', rootUri },
		{ id: hash, parentIds: [], subject, message: subject, displayId: hash.slice(0, 7) },
	);
}

suite('Git comparison', () => {
	// 테스트 repo는 워크스페이스 밖에 있다. Cursor의 git API openRepository는 VS Code와 달리
	// openIfParent를 넘기지 않아서, 이 설정 없이는 워크스페이스 밖 repo를 열지 않는다.
	const gitConfig = () => vscode.workspace.getConfiguration('git');
	let previousParentFolders: unknown;
	suiteSetup(async () => {
		previousParentFolders = gitConfig().inspect('openRepositoryInParentFolders')?.globalValue;
		await gitConfig().update('openRepositoryInParentFolders', 'always', vscode.ConfigurationTarget.Global);
	});
	suiteTeardown(async () => {
		await gitConfig().update('openRepositoryInParentFolders', previousParentFolders, vscode.ConfigurationTarget.Global);
	});

	teardown(async () => {
		await vscode.commands.executeCommand('workbench.action.closeAllEditors');
	});

	test('compares a commit with the working tree', async () => {
		const exports = await getExports();
		const repo = initRepo('treediff-repo-');
		write(repo, 'keep.txt', 'keep');
		write(repo, 'modify.txt', 'v1\n');
		write(repo, 'remove.txt', 'remove');
		write(repo, 'src/later.txt', 'later v1');
		const first = commitAll(repo, 'first commit');

		write(repo, 'src/later.txt', 'later v2');
		write(repo, 'committed-new.txt', 'new');
		commitAll(repo, 'second commit');

		write(repo, 'modify.txt', 'v2\n');
		fs.rmSync(path.join(repo, 'remove.txt'));
		write(repo, 'staged-new.txt', 'staged');
		git(repo, 'add', 'staged-new.txt');
		write(repo, 'untracked.txt', 'untracked');
		write(repo, '.gitignore', 'ignored.log\n');
		write(repo, 'ignored.log', 'ignored');

		const repository = await openRepository(await getGit(), repo);
		await compareFromGraph(repository.rootUri, first, 'first commit');

		assert.deepStrictEqual(kinds(exports), {
			'.gitignore': 'added',
			'committed-new.txt': 'added',
			'modify.txt': 'modified',
			'remove.txt': 'deleted',
			'src/later.txt': 'modified',
			'staged-new.txt': 'added',
			'untracked.txt': 'added',
		});
		assert.deepStrictEqual(exports.view.labels, { left: first.slice(0, 7), right: 'Working Tree' });

		await vscode.commands.executeCommand('treediff.openDiff', entry(exports, 'modify.txt'));
		const diff = activeDiffInput();
		assert.strictEqual(diff.original.scheme, 'git');
		assert.strictEqual(await text(diff.original), 'v1\n');
		assert.strictEqual(diff.modified.fsPath, path.join(repo, 'modify.txt'));

		await vscode.commands.executeCommand('treediff.openDiff', entry(exports, 'remove.txt'));
		const removedDiff = activeDiffInput();
		assert.strictEqual(await text(removedDiff.original), 'remove');
		assert.strictEqual(removedDiff.modified.scheme, 'treediff-empty');

		await vscode.commands.executeCommand('treediff.openDiff', entry(exports, 'untracked.txt'));
		const untrackedDiff = activeDiffInput();
		assert.strictEqual(untrackedDiff.original.scheme, 'treediff-empty');
		assert.strictEqual(await text(untrackedDiff.modified), 'untracked');

		// swap하면 Working Tree가 왼쪽으로 간다.
		await vscode.commands.executeCommand('treediff.swap');
		assert.deepStrictEqual(exports.view.labels, { left: 'Working Tree', right: first.slice(0, 7) });
		assert.strictEqual(entry(exports, 'remove.txt').kind, 'added');
		await vscode.commands.executeCommand('treediff.openDiff', entry(exports, 'modify.txt'));
		assert.strictEqual(await text(activeDiffInput().modified), 'v1\n');

		await exports.view.openAll();
	});

	test('shows a staged rename and an unstaged move', async () => {
		const exports = await getExports();
		const repo = initRepo('treediff-rename-');
		write(repo, 'old-name.txt', 'renamed content\n'.repeat(10));
		write(repo, 'moved.txt', 'moved content\n'.repeat(10));
		const base = commitAll(repo, 'base');

		fs.mkdirSync(path.join(repo, 'docs'));
		git(repo, 'mv', 'old-name.txt', 'docs/new-name.txt');
		fs.mkdirSync(path.join(repo, 'elsewhere'));
		fs.renameSync(path.join(repo, 'moved.txt'), path.join(repo, 'elsewhere/moved.txt'));

		const repository = await openRepository(await getGit(), repo);
		await compareFromGraph(repository.rootUri, base);

		// git mv로 index에 올린 rename은 rename으로, 그냥 옮긴 파일은 삭제+untracked 추가로 나온다.
		assert.deepStrictEqual(kinds(exports), {
			'docs/new-name.txt': 'renamed',
			'elsewhere/moved.txt': 'added',
			'moved.txt': 'deleted',
		});

		const renamed = entry(exports, 'docs/new-name.txt');
		assert.strictEqual(renamed.originalPath, 'old-name.txt');
		await vscode.commands.executeCommand('treediff.openDiff', renamed);
		const diff = activeDiffInput();
		assert.strictEqual(await text(diff.original), 'renamed content\n'.repeat(10));
		assert.strictEqual(diff.modified.fsPath, path.join(repo, 'docs/new-name.txt'));

		const node = exports.view.getChildren().flatMap(root => [root, ...exports.view.getChildren(root)])
			.find(item => item.type === 'file' && item.entry.path === 'docs/new-name.txt')!;
		assert.strictEqual(exports.view.getTreeItem(node).description, '← old-name.txt');

		await vscode.commands.executeCommand('treediff.swap');
		const swapped = entry(exports, 'old-name.txt');
		assert.deepStrictEqual([swapped.kind, swapped.originalPath], ['renamed', 'docs/new-name.txt']);
	});

	test('dims and filters renames without content changes', async () => {
		const exports = await getExports();
		const repo = initRepo('treediff-pure-rename-');
		write(repo, 'pure.txt', 'same content\n'.repeat(10));
		write(repo, 'edited.txt', 'edited content\n'.repeat(10));
		write(repo, 'keep.txt', 'keep\n');
		const base = commitAll(repo, 'base');

		fs.mkdirSync(path.join(repo, 'moved'));
		git(repo, 'mv', 'pure.txt', 'moved/pure.txt');
		git(repo, 'mv', 'edited.txt', 'moved/edited.txt');
		write(repo, 'moved/edited.txt', 'edited content\n'.repeat(10) + 'one more line\n');
		write(repo, 'keep.txt', 'changed\n');

		const repository = await openRepository(await getGit(), repo);
		await compareFromGraph(repository.rootUri, base);

		try {
			assert.strictEqual(entry(exports, 'moved/pure.txt').contentUnchanged, true);
			assert.strictEqual(entry(exports, 'moved/edited.txt').contentUnchanged, false);
			assert.strictEqual(entry(exports, 'keep.txt').contentUnchanged, undefined);

			const decorationOf = (entryPath: string) => {
				const node = exports.view.getChildren().flatMap(root => [root, ...exports.view.getChildren(root)])
					.find(item => item.type === 'file' && item.entry.path === entryPath)!;
				const item = exports.view.getTreeItem(node);
				return new ChangeDecorationProvider().provideFileDecoration(item.resourceUri!);
			};
			assert.strictEqual(decorationOf('moved/pure.txt')?.badge, 'R');
			assert.strictEqual((decorationOf('moved/pure.txt')?.color as { id: string }).id, 'disabledForeground');
			assert.strictEqual((decorationOf('moved/edited.txt')?.color as { id: string }).id, 'gitDecoration.renamedResourceForeground');

			// 필터를 켜면 경로만 바뀐 rename만 빠진다.
			await vscode.commands.executeCommand('treediff.hideUnchangedRenames');
			await waitFor(() => !('moved/pure.txt' in kinds(exports)), 'filter to hide the pure rename');
			assert.deepStrictEqual(kinds(exports), { 'moved/edited.txt': 'renamed', 'keep.txt': 'modified' });

			// swap해도 판정은 유지된다.
			await vscode.commands.executeCommand('treediff.swap');
			await vscode.commands.executeCommand('treediff.showUnchangedRenames');
			await waitFor(() => 'pure.txt' in kinds(exports), 'filter to show the pure rename');
			assert.strictEqual(entry(exports, 'pure.txt').contentUnchanged, true);
			await vscode.commands.executeCommand('treediff.swap');
		} finally {
			await setConfig('hideUnchangedRenames', undefined);
		}
	});

	test('handles unusual file names and nested folders', async () => {
		const exports = await getExports();
		const repo = initRepo('treediff-names-repo-');
		write(repo, '공백 있는 폴더/파일 이름.txt', '처음\n');
		write(repo, 'a/b/c/deep.txt', 'deep v1\n');
		const base = commitAll(repo, 'base');
		write(repo, '공백 있는 폴더/파일 이름.txt', '나중\n');
		write(repo, 'a/b/c/deep.txt', 'deep v2\n');

		const repository = await openRepository(await getGit(), repo);
		await compareFromGraph(repository.rootUri, base);
		assert.deepStrictEqual(kinds(exports), {
			'a/b/c/deep.txt': 'modified',
			'공백 있는 폴더/파일 이름.txt': 'modified',
		});

		await vscode.commands.executeCommand('treediff.openDiff', entry(exports, '공백 있는 폴더/파일 이름.txt'));
		assert.strictEqual(await text(activeDiffInput().original), '처음\n');
	});

	test('accepts branch, tag and relative refs', async () => {
		const repo = initRepo('treediff-refs-');
		write(repo, 'file.txt', 'one\n');
		commitAll(repo, 'one');
		git(repo, 'tag', 'v1');
		write(repo, 'file.txt', 'two\n');
		write(repo, 'second.txt', 'second\n');
		commitAll(repo, 'two');
		git(repo, 'branch', 'feature', 'HEAD~1');

		const api = await getGit();
		const repository = await openRepository(api, repo);

		for (const ref of ['v1', 'feature', 'main~1', 'HEAD~1']) {
			const comparison = new GitWorkingTreeComparison(api, repository, { ref, label: ref });
			try {
				const entries = await comparison.load();
				assert.deepStrictEqual(
					entries.map(item => [item.path, item.kind]),
					[['file.txt', 'modified'], ['second.txt', 'added']],
					`ref ${ref}`,
				);
			} finally {
				comparison.dispose();
			}
		}

		// HEAD와 깨끗한 working tree는 차이가 없다.
		const head = new GitWorkingTreeComparison(api, repository, { ref: 'HEAD', label: 'HEAD' });
		try {
			assert.deepStrictEqual(await head.load(), []);
		} finally {
			head.dispose();
		}

		const missing = new GitWorkingTreeComparison(api, repository, { ref: 'no-such-ref', label: 'no-such-ref' });
		try {
			await assert.rejects(missing.load());
		} finally {
			missing.dispose();
		}
	});

	test('refreshes when the working tree changes', async () => {
		const exports = await getExports();
		const repo = initRepo('treediff-auto-');
		write(repo, 'a.txt', 'a\n');
		const base = commitAll(repo, 'base');

		const repository = await openRepository(await getGit(), repo);
		await compareFromGraph(repository.rootUri, base);
		assert.deepStrictEqual(kinds(exports), {});

		write(repo, 'a.txt', 'changed\n');
		write(repo, 'new.txt', 'new\n');
		// git extension의 file watcher 대신 status()로 상태 변경을 확실히 일으킨다.
		await repository.status();
		await waitFor(
			() => JSON.stringify(kinds(exports)) === JSON.stringify({ 'a.txt': 'modified', 'new.txt': 'added' }),
			'auto refresh after the working tree changed',
		);

		fs.rmSync(path.join(repo, 'new.txt'));
		write(repo, 'a.txt', 'a\n');
		await repository.status();
		await waitFor(() => exports.view.displayedEntries.length === 0, 'auto refresh after reverting');
	});

	test('can leave out untracked files', async () => {
		const exports = await getExports();
		const repo = initRepo('treediff-untracked-');
		write(repo, 'a.txt', 'a\n');
		const base = commitAll(repo, 'base');
		write(repo, 'a.txt', 'b\n');
		write(repo, 'untracked.txt', 'u\n');

		const repository = await openRepository(await getGit(), repo);
		await compareFromGraph(repository.rootUri, base);
		assert.deepStrictEqual(kinds(exports), { 'a.txt': 'modified', 'untracked.txt': 'added' });

		try {
			await setConfig('git.includeUntracked', false);
			await waitFor(() => JSON.stringify(kinds(exports)) === JSON.stringify({ 'a.txt': 'modified' }), 'untracked to disappear');
		} finally {
			await setConfig('git.includeUntracked', undefined);
		}
		await waitFor(() => exports.view.displayedEntries.length === 2, 'untracked to come back');
	});

	test('keeps the current comparison when the graph arguments are unusable', async () => {
		const exports = await getExports();
		const repo = initRepo('treediff-badargs-');
		write(repo, 'a.txt', 'a\n');
		const base = commitAll(repo, 'base');
		write(repo, 'a.txt', 'b\n');
		const repository = await openRepository(await getGit(), repo);
		await compareFromGraph(repository.rootUri, base);
		const before = exports.view.displayedEntries;
		assert.strictEqual(before.length, 1);

		// 명령은 예외를 던지지 않고 에러 알림만 띄운다.
		await vscode.commands.executeCommand('treediff.compareHistoryItemWithWorkingTree');
		await vscode.commands.executeCommand('treediff.compareHistoryItemWithWorkingTree', { rootUri: repository.rootUri });
		await vscode.commands.executeCommand(
			'treediff.compareHistoryItemWithWorkingTree',
			{ rootUri: vscode.Uri.file(path.join(repo, '..')) },
			{ id: base, parentIds: [] },
		);
		assert.deepStrictEqual(exports.view.displayedEntries, before);
	});
});
