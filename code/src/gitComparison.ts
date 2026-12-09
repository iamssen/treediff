import * as path from 'node:path';
import * as vscode from 'vscode';
import type { API, Change, Commit, GitExtension, Repository } from './typings/git';
import { Status } from './typings/git';
import type { Comparison, DiffEntry } from './model';
import { compareEntries } from './model';

export async function getGitApi(): Promise<API> {
	const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
	if (!extension) {
		throw new Error('The built-in Git extension is not available.');
	}
	const gitExtension = extension.isActive ? extension.exports : await extension.activate();
	if (!gitExtension.enabled) {
		throw new Error('The Git extension is disabled (git.enabled is false).');
	}
	const api = gitExtension.getAPI(1);
	if (api.state !== 'initialized') {
		await new Promise<void>(resolve => {
			const listener = api.onDidChangeState(state => {
				if (state === 'initialized') {
					listener.dispose();
					resolve();
				}
			});
		});
	}
	return api;
}

export async function getRepository(api: API, uri: vscode.Uri): Promise<Repository> {
	const repository = api.getRepository(uri) ?? await api.openRepository(uri);
	if (!repository) {
		throw new Error(`No Git repository found at ${uri.fsPath}.`);
	}
	return repository;
}

export interface RefTarget {
	/** git에 넘길 ref. commit hash, branch, tag 무엇이든 된다. */
	readonly ref: string;
	/** 화면에 보일 짧은 이름. */
	readonly label: string;
	readonly subject?: string;
}

export function shortHash(hash: string): string {
	return /^[0-9a-f]{40,64}$/i.test(hash) ? hash.slice(0, 7) : hash;
}

function firstLine(message: string | undefined): string | undefined {
	const line = message?.split('\n', 1)[0].trim();
	return line ? line : undefined;
}

export function targetFromCommit(commit: Commit, label?: string): RefTarget {
	return { ref: commit.hash, label: label ?? shortHash(commit.hash), subject: firstLine(commit.message) };
}

/**
 * Source Control Graph의 history item 메뉴가 넘기는 인자를 해석한다.
 * VS Code는 (SourceControl, SourceControlHistoryItem) 순서로 넘긴다.
 * 형태가 바뀌어도 버티도록 순서에 의존하지 않고 모양으로 찾는다.
 */
export function parseHistoryItemArgs(args: readonly unknown[]): { rootUri?: vscode.Uri; target?: RefTarget } {
	let rootUri: vscode.Uri | undefined;
	let target: RefTarget | undefined;

	for (const raw of args) {
		const arg = Array.isArray(raw) ? raw[0] : raw;
		if (!arg || typeof arg !== 'object') {
			continue;
		}
		const record = arg as Record<string, unknown>;
		if (!rootUri && record.rootUri instanceof vscode.Uri) {
			rootUri = record.rootUri;
			continue;
		}
		if (!target && typeof record.id === 'string' && ('parentIds' in record || 'subject' in record || 'message' in record)) {
			const id = record.id;
			const displayId = typeof record.displayId === 'string' ? record.displayId : undefined;
			const subject = typeof record.subject === 'string'
				? record.subject
				: firstLine(typeof record.message === 'string' ? record.message : undefined);
			target = { ref: id, label: displayId ?? shortHash(id), subject };
		}
	}

	return { rootUri, target };
}

function toRelativePath(root: vscode.Uri, uri: vscode.Uri): string {
	return path.relative(root.fsPath, uri.fsPath).split(path.sep).join('/');
}

/**
 * 특정 commit(또는 ref)과 working tree를 비교한다.
 * 왼쪽은 git: URI(해당 ref의 파일 내용), 오른쪽은 디스크의 실제 파일이다.
 */
export class GitWorkingTreeComparison implements Comparison {
	readonly leftLabel: string;
	readonly rightLabel = 'Working Tree';
	readonly detail: string;

	private readonly emitter = new vscode.EventEmitter<void>();
	readonly onDidChange = this.emitter.event;
	private readonly subscription: vscode.Disposable;

	constructor(
		private readonly api: API,
		private readonly repository: Repository,
		private readonly target: RefTarget,
	) {
		this.leftLabel = target.label;
		const repoName = path.basename(repository.rootUri.fsPath);
		this.detail = `${repoName}: ${target.label}${target.subject ? ` (${target.subject})` : ''} ↔ Working Tree`;
		this.subscription = repository.state.onDidChange(() => this.emitter.fire());
	}

	async load(): Promise<DiffEntry[]> {
		const root = this.repository.rootUri;
		const ref = this.target.ref;
		const changes = await this.repository.diffWith(ref);
		const entries = new Map<string, DiffEntry>();

		for (const change of changes) {
			const entry = await this.withContentCheck(this.toEntry(root, ref, change), ref, change);
			entries.set(entry.path, entry);
		}

		const includeUntracked = vscode.workspace.getConfiguration('treediff').get<boolean>('git.includeUntracked', true);
		if (includeUntracked) {
			const state = this.repository.state;
			// git.untrackedChanges 설정에 따라 untracked 파일이 두 목록 중 한 곳에 들어간다.
			const untracked = [...state.workingTreeChanges, ...(state.untrackedChanges ?? [])]
				.filter(change => change.status === Status.UNTRACKED);
			for (const change of untracked) {
				const relative = toRelativePath(root, change.uri);
				if (!entries.has(relative)) {
					entries.set(relative, { path: relative, kind: 'added', right: change.uri });
				}
			}
		}

		return [...entries.values()].sort(compareEntries);
	}

