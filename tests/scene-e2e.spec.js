const { test, expect } = require('./editor-test');
const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync, gzipSync } = require('node:zlib');
const { extractTarFile, replaceTarFile } = require('../lib/tar-portable.js');
const { BUILD_METADATA, LEGACY_SCENE_PREFIX, SCENE_PREFIX } = require('../lib/project-data.js');

const member = 'temp/project.json';
const unpack = bytes => JSON.parse(extractTarFile(gunzipSync(bytes), member));
async function download(page, status = '저장 완료') {
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: '내 컴퓨터에 저장', exact: true }).click();
    const bytes = fs.readFileSync(await (await pending).path());
    await expect(page.locator('#status')).toHaveText(status);
    const project = unpack(bytes);
    expect(project).not.toHaveProperty('__sid');
    return { project, bytes };
}

async function open(page, name, bytes) {
    await page.locator('#open-ent').setInputFiles({ name, mimeType: 'application/gzip', buffer: bytes });
    await expect(page.locator('#status')).toHaveText('불러오기 완료 · ' + name);
}

async function stripped(prefix) {
    const { buildProject } = await import('../tools/make-ent.mjs');
    const { buffer } = await buildProject({
        scenes: [{ id: 'intro', name: '처음' }],
        objects: [{ id: 'original', name: '첫 오브젝트', scene: 'intro' }],
    });
    const model = unpack(buffer);
    delete model._entryVibeCoding;
    model.scenes[0].id = model.objects[0].scene = prefix + 'intro';
    return gzipSync(replaceTarFile(gunzipSync(buffer), member, Buffer.from(JSON.stringify(model))));
}

test('editor restores stripped provenance across rename, add, clone, delete and reload, then clears it for another file', async ({ page }) => {
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('/editor.html');
    await expect(page.locator('#status')).toHaveText('준비됨');
    await open(page, 'stripped.ent', await stripped(SCENE_PREFIX));
    const original = SCENE_PREFIX + 'intro';
    const first = await download(page);
    expect(first.project._entryVibeCoding).toEqual(BUILD_METADATA);
    expect(first.project.scenes).toEqual([{ id: original, name: '처음' }]);

    const [added, copied] = await page.evaluate(() => {
        const scene = Entry.scene;
        const initial = scene.selectedScene;
        Entry.do('sceneRename', initial.id, '제목 변경');
        scene.addScene();
        const extra = scene.selectedScene;
        Entry.do('sceneRename', extra.id, '새 장면');
        scene.cloneScene(initial);
        const clone = scene.selectedScene;
        Entry.do('sceneRename', clone.id, '복사본');
        return [extra.id, clone.id];
    });
    const extras = [{ id: SCENE_PREFIX + added, name: '새 장면' }, { id: SCENE_PREFIX + copied, name: '복사본' }];
    const edited = (await download(page)).project;
    expect(edited.scenes).toEqual([{ id: original, name: '제목 변경' }, ...extras]);
    expect(edited.objects.map(o => o.scene).sort()).toEqual([original, SCENE_PREFIX + copied].sort());
    expect(edited._entryVibeCoding).toEqual(BUILD_METADATA);

    // Saving does not replace the running editor's IDs. Delete the last
    // identifiable scene before reopening anything, leaving only new IDs.
    await page.evaluate(id => Entry.scene.removeScene(id), original);
    expect(await page.evaluate(() => Entry.scene.getScenes().map(s => s.id))).toEqual([added, copied]);
    const remaining = await download(page);
    expect(remaining.project.scenes).toEqual(extras);
    expect(remaining.project.objects.map(o => o.scene)).toEqual([SCENE_PREFIX + copied]);
    expect(remaining.project._entryVibeCoding).toEqual(BUILD_METADATA);
    await open(page, 'again.ent', remaining.bytes);
    const repeated = (await download(page)).project;
    expect(repeated.scenes).toEqual(extras);
    expect(repeated.objects.map(o => o.scene)).toEqual([SCENE_PREFIX + copied]);
    expect(repeated._entryVibeCoding).toEqual(BUILD_METADATA);

    const externalFile = gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures', 'scene-custom-id.ent')));
    const attribution = {
        name: '원래 작품', author: '원작자', creatorId: 'intro', owner: { id: 'play' },
        user: { id: 'original' }, copyright: '그대로 유지', parent: 'parent',
    };
    const ordinary = gzipSync(replaceTarFile(externalFile, member,
        Buffer.from(JSON.stringify({ ...JSON.parse(extractTarFile(externalFile, member)), ...attribution }))));
    await open(page, 'external.ent', ordinary);
    const external = (await download(page)).project;
    expect(external.scenes).toEqual(unpack(ordinary).scenes);
    expect(external.objects.map(o => o.scene)).toEqual(['zzzz']);
    expect(external).not.toHaveProperty('_entryVibeCoding');
    expect(external).toMatchObject(attribution);
    // A different tool can use the same key. Do not overwrite its data.
    const foreign = { generator: 'other', schemaVersion: 9 };
    const custom = { ...unpack(ordinary), _entryVibeCoding: foreign };
    await open(page, 'foreign.ent', gzipSync(replaceTarFile(externalFile, member,
        Buffer.from(JSON.stringify(custom)))));
    expect((await download(page)).project._entryVibeCoding).toEqual(foreign);
    await open(page, 'other.ent', first.bytes);
    const other = (await download(page)).project;
    for (const key of Object.keys(attribution)) expect(other[key]).not.toEqual(attribution[key]);
    expect(errors).toEqual([]);
});

