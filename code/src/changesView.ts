import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ChangeKind, Comparison, DiffEntry } from './model';
import { compareEntries, emptyUri, swapEntry } from './model';

export const VIEW_ID = 'treediff.changes';
const ITEM_SCHEME = 'treediff-item';
const AUTO_REFRESH_DELAY = 750;

type ViewMode = 'tree' | 'list';

interface FolderNode {
	readonly type: 'folder';
	name: string;
	path: string;
	children: Node[];
}

interface FileNode {
	readonly type: 'file';
	readonly entry: DiffEntry;
}

export type Node = FolderNode | FileNode;

const kindInfo: Record<ChangeKind, { badge: string; label: string; color: string }> = {
	added: { badge: 'A', label: 'Added', color: 'gitDecoration.addedResourceForeground' },
	deleted: { badge: 'D', label: 'Deleted', color: 'gitDecoration.deletedResourceForeground' },
	modified: { badge: 'M', label: 'Modified', color: 'gitDecoration.modifiedResourceForeground' },
	renamed: { badge: 'R', label: 'Renamed', color: 'gitDecoration.renamedResourceForeground' },
};

function itemUri(itemPath: string, kind?: ChangeKind, dimmed = false): vscode.Uri {
	const query = kind ? `kind=${kind}${dimmed ? '&dim=1' : ''}` : undefined;
	return vscode.Uri.from({ scheme: ITEM_SCHEME, path: '/' + itemPath, query });
}

/** Changes view의 파일 항목에 A/D/M/R 배지와 git 색상을 붙인다. 내용이 그대로인 rename은 흐리게 보인다. */
export class ChangeDecorationProvider implements vscode.FileDecorationProvider {
	provideFileDecoration(uri: vscode.Uri): vscode.FileDecoration | undefined {
		if (uri.scheme !== ITEM_SCHEME) {
			return undefined;
		}
		const params = new URLSearchParams(uri.query);
		const kind = params.get('kind') as ChangeKind | null;
		if (!kind || !Object.hasOwn(kindInfo, kind)) {
			return undefined;
		}
		const info = kindInfo[kind];
		const dimmed = params.get('dim') === '1';
		return new vscode.FileDecoration(
			info.badge,
			dimmed ? `${info.label} (content unchanged)` : info.label,
			new vscode.ThemeColor(dimmed ? 'disabledForeground' : info.color),
		);
	}
}

function buildList(entries: readonly DiffEntry[]): Node[] {
	return entries.map(entry => ({ type: 'file', entry }));
}

function buildTree(entries: readonly DiffEntry[]): Node[] {
	const root: FolderNode = { type: 'folder', name: '', path: '', children: [] };

	for (const entry of entries) {
		const segments = entry.path.split('/');
		let folder = root;
		for (let i = 0; i < segments.length - 1; i++) {
			const folderPath = segments.slice(0, i + 1).join('/');
			let next = folder.children.find((child): child is FolderNode => child.type === 'folder' && child.path === folderPath);
			if (!next) {
				next = { type: 'folder', name: segments[i], path: folderPath, children: [] };
				folder.children.push(next);
			}
			folder = next;
		}
		folder.children.push({ type: 'file', entry });
	}

	// 자식이 폴더 하나뿐인 폴더는 SCM view처럼 "a/b" 형태로 합친다.
	const compress = (node: Node): Node => {
		if (node.type === 'file') {
			return node;
		}
		while (node.children.length === 1 && node.children[0].type === 'folder') {
			const child: FolderNode = node.children[0];
			node.name = node.name ? `${node.name}/${child.name}` : child.name;
			node.path = child.path;
			node.children = child.children;
		}
		node.children = node.children.map(compress).sort(compareNodes);
		return node;
	};

	return root.children.map(compress).sort(compareNodes);
}

function nodeName(node: Node): string {
	return node.type === 'folder' ? node.name : path.posix.basename(node.entry.path);
}

function compareNodes(a: Node, b: Node): number {
	if (a.type !== b.type) {
		return a.type === 'folder' ? -1 : 1;
	}
	return nodeName(a).localeCompare(nodeName(b));
}

/**
 * 현재 비교 하나를 들고 있으면서 Changes view에 파일 목록을 보여준다.
 */
export class ChangesView implements vscode.TreeDataProvider<Node>, vscode.Disposable {
	private readonly treeView: vscode.TreeView<Node>;
	private readonly changeEmitter = new vscode.EventEmitter<Node | undefined | void>();
	readonly onDidChangeTreeData = this.changeEmitter.event;
	private readonly disposables: vscode.Disposable[] = [];

