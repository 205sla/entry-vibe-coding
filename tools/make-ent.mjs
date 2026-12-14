#!/usr/bin/env node
// Generic .ent (tar.gz) generator. Input: a plain JS spec. Output: Buffer
// for the local editor. Check the target editor before claiming compatibility.
//
// Spec shape:
//   {
//     name: "작은 정원",
//     scenes?: [{ name, id? }],                 // default: one "장면 1"
//     variables?: [{ name, value?, variableType? /*=variable|list|timer|answer*/, visible?, array? }],
//     lists?: [{ name, array?, visible? }],
//     objects: [
//       {
//         name,
//         objectType?: 'sprite' | 'textBox',     // default: sprite
//         pictures?: [{ path: <abs fs path>, name?, dimension? }],
//         sounds?:   [{ path: <abs fs path>, name?, duration? }],
//         script?: [[ { type, params?, statements? }, ... ], ...],
//         entity?: { x, y, regX, regY, scaleX, scaleY, direction, rotation, width, height },
//         scene?:  <scene name or id>            // default: first scene
//       }
//     ],
//     speed?: 60
//   }
//
// All picture paths are hashed (32-char lowercase alnum) and bundled as
// temp/aa/bb/image/<hash>.<ext>. SVG sources get a PNG sibling + 96px thumb.
// Block `params` may be primitive literals (number/string) or nested block objects.

import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { uid } from 'uid';
import { checkExpression, checkObject } from './lib/author-checks.mjs';
import { checkSpecReferences } from './lib/spec-references.mjs';

// tar/hash/bundler helpers shared with server.js — single source in lib/.
const require = createRequire(import.meta.url);
const { makeTar } = require('../lib/tar-portable.js');
const { createAssetBundler } = require('../lib/asset-bundler.js');
const { finalizeGeneratedProject } = require('../lib/project-data.js');

const __dirname = path.dirname(url.fileURLToPath(import.meta.url));
const REGISTRY_PATH = path.resolve(__dirname, 'block-registry.json');
const PUBLIC_DIR    = path.resolve(__dirname, '..', 'public');

// Resolve a spec picture/sound reference to a bundlable absolute path.
//   { path: "C:/…" }                  → absolute path (explicit)
//   { fileurl: "/images/foo.svg" }    → <PUBLIC_DIR>/images/foo.svg (auto-bundle)
//   { fileurl: "http[s]:..." | "data:..." } → null (leave as-is)
// Validation checks existence; reads still throw if a local file disappears.
function resolveLocalPath(ref) {
    if (!ref) return null;
    if (typeof ref.path === 'string' && ref.path) {
        return ref.path;
    }
    const url = typeof ref.fileurl === 'string' ? ref.fileurl : null;
    if (!url) return null;
    if (/^(https?:|data:|temp\/)/.test(url)) return null;
    if (!url.startsWith('/')) return null;
    const abs = path.resolve(PUBLIC_DIR, url.slice(1));
    if (!abs.startsWith(PUBLIC_DIR + path.sep) && abs !== PUBLIC_DIR) return null;
    return abs;
}

let __registry = null;
function loadRegistry() {
    if (__registry) return __registry;
    if (!fs.existsSync(REGISTRY_PATH)) {
        throw new Error('block-registry.json missing; run build-block-registry before validation/build');
    }
    __registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
    return __registry;
}

// -------- ID helpers ----------

// Short 8-char id for scenes / objects / pictures (not file hashes).
// Reserve explicit IDs in advance (including ones appearing later). Media
// bytes may be shared by many costumes, but their generated IDs must not be.
function idGenerator(spec) {
    const reserved = new Set();
    for (const group of ['scenes', 'objects', 'variables', 'lists', 'messages', 'functions']) {
        for (const item of spec[group] || []) {
            if (item.id) reserved.add(item.id);
            for (const media of [...(item.pictures || []), ...(item.sounds || [])]) {
                if (media.id) reserved.add(media.id);
            }
        }
    }
    return () => {
        let id;
        do { id = uid(8); } while (reserved.has(id));
        reserved.add(id);
        return id;
    };
}

// -------- Block script normalization ----------

