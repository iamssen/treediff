import * as assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { ChangeDecorationProvider } from '../changesView';
import type { TreeDiffExports } from '../extension';
import type { GitExtension } from '../typings/git';

function tempDir(prefix: string): string {
	return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

function write(root: string, relative: string, content: string): void {
	const file = path.join(root, relative);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, content);
}

function git(cwd: string, ...args: string[]): string {
	return execFileSync('git', args, {
		cwd,
		encoding: 'utf8',
		env: {
			...process.env,
			GIT_AUTHOR_NAME: 'test',
			GIT_AUTHOR_EMAIL: 'test@example.com',
			GIT_COMMITTER_NAME: 'test',
			GIT_COMMITTER_EMAIL: 'test@example.com',
		},
	}).trim();
}

async function getExports(): Promise<TreeDiffExports> {
	const extension = vscode.extensions.getExtension<TreeDiffExports>('iamssen.treediff');
	assert.ok(extension, 'extension should be installed');
	return extension.isActive ? extension.exports : await extension.activate();
}

function kinds(exports: TreeDiffExports): Record<string, string> {
	return Object.fromEntries(exports.view.displayedEntries.map(entry => [entry.path, entry.kind]));
}

function activeDiffInput(): vscode.TabInputTextDiff {
	const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
	assert.ok(input instanceof vscode.TabInputTextDiff, 'active tab should be a diff editor');
	return input;
}

async function text(uri: vscode.Uri): Promise<string> {
	return (await vscode.workspace.openTextDocument(uri)).getText();
}

