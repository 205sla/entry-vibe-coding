const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
    LEGACY_SCENE_PREFIX: old, SCENE_PREFIX: prefix, BUILD_METADATA,
    isGeneratedProject, isGeneratedScene, findScene, logicalSceneId, planSceneIds,
    finalizeGeneratedProject, restoreBuildMetadata,
} = require('../lib/project-data.js');

const start = value => ({ type: 'start_scene', params: [value, null] });
const scenes = ids => ids.map((id, i) => ({ id, name: '표시 ' + i }));
const legacyMetadata = { generator: 'entry-vibe-coding', method: 'vibe-coding', schemaVersion: 1 };

test('IDs are versioned, reversible for bare 205_ names, and resolved by identity', () => {
    assert.equal(prefix, 'entry_vibe_coding_v1_205_');
    for (const id of [undefined, null, 1, old, '205_intro', 'ordinary_' + prefix + 'intro']) {
        assert.equal(isGeneratedScene(id), false);
    }
    for (const id of ['intro', '205_intro', '205_', 'play_part_2', '시작']) {
        assert.equal(logicalSceneId(prefix + id), id);
        const list = scenes([prefix + id]);
        assert.equal(findScene(list, id), list[0]);
        assert.equal(findScene(list, list[0].name), undefined);
        assert.equal(findScene(list, list[0].name, true), list[0]);
    }
    for (const style of ['', old, prefix]) {
        const list = scenes([style + 'play', style + 'side_play']);
        for (const ref of ['play', old + 'play', prefix + 'play']) assert.equal(findScene(list, ref), list[0]);
    }
    const mixed = scenes([old + 'a', prefix + 'a']);
    assert.equal(findScene(mixed, 'a'), undefined);
    assert.equal(findScene(mixed, old + 'a'), mixed[0]);
    assert.equal(findScene(mixed, prefix + 'a'), mixed[1]);
    assert.throws(() => planSceneIds(scenes(['x', 'x'])), /Duplicate/);
});

test('mixed IDs reserve every destination before allocating suffixes, independent of scene order', async () => {
    const { buildProject } = await import('../tools/make-ent.mjs');
    const ids = ['play', 'play_2', old + 'play', prefix + 'play', '205_play', 'intro'];
    const expected = ['play_4', 'play_2', 'play_3', 'play', '205_play', 'intro'].map(id => prefix + id);
    for (const order of [ids, ids.slice().reverse()]) {
        const spec = {
            scenes: scenes(order),
            objects: order.map(id => ({ id, scene: id, objectType: 'textBox', script: [[start(id)]] })),
        };
        const { project } = await buildProject(spec);
        for (const [i, id] of order.entries()) {
            const target = expected[ids.indexOf(id)];
            assert.deepEqual(project.scenes[i], { id: target, name: spec.scenes[i].name });
            const obj = project.objects[i];
            assert.equal(obj.id, id);
            assert.equal(obj.scene, target);
            assert.equal(JSON.parse(obj.script)[0][0].params[0], target);
        }
        const once = structuredClone(project);
        finalizeGeneratedProject(project);
        assert.deepEqual(project, once);
        assert.deepEqual((await buildProject(spec)).project.scenes, project.scenes);
    }
});

test('spec validation and assembly resolve logical references in already-marked scenes', async () => {
    const { buildProject } = await import('../tools/make-ent.mjs');
    const { startScene } = await import('../tools/lib/spec-dsl.mjs');
    const spec = {
        scenes: scenes([old + 'intro', prefix + 'play']),
        objects: [{ scene: 'intro', objectType: 'textBox', script: [[startScene('play')]] }],
    };
    const { project } = await buildProject(spec);
    assert.equal(project.objects[0].scene, prefix + 'intro');
    assert.equal(JSON.parse(project.objects[0].script)[0][0].params[0], prefix + 'play');
    spec.objects[0].scene = { __field: 'intro' };
    spec.objects[0].script = [[start({ type: 'text', params: ['play'] })]];
    const wrapped = (await buildProject(spec)).project.objects[0];
    assert.equal(wrapped.scene, prefix + 'intro');
    assert.equal(JSON.parse(wrapped.script)[0][0].params[0], prefix + 'play');
    for (const invalid of [null, undefined, { type: 'get_variable', params: ['play'] }]) {
        const invalidSpec = structuredClone(spec);
        invalidSpec.objects[0].script = [[start(invalid)]];
        await assert.rejects(buildProject(invalidSpec), /unknown scenes reference/);
    }
    spec.scenes.push({ name: '동명', id: old + 'play' });
    await assert.rejects(buildProject(spec), /unknown scenes reference/);
});

