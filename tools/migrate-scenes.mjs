#!/usr/bin/env node
// Dry-run by default. Only marked archives and byte-verified historical
// harness outputs qualify. No assets are extracted, re-rendered or fetched.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { isDeepStrictEqual } from 'node:util';
import { forEachTarEntry, replaceTarFile } from '../lib/tar-portable.js';
import {
    applySceneIds, BUILD_METADATA, isGeneratedProject, planSceneIds,
} from '../lib/project-data.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const legacy = JSON.parse(fs.readFileSync(new URL('./lib/legacy-archives.json', import.meta.url), 'utf8'));
const known = new Map(Object.entries(legacy.unmarked).map(([name, hash]) => [hash, name]));
const preserved = new Map([
    ['games/audio-check/audio-check_001.ent', '소리 라이브러리 수정 전후를 비교한 원본'],
    ['games/audio-check/audio-check_003.ent', '공식 앱과 웹의 소리 형식 비교 원본. 변환본은 004'],
    ['tests/fixtures/known-good.ent', '공식 사이트에서 가져온 원본'],
    ['tests/fixtures/scene-custom-id.ent', '임의 ID로 불러오는 회귀 자료'],
]);
const member = 'temp/project.json';
const sha = data => createHash('sha256').update(data).digest('hex');

function readArchive(bytes) {
    const tar = gunzipSync(bytes, { maxOutputLength: 256 * 1024 * 1024 });
    const assets = new Map();
    let project;
    forEachTarEntry(tar, entry => {
        const name = entry.name.replace(/^\.\//, '');
        if (entry.type === '5') return;
        if (name === member) {
            if (project) throw new Error('duplicate ' + member);
            project = JSON.parse(entry.data.toString('utf8'));
        } else {
            if (assets.has(name)) throw new Error('duplicate asset: ' + name);
            assets.set(name, sha(entry.data));
        }
    });
    if (!Array.isArray(project?.scenes) || !Array.isArray(project.objects)) throw new Error('invalid ' + member);
    return { project, tar, assets };
}

// Compare the whole project, including the destination of every reference.
// Scene number in display order is stable across a bijective ID change.
export function sceneContentHash(project) {
    const copy = structuredClone(project);
    delete copy._entryVibeCoding;
    const ids = new Map(copy.scenes.map((s, i) => [s.id, i]));
    if (!ids.size || ids.size !== copy.scenes.length) throw new Error('Missing or duplicate scene IDs');
    applySceneIds(copy, ids);
    return sha(JSON.stringify(copy));
}

function checkMedia(project, assets) {
    for (const { sprite } of project.objects) {
        for (const item of [...(sprite?.pictures || []), ...(sprite?.sounds || [])]) {
            for (const url of [item.fileurl, item.thumbUrl]) {
                const name = url?.replace(/^\.\//, '');
                if (name?.startsWith('temp/') && !assets.has(name)) throw new Error('missing asset: ' + url);
            }
        }
    }
}

export function migrateArchive(bytes, name) {
    const { project, tar, assets } = readArchive(bytes);
    const source = sha(bytes);
    const report = { name, source, scenes: project.scenes.length, assets: assets.size };
    if (preserved.has(name)) return { ...report, status: 'preserved', reason: preserved.get(name) };
    const origin = isGeneratedProject(project) ? 'marker' : known.get(source);
    if (!origin) return { ...report, status: 'skipped', reason: '하네스 제작 근거 없음' };

    const plan = planSceneIds(project.scenes);
    const mapping = [...plan];
    const content = sceneContentHash(project);
    checkMedia(project, assets);
    const record = { ...report, origin, mapping, content, media: sha(JSON.stringify([...assets])) };
    if (mapping.every(([a, b]) => a === b) && isDeepStrictEqual(project._entryVibeCoding, BUILD_METADATA)) {
        return { ...record, status: 'unchanged' };
    }

    applySceneIds(project, plan);
    project._entryVibeCoding = { ...BUILD_METADATA };
    const updated = gzipSync(replaceTarFile(tar, member, Buffer.from(JSON.stringify(project))), { memLevel: 6 });
    const after = readArchive(updated);
    checkMedia(after.project, after.assets);
    if (!isDeepStrictEqual(after.assets, assets)) throw new Error('asset hashes changed');
    if (!isDeepStrictEqual(after.project.scenes.map(s => s.id), [...plan.values()]) ||
        !isDeepStrictEqual(after.project._entryVibeCoding, BUILD_METADATA) ||
        sceneContentHash(after.project) !== content) throw new Error('project or reference mismatch');
    return { ...record, status: 'planned', target: sha(updated), updated };
}

export function migrateFile(filename, write = false) {
    const name = path.relative(root, filename).split(path.sep).join('/');
    const info = fs.lstatSync(filename);
    if (!name.toLowerCase().endsWith('.ent') || !info.isFile()) throw new Error('regular .ent file required');
    const original = fs.readFileSync(filename);
    const { updated, ...result } = migrateArchive(original, name);
    if (!updated || !write) return result;

    const temp = filename + '.' + randomUUID() + '.tmp';
    fs.writeFileSync(temp, updated, { flag: 'wx', mode: info.mode });
    try {
        if (!fs.readFileSync(temp).equals(updated)) throw new Error('write verification failed');
        if (!fs.readFileSync(filename).equals(original)) throw new Error('source changed during migration');
        fs.renameSync(temp, filename);
    } finally {
        fs.rmSync(temp, { force: true });
    }
    return { ...result, status: 'written' };
}

function main(args) {
    const write = args.includes('--write');
    const invalid = args.some(arg => arg.startsWith('-') && !['--dry-run', '--write', '--json'].includes(arg));
    if (args.includes('--help') || invalid || (write && args.includes('--dry-run'))) {
        console.log('node tools/migrate-scenes.mjs [--dry-run | --write] [--json] [file.ent ...]');
        process.exitCode = args.includes('--help') ? 0 : 2;
        return;
    }
    let files = args.filter(arg => !arg.startsWith('-'));
    if (!files.length) {
        const list = execFileSync('git', ['ls-files', '-z', '--', '*.ent'], { cwd: root, encoding: 'utf8' });
        files = list.split('\0').filter(Boolean).map(name => path.join(root, name));
    }
    const reports = files.map(filename => {
        try { return migrateFile(filename, write); }
        catch (error) {
            process.exitCode = 1;
            return { name: path.relative(root, filename), status: 'failed', reason: error.message };
        }
    });
    if (args.includes('--json')) return console.log(JSON.stringify(reports, null, 2));
    const counts = {};
    for (const { status, name, reason, mapping } of reports) {
        counts[status] = (counts[status] || 0) + 1;
        console.log(`[${status}] ${name}${reason ? ' · ' + reason : ''}`);
        for (const [a, b] of mapping || []) if (a !== b) console.log(`  ${a} → ${b}`);
    }
    console.log(`${write ? 'write' : 'dry-run'} · ${reports.length} files`, counts);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
