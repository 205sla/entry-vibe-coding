import path from 'node:path';
import { readState, stageShot, layoutHints } from './project-state.mjs';

// This API deliberately offers keyboard/pointer input and read-only samples.
// Tests needing a controlled initial state can still use verify-harness.
export async function exercise(page, scenario, dir, log) {
    const read = () => readState(page);
    const wait = ms => page.waitForTimeout(ms);
    const started = Date.now();
    const event = item => log.events.push({ ms: Date.now() - started, ...item });
    const hints = new Set();
    let checks = 0, shots = 0;
    async function shot(label = 'stage') {
        const file = ++shots + '-' + label.replace(/[^\p{L}\d_-]/gu, '_').slice(0, 48) + '.png';
        await stageShot(page, path.join(dir, file));
        for (const hint of await layoutHints(page, { checkLayers: true })) {
            if (!hints.has(hint)) console.warn('⚠ ' + hint);
            hints.add(hint);
        }
        event({ shot: file });
        log.hints = [...hints];
    }
    async function check(label, predicate, ms, continuous) {
        if (typeof predicate !== 'function' || !Number.isFinite(ms) || ms < 0) {
            throw new TypeError('예: await expect("첫 점수", s => s.num("points") === 0, 3000)');
        }
        const end = Date.now() + ms;
        let last, ok;
        for (;;) {
            last = await read();
            ok = predicate(last);
            if (typeof ok !== 'boolean') throw new TypeError(label + ': 동기 조건식이 true/false를 반환해야 합니다.');
            if (continuous ? !ok : ok) break;
            if (Date.now() >= end) break;
            await wait(25);
        }
        event({ check: label, ok, continuous, windowMs: ms, state: last });
        if (!ok) {
            const summary = JSON.stringify({ scene: last.scene, engine: last.engine, vars: last.vars });
            throw new Error(label + ' — 마지막 관측 ' + summary.slice(0, 500) + ' (자세한 값은 report.json)');
        }
        console.log('✓ ' + label);
        checks++;
        return last;
    }
    // Sample the cue the player sees. No answer key or script inspection.
    async function observeSequence(label, select, done, timeout = 10000) {
        if (typeof select !== 'function' || typeof done !== 'function' || !Number.isFinite(timeout) || timeout < 0) {
            throw new TypeError('observeSequence(설명, 상태 => 표시값, 상태 => 종료조건, 제한시간)');
        }
        const end = Date.now() + timeout, values = [];
        let previous;
        for (;;) {
            const state = await read();
            const value = select(state);
            if (value != null && typeof value !== 'string' && !Number.isFinite(value)) {
                throw new TypeError(label + ': 표시값은 글자나 숫자, 표시가 없을 때는 null을 반환하세요.');
            }
            if (value != null && previous !== value) {
                values.push(value);
                event({ sequence: label, value });
            }
            previous = value;
            const finished = done(state);
            if (typeof finished !== 'boolean') throw new TypeError(label + ': 종료 조건은 참·거짓을 반환해야 합니다.');
            if (finished) return values;
            if (Date.now() >= end) throw new Error(label + ': 제한 시간까지 본 순서 ' + JSON.stringify(values));
            await wait(25);
        }
    }
    const key = async (code, down) => {
        event({ key: code, down });
        if (down) await page.keyboard.down(code);
        else await page.keyboard.up(code);
    };
    async function move(x, y, steps = 1) {
        const box = await page.locator('#entryCanvas').boundingBox();
        if (!box || !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 240 || Math.abs(y) > 135) {
            throw new Error('무대의 x(-240~240), y(-135~135) 좌표를 넣으세요.');
        }
        event({ pointer: [x, y], steps });
        await page.mouse.move(box.x + (x + 240) * box.width / 480, box.y + (135 - y) * box.height / 270, { steps });
    }
    async function mouse(down) {
        event({ mouseDown: down });
        if (down) await page.mouse.down();
        else await page.mouse.up();
    }
    // Sample the real output bus during a user action, including short sounds
    // that finish before click() returns. Do not start/resume audio ourselves.
    async function audio(action, tailMs = 300) {
        await page.evaluate(() => {
            const plugin = createjs.Sound.activePlugin;
            if (!plugin?.context || !plugin.gainNode) throw new Error('WebAudio 출력을 찾을 수 없습니다.');
            const analyser = plugin.context.createAnalyser();
            const samples = new Float32Array(analyser.fftSize);
            plugin.gainNode.connect(analyser);
            let peak = 0, energy = 0, count = 0;
            const timer = setInterval(() => {
                analyser.getFloatTimeDomainData(samples);
                for (const v of samples) {
                    peak = Math.max(peak, Math.abs(v));
                    energy += v * v;
                    count++;
                }
            }, 15);
            window.__finishInputAudio = () => {
                clearInterval(timer);
                plugin.gainNode.disconnect(analyser);
                delete window.__finishInputAudio;
                return { peak, rms: Math.sqrt(energy / Math.max(count, 1)), context: plugin.context.state };
            };
        });
        let result;
        try {
            await action();
            await wait(tailMs);
        } finally {
            result = await page.evaluate(() => window.__finishInputAudio());
            event({ audio: result });
        }
        return result;
    }
    await page.locator('.entryRunButtonWorkspace_w').click();
    await page.waitForFunction(() => Entry.engine.state === 'run');
    await shot('start');
    await scenario({
        read, wait, shot, key, move, mouse, audio, observeSequence,
        list: id => page.evaluate(id => {
            const list = Entry.variableContainer.lists_.find(l => l.id_ === id);
            if (!list) throw new Error('리스트 id를 확인하세요. ' + id);
            return list.array_.map(item => item.data);
        }, id),
        expect: (label, predicate, timeout = 5000) => check(label, predicate, timeout, false),
        always: (label, predicate, duration = 600) => check(label, predicate, duration, true),
        async hold(code, ms = 150) {
            await key(code, true);
            try { await wait(ms); } finally { await key(code, false); }
        },
        async click(x, y, ms = 90) {
            await move(x, y);
            await mouse(true);
            try { await wait(ms); } finally { await mouse(false); }
        },
    });
    if (!checks) throw new Error('검사 조건이 없습니다. await expect(설명, 상태 => 조건)을 추가하세요.');
    await shot('finish');
    log.checks = checks;
}