test('only registry scene fields change in arrays, JSON, functions and nested statements', () => {
    const registry = {
        start_scene: { params: [{ menu: 'scenes' }] },
        other: { params: [{ menu: 'messages' }, { menu: 'scenes' }, { menu: 'objects' }] },
    };
    const other = { type: 'other', params: ['play', { __field: 'play' }, 'play'] };
    const literal = type => ({ type, params: ['play'] });
    const script = [[
        { type: 'outer', params: [other, literal('text')], statements: [
            [start(literal('text')), start(literal('number'))],
            [{ type: 'start_neighbor_scene', params: ['next', null] }, start('next')],
        ] },
    ]];
    const content = JSON.stringify([[start('play')], [start({ __field: 'intro' })]]);
    const project = {
        scenes: [{ id: 'intro', name: 'play' }, ...scenes(['play', 'next'])],
        objects: [{
            id: 'play', name: 'play', text: 'play', scene: 'intro', script,
            sprite: { pictures: [{ id: 'play' }], sounds: [{ id: 'play' }] },
        }, { id: 'obj', scene: 'play', script: '  [ [ ] ] ' }],
        functions: [{ id: 'play', content }, { id: 'f', content: [[start('next')]] }],
        variables: [{ id: 'play', name: 'play', value: 'play', object: 'play' }],
        messages: [{ id: 'play', name: 'play' }], interface: { object: 'play' },
        author: 'play', user: { id: 'play' }, owner: 'play', parent: 'play', copyright: 'play',
    };
    const expected = structuredClone(project);
    expected.scenes.forEach(s => { s.id = prefix + s.id; });
    for (const o of expected.objects) o.scene = prefix + o.scene;
    const root = expected.objects[0].script[0][0];
    root.params[0].params[1].__field = prefix + 'play';
    for (const b of root.statements[0]) b.params[0].params[0] = prefix + 'play';
    root.statements[1][1].params[0] = prefix + 'next';
    expected.functions[0].content = JSON.stringify([[start(prefix + 'play')], [start({ __field: prefix + 'intro' })]]);
    expected.functions[1].content = [[start(prefix + 'next')]];
    expected._entryVibeCoding = BUILD_METADATA;
    assert.deepEqual(finalizeGeneratedProject(project, registry), expected);
    assert.deepEqual(finalizeGeneratedProject(project, registry), expected);
});

test('save restores missing metadata without upgrading old IDs or labelling ordinary data', () => {
    const ordinary = { scenes: scenes(['205_intro']), objects: [], user: '205',
        _entryVibeCoding: { generator: 'other', developer: '205' } };
    assert.equal(isGeneratedProject(ordinary), false);
    assert.equal(isGeneratedProject({ ...ordinary, _entryVibeCoding: { ...legacyMetadata, developer: 'other' } }), false);
    assert.deepEqual(restoreBuildMetadata(structuredClone(ordinary)), ordinary);
    const incoming = { scenes: scenes([old + 'intro', prefix + 'play', 'new']), objects: [
        { scene: old + 'intro', script: [[start('new')]] }, { scene: 'new', script: [[start(old + 'intro')]] },
    ] };
    assert.equal(isGeneratedProject(incoming), true);
    restoreBuildMetadata(incoming);
    assert.deepEqual(incoming._entryVibeCoding, BUILD_METADATA);
    assert.deepEqual(incoming.scenes.map(s => s.id), [old + 'intro', prefix + 'play', prefix + 'new']);
    assert.equal(incoming.objects[0].script[0][0].params[0], prefix + 'new');
    assert.equal(incoming.objects[1].script[0][0].params[0], old + 'intro');
    assert.deepEqual(restoreBuildMetadata(structuredClone(incoming)), incoming);
    const unmarked = { scenes: scenes(['post']), objects: [] };
    assert.equal(isGeneratedProject(unmarked), false);
    const fromMetadata = restoreBuildMetadata({ ...structuredClone(unmarked), _entryVibeCoding: legacyMetadata });
    assert.equal(fromMetadata.scenes[0].id, prefix + 'post');
    assert.deepEqual(restoreBuildMetadata(unmarked, true), fromMetadata);
});

test('saving a draft keeps deleted targets disconnected even when a new ID would collide', async () => {
    const { migrateArchive, sceneContentHash } = await import('../tools/migrate-scenes.mjs');
    const { makeTar } = require('../lib/tar-portable.js');
    const { gzipSync } = require('node:zlib');
    const missing = prefix + 'play';
    const project = {
        scenes: scenes(['play', prefix + 'play_2']),
        objects: [{ id: 'p', scene: 'play', script: [[start(missing), start('play')]] }],
        functions: [{ id: 'again', content: JSON.stringify([[start(missing)]]) }],
    };
    const broken = structuredClone(project);
    const warnings = {};
    restoreBuildMetadata(project, true, warnings);
    assert.equal(warnings.missingTargets, 2);
    const active = prefix + 'play_3';
    assert.deepEqual(project.scenes.map(s => s.id), [active, prefix + 'play_2']);
    assert.equal(project.objects[0].scene, active);
    assert.deepEqual(project.objects[0].script, [[start(missing), start(active)]]);
    assert.deepEqual(project.functions, broken.functions);
    const next = structuredClone(project);
    restoreBuildMetadata(next, false, warnings);
    assert.deepEqual(next, project);
    assert.equal(warnings.missingTargets, 2);
    assert.throws(() => finalizeGeneratedProject(structuredClone(project)), /unknown scene reference/);
    assert.throws(() => sceneContentHash(project), /unknown scene reference/);
    const bytes = gzipSync(makeTar([{ name: 'temp/project.json', data: Buffer.from(JSON.stringify(project)) }]));
    assert.throws(() => migrateArchive(bytes, 'draft.ent'), /unknown scene reference/);
    next.objects[0].scene = missing;
    assert.throws(() => restoreBuildMetadata(next), /objects\[0\]\.scene: unknown/);
    project.objects[0].script[0][0] = start(active);
    project.functions[0].content = JSON.stringify([[start(active)]]);
    restoreBuildMetadata(project, true, warnings);
    assert.equal(warnings.missingTargets, 0);
    assert.ok(sceneContentHash(project));
});
