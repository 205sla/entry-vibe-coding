#!/usr/bin/env node
// Only run an explicitly provided, trusted local check. An .ent is data.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { bootEditor, loadFixture, saveFixture } from './lib/editor-harness.mjs';
import { localEditor } from './lib/local-editor.js';
import { outputDirectory } from './lib/check-output.mjs';
import { exercise } from './lib/input-check.mjs';
import { stageShot } from './lib/project-state.mjs';

const [file, check, ...args] = process.argv.slice(2);
if (!file?.endsWith('.ent') || !check?.endsWith('.mjs') || args.some(a => a !== '--roundtrip')) {
    console.error('사용법: node tools/check-project.mjs <작품.ent> <직접 만든 검사.mjs> [--roundtrip]');
    console.error('예: node tools/check-project.mjs tests/fixtures/bounce-ball.ent tests/fixtures/bounce-ball.check.mjs --roundtrip');
    process.exit(2);
}
const out = outputDirectory('projects');
const report = { input: path.basename(file), check: path.basename(check), passes: [], ok: false };
const digest = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
let editor, browser, page;
try {
    report.checkSha256 = digest(check);
    const { default: scenario } = await import(pathToFileURL(path.resolve(check)));
    if (typeof scenario !== 'function') throw new Error('검사 파일에 export default async ({ expect }) => { ... } 를 작성하세요.');
    editor = await localEditor();
    const run = async (target, name) => {
        const log = { name, sha256: digest(target), events: [] };
        report.passes.push(log);
        const dir = path.join(out, name);
        fs.mkdirSync(dir);
        console.log('[' + name + '] ' + path.basename(target) + ' sha256 ' + log.sha256);
        await loadFixture(page, target);
        const issues = await page.evaluate(() => Entry.container.getAllObjects().filter(o => o._warningBlock).map(o => o.name));
        if (issues.length) throw new Error('경고 블록이 있습니다. ' + issues.join(', '));
        await exercise(page, scenario, dir, log);
        if (report.pageErrors.length) throw new Error(report.pageErrors.join('\n'));
        if (digest(target) !== log.sha256) throw new Error('검사 중 입력 파일이 변경되었습니다. 최종본으로 재검사하세요.');
    };
    const open = async () => {
        const session = await bootEditor({ baseUrl: editor.url, settleMs: 400 });
        browser = session.browser;
        page = session.page;
        report.pageErrors = session.pageErrors;
    };
    await open();
    await run(file, 'original');
    if (args.includes('--roundtrip')) {
        await page.evaluate(async () => {
            if (Entry.engine.state !== 'stop') await Entry.engine.toggleStop();
        });
        const saved = await saveFixture(page, path.join(out, 'saved.ent'));
        if (report.pageErrors.length) throw new Error(report.pageErrors.join('\n'));
        // A fresh context must be able to recover the assets from the export.
        await browser.close();
        await open();
        await run(saved, 'reopened');
    }
    report.ok = true;
    console.log('통과 · 작성한 입력과 조건만 확인했습니다. 화면과 검사에서 빠진 요구도 확인하세요.');
} catch (err) {
    if (page && !page.isClosed()) await stageShot(page, path.join(out, 'failure.png')).catch(() => {});
    report.error = err.stack || String(err);
    console.error(report.error);
    console.error('수정한 뒤 다시 실행: node tools/check-project.mjs "' + file + '" "' + check + '" ' + args.join(' '));
    process.exitCode = 1;
} finally {
    const summary = path.join(out, 'report.json');
    fs.writeFileSync(summary, JSON.stringify(report, null, 2) + '\n');
    console.log('입력·관측값·화면: ' + path.relative(process.cwd(), summary));
    try { await browser?.close(); } finally { await editor?.close(); }
}