// Primitive / literal value-wrapper block types whose params are ALREADY the
// raw stringified value (not sub-blocks). Treat them as leaves — don't recurse
// into params, don't consult the block registry for paramCount. If we naively
// normalized `{type:'text', params:['hello']}`, wrapParam would re-wrap the
// inner "hello" as another text block, yielding `[object Object]` at runtime
// when Entry renders the literal.
const PRIMITIVE_BLOCK_TYPES = new Set([
    'number', 'text', 'angle', 'color', 'color_hex',
    'True', 'False',
    'get_variable', 'get_list', 'get_canvas_input_value',
    'get_boolean_value'
]);

// Convert a spec block (possibly with `params: ['hello', 3]` primitives) into
// the nested Entry JSON shape (params become [{type:'number', params:['3']}, null]).
// If `statements` is present, recurse.
function normalizeBlock(spec) {
    if (!spec || typeof spec !== 'object') return spec;

    // Leaf: value-wrapper blocks carry literal params as-is.
    // `get_variable` is special — its param is a variable id (bare string),
    // which is fine to pass through verbatim.
    if (PRIMITIVE_BLOCK_TYPES.has(spec.type)) {
        return {
            type: spec.type,
            params: Array.isArray(spec.params)
                ? spec.params.map(p => (p && typeof p === 'object' && '__field' in p) ? p.__field : p)
                : []
        };
    }

    const reg = loadRegistry().blocks[spec.type];
    const out = { type: spec.type };

    const paramCount = reg ? reg.paramCount : (Array.isArray(spec.params) ? spec.params.length : 0);
    const params = new Array(paramCount).fill(null);
    if (Array.isArray(spec.params)) {
        for (let i = 0; i < Math.min(paramCount || spec.params.length, spec.params.length); i++) {
            // Pass slot shape to wrapParam so field slots (Dropdown / DropdownDynamic /
            // Keyboard / TextInput) can pass bare strings through verbatim, while
            // block slots (Block / Output) wrap bare strings as text blocks.
            const slotShape = reg && reg.params ? reg.params[i] : null;
            params[i] = wrapParam(spec.params[i], slotShape);
        }
    }
    out.params = params;

    const stCount = reg ? reg.statementCount : (Array.isArray(spec.statements) ? spec.statements.length : 0);
    if (stCount > 0 || Array.isArray(spec.statements)) {
        out.statements = [];
        for (let i = 0; i < Math.max(stCount, (spec.statements || []).length); i++) {
            const thread = (spec.statements && spec.statements[i]) || [];
            out.statements.push(thread.map(normalizeBlock));
        }
    }
    if (spec.x !== undefined) out.x = spec.x;
    if (spec.y !== undefined) out.y = spec.y;
    return out;
}

// Field-like slot types — these accept a bare string (the dropdown value /
// keyboard code / literal label) and DO NOT wrap it as a text block.
// Source: extracted from entryjs param descriptors in block-registry.json.
const FIELD_SLOT_TYPES = new Set([
    'Dropdown',         // static options, e.g. choose_project_timer_action[1]
    'DropdownDynamic',  // dynamic menu (variables/lists/messages/scenes/...)
    'Keyboard',         // keycode, e.g. is_press_some_key[0]
    'TextInput',        // free-form literal label, e.g. function_field_label[0]
]);

// Wrap a param value into Entry's nested block-or-literal shape.
//
// `slotShape` is the registry-extracted slot descriptor (null if unknown),
// shape `{ type: 'Block'|'Dropdown'|... , accept?, menu?, defaultType? }`.
// When the slot is field-like, bare strings pass through verbatim.
// When the slot is block-like (or unknown), bare strings wrap as text blocks
// (so callers can write `params: [10]` to mean a literal-10 number block).
//
// The `{ "__field": "..." }` sentinel still works in any slot — explicit
// unwrap, useful when registry info is missing or for synthesized types
// like `stringParam_<id>` that aren't in the registry.
//
//   null                     → null (empty slot)
//   number                   → { type: 'number', params: [String(n)] }
//   string + Block slot      → { type: 'text',   params: [s] }
//   string + field slot      → bare string "s" (Dropdown value / key code / label)
//   boolean-ish              → { type: 'True'|'False', params: [] }
//   { __field: "mouse" }     → bare string "mouse" (always unwraps)
//   { type: ... }            → pass through (Entry block, recursed via normalizeBlock)
function wrapParam(v, slotShape = null) {
    if (v == null) return null;
    if (typeof v === 'object' && '__field' in v) return v.__field;
    const isFieldSlot = slotShape && FIELD_SLOT_TYPES.has(slotShape.type);
    if (typeof v === 'string') {
        return isFieldSlot ? v : { type: 'text', params: [v] };
    }
    if (typeof v === 'number' && isFieldSlot) return String(v);
    if (typeof v === 'number') return { type: 'number', params: [String(v)] };
    if (typeof v === 'boolean') return { type: v ? 'True' : 'False', params: [] };
    if (typeof v === 'object' && v.type) return normalizeBlock(v);
    return v;
}

