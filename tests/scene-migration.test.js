const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { gzipSync, gunzipSync } = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { extractTarFile, makeTar } = require('../lib/tar-portable.js');
const { LEGACY_SCENE_PREFIX, SCENE_PREFIX, BUILD_METADATA } = require('../lib/project-data.js');

const member = 'temp/project.json';
const picture = 'temp/ab/cd/image/p.png';
const sound = 'temp/ab/cd/sound/s.wav';
const assets = [
    { name: picture, data: Buffer.from([0, 255, 0, 42]) },
    { name: sound, data: Buffer.alloc(573, 23) },
];
const project = () => ({
    scenes: [{ id: LEGACY_SCENE_PREFIX + 'x', name: '첫 장면' }, { id: 'y', name: '끝' }],
    objects: [{
        id: 'x', scene: LEGACY_SCENE_PREFIX + 'x', text: 'y',
        script: JSON.stringify([[{ type: 'start_scene', params: ['y', null] }]], null, 2),
        sprite: { pictures: [{ id: 'y', fileurl: picture }], sounds: [{ id: 'y', fileurl: sound }] },
    }],
    owner: 'y', variables: [{ name: 'y', value: 'y' }],
});
const archive = (p, extra = []) => gzipSync(makeTar([
    assets[0], { name: './' + member, data: Buffer.from(JSON.stringify(p)) }, assets[1], ...extra,
]));
const decode = bytes => JSON.parse(extractTarFile(gunzipSync(bytes), member));

test('conversion changes just the project member, preserves scenes and catches retargeting', async () => {
    const { migrateArchive, sceneContentHash } = await import('../tools/migrate-scenes.mjs');
    const input = archive(project());
    const { updated, mapping, status } = migrateArchive(input, 'old.ent');
    assert.equal(status, 'planned');
    assert.deepEqual(mapping, [[LEGACY_SCENE_PREFIX + 'x', SCENE_PREFIX + 'x'], ['y', SCENE_PREFIX + 'y']]);
    const output = decode(updated);
    assert.deepEqual(output._entryVibeCoding, BUILD_METADATA);
    assert.equal(sceneContentHash(output), sceneContentHash(project()));
    assert.equal(output.objects[0].scene, SCENE_PREFIX + 'x');
    assert.equal(JSON.parse(output.objects[0].script)[0][0].params[0], SCENE_PREFIX + 'y');
    assert.equal(output.objects[0].text, 'y');
    assert.equal(output.owner, 'y');
    const tar = gunzipSync(updated);
    for (const item of assets) assert.deepEqual(extractTarFile(tar, item.name), item.data);
    assert.deepEqual(tar.subarray(0, 1024), gunzipSync(input).subarray(0, 1024));
    assert.deepEqual(tar.subarray(-2560), gunzipSync(input).subarray(-2560));
    assert.equal(migrateArchive(updated, 'old.ent').status, 'unchanged');
    const altered = structuredClone(output);
    altered.objects[0].script = JSON.stringify([[{ type: 'start_scene', params: [SCENE_PREFIX + 'x', null] }]]);
    assert.notEqual(sceneContentHash(altered), sceneContentHash(output));
    altered.objects[0].script = output.objects[0].script;
    altered.variables[0].value = 'changed';
    assert.notEqual(sceneContentHash(altered), sceneContentHash(output));
    delete output._entryVibeCoding;
    assert.deepEqual(decode(migrateArchive(archive(output), 'missing.ent').updated), decode(updated));
});

test('migration rejects broken references, duplicate members and missing media', async () => {
    const { migrateArchive } = await import('../tools/migrate-scenes.mjs');
    const broken = project();
    broken.objects[0].script = '[[{"type":"start_scene","params":["bad",null]}]]';
    assert.throws(() => migrateArchive(archive(broken)), /unknown scene reference: bad/);
    assert.throws(() => migrateArchive(archive(project(), [{ name: member, data: Buffer.from('{}') }])), /duplicate/);
    const missing = project();
    missing.objects[0].sprite.sounds[0].fileurl = 'temp/no-sound.wav';
    assert.throws(() => migrateArchive(archive(missing)), /missing asset/);
});

test('CLI defaults to a dry run, skips unverified archives even with a known name, and reports failures per file', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'entry-scenes-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const source = archive(project());
    const ordinary = project();
    ordinary.objects[0].scene = ordinary.scenes[0].id = 'x';
    const unmarked = archive(ordinary);
    const bad = Buffer.from('incomplete');
    for (const [file, bytes] of [['old.ent', source], ['move.ent', unmarked], ['bad.ent', bad]]) {
        fs.writeFileSync(path.join(dir, file), bytes);
    }
    const cli = (...args) => spawnSync(process.execPath, [
        path.resolve(__dirname, '../tools/migrate-scenes.mjs'), '--json', ...args,
    ], { cwd: dir, encoding: 'utf8' });
    const preview = cli('old.ent', 'move.ent');
    assert.equal(preview.status, 0);
    assert.deepEqual(JSON.parse(preview.stdout).map(r => r.status), ['planned', 'skipped']);
    assert.deepEqual(fs.readFileSync(path.join(dir, 'old.ent')), source);
    const result = cli('--write', 'bad.ent', 'old.ent', 'move.ent');
    assert.equal(result.status, 1);
    const data = JSON.parse(result.stdout);
    assert.ok(data[0].reason);
    assert.deepEqual(data.map(r => r.status), ['failed', 'written', 'skipped']);
    assert.deepEqual(fs.readFileSync(path.join(dir, 'bad.ent')), bad);
    assert.deepEqual(fs.readFileSync(path.join(dir, 'move.ent')), unmarked);
    const saved = fs.readFileSync(path.join(dir, 'old.ent'));
    assert.deepEqual(decode(saved)._entryVibeCoding, BUILD_METADATA);
    const repeated = cli('--write', 'old.ent');
    assert.equal(JSON.parse(repeated.stdout)[0].status, 'unchanged');
    assert.deepEqual(fs.readFileSync(path.join(dir, 'old.ent')), saved);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['bad.ent', 'move.ent', 'old.ent']);
});

test('the official export and the arbitrary-ID regression fixture stay unmarked', async () => {
    const { migrateArchive } = await import('../tools/migrate-scenes.mjs');
    for (const file of ['known-good.ent', 'scene-custom-id.ent']) {
        const bytes = fs.readFileSync(path.join(__dirname, 'fixtures', file));
        assert.equal(migrateArchive(bytes, 'tests/fixtures/' + file).status, 'preserved');
        assert.equal(decode(bytes)._entryVibeCoding, undefined);
        if (file === 'scene-custom-id.ent') assert.equal(decode(bytes).scenes[0].id, 'zzzz');
    }
});

test('retain audio comparison originals and verify the new copy against the historical file', async () => {
    const { migrateArchive } = await import('../tools/migrate-scenes.mjs');
    const { unmarked } = require('../tools/lib/legacy-archives.json');
    const name = n => 'games/audio-check/audio-check_00' + n + '.ent';
    const read = n => fs.readFileSync(path.resolve(__dirname, '..', name(n)));
    for (const n of [1, 3]) {
        const result = migrateArchive(read(n), name(n));
        assert.equal(result.status, 'preserved');
        assert.equal(result.source, unmarked[name(n)]);
    }
    const { updated } = migrateArchive(read(3), name(4));
    assert.deepEqual(gunzipSync(read(4)), gunzipSync(updated));
});
