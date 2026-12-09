import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { ChangeDecorationProvider } from '../changesView';
import type { Node } from '../changesView';
import type { TreeDiffExports } from '../extension';
import { activeDiffInput, entry, getExports, kinds, setConfig, tempDir, text, waitFor, write } from './helpers';

async function compare(left: string, right: string): Promise<void> {
	const leftUri = vscode.Uri.file(left);
	const rightUri = vscode.Uri.file(right);
	await vscode.commands.executeCommand('treediff.compareSelectedFolders', leftUri, [leftUri, rightUri]);
}

function allNodes(exports: TreeDiffExports): Node[] {
	const result: Node[] = [];
	const visit = (nodes: Node[]) => {
		for (const node of nodes) {
			result.push(node);
			visit(exports.view.getChildren(node));
		}
	};
	visit(exports.view.getChildren());
	return result;
}

suite('Folder comparison', () => {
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

		await compare(left, right);

		assert.deepStrictEqual(kinds(exports), {
			'bytes.txt': 'modified',
			'nested/deep/only-right.ts': 'added',
			'only-left.txt': 'deleted',
			'size.txt': 'modified',
		});

		await vscode.commands.executeCommand('treediff.openDiff', entry(exports, 'size.txt'));
		const diff = activeDiffInput();
		assert.strictEqual(diff.original.fsPath, path.join(left, 'size.txt'));
		assert.strictEqual(diff.modified.fsPath, path.join(right, 'size.txt'));

		await vscode.commands.executeCommand('treediff.openDiff', entry(exports, 'nested/deep/only-right.ts'));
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

		// swap 뒤에는 diff의 방향도 바뀐다.
		await vscode.commands.executeCommand('treediff.openDiff', entry(exports, 'size.txt'));
		assert.strictEqual(activeDiffInput().original.fsPath, path.join(right, 'size.txt'));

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

	test('Expand All re-renders the folders as expanded and Collapse All runs', async () => {
		const exports = await getExports();
		const left = tempDir('treediff-expand-left-');
		const right = tempDir('treediff-expand-right-');
		write(right, 'a/b/one.txt', '1');
		write(right, 'c/two.txt', '2');
		await compare(left, right);

		const folderIds = () => exports.view.getChildren().map(node => exports.view.getTreeItem(node).id);
		const before = folderIds();
		await vscode.commands.executeCommand('treediff.collapseAll');
		await vscode.commands.executeCommand('treediff.expandAll');
		const after = folderIds();
		assert.strictEqual(after.length, before.length);
		assert.notDeepStrictEqual(after, before);
		const item = exports.view.getTreeItem(exports.view.getChildren()[0]);
		assert.strictEqual(item.collapsibleState, vscode.TreeItemCollapsibleState.Expanded);
	});

	test('rejects a selection that is not two folders', async () => {
		const exports = await getExports();
		const left = tempDir('treediff-reject-left-');
		const right = tempDir('treediff-reject-right-');
		write(right, 'only-right.txt', 'x');
		await compare(left, right);
		const before = exports.view.displayedEntries;
		assert.strictEqual(before.length, 1);

		const folder = vscode.Uri.file(tempDir('treediff-single-'));
		await vscode.commands.executeCommand('treediff.compareSelectedFolders', folder, [folder]);
		assert.deepStrictEqual(exports.view.displayedEntries, before);

		// 폴더 하나와 파일 하나
		const file = vscode.Uri.file(path.join(right, 'only-right.txt'));
		await vscode.commands.executeCommand('treediff.compareSelectedFolders', folder, [folder, file]);
		assert.deepStrictEqual(exports.view.displayedEntries, before);

		// 폴더 세 개
		const third = vscode.Uri.file(tempDir('treediff-third-'));
		await vscode.commands.executeCommand('treediff.compareSelectedFolders', folder, [folder, vscode.Uri.file(left), third]);
		assert.deepStrictEqual(exports.view.displayedEntries, before);
	});

	test('reports no differences for identical folders', async () => {
		const exports = await getExports();
		const left = tempDir('treediff-same-left-');
		const right = tempDir('treediff-same-right-');
		for (const root of [left, right]) {
			write(root, 'a.txt', 'same');
			write(root, 'dir/b.bin', new Uint8Array([0, 1, 2, 255]));
			fs.mkdirSync(path.join(root, 'empty-dir'));
		}
		// 빈 폴더가 한쪽에만 있어도 파일 차이가 없으면 같다고 본다.
		fs.mkdirSync(path.join(right, 'only-right-empty'));

		await compare(left, right);
		assert.deepStrictEqual(exports.view.displayedEntries, []);
		assert.deepStrictEqual(exports.view.getChildren(), []);
		assert.ok(exports.view.labels.left.includes('treediff-same-left-'));
		assert.ok(exports.view.labels.right.includes('treediff-same-right-'));

		// 바뀔 것이 없어도 openAll은 에러 없이 끝난다.
		await exports.view.openAll();
	});

	test('compares with a folder selected earlier', async () => {
		const exports = await getExports();
		const left = tempDir('treediff-pick-left-');
		const right = tempDir('treediff-pick-right-');
		write(left, 'a.txt', 'left');
		write(right, 'a.txt', 'right');

		await vscode.commands.executeCommand('treediff.selectFolderForCompare', vscode.Uri.file(left));
		await vscode.commands.executeCommand('treediff.compareWithSelectedFolder', vscode.Uri.file(right));
		assert.deepStrictEqual(kinds(exports), { 'a.txt': 'modified' });

		await vscode.commands.executeCommand('treediff.openDiff', entry(exports, 'a.txt'));
		const diff = activeDiffInput();
		assert.strictEqual(diff.original.fsPath, path.join(left, 'a.txt'));
		assert.strictEqual(diff.modified.fsPath, path.join(right, 'a.txt'));
	});

	test('handles unusual names, binary files and file/folder clashes', async () => {
		const exports = await getExports();
		const left = tempDir('treediff-names-left-');
		const right = tempDir('treediff-names-right-');

		write(right, 'with space.txt', 'space');
		write(right, '한글 폴더/파일.md', '# 안녕');
		write(right, 'hash#and%percent?.txt', 'odd');
		write(left, 'binary.dat', new Uint8Array([0, 0, 0, 1]));
		write(right, 'binary.dat', new Uint8Array([0, 0, 0, 2]));
		write(left, 'clash', 'a file on the left');
		write(right, 'clash/inner.txt', 'a folder on the right');

		await compare(left, right);
		assert.deepStrictEqual(kinds(exports), {
			'binary.dat': 'modified',
			'clash': 'deleted',
			'clash/inner.txt': 'added',
			'hash#and%percent?.txt': 'added',
			'with space.txt': 'added',
			'한글 폴더/파일.md': 'added',
		});

		for (const name of ['with space.txt', '한글 폴더/파일.md', 'hash#and%percent?.txt']) {
			await vscode.commands.executeCommand('treediff.openDiff', entry(exports, name));
			const diff = activeDiffInput();
			assert.strictEqual(diff.original.scheme, 'treediff-empty');
			assert.strictEqual(diff.original.path, '/' + name);
			assert.strictEqual(await text(diff.original), '');
			assert.strictEqual(diff.modified.fsPath, path.join(right, name));
		}

		// 같은 이름의 파일과 폴더가 모두 보이고, tree item id가 겹치지 않는다.
		const nodes = allNodes(exports);
		const ids = nodes.map(node => exports.view.getTreeItem(node).id);
		assert.strictEqual(new Set(ids).size, ids.length, `duplicate tree item ids: ${ids.join(', ')}`);
		const fileUris = nodes
			.filter(node => node.type === 'file')
			.map(node => exports.view.getTreeItem(node).resourceUri!.path);
		assert.ok(fileUris.includes('/clash'));
		assert.ok(fileUris.includes('/clash/inner.txt'));
	});

	test('openFile opens the side that exists', async () => {
		const exports = await getExports();
		const left = tempDir('treediff-open-left-');
		const right = tempDir('treediff-open-right-');
		write(left, 'gone.txt', 'gone');
		write(left, 'changed.txt', 'v1');
		write(right, 'changed.txt', 'v2');
		await compare(left, right);

		const activeUri = () => {
			const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
			assert.ok(input instanceof vscode.TabInputText, 'active tab should be a text editor');
			return input.uri.fsPath;
		};
		await vscode.commands.executeCommand('treediff.openFile', entry(exports, 'gone.txt'));
		assert.strictEqual(activeUri(), path.join(left, 'gone.txt'));
		await vscode.commands.executeCommand('treediff.openFile', entry(exports, 'changed.txt'));
		assert.strictEqual(activeUri(), path.join(right, 'changed.txt'));

		// view/item/context 메뉴는 Node를 넘긴다.
		const node = exports.view.getChildren().find(item => item.type === 'file' && item.entry.path === 'gone.txt');
		await vscode.commands.executeCommand('workbench.action.closeAllEditors');
		await vscode.commands.executeCommand('treediff.openFile', node);
		assert.strictEqual(activeUri(), path.join(left, 'gone.txt'));
	});

	test('re-runs when the exclude setting changes', async () => {
		const exports = await getExports();
		const left = tempDir('treediff-exclude-left-');
		const right = tempDir('treediff-exclude-right-');
		write(left, 'node_modules/pkg/index.js', 'left');
		write(right, 'node_modules/pkg/index.js', 'right');
		write(left, 'build/out.js', 'left');
		write(right, 'build/out.js', 'right');

		await compare(left, right);
		assert.deepStrictEqual(kinds(exports), { 'build/out.js': 'modified' });

		try {
			await setConfig('folderCompare.excludeNames', ['build']);
			await waitFor(
				() => JSON.stringify(kinds(exports)) === JSON.stringify({ 'node_modules/pkg/index.js': 'modified' }),
				'node_modules to appear and build to disappear',
			);
		} finally {
			await setConfig('folderCompare.excludeNames', undefined);
		}
		await waitFor(() => JSON.stringify(kinds(exports)) === JSON.stringify({ 'build/out.js': 'modified' }), 'default excludes');
	});

	test('clear removes the comparison', async () => {
		const exports = await getExports();
		const left = tempDir('treediff-clear-left-');
		const right = tempDir('treediff-clear-right-');
		write(right, 'a.txt', 'a');
		await compare(left, right);
		assert.strictEqual(exports.view.displayedEntries.length, 1);

		await vscode.commands.executeCommand('treediff.clear');
		assert.deepStrictEqual(exports.view.displayedEntries, []);
		assert.deepStrictEqual(exports.view.getChildren(), []);
		assert.deepStrictEqual(exports.view.labels, { left: '', right: '' });

		// 비교가 없을 때 view 명령은 아무것도 하지 않는다.
		await vscode.commands.executeCommand('treediff.refresh');
		await vscode.commands.executeCommand('treediff.swap');
		await vscode.commands.executeCommand('treediff.openAllChanges');
		assert.deepStrictEqual(exports.view.displayedEntries, []);
	});

	test('handles a large folder and large files', async function () {
		this.timeout(120000);
		const exports = await getExports();
		const left = tempDir('treediff-large-left-');
		const right = tempDir('treediff-large-right-');

		const FILES = 5000;
		const expected: Record<string, string> = {};
		for (let i = 0; i < FILES; i++) {
			const relative = `dir${i % 50}/sub${i % 7}/file${i}.txt`;
			const content = `file ${i}\n`.repeat(20);
			write(left, relative, content);
			if (i % 500 === 0) {
				write(right, relative, content.replace('file', 'FILE'));
				expected[relative] = 'modified';
			} else if (i % 777 === 1) {
				expected[relative] = 'deleted';
			} else {
				write(right, relative, content);
			}
		}

		// 크기가 같고 마지막 바이트만 다른 20MB 파일, 완전히 같은 20MB 파일.
		const big = new Uint8Array(20 * 1024 * 1024).fill(7);
		write(left, 'big/same.bin', big);
		write(right, 'big/same.bin', big);
		write(left, 'big/last-byte.bin', big);
		big[big.length - 1] = 8;
		write(right, 'big/last-byte.bin', big);
		expected['big/last-byte.bin'] = 'modified';

		const start = Date.now();
		await compare(left, right);
		const elapsed = Date.now() - start;
		console.log(`[treediff] large folder compare: ${FILES} files + 2 x 20MB in ${elapsed}ms`);

		assert.deepStrictEqual(kinds(exports), Object.fromEntries(Object.entries(expected).sort(([a], [b]) => a.localeCompare(b))));
		assert.ok(elapsed < 30000, `compare took ${elapsed}ms`);

		const treeStart = Date.now();
		const nodes = allNodes(exports);
		nodes.forEach(node => exports.view.getTreeItem(node));
		console.log(`[treediff] built ${nodes.length} tree items in ${Date.now() - treeStart}ms`);
	});
});