// -------- Spec validation (--check) ----------

// Walk the spec's blocks (objects[*].script + functions[*].content) and report
// issues without building. Faster feedback loop than smoke (which requires a
// built .ent), and surfaces problems closer to where they're written.
//
// Returns an array of { severity: 'error' | 'warning', path, msg }.
export function validateSpec(spec) {
    const blocks = loadRegistry().blocks;
    const checked = checkSpecReferences(spec, blocks, PUBLIC_DIR);
    const issues = checked.issues;
    if (checked.malformed) return issues;
    spec = checked.spec;

    // Value functions used as a statement break Entry.loadProject outright
    // (appendChild TypeError inside the block-rendering pass) — the project
    // becomes unloadable with no console clue. A value call must sit in a value
    // slot; if the return value is unwanted, sink it into a scratch variable.
    const valueFuncTypes = new Set(
        (spec.functions || [])
            .filter(f => f && f.id && f.type === 'value')
            .map(f => `func_${f.id}`));

    // Synthesized at runtime by Entry.Func — not in our registry, but valid.
    const isUserFuncType = (t) =>
        /^func_.+$/.test(t) ||
        /^stringParam_.+$/.test(t) ||
        /^booleanParam_.+$/.test(t);



    // A block sitting directly in a thread (statement position).
    function walkStatement(block, p) {
        if (block && typeof block === 'object' && valueFuncTypes.has(block.type)) {
            issues.push({ severity: 'error', path: p,
                msg: `${block.type}: value function used as a statement — the .ent will fail to load `
                   + `(appendChild TypeError in Entry.loadProject). Put the call in a value slot, `
                   + `e.g. setVar('sink', call('...')).` });
        }
        walkBlock(block, p);
    }

    function walkBlock(block, p) {
        if (!block || typeof block !== 'object' || !block.type) return;

        checkExpression(block, p, issues);
        // Primitive value-wrappers: params are raw scalars, no recursion.
        if (PRIMITIVE_BLOCK_TYPES.has(block.type)) return;

        // User-defined function blocks (synthesized): just recurse into params/statements.
        if (isUserFuncType(block.type)) {
            (block.params || []).forEach((c, i) => {
                if (c && typeof c === 'object' && c.type) walkBlock(c, `${p}.params[${i}]`);
            });
            (block.statements || []).forEach((th, ti) =>
                (th || []).forEach((b, bi) => walkStatement(b, `${p}.statements[${ti}][${bi}]`)));
            return;
        }

        const r = blocks[block.type];
        if (!r) {
            issues.push({ severity: 'error', path: p, msg: `unknown block type: ${block.type}` });
            return;
        }

        // paramCount: spec authors often omit trailing nulls — we pad in normalizeBlock,
        // so under-count is just a warning. Over-count is a real error.
        const got = Array.isArray(block.params) ? block.params.length : 0;
        if (got > r.paramCount) {
            issues.push({ severity: 'error', path: p,
                msg: `${block.type}: too many params (got ${got}, expected ${r.paramCount})` });
        } else if (got < r.paramCount && got > 0 &&
            !r.params?.slice(got).every(slot => ['Text', 'LineBreak', 'Indicator'].includes(slot?.type))) {
            issues.push({ severity: 'warning', path: p,
                msg: `${block.type}: paramCount under expected (got ${got}, expected ${r.paramCount}; will be padded with null)` });
        }

        // Slot-type vs value-type cross-check (the bug class we keep hitting).
        if (r.params && Array.isArray(block.params)) {
            for (let i = 0; i < Math.min(block.params.length, r.params.length); i++) {
                const slot = r.params[i];
                const val = block.params[i];
                if (!slot || val == null) continue;
                if (slot.type === 'Indicator' || slot.type === 'Text') continue;
                // Keyboard fields must hold the numeric key code — a name like
                // 'left' loads fine but the key never fires (engine matches the code).
                const key = typeof val === 'object' && '__field' in val ? val.__field : val;
                if (slot.type === 'Keyboard' && typeof key !== 'object' && !/^\d+$/.test(String(key))) {
                    issues.push({ severity: 'error', path: `${p}.params[${i}]`,
                        msg: `${block.type}: key "${key}" is not a key code — this key would never fire. `
                           + `Use a code ('37' ←, '38' ↑, '39' →, '40' ↓, '32' space, '65' A) or the DSL `
                           + `helpers, which convert names: isPressed('ArrowLeft'), when.keyPressed('space').` });
                }
                if (slot.type === 'Keyboard' && typeof key === 'object') {
                    issues.push({ severity: 'error', path: `${p}.params[${i}]`,
                        msg: `${block.type}: 키 필드는 값 블록을 받지 않습니다. '37' 또는 isPressed('ArrowLeft')를 쓰세요.` });
                    continue;
                }
                if (typeof val === 'object' && '__field' in val) {
                    if (slot.type === 'Block') issues.push({ severity: 'warning', path: `${p}.params[${i}]`,
                        msg: `${block.type}: 값 자리입니다. field(...)를 빼고 숫자·글자·블록을 직접 넣어 보세요.` });
                    continue;
                }

                if (FIELD_SLOT_TYPES.has(slot.type)) {
                    if (typeof val === 'object' && val.type) {
                        issues.push({ severity: 'warning', path: `${p}.params[${i}]`,
                            msg: `${block.type}: field slot (${slot.type}${slot.menu ? ':' + slot.menu : ''}) got block ${val.type} — expected bare ${slot.menu ? slot.menu + ' id' : 'string'}` });
                    }
                }
                // Block slots: any value works (primitives wrap, blocks recurse).
            }
        }

        // statementCount: over is bad, under is OK (means empty branches).
        const sgot = Array.isArray(block.statements) ? block.statements.length : 0;
        if (sgot > r.statementCount) {
            issues.push({ severity: 'error', path: p,
                msg: `${block.type}: too many statements (got ${sgot}, expected ${r.statementCount})` });
        }

        // Recurse.
        (block.params || []).forEach((c, i) => {
            if (c && typeof c === 'object' && c.type) walkBlock(c, `${p}.params[${i}]`);
        });
        (block.statements || []).forEach((th, ti) =>
            (th || []).forEach((b, bi) => walkStatement(b, `${p}.statements[${ti}][${bi}]`)));
    }

    // Object scripts.
    (spec.objects || []).forEach((o, oi) => {
        const tag = o.id ? `${oi}=${o.id}` : `${oi}`;
        checkObject(o, `objects[${tag}]`, issues);
        const threads = Array.isArray(o.script) ? o.script : [];
        if (spec.scenes.length === 1 && !threads.some(th => th?.[0]?.type === 'when_run_button_click')) {
            const start = threads.findIndex(th => th?.[0]?.type === 'when_scene_start');
            if (start >= 0) issues.push({ severity: 'warning', path: `objects[${tag}].script[${start}][0]`,
                msg: '첫 실행에서는 when.sceneStart()가 실행되지 않습니다. 처음부터 움직이려면 when.run()을 쓰세요. 장면 전환 전용이면 그대로 둡니다.' });
        }
        threads.forEach((th, ti) =>
            (th || []).forEach((b, bi) =>
                walkStatement(b, `objects[${tag}].script[${ti}][${bi}]`)));
    });

    // The reference prepass also parses stringified function content.
    (spec.functions || []).forEach((f, fi) => {
        if (!Array.isArray(f.content)) return;
        const tag = f.id ? `${fi}=${f.id}` : `${fi}`;
        f.content.forEach((th, ti) =>
            (th || []).forEach((b, bi) =>
                walkStatement(b, `functions[${tag}].content[${ti}][${bi}]`)));
    });

    return issues;
}

