import * as vscode from 'vscode';

export type ChangeKind = 'added' | 'deleted' | 'modified' | 'renamed';

/**
 * 비교 결과의 파일 하나.
 * left/right가 undefined면 그쪽에는 파일이 없다는 뜻이고, diff를 열 때 빈 문서로 대체한다.
 */
export interface DiffEntry {
	/** 비교 루트 기준 상대 경로. 구분자는 항상 '/'. rename이면 오른쪽 경로. */
	readonly path: string;
	/** rename일 때 왼쪽 경로. */
	readonly originalPath?: string;
	readonly kind: ChangeKind;
	readonly left?: vscode.Uri;
	readonly right?: vscode.Uri;
	/** rename인데 왼쪽과 오른쪽의 내용이 같으면 true. 경로만 바뀐 항목이다. */
	readonly contentUnchanged?: boolean;
}

/**
 * 비교 하나. load()를 다시 부르면 최신 상태로 다시 계산한다.
 */
export interface Comparison {
	readonly leftLabel: string;
	readonly rightLabel: string;
	/** 툴팁 등에 쓰는 긴 설명. */
	readonly detail: string;
	load(token?: vscode.CancellationToken): Promise<DiffEntry[]>;
	/** 비교 대상이 바뀌었을 때 알려준다. 자동 refresh에 쓴다. */
	readonly onDidChange?: vscode.Event<void>;
	dispose?(): void;
}

export const EMPTY_SCHEME = 'treediff-empty';

/** 없는 쪽을 표시하는 빈 문서 URI. 파일명을 유지해서 언어 모드가 맞게 잡히도록 한다. */
export function emptyUri(path: string): vscode.Uri {
	return vscode.Uri.from({ scheme: EMPTY_SCHEME, path: '/' + path });
}

export class EmptyContentProvider implements vscode.TextDocumentContentProvider {
	provideTextDocumentContent(): string {
		return '';
	}
}

const swappedKind: Record<ChangeKind, ChangeKind> = {
	added: 'deleted',
	deleted: 'added',
	modified: 'modified',
	renamed: 'renamed',
};

export function swapEntry(entry: DiffEntry): DiffEntry {
	return {
		path: entry.originalPath ?? entry.path,
		originalPath: entry.originalPath ? entry.path : undefined,
		kind: swappedKind[entry.kind],
		left: entry.right,
		right: entry.left,
		...(entry.contentUnchanged === undefined ? {} : { contentUnchanged: entry.contentUnchanged }),
	};
}

export function compareEntries(a: DiffEntry, b: DiffEntry): number {
	return a.path.localeCompare(b.path);
}
