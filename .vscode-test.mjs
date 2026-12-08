import { defineConfig } from '@vscode/test-cli';

// 테스트용 git repo와 폴더는 테스트 코드가 직접 만든다.
// built-in git extension이 필요하므로 --disable-extensions는 쓰지 않는다.
export default defineConfig({
	files: 'out/test/**/*.test.js',
	useInstallation: process.env.VSCODE_TEST_EXECUTABLE
		? { fromPath: process.env.VSCODE_TEST_EXECUTABLE }
		: undefined,
	launchArgs: ['--skip-welcome', '--skip-release-notes', '--enable-proposed-api', 'iamssen.treediff'],
	mocha: { timeout: 60000 },
});
