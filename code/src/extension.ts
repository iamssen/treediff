import * as vscode from 'vscode';
import type { Node } from './changesView';
import { ChangeDecorationProvider, ChangesView } from './changesView';
import { FolderComparison } from './folderComparison';
import {
	getGitApi,
	getRepository,
	GitWorkingTreeComparison,
	parseHistoryItemArgs,
	pickRefTarget,
	pickRepository,
} from './gitComparison';
import type { DiffEntry } from './model';
import { EMPTY_SCHEME, EmptyContentProvider } from './model';

export interface TreeDiffExports {
	readonly view: ChangesView;
}

type Handler = (...args: any[]) => unknown;

/** 명령 실행 중 난 에러를 알림으로 보여준다. */
function guarded(handler: Handler): Handler {
	return async (...args: unknown[]) => {
		try {
			return await handler(...args);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			void vscode.window.showErrorMessage(`TreeDiff: ${message}`);
		}
	};
}

function toEntry(arg: unknown): DiffEntry | undefined {
	if (!arg || typeof arg !== 'object') {
		return undefined;
	}
	const node = arg as Partial<Node> & Partial<DiffEntry>;
	if (node.type === 'file' && 'entry' in node) {
		return node.entry;
	}
	return typeof node.path === 'string' && typeof node.kind === 'string' ? (arg as DiffEntry) : undefined;
}

async function isFolder(uri: vscode.Uri): Promise<boolean> {
	try {
		return ((await vscode.workspace.fs.stat(uri)).type & vscode.FileType.Directory) !== 0;
	} catch {
		return false;
	}
}

async function pickFolder(title: string): Promise<vscode.Uri[] | undefined> {
	return vscode.window.showOpenDialog({
		title,
		canSelectFiles: false,
		canSelectFolders: true,
		canSelectMany: true,
		defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
		openLabel: 'Select',
	});
}

export function activate(context: vscode.ExtensionContext): TreeDiffExports {
	const view = new ChangesView();
	let selectedFolder: vscode.Uri | undefined;

	const register = (command: string, handler: Handler) =>
		context.subscriptions.push(vscode.commands.registerCommand(command, guarded(handler)));

	context.subscriptions.push(
		view,
		vscode.workspace.registerTextDocumentContentProvider(EMPTY_SCHEME, new EmptyContentProvider()),
		vscode.window.registerFileDecorationProvider(new ChangeDecorationProvider()),
	);

	// Source Control Graph의 commit 우클릭 메뉴 (proposed API 메뉴).
	register('treediff.compareHistoryItemWithWorkingTree', async (...args: unknown[]) => {
		const { rootUri, target } = parseHistoryItemArgs(args);
		if (!rootUri || !target) {
			throw new Error('Could not read the selected commit from the Source Control Graph.');
		}
		const api = await getGitApi();
		const repository = await getRepository(api, rootUri);
		await view.show(new GitWorkingTreeComparison(api, repository, target));
	});

	// Command Palette에서 commit을 골라 비교. proposed API 없이도 동작하는 진입점.
	register('treediff.compareCommitWithWorkingTree', async () => {
		const api = await getGitApi();
		const repository = await pickRepository(api);
		if (!repository) {
			return;
		}
		const target = await pickRefTarget(repository);
		if (!target) {
			return;
		}
		await view.show(new GitWorkingTreeComparison(api, repository, target));
	});

	// Explorer에서 폴더 두 개를 선택하고 비교.
	register('treediff.compareSelectedFolders', async (clicked?: vscode.Uri, selected?: vscode.Uri[]) => {
		const candidates = selected && selected.length > 0 ? selected : clicked ? [clicked] : [];
		const folders: vscode.Uri[] = [];
		for (const uri of candidates) {
			if (await isFolder(uri)) {
				folders.push(uri);
			}
		}
		if (folders.length !== 2 || candidates.length !== 2) {
			void vscode.window.showWarningMessage('TreeDiff: Select exactly two folders to compare.');
			return;
		}
		await view.show(new FolderComparison(folders[0], folders[1]));
	});

	register('treediff.selectFolderForCompare', async (uri?: vscode.Uri) => {
		if (!uri) {
			return;
		}
		selectedFolder = uri;
		await vscode.commands.executeCommand('setContext', 'treediff.hasSelectedFolder', true);
	});

	register('treediff.compareWithSelectedFolder', async (uri?: vscode.Uri) => {
		if (!uri || !selectedFolder) {
			return;
		}
		await view.show(new FolderComparison(selectedFolder, uri));
	});

	// 다이얼로그로 폴더 두 개를 고른다. 워크스페이스 밖의 폴더도 비교할 수 있다.
	register('treediff.compareFolders', async () => {
		const first = await pickFolder('Select the left folder (or select two folders)');
		if (!first || first.length === 0) {
			return;
		}
		let left = first[0];
		let right = first[1];
		if (!right) {
			const second = await pickFolder('Select the right folder');
			if (!second || second.length === 0) {
				return;
			}
			right = second[0];
		}
		await view.show(new FolderComparison(left, right));
	});

	register('treediff.openDiff', async (arg?: unknown) => {
		const entry = toEntry(arg);
		if (entry) {
			await view.openDiff(entry);
		}
	});

	register('treediff.openFile', async (arg?: unknown) => {
		const entry = toEntry(arg);
		const uri = entry?.right ?? entry?.left;
		if (uri) {
			await vscode.commands.executeCommand('vscode.open', uri, { preview: true });
		}
	});

	register('treediff.openAllChanges', () => view.openAll());
	register('treediff.refresh', () => view.refresh());
	register('treediff.swap', () => view.swap());
	register('treediff.clear', () => view.clear());
	register('treediff.collapseAll', () => view.collapseAll());
	register('treediff.expandAll', () => view.expandAll());
	const setHideRenames = (value: boolean) =>
		vscode.workspace.getConfiguration('treediff').update('hideUnchangedRenames', value, vscode.ConfigurationTarget.Global);
	register('treediff.hideUnchangedRenames', () => setHideRenames(true));
	register('treediff.showUnchangedRenames', () => setHideRenames(false));
	register('treediff.viewAsTree', () =>
		vscode.workspace.getConfiguration('treediff').update('viewMode', 'tree', vscode.ConfigurationTarget.Global));
	register('treediff.viewAsList', () =>
		vscode.workspace.getConfiguration('treediff').update('viewMode', 'list', vscode.ConfigurationTarget.Global));

	return { view };
}

export function deactivate(): void {
	// 정리는 context.subscriptions가 맡는다.
}