suite('TreeDiff', () => {
	teardown(async () => {
		await vscode.commands.executeCommand('workbench.action.closeAllEditors');
	});

	test('compares two folders', async () => {
		const exports = await getExports();
		const left = tempDir('treediff-left-');
		const right = tempDir('treediff-right-');

		write(left, 'same.txt', 'same');
		write(right, 'same.txt', 'same');
		write(left, 'size.txt', 'short');
		write(right, 'size.txt', 'longer content');
		write(left, 'bytes.txt', 'aaaa');
		write(right, 'bytes.txt', 'bbbb');
		write(left, 'only-left.txt', 'left');
		write(right, 'nested/deep/only-right.ts', 'export {};');
		write(left, 'node_modules/ignored.js', 'left');
		write(right, 'node_modules/ignored.js', 'right');

		const leftUri = vscode.Uri.file(left);
		const rightUri = vscode.Uri.file(right);
		await vscode.commands.executeCommand('treediff.compareSelectedFolders', leftUri, [leftUri, rightUri]);

		assert.deepStrictEqual(kinds(exports), {
			'bytes.txt': 'modified',
			'nested/deep/only-right.ts': 'added',
			'only-left.txt': 'deleted',
			'size.txt': 'modified',
		});

		const modified = exports.view.displayedEntries.find(entry => entry.path === 'size.txt')!;
		await vscode.commands.executeCommand('treediff.openDiff', modified);
		const diff = activeDiffInput();
		assert.strictEqual(diff.original.fsPath, path.join(left, 'size.txt'));
		assert.strictEqual(diff.modified.fsPath, path.join(right, 'size.txt'));

		const added = exports.view.displayedEntries.find(entry => entry.kind === 'added')!;
		await vscode.commands.executeCommand('treediff.openDiff', added);
		const addedDiff = activeDiffInput();
		assert.strictEqual(addedDiff.original.scheme, 'treediff-empty');
		assert.strictEqual(await text(addedDiff.original), '');
		assert.strictEqual(await text(addedDiff.modified), 'export {};');

		await vscode.commands.executeCommand('treediff.swap');
		assert.deepStrictEqual(kinds(exports), {
			'bytes.txt': 'modified',
			'nested/deep/only-right.ts': 'deleted',
			'only-left.txt': 'added',
			'size.txt': 'modified',
		});

		await exports.view.openAll();

		// tree 모드: 자식이 폴더 하나뿐인 nested/deep은 한 줄로 합쳐지고, 폴더가 파일보다 먼저 온다.
		const roots = exports.view.getChildren();
		const labels = roots.map(node => {
			const item = exports.view.getTreeItem(node);
			return typeof item.label === 'string' ? item.label : item.resourceUri?.path.split('/').pop();
		});
		assert.deepStrictEqual(labels, ['nested/deep', 'bytes.txt', 'only-left.txt', 'size.txt']);

		const fileItem = exports.view.getTreeItem(roots[2]);
		assert.strictEqual(fileItem.command?.command, 'treediff.openDiff');
		const decoration = new ChangeDecorationProvider().provideFileDecoration(fileItem.resourceUri!);
		assert.strictEqual(decoration?.badge, 'A');

		await vscode.commands.executeCommand('treediff.viewAsList');
		try {
			const listItems = exports.view.getChildren().map(node => exports.view.getTreeItem(node));
			assert.strictEqual(listItems.length, 4);
			const nested = listItems.find(item => item.resourceUri?.path.endsWith('only-right.ts'));
			assert.strictEqual(nested?.description, 'nested/deep');
		} finally {
			await vscode.commands.executeCommand('treediff.viewAsTree');
		}
	});

	test('rejects a selection that is not two folders', async () => {
		const exports = await getExports();
		const before = exports.view.displayedEntries;
		const folder = vscode.Uri.file(tempDir('treediff-single-'));
		await vscode.commands.executeCommand('treediff.compareSelectedFolders', folder, [folder]);
		assert.deepStrictEqual(exports.view.displayedEntries, before);
	});

	test('compares a commit with the working tree', async () => {
		const exports = await getExports();
		const repo = tempDir('treediff-repo-');
		git(repo, 'init', '-q', '-b', 'main');
		write(repo, 'keep.txt', 'keep');
		write(repo, 'modify.txt', 'v1\n');
		write(repo, 'remove.txt', 'remove');
		write(repo, 'src/later.txt', 'later v1');
		git(repo, 'add', '.');
		git(repo, 'commit', '-q', '-m', 'first commit');
		const first = git(repo, 'rev-parse', 'HEAD');

		write(repo, 'src/later.txt', 'later v2');
		write(repo, 'committed-new.txt', 'new');
		git(repo, 'add', '.');
		git(repo, 'commit', '-q', '-m', 'second commit');

		write(repo, 'modify.txt', 'v2\n');
		fs.rmSync(path.join(repo, 'remove.txt'));
		write(repo, 'staged-new.txt', 'staged');
		git(repo, 'add', 'staged-new.txt');
		write(repo, 'untracked.txt', 'untracked');

		const gitApi = vscode.extensions.getExtension<GitExtension>('vscode.git')!;
		const api = (gitApi.isActive ? gitApi.exports : await gitApi.activate()).getAPI(1);
		const repository = await api.openRepository(vscode.Uri.file(repo));
		assert.ok(repository, 'git extension should open the test repository');
		await repository.status();

		// Source Control Graph 메뉴가 넘기는 것과 같은 모양의 인자.
		await vscode.commands.executeCommand(
			'treediff.compareHistoryItemWithWorkingTree',
			{ rootUri: repository.rootUri },
			{ id: first, parentIds: [], subject: 'first commit', message: 'first commit' },
		);

		assert.deepStrictEqual(kinds(exports), {
			'committed-new.txt': 'added',
			'modify.txt': 'modified',
			'remove.txt': 'deleted',
			'src/later.txt': 'modified',
			'staged-new.txt': 'added',
			'untracked.txt': 'added',
		});

		const modified = exports.view.displayedEntries.find(entry => entry.path === 'modify.txt')!;
		await vscode.commands.executeCommand('treediff.openDiff', modified);
		const diff = activeDiffInput();
		assert.strictEqual(diff.original.scheme, 'git');
		assert.strictEqual(await text(diff.original), 'v1\n');
		assert.strictEqual(diff.modified.fsPath, path.join(repo, 'modify.txt'));

		const removed = exports.view.displayedEntries.find(entry => entry.path === 'remove.txt')!;
		await vscode.commands.executeCommand('treediff.openDiff', removed);
		const removedDiff = activeDiffInput();
		assert.strictEqual(await text(removedDiff.original), 'remove');
		assert.strictEqual(removedDiff.modified.scheme, 'treediff-empty');

		await exports.view.openAll();
	});
});
