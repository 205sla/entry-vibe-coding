const { test, expect } = require('./editor-test');

async function make(page, info, spec) {
    const { writeEnt } = await import('../tools/make-ent.mjs');
    const file = info.outputPath('original.ent');
    await writeEnt(spec, file);
    await page.goto('/editor.html');
    await page.evaluate(() => window.__myentryReady);
    return file;
}

async function both(page, info, spec, inspect) {
    const { loadFixture, saveFixture } = await import('../tools/lib/editor-harness.mjs');
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const file = await make(page, info, spec);
    await loadFixture(page, file, { loadSettleMs: 500 });
    // Selection handles can cover the first glyph while editing.
    const run = async phase => {
        await page.locator('.entryRunButtonWorkspace_w').click();
        await page.waitForFunction(() => Entry.engine.state === 'run');
        await page.waitForTimeout(200);
        await inspect(phase);
        await page.evaluate(async () => { if (Entry.engine.state !== 'stop') await Entry.engine.toggleStop(); });
    };
    await run('original');
    const saved = await saveFixture(page, info.outputPath('reopened.ent'));
    await page.reload();
    await page.evaluate(() => window.__myentryReady);
    await loadFixture(page, saved, { loadSettleMs: 500 });
    await run('reopened');
    expect(errors).toEqual([]);
}

// Measure dark glyphs on the actual stage, independently of the serialized
// alignment field. Canvas backing pixels need not equal Entry coordinates.
function measure(page) {
    return page.evaluate(() => {
        const canvas = Entry.stage.canvas.canvas;
        const { width: w, height: h } = canvas;
        const { data } = canvas.getContext('2d').getImageData(0, 0, w, h);
        return Entry.container.getCurrentObjects().map(o => {
            const e = o.entity;
            const t = e.textObject;
            let left = 240, right = -240;
            for (let py = 0; py < h; py++) {
                if (Math.abs(135 - py * 270 / h - e.getY()) > 15) continue;
                for (let px = 0; px < w; px++) {
                    const i = (py * w + px) * 4;
                    const x = px * 480 / w - 240;
                    if (Math.abs(x) > 114 || data[i + 3] < 160 || data[i + 1] > 100) continue;
                    left = Math.min(left, x);
                    right = Math.max(right, x);
                }
            }
            return {
                id: o.id, box: [e.getX(), e.getY(), e.getWidth(), e.getHeight()],
                value: e.getText(), align: e.textAlign, anchor: t.textAlign,
                font: t.font, size: e.fontSize, wrappedHeight: t.getMeasuredHeight(),
                left, right, centre: (right + left) / 2, width: right - left,
            };
        });
    });
}

for (const [align, value] of [['center', 0], ['left', 1], ['right', 2]]) {
    test('fixed Korean text, clipping and reload · ' + align, async ({ page }, info) => {
        const { textBox, displayVariable } = await import('../tools/lib/spec-dsl.mjs');
        const { layoutHints, stageShot } = await import('../tools/lib/project-state.mjs');
        const fontFamily = process.platform === 'win32' ? 'Malgun Gothic' : 'NanumGothic';
        const options = { align, width: 220, height: 42, fontSize: 18, fontFamily,
            entity: { bgColor: '#e0f2fe', colour: '#0c2433' } };
        const wrap = '고정 폭의 한글 문장을 끝까지 표시합니다';
        const spec = {
            name: '글자 위치',
            variables: [
                displayVariable('good', '점수'), { id: 'second', name: '횟수', visible: true },
                displayVariable('edge', '오른쪽 밖', { stageX: 210 }),
                displayVariable('top', '겹침 위', { stageX: 100, stageY: -86 }),
                displayVariable('bottom', '겹침 아래', { stageX: 100, stageY: -86 }),
            ],
            objects: [
                textBox('short', '별', { ...options, y: 87 }),
                textBox('long', '반가운 별', { ...options, y: 32 }),
                textBox('wrapped', wrap, { ...options, y: -35, width: 170, height: 82 }),
                textBox('clipped', wrap, { ...options, y: -107, width: 148, height: 28 }),
                textBox('outside', '경계', { ...options, x: 189, y: 0, width: 135 }),
            ],
        };
        await both(page, info, spec, async phase => {
            await page.evaluate(() => document.fonts.ready.then(() => true));
            const data = await measure(page);
            await stageShot(page, info.outputPath(phase + '.png'));
            console.log(phase, align, JSON.stringify(data.slice(0, 2)));
            const find = id => data.find(o => o.id === id);
            const a = find('short'), b = find('long');
            expect(a.box).toEqual([0, 87, 220, 42]);
            expect(b.box).toEqual([0, 32, 220, 42]);
            expect([a.value, b.value]).toEqual(['별', '반가운 별']);
            for (const row of [a, b]) {
                expect(row).toMatchObject({ align: value, anchor: align, font: '18px ' + fontFamily, size: 18 });
                expect(row.width).toBeGreaterThan(6);
                const error = align === 'left' ? row.left + 110 : align === 'right' ? row.right - 110 : row.centre;
                expect(Math.abs(error)).toBeLessThan(7);
            }
            expect(b.width - a.width).toBeGreaterThan(30);
            expect(find('wrapped').wrappedHeight).toBeGreaterThan(30);
            expect(find('wrapped').wrappedHeight).toBeLessThanOrEqual(82);
            expect(find('clipped').wrappedHeight).toBeGreaterThan(28);
            const hints = (await layoutHints(page)).join('\n');
            expect(hints).toContain('글상자 clipped');
            expect(hints).toContain('글상자 outside');
            expect(hints).toContain('변수 오른쪽 밖');
            expect(hints).toMatch(/겹침 .+겹칩니다/);
            expect(hints).not.toMatch(/글상자 (short|long|wrapped)|점수|횟수/);
            const labels = await page.evaluate(() => Entry.variableContainer.variables_
                .filter(v => v.id_ === 'good' || v.id_ === 'second')
                .map(v => [v.view_.x, v.view_.y, v.view_.visible]));
            expect(labels).toHaveLength(2);
            expect(labels.every(([x, y, visible]) => visible && x < 0 && y < 0)).toBe(true);
            expect(labels[0]).not.toEqual(labels[1]);
        });
    });
}

