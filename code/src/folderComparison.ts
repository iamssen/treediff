import * as vscode from 'vscode';
import type { Comparison, DiffEntry } from './model';
import { compareEntries } from './model';

const CONCURRENCY = 16;

interface FileInfo {
	readonly uri: vscode.Uri;
}

function labelFor(uri: vscode.Uri): string {
	return vscode.workspace.asRelativePath(uri, true);
}

/**
 * 두 폴더를 재귀적으로 비교한다. 같은 상대 경로의 파일끼리 비교하고,
 * 크기가 다르면 바로 modified, 크기가 같으면 내용을 바이트 단위로 비교한다.
 * workspace.fs를 쓰므로 file: 외의 scheme(원격 등)에서도 동작한다.
 */
export class FolderComparison implements Comparison {
	readonly leftLabel: string;
	readonly rightLabel: string;
	readonly detail: string;

	constructor(
		readonly leftRoot: vscode.Uri,
		readonly rightRoot: vscode.Uri,
	) {
		this.leftLabel = labelFor(leftRoot);
		this.rightLabel = labelFor(rightRoot);
		this.detail = `${leftRoot.fsPath} ↔ ${rightRoot.fsPath}`;
	}

	async load(token?: vscode.CancellationToken): Promise<DiffEntry[]> {
		const excludeNames = new Set(
			vscode.workspace.getConfiguration('treediff').get<string[]>('folderCompare.excludeNames', []),
		);
		const [left, right] = await Promise.all([
			listFiles(this.leftRoot, excludeNames, token),
			listFiles(this.rightRoot, excludeNames, token),
		]);

		const entries: DiffEntry[] = [];
		const both: string[] = [];

		for (const [relative, info] of left) {
			if (right.has(relative)) {
				both.push(relative);
			} else {
				entries.push({ path: relative, kind: 'deleted', left: info.uri });
			}
		}
		for (const [relative, info] of right) {
			if (!left.has(relative)) {
				entries.push({ path: relative, kind: 'added', right: info.uri });
			}
		}

		await runLimited(both, CONCURRENCY, async relative => {
			if (token?.isCancellationRequested) {
				return;
			}
			const leftUri = left.get(relative)!.uri;
			const rightUri = right.get(relative)!.uri;
			if (!(await sameContent(leftUri, rightUri))) {
				entries.push({ path: relative, kind: 'modified', left: leftUri, right: rightUri });
			}
		});

		if (token?.isCancellationRequested) {
			throw new vscode.CancellationError();
		}

		return entries.sort(compareEntries);
	}
}

async function listFiles(
	root: vscode.Uri,
	excludeNames: ReadonlySet<string>,
	token?: vscode.CancellationToken,
): Promise<Map<string, FileInfo>> {
	const files = new Map<string, FileInfo>();

	async function walk(dir: vscode.Uri, prefix: string): Promise<void> {
		if (token?.isCancellationRequested) {
			return;
		}
		const children = await vscode.workspace.fs.readDirectory(dir);
		const subdirectories: Promise<void>[] = [];
		for (const [name, type] of children) {
			if (excludeNames.has(name)) {
				continue;
			}
			const uri = vscode.Uri.joinPath(dir, name);
			const relative = prefix ? `${prefix}/${name}` : name;
			if (type & vscode.FileType.Directory) {
				// symlink로 연결된 폴더는 순환할 수 있으므로 따라가지 않는다.
				if (!(type & vscode.FileType.SymbolicLink)) {
					subdirectories.push(walk(uri, relative));
				}
			} else if (type & vscode.FileType.File) {
				files.set(relative, { uri });
			}
		}
		await Promise.all(subdirectories);
	}

	await walk(root, '');
	return files;
}

async function sameContent(left: vscode.Uri, right: vscode.Uri): Promise<boolean> {
	const [leftStat, rightStat] = await Promise.all([vscode.workspace.fs.stat(left), vscode.workspace.fs.stat(right)]);
	if (leftStat.size !== rightStat.size) {
		return false;
	}
	const [leftData, rightData] = await Promise.all([vscode.workspace.fs.readFile(left), vscode.workspace.fs.readFile(right)]);
	return Buffer.from(leftData.buffer, leftData.byteOffset, leftData.byteLength)
		.equals(Buffer.from(rightData.buffer, rightData.byteOffset, rightData.byteLength));
}

async function runLimited<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
	let index = 0;
	const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (index < items.length) {
			const item = items[index++];
			await task(item);
		}
	});
	await Promise.all(workers);
}
