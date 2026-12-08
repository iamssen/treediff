import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { ChangeDecorationProvider } from '../changesView';
import { parseHistoryItemArgs, shortHash } from '../gitComparison';
import { swapEntry } from '../model';

const HASH = '0123456789abcdef0123456789abcdef01234567';
const rootUri = vscode.Uri.file('/tmp/repo');

// extHost가 넘기는 SourceControl, SourceControlHistoryItem과 같은 모양.
const sourceControl = { id: 'git', label: 'Git', rootUri };
const historyItem = {
	id: HASH,
	parentIds: ['fedcba9876543210fedcba9876543210fedcba98'],
	subject: 'Fix the thing',
	message: 'Fix the thing\n\nLonger body',
	displayId: '0123456',
	author: 'someone',
	timestamp: 1700000000000,
	references: [{ id: 'refs/heads/main', name: 'main' }],
};

suite('Units', () => {
	suite('parseHistoryItemArgs', () => {
		test('reads the Source Control Graph arguments', () => {
			const { rootUri: root, target } = parseHistoryItemArgs([sourceControl, historyItem]);
			assert.strictEqual(root?.toString(), rootUri.toString());
			assert.deepStrictEqual(target, { ref: HASH, label: '0123456', subject: 'Fix the thing' });
		});

		test('does not depend on argument order or array wrapping', () => {
			const { rootUri: root, target } = parseHistoryItemArgs([[historyItem], sourceControl]);
			assert.strictEqual(root?.toString(), rootUri.toString());
			assert.strictEqual(target?.ref, HASH);
		});

		test('falls back to a short hash and the first message line', () => {
			const { target } = parseHistoryItemArgs([sourceControl, { id: HASH, parentIds: [], message: 'Subject line\n\nbody' }]);
			assert.deepStrictEqual(target, { ref: HASH, label: '0123456', subject: 'Subject line' });
		});

		test('does not mistake the source control for a commit', () => {
			assert.strictEqual(parseHistoryItemArgs([sourceControl]).target, undefined);
			assert.strictEqual(parseHistoryItemArgs([{ id: 'git', label: 'Git' }]).target, undefined);
		});

		test('ignores missing or unrelated arguments', () => {
			assert.deepStrictEqual(parseHistoryItemArgs([]), { rootUri: undefined, target: undefined });
			assert.deepStrictEqual(parseHistoryItemArgs([undefined, null, 'x', 1]), { rootUri: undefined, target: undefined });
			assert.strictEqual(parseHistoryItemArgs([{ rootUri: '/not/a/uri' }]).rootUri, undefined);
		});
	});

	test('shortHash shortens only full hashes', () => {
		assert.strictEqual(shortHash(HASH), '0123456');
		assert.strictEqual(shortHash('a'.repeat(64)), 'aaaaaaa');
		assert.strictEqual(shortHash('main'), 'main');
		assert.strictEqual(shortHash('v1.0.0'), 'v1.0.0');
		assert.strictEqual(shortHash('abc1234'), 'abc1234');
	});

	test('swapEntry flips sides and kinds', () => {
		const left = vscode.Uri.file('/l/old.txt');
		const right = vscode.Uri.file('/r/new.txt');
		assert.deepStrictEqual(
			swapEntry({ path: 'new.txt', originalPath: 'old.txt', kind: 'renamed', left, right }),
			{ path: 'old.txt', originalPath: 'new.txt', kind: 'renamed', left: right, right: left },
		);
		assert.deepStrictEqual(
			swapEntry({ path: 'a.txt', kind: 'added', right }),
			{ path: 'a.txt', originalPath: undefined, kind: 'deleted', left: right, right: undefined },
		);
		assert.strictEqual(swapEntry({ path: 'm.txt', kind: 'modified', left, right }).kind, 'modified');
	});

	test('decorations apply only to TreeDiff items', () => {
		const provider = new ChangeDecorationProvider();
		const badge = (query: string) =>
			provider.provideFileDecoration(vscode.Uri.from({ scheme: 'treediff-item', path: '/a.txt', query }))?.badge;
		assert.strictEqual(badge('kind=added'), 'A');
		assert.strictEqual(badge('kind=deleted'), 'D');
		assert.strictEqual(badge('kind=modified'), 'M');
		assert.strictEqual(badge('kind=renamed'), 'R');
		assert.strictEqual(badge(''), undefined);
		// Object.prototype의 이름이 kind로 들어와도 장식을 만들지 않는다.
		const fake = vscode.Uri.from({ scheme: 'treediff-item', path: '/a.txt', query: 'kind=toString' });
		assert.strictEqual(provider.provideFileDecoration(fake), undefined);
		assert.strictEqual(provider.provideFileDecoration(vscode.Uri.file('/a.txt?kind=added')), undefined);
	});
});