test('native expressions, list index, conditional flags and messages survive save', async ({ page }, info) => {
    const { textBox, when, calc, sum, combine, joinText, setVar, getVar, repeat, if_,
        changeVar, bool, or_, and_, cmp, mod, quotient, valueAt, sendMessage, sendMessageWait, writeText }
        = await import('../tools/lib/spec-dsl.mjs');
    const { readState } = await import('../tools/lib/project-state.mjs');
    const values = {
        sum3: sum(2, 3, 7), nested: calc(calc(2, '+', 3), '+', 7),
        parts: joinText('A', 'B', 'C'), joined: combine(combine('A', 'B'), 'C'),
        group: calc(calc(2, '+', 3), '*', 7), order: calc(2, '+', calc(3, '*', 7)),
        digits: calc('02', '+', '03'), label: combine('02', '03'),
        mixed: calc('A', '+', 3), force: calc('A', '-', calc(0, '-', 3)),
        remainder: mod(7, 4), negative: calc(-7, '%', 4), division: quotient(-7, 4),
        first: valueAt('steps', 1), last: valueAt('steps', 2),
        zero: 0, direct: 0, both: and_(getVar('zero'), bool(true)),
        either: or_(getVar('zero'), bool(false)), explicit: cmp(getVar('zero'), '==', 1),
        limit: 0, data: 'before', later: 'pending', immediate: 'pending',
    };
    const spec = {
        name: '계산과 신호',
        messages: ['sync', 'async'].map(id => ({ id, name: id })),
        variables: Object.keys(values).map(id => ({ id, name: id, value: 0, visible: false })),
        lists: [{ id: 'steps', name: 'steps', array: ['one', 'two'], visible: false }],
        objects: [textBox('status', '시작', { threads: [
            [when.run(), ...Object.entries(values).map(([k, v]) => setVar(k, v)),
                if_(getVar('zero'), [setVar('direct', 1)]),
                sendMessageWait('sync'), sendMessage('async'), setVar('data', 'after'),
                repeat.until(cmp(getVar('limit'), '>=', 3), [changeVar('limit', 1)]),
                writeText(joinText(getVar('sum3'), ' ', getVar('parts')))],
            [when.message('sync'), setVar('immediate', getVar('data'))],
            [when.message('async'), setVar('later', getVar('data'))],
        ] })],
    };
    await both(page, info, spec, async () => {
        await expect.poll(async () => (await readState(page)).objects.status.text).toBe('12 ABC');
        const state = await readState(page);
        expect(state.vars).toMatchObject({
            sum3: 12, nested: 12, parts: 'ABC', joined: 'ABC', group: 35, order: 23,
            digits: 5, label: '0203', mixed: 'A3', force: 3,
            remainder: 3, negative: 1, division: -2, first: 'one', last: 'two',
            zero: '0', direct: '0', both: true, either: true, explicit: false,
            immediate: 'before', later: 'after',
        });
        expect(state.num('limit')).toBe(3);
        expect(() => state.num('missing')).toThrow(/missing/);
    });
});