// -------- Project assembly ----------

function makeDefaultEntity(firstPicture, { stageWidth, stageHeight }) {
    const pw = firstPicture?.dimension?.width  || 100;
    const ph = firstPicture?.dimension?.height || 100;
    // A single requested extent preserves the aspect ratio. Explicit raw
    // entity properties and the old 120-wide default remain available.
    const scale = stageHeight != null && stageWidth == null ? stageHeight / ph : (stageWidth ?? 120) / pw;
    return {
        x: 0, y: 0,
        // Center the registration point (Entry uses this as the sprite's anchor).
        regX: pw / 2, regY: ph / 2,
        scaleX: scale, scaleY: stageHeight != null ? stageHeight / ph : scale,
        rotation: 0, direction: 90,
        width: pw, height: ph,
        font: 'undefinedpx ',
        visible: true
    };
}

function buildAssets(_spec) {
    // Thin filesystem adapter over the shared bundler (lib/asset-bundler.js).
    // bundleOne(absPath, kind) reads the file off disk, passes bytes to the
    // bundler, and returns the same shape the legacy function returned so
    // buildProject() keeps working unchanged.
    const bundler = createAssetBundler();
    const bundleOne = async (absPath, kind) => {
        const buf = fs.readFileSync(absPath);
        const ext = (path.extname(absPath).slice(1) || 'bin').toLowerCase();
        // path itself is the cacheKey — same file referenced N times → 1 tar entry.
        const r = await bundler.bundle({ buf, ext, kind, cacheKey: 'path:' + absPath });
        return { hash: r.hash, fileurl: r.fileurl, ext: r.ext, dimension: r.dimension };
    };
    // Bundle a Buffer / string directly. Used for sprite-gen output (svgString).
    // cacheKey is content-addressed (sha1) so duplicate generated svgs dedup.
    const bundleBuf = async (buf, ext, kind) => {
        const cacheKey = ext + ':' + crypto.createHash('sha1').update(buf).digest('hex');
        const r = await bundler.bundle({ buf, ext, kind, cacheKey });
        return { hash: r.hash, fileurl: r.fileurl, ext: r.ext, dimension: r.dimension };
    };
    return { bundleOne, bundleBuf, getFiles: () => bundler.getFiles() };
}

