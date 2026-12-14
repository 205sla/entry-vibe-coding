'use strict';

// This is tool provenance. Neither IDs nor metadata identify an author or a device.
const LEGACY_SCENE_PREFIX = 'entry_vibe_coding_v1_';
const BUILD_METADATA = Object.freeze({
    generator: 'entry-vibe-coding',
    method: 'vibe-coding',
    developer: '205',
    repository: 'https://github.com/205sla/entry-vibe-coding',
    schemaVersion: 1,
});
const SCENE_PREFIX = LEGACY_SCENE_PREFIX + BUILD_METADATA.developer + '_';

function scenePrefix(id) {
    if (typeof id !== 'string') return '';
    if (id.startsWith(SCENE_PREFIX) && id.length > SCENE_PREFIX.length) return SCENE_PREFIX;
    if (id.startsWith(LEGACY_SCENE_PREFIX) && id.length > LEGACY_SCENE_PREFIX.length) return LEGACY_SCENE_PREFIX;
    return '';
}

function isGeneratedScene(id) {
    return !!scenePrefix(id);
}

function isGeneratedProject(project) {
    const meta = project?._entryVibeCoding;
    return (Array.isArray(project?.scenes) && project.scenes.some(s => isGeneratedScene(s?.id))) ||
        (meta?.generator === BUILD_METADATA.generator && meta.method === BUILD_METADATA.method &&
            meta.schemaVersion === BUILD_METADATA.schemaVersion &&
            (meta.developer == null || meta.developer === BUILD_METADATA.developer) &&
            (meta.repository == null || meta.repository === BUILD_METADATA.repository));
}

function logicalSceneId(id) {
    // A bare "205_..." is a logical ID in its own right.
    return id.slice(scenePrefix(id).length);
}

// DropdownDynamic reads a field, not the evaluated value of a block. Accept
// literal wrappers in specs, and preserve their shape in existing archives.
function sceneField(holder, key) {
    const value = holder[key];
    if (value && typeof value === 'object') {
        if (Object.hasOwn(value, '__field')) return sceneField(value, '__field');
        if (['text', 'number'].includes(value.type) && Array.isArray(value.params)) {
            return sceneField(value.params, 0);
        }
        return;
    }
    return { holder, key, value };
}

function sceneLiteral(input) {
    const value = sceneField({ input }, 'input')?.value;
    if (typeof value === 'string' || typeof value === 'number') return String(value);
}

// Resolve against the actual scene list. Exact IDs win even in a mixed project.
// Never guess between two equivalent IDs or match an arbitrary suffix.
function findScene(scenes, reference, allowName = false) {
    const ref = sceneLiteral(reference);
    if (!ref) return;
    const exact = scenes.find(scene => scene.id === ref);
    if (exact) return exact;
    const logical = logicalSceneId(ref);
    const matches = scenes.filter(scene => typeof scene.id === 'string' && logicalSceneId(scene.id) === logical);
    if (matches.length) return matches.length === 1 ? matches[0] : undefined;
    if (allowName) {
        const named = scenes.filter(scene => scene.name === ref);
        if (named.length === 1) return named[0];
    }
}

function planSceneIds(scenes, { keepLegacy = false, reservedTargets = [] } = {}) {
    const ids = scenes.map(s => s.id);
    if (!ids.length || ids.some(id => typeof id !== 'string' || !id)) throw new Error('Missing scene ID');
    if (new Set(ids).size !== ids.length) throw new Error('Duplicate scene ID in source project');

    // Claim all natural destinations before allocating suffixes. An existing
    // 205 ID wins, then an older generated ID, then an unmarked scene.
    const plan = new Map();
    const base = id => keepLegacy && isGeneratedScene(id) ? id : SCENE_PREFIX + logicalSceneId(id);
    const reserved = new Set(ids.map(base));
    const used = new Set(reservedTargets);
    for (const prefix of [SCENE_PREFIX, LEGACY_SCENE_PREFIX, '']) {
        for (const id of ids) {
            if (scenePrefix(id) !== prefix) continue;
            const target = base(id);
            let next = target;
            for (let n = 2; used.has(next) || (next !== target && reserved.has(next)); n++) {
                next = target + '_' + n;
            }
            plan.set(id, next);
            used.add(next);
        }
    }
    return new Map(ids.map(id => [id, plan.get(id)]));
}