test('stretch axes use the current size and clones keep their own coordinates', async ({ page }, info) => {
    const { when, obj, stretch, hide, show, locateXY, createClone } = await import('../tools/lib/spec-dsl.mjs');
    const { circle } = await import('../tools/lib/sprite-gen.mjs');
    const sprite = (id, x, first, second) => obj(id, id, {
        picture: circle(10, '#197e76'), entity: { x, y: 0, scaleX: 1, scaleY: 1 },
        threads: [
            [when.run(), stretch(first, 50), stretch(second, 50), hide(),
                locateXY(x, 42), createClone(), locateXY(x, -42), createClone()],
            [when.cloneStart(), show()],
        ],
    });
    const spec = { name: '축과 복제', objects: [
        sprite('horizontal', -60, 'WIDTH', 'HEIGHT'), sprite('vertical', 60, 'HEIGHT', 'WIDTH'),
    ] };
    await both(page, info, spec, async () => {
        const data = await page.evaluate(() => Object.fromEntries(Entry.container.getCurrentObjects().map(o => [
            o.id, { x: o.entity.getScaleX(), y: o.entity.getScaleY(), visible: o.entity.getVisible(),
                copies: o.clonedEntities.filter(e => e.getVisible()).map(e => e.getY()).sort((a, b) => a - b) },
        ])));
        console.log('stretch', data);
        // This square includes the SVG generator's padding. Each stretch uses
        // the average of the currently rendered width and height as its base.
        const d = spec.objects[0].pictures[0].dimension.width;
        const first = (d + 50) / d, second = (d + 25 + 50) / (d + 25);
        expect(data.horizontal.x).toBeCloseTo(first);
        expect(data.vertical.y).toBeCloseTo(first);
        expect(data.horizontal.y).toBeCloseTo(second);
        expect(data.vertical.x).toBeCloseTo(second);
        for (const row of Object.values(data)) {
            expect(row.visible).toBe(false);
            expect(row.copies).toEqual([-42, 42]);
        }
    });
});

test('mouse postcard works unchanged after saving and detects a lost return step', async ({ page }, info) => {
    const { default: spec } = await import('../examples/postcard/spec.mjs');
    const { default: scenario } = await import('../examples/postcard/check.mjs');
    const { loadFixture, saveFixture } = await import('../tools/lib/editor-harness.mjs');
    const { exercise } = await import('../tools/lib/input-check.mjs');
    const { writeEnt } = await import('../tools/make-ent.mjs');
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const file = await make(page, info, spec);
    const run = async (file, name) => {
        const dir = info.outputPath(name);
        require('node:fs').mkdirSync(dir, { recursive: true });
        await loadFixture(page, file, { loadSettleMs: 500 });
        const log = { events: [] };
        await exercise(page, scenario, dir, log);
        expect(log.checks).toBe(3);
        expect(log.hints).toEqual([]);
        await page.evaluate(() => Entry.engine.toggleStop());
    };
    await run(file, 'first');
    const saved = await saveFixture(page, info.outputPath('saved.ent'));
    await run(saved, 'saved');
    // The same clicks must fail if the last branch changes only the text.
    const broken = structuredClone(spec);
    broken.objects[0].script[0][1].statements[1].shift();
    const badFile = info.outputPath('broken.ent');
    await writeEnt(broken, badFile);
    await expect(run(badFile, 'broken')).rejects.toThrow('다시 누르면 첫 문장');
    expect(errors).toEqual([]);
});

test('real input can distinguish audio from mute without setting volume in the test', async ({ page }, info) => {
    const { loadFixture } = await import('../tools/lib/editor-harness.mjs');
    const { exercise } = await import('../tools/lib/input-check.mjs');
    await page.goto('/editor.html');
    await page.evaluate(() => window.__myentryReady);
    await loadFixture(page, 'games/audio-check/audio-check_004.ent');
    const log = { events: [] };
    await exercise(page, async ({ hold, audio, expect: check }) => {
        const tone = await audio(() => hold('Digit1'));
        await check('실제 출력이 있다', () => tone.rms > 0.001, 0);
        await check('재생 종료', s => s.vars.phase === 'idle', 8000);
        const mute = await audio(() => hold('Digit3'));
        await check('음소거 중 신호가 없다', s => s.vars.phase === 'mute' && mute.rms < 0.00001, 0);
    }, info.outputDir, log);
    expect(log.events.filter(e => e.audio)).toHaveLength(2);
});