export async function buildProject(spec) {
    const errors = validateSpec(spec).filter(issue => issue.severity === 'error');
    if (errors.length) throw new Error('Invalid spec:\n' + errors.map(issue => issue.path + ': ' + issue.msg).join('\n'));
    return assemble(spec);
}

async function assemble(spec) {
    const shortId = idGenerator(spec);
    const specScenes = spec.scenes || [{ name: '장면 1' }];
    const scenes = specScenes.map((s, i) => ({
        name: s.name || `장면 ${i + 1}`,
        id: s.id || shortId()
    }));

    // Variables — supports all variableTypes from entrylabs/docs:
    //   'variable' | 'list' | 'timer' | 'answer' | 'slide'
    // Slide variables require minValue/maxValue. List variables require array + width/height.
    // Optional fields (minValue, maxValue, width, height, isRealTime, cloudDate) pass through
    // when set on the spec.
    const variables = [];
    for (const v of (spec.variables || [])) {
        const vt = v.variableType || 'variable';
        // Let Entry measure and place unpositioned monitors instead of
        // stacking every score, counter, etc. on the same pixel.
        const auto = vt === 'variable' && v.visible !== false && v.x == null && v.y == null;
        const rec = {
            name: v.name,
            id: v.id || shortId(),
            visible: v.visible !== false,
            value: v.value == null ? '0' : String(v.value),
            variableType: vt,
            x: auto ? 0 : (v.x ?? 10),
            y: auto ? 0 : (v.y ?? 10),
            array: v.array || [],
            object: v.object ?? null,
            isCloud: !!v.isCloud
        };
        if (v.isRealTime !== undefined) rec.isRealTime = !!v.isRealTime;
        if (v.cloudDate !== undefined) rec.cloudDate = v.cloudDate;
        if (vt === 'slide') {
            rec.minValue = v.minValue ?? 0;
            rec.maxValue = v.maxValue ?? 100;
        } else if (v.minValue !== undefined) rec.minValue = v.minValue;
        else if (v.maxValue !== undefined) rec.maxValue = v.maxValue;
        if (vt === 'list' || v.width !== undefined) rec.width = v.width ?? 100;
        if (vt === 'list' || v.height !== undefined) rec.height = v.height ?? 120;
        variables.push(rec);
    }
    // Convenience: `spec.lists` is shorthand for `variables` with variableType='list'.
    // Supports `isCloud: true` for 공유 리스트 (cloud-persisted on playentry.org).
    for (const l of (spec.lists || [])) {
        variables.push({
            name: l.name,
            id: l.id || shortId(),
            visible: l.visible !== false,
            value: '0',
            variableType: 'list',
            x: l.x ?? 110,
            y: l.y ?? 10,
            width: l.width ?? 100,
            height: l.height ?? 120,
            array: (l.array || []).map(x => ({ data: String(x) })),
            object: null,
            isCloud: !!l.isCloud
        });
    }

    const assets = buildAssets(spec);
    const objects = [];
    for (const o of (spec.objects || [])) {
        const pictures = [];
        for (const p of (o.pictures || [])) {
            // Bundle into the tar whenever we can resolve the reference. Three
            // cases (in priority order):
            //   1. svgString — generated SVG (sprite-gen). Bundle bytes directly,
            //      content-hashed → duplicate generated SVGs dedup automatically.
            //   2. path / fileurl resolves under public/ → read file, bundle.
            //   3. external (http/data) → leave fileurl as-is.
            // Local assets are bundled; external references stay external.
            let bundled = null;
            if (typeof p.svgString === 'string' && p.svgString.length > 0) {
                bundled = await assets.bundleBuf(Buffer.from(p.svgString, 'utf8'), 'svg', 'image');
            } else {
                const localPath = resolveLocalPath(p);
                if (localPath) bundled = await assets.bundleOne(localPath, 'image');
            }
            const fileurl = bundled ? bundled.fileurl : (p.fileurl || null);
            // Picture object shape matches playentry.org's output
            // (a real playentry export): id, dimension, filename, name,
            // imageType, fileurl — no thumbUrl. Entry's updateThumbnailView
            // falls back to fileurl when thumbUrl is absent.
            pictures.push({
                id: p.id || shortId(),
                dimension: p.dimension || (bundled && bundled.dimension) || { width: 100, height: 100 },
                filename: bundled ? bundled.hash : (p.filename || null),
                name: p.name || path.basename(p.path || p.fileurl || 'picture'),
                imageType: bundled ? bundled.ext : (p.imageType || 'png'),
                fileurl
            });
        }
        const sounds = [];
        for (const s of (o.sounds || [])) {
            const localPath = resolveLocalPath(s);
            const bundled = localPath ? await assets.bundleOne(localPath, 'sound') : null;
            sounds.push({
                id: s.id || shortId(),
                name: s.name || path.basename(s.path || s.fileurl || 'sound'),
                fileurl: bundled ? bundled.fileurl : (s.fileurl || null),
                filename: bundled ? bundled.hash : null,
                ext: '.' + (bundled ? bundled.ext : 'mp3'),
                duration: s.duration ?? 1
            });
        }
        // If no pictures supplied, Entry requires at least one for sprite objects.
        // Bundle public/images/blank/placeholder.svg into the tar so the .ent
        // is self-contained — an SVG path works reliably through Entry's
        // PreloadJS → EaselJS pipeline (a 1x1 PNG or data URL slips past the
        // sprite-creation fast path and triggers addChildAt(undefined)).
        const objectType = o.objectType || 'sprite';
        // Sprite objects need at least one picture; Entry's PreloadJS → EaselJS
        // pipeline trips addChildAt(undefined) without one. textBox objects
        // use a text rendering path and do NOT need a picture.
        if (objectType === 'sprite' && pictures.length === 0) {
            const blankPath = path.join(PUBLIC_DIR, 'images', 'blank', 'placeholder.svg');
            const bundled = await assets.bundleOne(blankPath, 'image');
            pictures.push({
                id: shortId(),
                dimension: (bundled && bundled.dimension) || { width: 200, height: 240 },
                filename: bundled ? bundled.hash : null,
                name: 'blank',
                imageType: bundled ? bundled.ext : 'png',
                fileurl: bundled ? bundled.fileurl : '/images/blank/placeholder.svg'
            });
        }
        // Entry expects at least one thread array (even if empty). An empty
        // top-level "[]" triggers addChildAt(undefined) during sprite creation;
        // "[[]]" is the canonical empty-but-valid shape.
        const parsedThreads = typeof o.script === 'string' ? JSON.parse(o.script) : o.script;
        const rawThreads = parsedThreads?.length ? parsedThreads : [[]];
        const script = rawThreads.map(thread => (thread || []).map(normalizeBlock));
        const sceneId = resolveSceneId(o.scene, scenes);
        const obj = {
            id: o.id || shortId(),
            name: o.name || 'object',
            script: JSON.stringify(script),
            selectedPictureId: o.selectedPictureId ?? pictures[0]?.id,
            objectType,
            rotateMethod: o.rotateMethod || 'free',
            scene: sceneId,
            sprite: { pictures, sounds },
            entity: Object.assign(objectType === 'textBox'
                ? { x: 0, y: 0, regX: 0, regY: 0, width: 220, height: 40, scaleX: 1, scaleY: 1,
                    direction: 90, rotation: 0, visible: true, font: `${o.entity?.fontSize ?? 18}px NanumGothic`, textAlign: 0 }
                : makeDefaultEntity(pictures.find(p => p.id === o.selectedPictureId) || pictures[0], o), o.entity || {}),
            lock: !!o.lock
        };
        // textBox carries a `text` field (per entrylabs/docs object-data typedef).
        if (objectType === 'textBox') obj.text = o.text ?? '';
        objects.push(obj);
    }

    const project = {
        name: spec.name || 'Untitled',
        category: spec.category || 'game',
        scenes,
        variables,
        objects,
        expansionBlocks: spec.expansionBlocks || [],
        aiUtilizeBlocks: spec.aiUtilizeBlocks || [],
        hardwareLiteBlocks: spec.hardwareLiteBlocks || [],
        externalModules: spec.externalModules || [],
        externalModulesLite: spec.externalModulesLite || [],
        // User-defined functions. Each function's `content` is a 2-D block array
        // (same shape as object.script). Entry stores it as a JSON-stringified
        // string at runtime, so we stringify it here. If the spec already passes
        // a string, leave it alone.
        // Type semantics:
        //   - 'normal' for void functions (use function_create / func_<id> in callers)
        //   - 'value'  for value-returning functions (function_create_value / func_<id>)
        // Parameters declared with function_field_string become callable via the
        // synthesized type `stringParam_<param_id>` both inside the body and
        // at call sites' params slots.
        functions: (spec.functions || []).map(fn => {
            const out = {
                id: fn.id || shortId(),
                type: fn.type || 'normal',
                localVariables: fn.localVariables || [],
                useLocalVariables: !!fn.useLocalVariables,
                content: JSON.stringify((typeof fn.content === 'string' ? JSON.parse(fn.content) : fn.content || [])
                    .map(thread => thread.map(normalizeBlock)))
            };
            return out;
        }),
        messages: spec.messages || [],
        tables: spec.tables || [],
        // Entry uses interface.object as the initially-selected object id during load.
        // Leaving it undefined causes addChildAt(undefined) in the render pipeline.
        // menuWidth is optional per entrylabs/docs interface-state typedef.
        interface: spec.interface || {
            canvasWidth: 640,
            menuWidth: 280,
            object: (objects[0] && objects[0].id) || null
        },
        isPracticalCourse: !!spec.isPracticalCourse,
        speed: spec.speed ?? 60
    };
    // AI Learning model id — optional; pass through when spec provides it.
    // (entrylabs/docs project-data typedef: `learning: ID`.)
    if (spec.learning) project.learning = spec.learning;
    finalizeGeneratedProject(project, loadRegistry().blocks);

    const projectJson = {
        name: 'temp/project.json',
        data: Buffer.from(JSON.stringify(project), 'utf8'),
        typeflag: '0'
    };
    const { dirs1, dirs2, dirs3, payloads } = assets.getFiles();
    const files = [
        { name: 'temp/', data: Buffer.alloc(0), typeflag: '5' },
        ...dirs1,
        projectJson,
        ...dirs2,
        ...dirs3,
        ...payloads
    ];
    const gz = zlib.gzipSync(makeTar(files), { memLevel: 6 });
    return { buffer: gz, project };
}

