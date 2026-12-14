const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawnSync } = require('node:child_process');

const dsl = () => import('../tools/lib/spec-dsl.mjs');
const builder = () => import('../tools/make-ent.mjs');
const script = (...blocks) => ({
    variables: [{ id: 'n', name: 'n' }], lists: [{ id: 'items', name: 'items' }],
    objects: [{ id: 'subject', name: 'subject', script: [blocks] }],
});

test('binary expressions reject lost values at the caller and preserve expression order', async () => {
    const { calc, combine, sum, joinText, cmp, or_, and_, getVar, field, bool, txt, num, say, sayFor, mod } = await dsl();
    assert.throws(() => calc(2, '+', 3, '+', 7), /calc.*5.*sum/);
    assert.throws(() => combine('A', 'B', 'C'), /combine.*3.*joinText/);
    assert.throws(() => calc(2, '+'), /calc/);
    assert.throws(() => combine(null, 3), /combine/);
    assert.throws(() => calc(2, '**', 3), /calc/);
    assert.throws(() => cmp(0, '<', 1, '<', 2), /and_/);
    assert.throws(() => cmp(0, '===', 1), /cmp/);
    for (const fn of [or_, and_]) assert.throws(() => fn(true, false, true), /2/);
    assert.deepEqual(sum(2, 3, 7), calc(calc(2, 'PLUS', 3), '+', 7));
    assert.deepEqual(calc(7, '%', 4), mod(7, 4));
    assert.deepEqual(joinText('A', 'B', 'C'), combine(combine('A', 'B'), 'C'));
    assert.deepEqual(['a', 'b', 'c'].reduce(combine), joinText('a', 'b', 'c'));
    assert.deepEqual(calc(1 + 2, '+', 4).params, [3, 'PLUS', 4]);
    assert.deepEqual(calc(1, field('PLUS'), 2).params[1], field('PLUS'));
    assert.throws(() => bool('0'), /cmp/);
    assert.throws(() => sum(3), /sum/);
    assert.throws(() => joinText('a'), /joinText/);
    for (const fn of [num, txt, field]) assert.throws(() => fn(getVar('n')), /getVar/);
    assert.deepEqual(say(getVar('n')).params[0], combine('', getVar('n')));
    assert.deepEqual(sayFor('hi', 1).params[0], 'hi');
});

test('field, operand and control-flow diagnostics identify object and slot without banning edge cases', async () => {
    const { when, setVar, calc, valueAt, or_, bool, getVar, field, if_, repeat, cmp } = await dsl();
    const { validateSpec, buildProject } = await builder();
    const bad = script(when.run(), setVar('n', { type: 'calc_basic', params: [2, '%'] }),
        { type: 'when_some_key_pressed', params: [null, getVar('n')] });
    const errors = validateSpec(bad).filter(i => i.severity === 'error');
    assert.ok(errors.some(i => i.path.includes('subject].script[0][1].params[1].params[2]')));
    assert.ok(errors.some(i => i.path.endsWith('.params[1]') && i.msg.includes('PLUS')));
    assert.ok(errors.some(i => i.msg.includes('키 필드')));
    await assert.rejects(buildProject(bad), /calc_basic/);
    const edge = script(when.run(), setVar('n', valueAt('items', 0)),
        if_(or_(getVar('n'), bool(false)), []), setVar('n', calc(field('1'), '+', 4)),
        repeat.until(cmp(getVar('n'), '>', 0), [setVar('n', 1)]));
    const hints = validateSpec(edge);
    assert.ok(hints.length && hints.every(i => i.severity === 'warning'));
    const messages = hints.map(i => i.msg).join(' ');
    for (const msg of ['첫 칸', 'cmp', '빈 갈래', '값 자리']) assert.ok(messages.includes(msg));
    const key = (await buildProject(script({ type: 'when_some_key_pressed', params: [null, 37] }))).project;
    assert.equal(JSON.parse(key.objects[0].script)[0][0].params[1], '37');
});