	private comparison: Comparison | undefined;
	private comparisonSubscription: vscode.Disposable | undefined;
	private entries: DiffEntry[] = [];
	private swapped = false;
	private roots: Node[] = [];
	/** Expand All을 누를 때마다 올린다. 폴더 항목의 id가 바뀌면 VS Code가 접힘 상태를 버리고 다시 펼친다. */
	private expandGeneration = 0;

	private loadSequence = 0;
	private loadCancellation: vscode.CancellationTokenSource | undefined;
	private refreshTimer: ReturnType<typeof setTimeout> | undefined;
	private stale = false;

	constructor() {
		this.treeView = vscode.window.createTreeView(VIEW_ID, { treeDataProvider: this });
		this.disposables.push(
			this.treeView,
			this.changeEmitter,
			this.treeView.onDidChangeVisibility(event => {
				if (event.visible && this.stale) {
					void this.refresh();
				}
			}),
			vscode.workspace.onDidChangeConfiguration(event => {
				if (event.affectsConfiguration('treediff.viewMode') || event.affectsConfiguration('treediff.hideUnchangedRenames')) {
					this.render();
				}
				if (event.affectsConfiguration('treediff.folderCompare') || event.affectsConfiguration('treediff.git')) {
					void this.refresh();
				}
			}),
		);
		this.updateContext();
	}

	private get viewMode(): ViewMode {
		return vscode.workspace.getConfiguration('treediff').get<ViewMode>('viewMode', 'tree');
	}

	private get hideUnchangedRenames(): boolean {
		return vscode.workspace.getConfiguration('treediff').get<boolean>('hideUnchangedRenames', false);
	}

	get labels(): { left: string; right: string } {
		if (!this.comparison) {
			return { left: '', right: '' };
		}
		const { leftLabel, rightLabel } = this.comparison;
		return this.swapped ? { left: rightLabel, right: leftLabel } : { left: leftLabel, right: rightLabel };
	}

	/** 현재 화면에 보이는 방향(swap 반영)의 항목들. */
	get displayedEntries(): DiffEntry[] {
		const entries = this.swapped ? this.entries.map(swapEntry).sort(compareEntries) : this.entries;
		return this.hideUnchangedRenames ? entries.filter(entry => !entry.contentUnchanged) : entries;
	}

	async show(comparison: Comparison): Promise<void> {
		this.disposeComparison();
		this.comparison = comparison;
		this.swapped = false;
		this.entries = [];
		if (comparison.onDidChange) {
			this.comparisonSubscription = comparison.onDidChange(() => this.scheduleRefresh());
		}
		this.render();
		await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
		await this.refresh();
	}

	async refresh(): Promise<void> {
		const comparison = this.comparison;
		if (!comparison) {
			return;
		}
		this.stale = false;
		this.loadCancellation?.cancel();
		const cancellation = new vscode.CancellationTokenSource();
		this.loadCancellation = cancellation;
		const sequence = ++this.loadSequence;

		try {
			const entries = await vscode.window.withProgress(
				{ location: { viewId: VIEW_ID } },
				() => comparison.load(cancellation.token),
			);
			if (sequence === this.loadSequence && comparison === this.comparison) {
				this.loadCancellation = undefined;
				this.entries = entries;
				this.render();
			}
		} catch (error) {
			if (error instanceof vscode.CancellationError || cancellation.token.isCancellationRequested) {
				return;
			}
			const message = error instanceof Error ? error.message : String(error);
			void vscode.window.showErrorMessage(`TreeDiff: ${message}`);
		} finally {
			cancellation.dispose();
			if (this.loadCancellation === cancellation) {
				this.loadCancellation = undefined;
			}
		}
	}

	swap(): void {
		if (!this.comparison) {
			return;
		}
		this.swapped = !this.swapped;
		this.render();
	}

	collapseAll(): Thenable<unknown> {
		return vscode.commands.executeCommand(`workbench.actions.treeView.${VIEW_ID}.collapseAll`);
	}

	expandAll(): void {
		this.expandGeneration++;
		this.render();
	}

	clear(): void {
		this.disposeComparison();
		this.comparison = undefined;
		this.entries = [];
		this.render();
	}

