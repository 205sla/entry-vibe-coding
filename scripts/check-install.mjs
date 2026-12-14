// Let npm resolve ranges, scoped names and aliases against the actual installation.
// Do not load the project's packages before reporting stale or missing modules.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

function dependencyIssues(manifest, tree) {
    const required = { ...manifest.dependencies, ...manifest.devDependencies };
    const problems = [];
    for (const [name, range] of Object.entries(required)) {
        const item = tree.dependencies?.[name];
        if (!item || item.missing || !item.version) {
            problems.push(`${name} · 설치 안 됨 (필요 ${range})`);
        } else if (item.invalid) {
            problems.push(`${name} · 설치 ${item.version}, 필요 ${range}`);
        }
    }
    return problems;
}

function main() {
    const npm = process.env.npm_execpath;
    if (!npm) throw new Error('이 검사는 npm run verify:setup으로 실행하세요.');
    const root = new URL('../', import.meta.url);
    const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
    const child = spawnSync(process.execPath, [
        npm, 'ls', '--depth=0', '--json', '--offline', '--include=dev',
        '--package-lock-only=false', '--ignore-scripts',
    ], { cwd: root, encoding: 'utf8', timeout: 30000, windowsHide: true });
    if (child.error) throw child.error;
    let tree;
    try {
        tree = JSON.parse(child.stdout);
    } catch {
        throw new Error('npm ls 결과를 읽지 못했습니다. npm ls --depth=0 --include=dev 명령으로 원인을 확인하세요.');
    }
    if (tree.name !== pkg.name || !tree.dependencies) {
        throw new Error('현재 프로젝트의 설치 정보를 찾지 못했습니다. 저장소 루트에서 npm install을 실행하세요.');
    }
    const issues = dependencyIssues(pkg, tree);
    if (issues.length) {
        throw new Error([
            '현재 폴더의 패키지가 package.json과 맞지 않습니다.',
            ...issues.map(issue => '  - ' + issue),
            '이 폴더에서 npm install → npm run setup → npx playwright install chromium → npm run verify:setup 순서로 다시 확인하세요.',
        ].join('\n'));
    }
    if (child.status !== 0) {
        throw new Error('npm이 설치 문제를 보고했습니다. npm ls --depth=0 --include=dev 명령으로 원인을 확인하세요.');
    }
    console.log('[설치] package.json에 명시한 제작 도구와 검사 도구의 버전 확인 완료');
}

try {
    main();
} catch (error) {
    console.error('[설치] ' + error.message);
    process.exitCode = 1;
}