test('author intent survives layout defaults, typed variables, media and unique generated IDs', async () => {
    const { obj, textBox, displayVariable, when } = await dsl();
    const { validateSpec, buildProject } = await builder();
    const { circle } = await import('../tools/lib/sprite-gen.mjs');
    const left = textBox('text', '한글', { align: 'left', x: 15, width: 260, fontSize: 22 });
    assert.equal(textBox('raw', '왼쪽', { entity: { textAlign: 1 } }).entity.textAlign, 1);
    assert.throws(() => textBox('bad', '', { align: 'middle' }), /align/);
    assert.throws(() => textBox('bad', '', { align: 'center', entity: { textAlign: 1 } }), /align/);
    assert.throws(() => obj('bad', 'bad', { script: [when.run()], threads: [[]] }), /threads/);
    const pictures = Array.from({ length: 150 }, () => circle(4));
    pictures[4].id = 'reserved';
    const item = obj('art', '그림', { pictures, selectedPictureId: 'reserved' });
    const spec = { variables: [displayVariable('n', '온도', { stageX: -220, stageY: 112 })],
        objects: [left, item, { objectType: 'textBox', entity: { x: 1, y: 2 } }] };
    assert.deepEqual(validateSpec(spec), []);
    const { project } = await buildProject(spec);
    const [label, sprite, auto] = project.objects;
    assert.equal(project.variables[0].y, -112);
    assert.equal(label.entity.textAlign, 1);
    assert.equal(label.entity.x, 15);
    assert.equal(label.entity.width, 260);
    assert.equal(label.entity.font, '22px NanumGothic');
    assert.equal(auto.entity.font, '18px NanumGothic');
    assert.equal(sprite.selectedPictureId, 'reserved');
    assert.equal(new Set(sprite.sprite.pictures.map(p => p.id)).size, pictures.length);
    left.entity.textAlign = 3;
    item.selectedPictureId = 'unknown';
    for (const key of ['textAlign', 'selectedPictureId']) assert.ok(validateSpec(spec).some(i => i.path.endsWith(key)));
});

test('CLI points to the broken spec, never overwrites, and numbers concurrent builds', async t => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'entry-author-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const { writeNextEnt } = await builder();
    const dir = path.join(root, 'little card');
    await fs.mkdir(dir);
    const spec = path.join(dir, 'spec.mjs');
    const cli = (...args) => spawnSync(process.execPath, [path.resolve(__dirname, '../tools/make-ent.mjs'), ...args], { encoding: 'utf8' });
    const source = pathToFileURL(path.resolve(__dirname, '../tools/lib/spec-dsl.mjs')).href;
    await fs.writeFile(spec, "import {calc} from '" + source + "';\ncalc(2,'+',3,'+',7);");
    const bad = cli(spec, '--check');
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /sum\(a, b, c\)/);
    assert.match(bad.stderr, /spec\.mjs:2/);
    assert.match(bad.stderr, /--check/);
    await fs.writeFile(spec, 'export default ' + JSON.stringify(script()));
    const prior = path.join(dir, 'little card_009.ent');
    await fs.writeFile(prior, 'keep');
    assert.equal(cli(spec, prior).status, 1);
    assert.equal(cli(spec, '--next').status, 0);
    assert.equal(await fs.readFile(prior, 'utf8'), 'keep');
    const both = await Promise.all([writeNextEnt(script(), dir), writeNextEnt(script(), dir)]);
    assert.deepEqual(both.map(v => path.basename(v.outPath)).sort(), ['little card_011.ent', 'little card_012.ent']);
});

test('sprite stage dimensions are opt-in and respect the selected picture', async () => {
    const { obj } = await dsl();
    const { validateSpec, buildProject } = await builder();
    const { rect } = await import('../tools/lib/sprite-gen.mjs');
    const pictures = [rect(20, 20), { ...rect(76, 36), id: 'wide' }];
    const make = opts => ({ objects: [obj('item', '도형', { pictures, selectedPictureId: 'wide', ...opts })] });
    const { project } = await buildProject(make({ stageHeight: 25 }));
    const { scaleX, scaleY, regX, regY } = project.objects[0].entity;
    const { width, height } = pictures[1].dimension;
    assert.equal(scaleX, 25 / height);
    assert.equal(scaleY, scaleX);
    assert.deepEqual([regX, regY], [width / 2, height / 2]);
    assert.ok(validateSpec(make({ stageWidth: 0 })).some(i => i.path.endsWith('stageWidth')));
    await assert.rejects(buildProject(make({ stageWidth: 12, entity: { scaleY: 1 } })), /scaleY/);
    const old = make({ entity: { width: 12, height: 24 } });
    assert.ok(validateSpec(old).some(i => i.severity === 'warning' && i.msg.includes('stageWidth')));
    assert.equal((await buildProject(old)).project.objects[0].entity.width, 12);
});

test('scene-only setup is a hint in single-scene projects, never a rewrite', async () => {
    const { obj, when, moveY } = await dsl();
    const { validateSpec } = await builder();
    const subject = (...threads) => obj('leaf', '잎', { threads });
    const landing = [when.sceneStart(), moveY(3)];
    const spec = { objects: [subject(landing)] };
    const before = JSON.stringify(spec);
    const hints = input => validateSpec(input).filter(i => i.msg.includes('when.sceneStart()'));
    assert.equal(hints(spec).length, 1);
    assert.equal(hints(spec)[0].severity, 'warning');
    assert.equal(hints(spec)[0].path, 'objects[0=leaf].script[0][0]');
    assert.match(hints(spec)[0].msg, /when\.run\(\)/);
    assert.equal(JSON.stringify(spec), before);
    assert.deepEqual(hints({ objects: [subject([when.run(), moveY(3)], landing)] }), []);
    assert.deepEqual(hints({ ...spec, scenes: [{ id: 'intro', name: '처음' }, { id: 'next', name: '다음' }] }), []);
});