function resolveSceneId(ref, scenes) {
    if (!ref) return scenes[0].id;
    const byId = scenes.find(s => s.id === ref);
    if (byId) return byId.id;
    const byName = scenes.find(s => s.name === ref);
    if (byName) return byName.id;
    return scenes[0].id;
}

// Exclusive creation is the final guard even when two builds choose the
// same number in parallel. No existing deliverable is ever opened for writing.
function saveNew({ buffer, project }, outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, buffer, { flag: 'wx' });
    return { outPath, size: buffer.length, objectCount: project.objects.length };
}

export async function writeEnt(spec, outPath) {
    return saveNew(await buildProject(spec), outPath);
}

export async function writeNextEnt(spec, directory) {
    return saveNext(await buildProject(spec), directory);
}

function saveNext(built, directory) {
    const stem = path.basename(path.resolve(directory));
    if (!stem) throw new Error('작품 폴더가 필요합니다.');
    fs.mkdirSync(directory, { recursive: true });
    let number = 0;
    for (const name of fs.readdirSync(directory)) {
        const parts = /^(.*)_(\d+)\.ent$/i.exec(name);
        if (parts && parts[1].toLowerCase() === stem.toLowerCase()) {
            number = Math.max(number, Number(parts[2]));
        }
    }
    while (Number.isSafeInteger(++number)) {
        const out = path.join(directory, stem + '_' + String(number).padStart(3, '0') + '.ent');
        try { return saveNew(built, out); }
        catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    throw new Error('다음 번호가 안전한 정수 범위를 넘었습니다. 출력 파일 이름을 직접 지정하세요.');
}

export async function loadSpec(specPath) {
    if (/\.(mjs|js)$/i.test(specPath)) {
        const mod = await import(url.pathToFileURL(path.resolve(specPath)).href);
        return mod.default || mod.spec || mod;
    }
    return JSON.parse(fs.readFileSync(specPath, 'utf8'));
}

const usage = `node tools/make-ent.mjs games/demo/spec.mjs --check     (정적 검사)
node tools/make-ent.mjs games/demo/spec.mjs --next      (검사 후 demo_001.ent 등 다음 번호)
node tools/make-ent.mjs <spec.mjs|json> <새 파일.ent>   (직접 지정)`;

async function main(args) {
    if (args.length === 1 && args[0] === '--help') return console.log(usage);
    const flags = args.filter(a => a.startsWith('--'));
    const [specPath, outPath] = args.filter(a => !a.startsWith('--'));
    if (!specPath || args.length !== 2 || (flags.length && !['--check', '--next'].includes(flags[0]))) {
        throw new Error(usage);
    }
    const spec = await loadSpec(specPath);
    const issues = validateSpec(spec);
    let errors = 0;
    for (const issue of issues) {
        const fail = issue.severity === 'error';
        if (fail) errors++;
        console.log(`${fail ? '✗ ERR' : '⚠ WARN'}  ${issue.path}\n      ${issue.msg}`);
    }
    const warnings = issues.length - errors;
    const status = errors ? 'FAIL' : warnings ? 'OK with warnings' : 'OK';
    console.log(`[make-ent --check] ${specPath}: ${status} — ${errors} errors, ${warnings} warnings`);
    if (errors) {
        console.error(`수정 후 다시 검사: node tools/make-ent.mjs "${specPath}" --check`);
        process.exitCode = 1;
        return;
    }
    if (flags.includes('--check')) return;
    const built = await assemble(spec);
    const r = outPath ? saveNew(built, outPath) : saveNext(built, path.dirname(specPath));
    console.log('[make-ent] wrote', r.outPath, r.size, 'bytes,', r.objectCount, 'objects');
    console.log(`실행 확인: node tools/play-check.mjs "${r.outPath}"`);
    const check = path.join(path.dirname(specPath), 'check.mjs');
    console.log(`작품별 조건은 직접 작성한 검사 파일로 확인하세요. 예: node tools/check-project.mjs "${r.outPath}" "${check}" --roundtrip`);
    if (!fs.existsSync(check)) console.log('위 검사 파일은 아직 없습니다. examples/postcard/check.mjs 또는 CLAUDE.md의 제작 사이클을 참고하세요.');
}

if (process.argv[1] && import.meta.url === url.pathToFileURL(path.resolve(process.argv[1])).href) {
    main(process.argv.slice(2)).catch(error => {
        console.error(error.code === 'EEXIST'
            ? `기존 파일을 보존했습니다. ${error.path} 대신 --next를 사용하세요.`
            : error.stack || error.message);
        const file = process.argv.slice(2).find(arg => !arg.startsWith('--'));
        if (file) console.error(`수정 후 다시 검사: node tools/make-ent.mjs "${file}" --check`);
        process.exitCode = 1;
    });
}