test('a metadata-free legacy archive is still identified without an implicit ID migration', async ({ page }) => {
    await page.goto('/editor.html');
    await expect(page.locator('#status')).toHaveText('준비됨');
    const legacy = await stripped(LEGACY_SCENE_PREFIX);
    await open(page, 'legacy.ent', legacy);
    const { project } = await download(page);
    expect(project._entryVibeCoding).toEqual(BUILD_METADATA);
    expect(project.scenes).toEqual(unpack(legacy).scenes);
    expect(project.objects[0].scene).toBe(LEGACY_SCENE_PREFIX + 'intro');
});

test('saving after deleting a transition destination warns without inventing a replacement', async ({ page }) => {
    const { buildProject } = await import('../tools/make-ent.mjs');
    const { when, startScene, fn } = await import('../tools/lib/spec-dsl.mjs');
    const { buffer, project } = await buildProject({
        scenes: [{ id: 'intro', name: '처음' }, { id: 'play', name: '놀이' }],
        objects: [{ id: 'a', name: '입장', scene: 'intro',
            script: [[when.keyPressed(65), startScene('play')]] }],
        functions: [fn.normal('enter', [], () => [startScene('play')])],
    });
    await page.goto('/editor.html');
    await expect(page.locator('#status')).toHaveText('준비됨');
    await open(page, 'two.ent', buffer);
    const deleted = project.scenes[1].id;
    const added = await page.evaluate(id => {
        Entry.scene.addScene();
        const newId = Entry.scene.selectedScene.id;
        Entry.scene.removeScene(id);
        return newId;
    }, deleted);
    const warning = '저장 완료 · 이동 블록 2개의 대상 장면을 다시 선택해 주세요.';
    for (const name of ['draft1.ent', 'draft2.ent']) {
        const saved = await download(page, warning);
        expect(saved.project._entryVibeCoding).toEqual(BUILD_METADATA);
        expect(saved.project.scenes.map(s => s.id)).toEqual([project.scenes[0].id, SCENE_PREFIX + added]);
        expect(JSON.parse(saved.project.objects[0].script)[0][1].params[0]).toBe(deleted);
        const data = saved.project.functions[0].content;
        const code = typeof data === 'string' ? JSON.parse(data) : data;
        expect(code[0][0].statements[0][0].params[0]).toBe(deleted);
        await open(page, name, saved.bytes);
    }
});
