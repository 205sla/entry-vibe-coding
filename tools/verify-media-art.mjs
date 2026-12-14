#!/usr/bin/env node
// 미디어 아트 — 생김새 17 블록 검증 + 3 시점 스크린샷.
//
// 검증 방법:
//   1. 빌드된 프로젝트에 17 looks 블록 type 이 모두 존재하는지 (정적)
//   2. 실행 중 t=1s, 4s, 8s 시점에 3 장면 스크린샷 — 시각적 변화 확인
//   3. 각 셀의 entity 효과/크기 상태가 시간에 따라 변화하는지 (동적)
//
// 사전 조건: npm start.

import { runtimeDirectory } from './lib/check-output.mjs';
import path from 'node:path';
import url from 'node:url';
import { bootEditor, loadFixture } from './lib/editor-harness.mjs';
import { runFresh, createReporter } from './lib/verify-harness.mjs';

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const FIXTURE   = path.resolve(__dirname, '..', 'tests/fixtures/media-art.ent');
const SHOTS_DIR = runtimeDirectory('media-art');

const { browser, page, pageErrors } = await bootEditor({
    viewport: { width: 1400, height: 900 },
});

try {
    await loadFixture(page, FIXTURE);
} catch (e) {
    console.error('load error:', e.message);
    await browser.close();
    process.exit(3);
}

const t = createReporter();

// ── Step 1: 정적 — 17 looks 블록 타입 모두 등장 확인 ──
console.log('\n=== Step 1: 17 looks 블록이 스크립트에 모두 등장 ===');

const EXPECTED_TYPES = [
    'show', 'hide',
    'dialog_time', 'dialog', 'remove_dialog',
    'change_to_some_shape', 'change_to_next_shape',
    'add_effect_amount', 'change_effect_amount', 'erase_all_effects',
    'change_scale_size', 'set_scale_size', 'stretch_scale_size', 'reset_scale_size',
    'flip_x', 'flip_y',
    'change_object_index',
];

const found = await page.evaluate((expected) => {
    const types = new Set();
    function walk(blocks) {
        if (!blocks) return;
        if (Array.isArray(blocks)) {
            blocks.forEach(walk);
            return;
        }
        if (blocks.type) types.add(blocks.type);
        if (blocks.params) walk(blocks.params);
        if (blocks.statements) walk(blocks.statements);
    }
    Entry.container.getAllObjects().forEach(o => {
        const code = o.script;
        if (code && code.toJSON) walk(code.toJSON());
    });
    return expected.map(typ => ({ typ, found: types.has(typ) }));
}, EXPECTED_TYPES);

found.forEach(({ typ, found: ok }) => t.ok(ok, `block type "${typ}" 등장`));

// ── Step 2: 실행 — 3 시점 스크린샷 ──
console.log('\n=== Step 2: 실행 + 3 시점 스크린샷 ===');
await runFresh(page);

const canvasRect = await page.evaluate(() => {
    const c = Entry.stage.canvas.canvas;
    const r = c.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
});

// Follow live entities throughout a cycle. One frame can legitimately show the
// initial picture, brightness zero, or the visible part of a blink.
await page.evaluate(() => {
    const cells = Object.fromEntries(Entry.container.getAllObjects().map(o => [o.id, o.entity]));
    const samples = { hue: [], brightness: [], next: [], select: [], visible: [], titles: [] };
    const sample = () => {
        samples.hue.push(cells.cell_tl.effect.hsv);
        samples.brightness.push(cells.cell_tm.effect.brightness);
        samples.next.push(cells.cell_ml.picture?.id);
        samples.select.push(cells.cell_mr.picture?.id);
        samples.visible.push(cells.cell_br.getVisible());
        samples.titles.push(cells.title.getText());
    };
    window.artCycle = { samples, timer: setInterval(sample, 30) };
});
const TIMES = [1000, 4000, 8000];
for (const ms of TIMES) {
    await page.waitForTimeout(ms - (TIMES.indexOf(ms) ? TIMES[TIMES.indexOf(ms) - 1] : 0));
    const file = path.join(SHOTS_DIR, `t${ms}ms.png`);
    await page.screenshot({ path: file, clip: canvasRect });
    console.log(`  ✓ ${ms}ms → ${file}`);
}

const seen = await page.evaluate(() => {
    clearInterval(window.artCycle.timer);
    return Object.fromEntries(Object.entries(window.artCycle.samples).map(([k, v]) => [k, [...new Set(v)]]));
});
console.log('관측한 효과와 모양', seen);
t.ok(seen.hue.filter(Number.isFinite).length > 1, 'cell_tl 색이 변한다');
t.ok(seen.brightness.filter(Number.isFinite).length > 1, 'cell_tm 밝기가 변한다');
const pictures = ['pic_idle', 'pic_hello', 'pic_w1', 'pic_w2'];
t.ok(pictures.every(id => seen.next.includes(id)), 'cell_ml 다음 모양으로 네 그림을 순환한다');
t.ok(pictures.every(id => seen.select.includes(id)), 'cell_mr 나머지 연산 결과에 따라 네 그림을 직접 지정한다');
t.ok([true, false].every(v => seen.visible.includes(v)), 'cell_br 숨기기와 보이기가 모두 실행된다');
t.ok(seen.titles.filter(title => title && title !== '생김새의 향연').length > 1, 'title 글이 갱신된다');

// ── 완료 ───────────────────────────
console.log('\n=== 완료 ===');
t.ok(pageErrors.length === 0, `페이지 에러 없음 (got ${pageErrors.length})`);
if (pageErrors.length) console.log('  errors:', pageErrors.slice(0, 3));

await browser.close();
process.exit(t.summary());
