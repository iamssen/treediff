import * as assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { TreeDiffExports } from '../extension';
import { getGitApi } from '../gitComparison';
import type { API, Repository } from '../typings/git';

export function tempDir(prefix: string): string {
	return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

export function write(root: string, relative: string, content: string | Uint8Array): void {
	const file = path.join(root, relative);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, content);
}

export function git(cwd: string, ...args: string[]): string {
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

/** 사용자 전역 git 설정(서명, hook 등)의 영향을 받지 않는 테스트 repo를 만든다. */
export function initRepo(prefix: string): string {
	const repo = tempDir(prefix);
	git(repo, 'init', '-q', '-b', 'main');
	git(repo, 'config', 'commit.gpgsign', 'false');
	git(repo, 'config', 'core.hooksPath', '/dev/null');
	return repo;
}

export function commitAll(repo: string, message: string): string {
	git(repo, 'add', '-A');
	git(repo, 'commit', '-q', '-m', message);
	return git(repo, 'rev-parse', 'HEAD');
}

export async function getExports(): Promise<TreeDiffExports> {
	const extension = vscode.extensions.getExtension<TreeDiffExports>('iamssen.treediff');
	assert.ok(extension, 'extension should be installed');
	return extension.isActive ? extension.exports : await extension.activate();
}

/** extension과 같은 경로로 git API를 얻는다. 초기화가 끝날 때까지 기다린다. */
export function getGit(): Promise<API> {
	return getGitApi();
}

export async function openRepository(api: API, repo: string): Promise<Repository> {
	const repository = await api.openRepository(vscode.Uri.file(repo));
	assert.ok(repository, `git extension should open the test repository (state=${api.state}, git=${api.git.path}, repositories=${api.repositories.length})`);
	await repository.status();
	return repository;
}

export function kinds(exports: TreeDiffExports): Record<string, string> {
	return Object.fromEntries(exports.view.displayedEntries.map(entry => [entry.path, entry.kind]));
}

export function entry(exports: TreeDiffExports, entryPath: string) {
	const found = exports.view.displayedEntries.find(item => item.path === entryPath);
	assert.ok(found, `entry ${entryPath} should be listed`);
	return found;
}

export function activeDiffInput(): vscode.TabInputTextDiff {
	const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
	assert.ok(input instanceof vscode.TabInputTextDiff, 'active tab should be a diff editor');
	return input;
}

export async function text(uri: vscode.Uri): Promise<string> {
	return (await vscode.workspace.openTextDocument(uri)).getText();
}

/** 조건이 참이 될 때까지 기다린다. 자동 refresh처럼 비동기로 반영되는 동작에 쓴다. */
export async function waitFor(condition: () => boolean, description: string, timeout = 10000): Promise<void> {
	const start = Date.now();
	while (!condition()) {
		if (Date.now() - start > timeout) {
			assert.fail(`timed out waiting for: ${description}`);
		}
		await new Promise(resolve => setTimeout(resolve, 50));
	}
}

export async function setConfig(key: string, value: unknown): Promise<void> {
	await vscode.workspace.getConfiguration('treediff').update(key, value, vscode.ConfigurationTarget.Global);
}
