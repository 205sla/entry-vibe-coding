// Shared boot + fixture-load helpers for headless runtime scripts.
//
// Replaces ~30-line boilerplate duplicated across inspect.mjs and verify-*.mjs.
// The editor server (npm start) must be running at BASE_URL before calling
// bootEditor().
//
// Typical usage:
//   import { bootEditor, loadFixture } from './lib/editor-harness.mjs';
//   const { browser, page, pageErrors } = await bootEditor();
//   try {
//       await loadFixture(page, 'tests/fixtures/foo.ent');
//       // ... runtime assertions via page.evaluate ...
//   } finally { await browser.close(); }

import { chromium } from '@playwright/test';
import path from 'node:path';

export const DEFAULT_BASE_URL = process.env.BASE_URL || 'http://localhost:3000';

// Launch a chromium page pointed at the offline Entry editor, collect page
// errors into an array, and wait for the Entry global to be reachable.
//
// Returns { browser, page, pageErrors }. Caller owns browser lifecycle.
// Throws on editor reachability failure with a human-friendly message.
export async function bootEditor({
    baseUrl = DEFAULT_BASE_URL,
    viewport = { width: 1280, height: 800 },
    settleMs = 2500,
    launchOptions = {},
} = {}) {
    const browser = await chromium.launch(launchOptions);
    try {
        const page = await browser.newPage({ viewport });
        const pageErrors = [];
        page.on('pageerror', (e) => pageErrors.push(e.message));
        await page.goto(`${baseUrl}/editor.html`);
        await page.waitForFunction(() => typeof Entry !== 'undefined', null, { timeout: 15_000 });
        await page.evaluate(() => window.__myentryReady);
        await page.waitForTimeout(settleMs);
        return { browser, page, pageErrors };
    } catch (e) {
        await browser.close();
        throw new Error(
            `편집기를 열지 못했습니다 (${baseUrl}). ` +
            (e.message.includes('ERR_UNSAFE_PORT')
                ? '브라우저가 이 포트를 차단합니다. 허용된 포트로 서버와 BASE_URL을 맞추세요. '
                : '서버 주소와 편집기 부팅 오류를 확인하세요. ') + e.message
        );
    }
}

// Follow the same file-input path as a user. Passing a byte array through
// page.evaluate serializes millions of individual numbers for a large .ent.
// The host also owns the load session, so save and replacement release work.
export async function loadFixture(page, fixturePath, { loadSettleMs = 1500 } = {}) {
    const name = path.basename(fixturePath);
    await page.locator('#toolbar #open-ent').setInputFiles(path.resolve(fixturePath));
    await page.waitForFunction(expected => {
        const status = document.querySelector('#toolbar #status').textContent;
        return status === '불러오기 완료 · ' + expected || status.startsWith('불러오기 실패');
    }, name, { timeout: 60_000 });
    const status = await page.locator('#toolbar #status').textContent();
    if (status.startsWith('불러오기 실패')) throw new Error('/api/load ' + name + ' — ' + status);
    await page.waitForTimeout(loadSettleMs);
    return { ok: true };
}

// Save into a fresh evidence directory. Re-open with loadFixture to check the
// saved project itself, including pictures and sounds served from the session.
export async function saveFixture(page, destination) {
    const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 60_000 }),
        page.locator('#toolbar button[onclick="exportEnt()"]').click(),
    ]);
    await download.saveAs(destination);
    return destination;
}