// Walk only Entry's persisted scene slots. An ID may also be a message,
// costume, function, variable value, or dialogue in the very same block.
function mapSceneReferences(project, resolve, registry = require('../tools/block-registry.json').blocks) {
    let changes = 0;
    function field(holder, key, where, kind = 'block') {
        const target = sceneField(holder, key);
        if (!target) return; // A computed value has no literal ID. Walk its own slots below.
        const next = resolve(target.value, where, kind);
        if (next !== target.value) {
            target.holder[target.key] = next;
            changes++;
        }
    }
    function walk(block, where) {
        if (Array.isArray(block)) {
            block.forEach((item, i) => walk(item, `${where}[${i}]`));
        } else if (block && typeof block === 'object') {
            const slots = registry[block.type]?.params;
            (block.params || []).forEach((value, i) => {
                const path = `${where}.params[${i}]`;
                if (slots?.[i]?.menu === 'scenes') field(block.params, i, path);
                walk(value, path);
            });
            if (block.statements) walk(block.statements, where + '.statements');
        }
    }
    function script(owner, key, where) {
        const value = owner[key];
        if (value == null || value === '') return;
        const serialized = typeof value === 'string';
        const before = changes;
        const threads = serialized ? JSON.parse(value) : value;
        walk(threads, where);
        if (serialized && changes !== before) owner[key] = JSON.stringify(threads);
    }
    for (const [i, obj] of (project.objects || []).entries()) {
        field(obj, 'scene', `objects[${i}].scene`, 'object');
        script(obj, 'script', `objects[${i}].script`);
    }
    for (const [i, fn] of (project.functions || []).entries()) {
        script(fn, 'content', `functions[${i}].content`);
    }
    return changes;
}

function applySceneIds(project, plan, registry, { allowLogical = false } = {}) {
    mapSceneReferences(project, (value, where) => {
        if (plan.has(value)) return plan.get(value);
        if (allowLogical) {
            const scene = findScene(project.scenes, value);
            if (scene) return plan.get(scene.id);
        }
        throw new Error(`${where}: unknown scene reference: ${value}`);
    }, registry);
    for (const scene of project.scenes) scene.id = plan.get(scene.id);
}

// Generation and explicit migration upgrade all scenes. A normal editor save
// keeps legacy IDs in place, including references to them.
function finalizeGeneratedProject(project, registry) {
    applySceneIds(project, planSceneIds(project.scenes), registry, { allowLogical: true });
    project._entryVibeCoding = { ...BUILD_METADATA };
    return project;
}

function restoreBuildMetadata(project, generatedOnLoad = false, diagnostics = {}) {
    if (!generatedOnLoad && !isGeneratedProject(project)) return project;

    // Entry keeps start_scene blocks when their destination is deleted.
    // Allow saving the unfinished edit, never rewire it to a new scene
    // that happens to get the same ID. Generation and migration stay strict.
    const ids = new Set(project.scenes?.map(scene => scene.id));
    const missing = new Set();
    diagnostics.missingTargets = 0;
    mapSceneReferences(project, (value, where, kind) => {
        if (!ids.has(value)) {
            if (kind === 'object') throw new Error(`${where}: unknown scene reference: ${value}`);
            missing.add(value);
            diagnostics.missingTargets++;
        }
        return value;
    });
    if (project.scenes?.some(scene => !isGeneratedScene(scene.id))) {
        const plan = planSceneIds(project.scenes, { keepLegacy: true, reservedTargets: missing });
        for (const value of missing) plan.set(value, value);
        applySceneIds(project, plan);
    }
    project._entryVibeCoding = { ...BUILD_METADATA };
    return project;
}

module.exports = {
    SCENE_PREFIX, LEGACY_SCENE_PREFIX, BUILD_METADATA,
    isGeneratedScene, isGeneratedProject, logicalSceneId, sceneLiteral, findScene, planSceneIds,
    mapSceneReferences, applySceneIds, finalizeGeneratedProject, restoreBuildMetadata,
};