test('play back visible cues including a repeated position, at the requested stage size', async ({ page }, info) => {
    const { obj, when, hide, show, wait, locateXY, setVar, changeVar } = await import('../tools/lib/spec-dsl.mjs');
    const { rect } = await import('../tools/lib/sprite-gen.mjs');
    const { loadFixture, saveFixture } = await import('../tools/lib/editor-harness.mjs');
    const { exercise } = await import('../tools/lib/input-check.mjs');
    const button = (id, x) => obj(id, id, {
        picture: rect(56, 36, '#17628c'), stageWidth: 66, stageHeight: 45, entity: { x, y: -62 },
        script: [when.objectClick(), changeVar(id + 'Hits', 1)],
    });
    const cue = obj('cue', '표시', {
        picture: rect(36, 16, '#fd8d41'), stageWidth: 48, entity: { visible: false },
        script: [when.keyPressed('Space'),
            ...[-90, 90, 90].flatMap(x => [locateXY(x, 55), show(), wait(0.42), hide(), wait(0.23)]),
            setVar('ready', 1)],
    });
    const spec = {
        name: '순서와 크기',
        variables: ['leftHits', 'rightHits', 'ready'].map(id => ({ id, name: id, visible: false, value: 0 })),
        objects: [cue, button('left', -90), button('right', 90)],
    };
    const file = await make(page, info, spec);
    const run = async (file, name) => {
        const dir = info.outputPath(name);
        require('node:fs').mkdirSync(dir);
        await loadFixture(page, file, { loadSettleMs: 400 });
        const log = { events: [] };
        await exercise(page, async ({ hold, click, expect: check, observeSequence }) => {
            await hold('Space', 90);
            const seen = await observeSequence('화면의 위치', s => s.objects.cue.visible ? s.objects.cue.x : null,
                s => s.num('ready') === 1);
            expect(seen).toEqual([-90, 90, 90]);
            for (const x of seen) await click(x, -62);
            const state = await check('표시된 위치의 버튼이 반응한다',
                s => s.num('leftHits') === 1 && s.num('rightHits') === 2);
            const { width, height } = cue.pictures[0].dimension;
            expect(state.objects.cue.width).toBeCloseTo(48, 1);
            expect(state.objects.cue.height).toBeCloseTo(48 * height / width, 1);
            expect(state.objects.right.width).toBeCloseTo(66, 1);
            expect(state.objects.right.height).toBeCloseTo(45, 1);
        }, dir, log);
        expect(log.events.filter(e => e.sequence).map(e => e.value)).toEqual([-90, 90, 90]);
        await page.evaluate(() => Entry.engine.toggleStop());
    };
    await run(file, 'initial');
    const saved = await saveFixture(page, info.outputPath('saved.ent'));
    await run(saved, 'saved');
});

test('first run, opaque foreground and transparent overlay stay distinct after saving', async ({ page }, info) => {
    const { obj, textBox, when, moveY, hide } = await import('../tools/lib/spec-dsl.mjs');
    const { rect } = await import('../tools/lib/sprite-gen.mjs');
    const { layoutHints, readState } = await import('../tools/lib/project-state.mjs');
    const panel = (id, color, script) => obj(id, id, {
        picture: rect(480, 270, color), entity: { x: 0, y: 0, scaleX: 1, scaleY: 1 }, script,
    });
    const spec = { objects: [
        panel('glass', 'rgba(30,10,70,0.25)'),
        panel('curtain', '#213254', [when.keyPressed('ArrowRight'), hide()]),
        textBox('label', '표시', { y: 10, script: [when.sceneStart(), moveY(12)] }),
        textBox('line', '작은 글자', { y: -60, script: [when.run(), moveY(12)] }),
        panel('sky', '#caf1fa'),
    ] };
    await both(page, info, spec, async () => {
        const hints = () => layoutHints(page, { checkLayers: true });
        const before = await readState(page);
        expect(before.objects.label.y).toBe(10);
        expect(before.objects.line.y).toBe(-48);
        const message = (await hints()).join('\n');
        expect(message).toMatch(/curtain.*불투명.*label/);
        expect(message).not.toMatch(/glass|sky/);
        expect((await readState(page)).objects).toEqual(before.objects);
        await page.keyboard.press('ArrowRight');
        await expect.poll(async () => (await readState(page)).objects.curtain.visible).toBe(false);
        expect(await hints()).toEqual([]);
    });
});