	async openDiff(entry: DiffEntry): Promise<void> {
		const { left, right } = this.labels;
		const leftUri = entry.left ?? emptyUri(entry.originalPath ?? entry.path);
		const rightUri = entry.right ?? emptyUri(entry.path);
		const name = path.posix.basename(entry.path);
		const title = `${name} (${left} ↔ ${right})`;
		await vscode.commands.executeCommand('vscode.diff', leftUri, rightUri, title, { preview: true });
	}

	async openAll(): Promise<void> {
		const entries = this.displayedEntries;
		if (entries.length === 0) {
			return;
		}
		const { left, right } = this.labels;
		const resources = entries.map(entry => [entry.right ?? entry.left, entry.left, entry.right]);
		await vscode.commands.executeCommand('vscode.changes', `${left} ↔ ${right}`, resources);
	}

	private scheduleRefresh(): void {
		if (this.refreshTimer) {
			clearTimeout(this.refreshTimer);
		}
		this.refreshTimer = setTimeout(() => {
			this.refreshTimer = undefined;
			if (this.treeView.visible) {
				void this.refresh();
			} else {
				this.stale = true;
			}
		}, AUTO_REFRESH_DELAY);
	}

	private render(): void {
		const entries = this.displayedEntries;
		this.roots = this.viewMode === 'tree' ? buildTree(entries) : buildList(entries);

		if (this.comparison) {
			const { left, right } = this.labels;
			this.treeView.description = `${left} ↔ ${right}`;
			this.treeView.message = entries.length === 0 && this.loadCancellation === undefined
				? (this.entries.length > 0 ? 'All changes are hidden by the filter.' : 'No differences.')
				: undefined;
		} else {
			this.treeView.description = undefined;
			this.treeView.message = undefined;
		}

		this.updateContext();
		this.changeEmitter.fire();
	}

	private updateContext(): void {
		void vscode.commands.executeCommand('setContext', 'treediff.hasComparison', this.comparison !== undefined);
		void vscode.commands.executeCommand('setContext', 'treediff.hasEntries', this.entries.length > 0);
		void vscode.commands.executeCommand('setContext', 'treediff.viewMode', this.viewMode);
		void vscode.commands.executeCommand('setContext', 'treediff.hasRenames', this.entries.some(entry => entry.kind === 'renamed'));
		void vscode.commands.executeCommand('setContext', 'treediff.hideUnchangedRenames', this.hideUnchangedRenames);
	}

	getTreeItem(node: Node): vscode.TreeItem {
		if (node.type === 'folder') {
			const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.Expanded);
			item.id = `folder:${this.expandGeneration}:${node.path}`;
			item.resourceUri = itemUri(node.path);
			item.iconPath = vscode.ThemeIcon.Folder;
			item.tooltip = node.path;
			return item;
		}

		const { entry } = node;
		const item = new vscode.TreeItem(itemUri(entry.path, entry.kind, entry.contentUnchanged), vscode.TreeItemCollapsibleState.None);
		item.id = `file:${entry.path}`;
		item.iconPath = vscode.ThemeIcon.File;
		item.contextValue = 'treediff.file';

		const directory = path.posix.dirname(entry.path);
		const descriptions: string[] = [];
		if (this.viewMode === 'list' && directory !== '.') {
			descriptions.push(directory);
		}
		if (entry.originalPath) {
			descriptions.push(`← ${entry.originalPath}`);
		}
		item.description = descriptions.length > 0 ? descriptions.join(' ') : undefined;

		const { left, right } = this.labels;
		const unchanged = entry.contentUnchanged ? ' (content unchanged)' : '';
		item.tooltip = `${entry.path}\n${kindInfo[entry.kind].label}${unchanged} · ${left} ↔ ${right}`;
		item.command = { command: 'treediff.openDiff', title: 'Open Diff', arguments: [entry] };
		return item;
	}

	getChildren(node?: Node): Node[] {
		if (!node) {
			return this.roots;
		}
		return node.type === 'folder' ? node.children : [];
	}

	private disposeComparison(): void {
		if (this.refreshTimer) {
			clearTimeout(this.refreshTimer);
			this.refreshTimer = undefined;
		}
		this.loadCancellation?.cancel();
		this.comparisonSubscription?.dispose();
		this.comparisonSubscription = undefined;
		this.comparison?.dispose?.();
	}

	dispose(): void {
		this.disposeComparison();
		for (const disposable of this.disposables) {
			disposable.dispose();
		}
	}
}