	/**
	 * rename 항목의 내용이 그대로인지 확인한다. diffWith는 유사도를 주지 않고, 오른쪽은 미커밋 수정이 반영된
	 * working tree라서 유사도 대신 실제 내용을 바이트 단위로 비교한다.
	 */
	private async withContentCheck(entry: DiffEntry, ref: string, change: Change): Promise<DiffEntry> {
		if (entry.kind !== 'renamed' || !entry.right) {
			return entry;
		}
		try {
			const [before, after] = await Promise.all([
				this.repository.buffer(ref, toRelativePath(this.repository.rootUri, change.originalUri)),
				vscode.workspace.fs.readFile(entry.right),
			]);
			return { ...entry, contentUnchanged: Buffer.compare(before, Buffer.from(after)) === 0 };
		} catch {
			return entry;
		}
	}

	private toEntry(root: vscode.Uri, ref: string, change: Change): DiffEntry {
		const relative = toRelativePath(root, change.uri);
		switch (change.status) {
			case Status.INDEX_ADDED:
			case Status.UNTRACKED:
			case Status.INTENT_TO_ADD:
				return { path: relative, kind: 'added', right: change.uri };
			case Status.DELETED:
			case Status.INDEX_DELETED:
				return { path: relative, kind: 'deleted', left: this.api.toGitUri(change.uri, ref) };
			case Status.INDEX_RENAMED:
			case Status.INTENT_TO_RENAME: {
				const renamed = change.renameUri ?? change.uri;
				return {
					path: toRelativePath(root, renamed),
					originalPath: toRelativePath(root, change.originalUri),
					kind: 'renamed',
					left: this.api.toGitUri(change.originalUri, ref),
					right: renamed,
				};
			}
			default:
				return { path: relative, kind: 'modified', left: this.api.toGitUri(change.uri, ref), right: change.uri };
		}
	}

	dispose(): void {
		this.subscription.dispose();
		this.emitter.dispose();
	}
}

export async function pickRepository(api: API): Promise<Repository | undefined> {
	const repositories = api.repositories;
	if (repositories.length === 0) {
		throw new Error('No Git repository is open.');
	}
	if (repositories.length === 1) {
		return repositories[0];
	}
	const activeUri = vscode.window.activeTextEditor?.document.uri;
	const activeRepository = activeUri ? api.getRepository(activeUri) : null;

	const items = repositories.map(repository => ({
		label: path.basename(repository.rootUri.fsPath),
		description: vscode.workspace.asRelativePath(repository.rootUri, true),
		repository,
	}));
	if (activeRepository) {
		items.sort((a, b) => Number(b.repository === activeRepository) - Number(a.repository === activeRepository));
	}
	const picked = await vscode.window.showQuickPick(items, { placeHolder: 'Select a repository' });
	return picked?.repository;
}

const DEFAULT_TITLE = 'Compare with Working Tree';

interface CommitPickItem extends vscode.QuickPickItem {
	readonly commit: Commit;
}

/**
 * commit 목록에서 고르거나, branch/tag/hash를 직접 입력받는다.
 */
export function pickRefTarget(repository: Repository): Promise<RefTarget | undefined> {
	const quickPick = vscode.window.createQuickPick<CommitPickItem>();
	quickPick.title = DEFAULT_TITLE;
	quickPick.placeholder = 'Select a commit, or type a branch, tag or commit hash and press Enter';
	quickPick.matchOnDescription = true;
	quickPick.busy = true;
	quickPick.show();

	repository.log({ maxEntries: 500 }).then(commits => {
		quickPick.items = commits.map(commit => ({
			label: firstLine(commit.message) ?? shortHash(commit.hash),
			description: [shortHash(commit.hash), commit.authorName, commit.authorDate?.toLocaleString()]
				.filter(Boolean)
				.join(' · '),
			commit,
		}));
		quickPick.busy = false;
	}, (error: unknown) => {
		quickPick.busy = false;
		quickPick.title = `Failed to read the commit log: ${error instanceof Error ? error.message : String(error)}`;
	});

	return new Promise(resolve => {
		let settled = false;
		const finish = (target: RefTarget | undefined) => {
			if (!settled) {
				settled = true;
				resolve(target);
			}
			quickPick.dispose();
		};

		quickPick.onDidAccept(async () => {
			const selected = quickPick.selectedItems[0];
			if (selected) {
				finish(targetFromCommit(selected.commit));
				return;
			}
			const typed = quickPick.value.trim();
			if (!typed) {
				return;
			}
			quickPick.busy = true;
			try {
				const commit = await repository.getCommit(typed);
				finish(targetFromCommit(commit, typed));
			} catch {
				quickPick.busy = false;
				// QuickPick에는 validationMessage가 없어서 title로 에러를 알린다.
				quickPick.title = `"${typed}" is not a known branch, tag or commit.`;
			}
		});
		quickPick.onDidChangeValue(() => {
			quickPick.title = DEFAULT_TITLE;
		});
		quickPick.onDidHide(() => finish(undefined));
	});
}
