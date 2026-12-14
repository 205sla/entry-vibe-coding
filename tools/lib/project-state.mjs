// Read live entities, not the initial spec. Values stay uncoerced until the
// caller explicitly asks for a number. IDs are stable across display names.
export async function readState(page) {
    const state = await page.evaluate(() => {
        const position = e => ({
            x: e.getX(), y: e.getY(), visible: e.getVisible(),
            shape: e.picture?.id, text: e.getText?.(),
            width: e.getWidth() * Math.abs(e.getScaleX()),
            height: e.getHeight() * Math.abs(e.getScaleY()),
        });
        const variables = Entry.variableContainer.variables_;
        return {
            engine: Entry.engine.state, scene: Entry.scene.selectedScene?.name,
            vars: Object.fromEntries(variables.map(v => [v.id_, v.getValue()])),
            objects: Object.fromEntries(Entry.container.getCurrentObjects().map(o => [o.id, {
                ...position(o.entity), name: o.name, clones: (o.clonedEntities || []).map(position),
            }])),
        };
    });
    state.num = id => {
        const v = state.vars[id];
        if (v == null || String(v).trim() === '' || !Number.isFinite(Number(v))) {
            throw new Error(`변수 id "${id}"에서 숫자를 읽을 수 없습니다. 관측값: ${v}`);
        }
        return Number(v);
    };
    return state;
}

export async function stageShot(page, file) {
    const clip = await page.locator('#entryCanvas').boundingBox();
    if (!clip) throw new Error('무대 캔버스가 보이지 않습니다.');
    await page.screenshot({ path: file, clip });
}

// Layout can be intentional. Report measurements without changing the spec
// or treating every off-stage transition as a broken project.
export function layoutHints(page, { checkLayers = false } = {}) {
    return page.evaluate(checkLayers => {
        const hints = [];
        const objects = Entry.container.getCurrentObjects();
        for (const o of objects) {
            const e = o.entity;
            if (o.objectType !== 'textBox' || !e.getVisible() || !e.getText()?.trim()) continue;
            const w = e.getWidth(), h = e.getHeight();
            const required = e.textObject?.getMeasuredHeight?.();
            if (e.lineBreak && required > h + 1) {
                hints.push(`글상자 ${o.name}: 줄바꿈 후 글 높이 ${Math.ceil(required)}, 상자 높이 ${h}. 높이·폭·글꼴을 확인하세요.`);
            }
            const dx = w * Math.abs(e.getScaleX()) / 2, dy = h * Math.abs(e.getScaleY()) / 2;
            if (!e.getRotation?.() && Math.abs(e.getX()) < 240 + dx && Math.abs(e.getY()) < 135 + dy &&
                (Math.abs(e.getX()) + dx > 241 || Math.abs(e.getY()) + dy > 136)) {
                hints.push(`글상자 ${o.name}: 일부가 무대 밖입니다. 중심 (${Math.round(e.getX())}, ${Math.round(e.getY())}), 폭 ${w}, 높이 ${h}. 화면에서 잘림을 확인하세요.`);
            }
        }
        const monitors = [];
        for (const v of Entry.variableContainer.variables_) {
            if (v.type !== 'variable' || !v.view_?.visible) continue;
            // Canvas Variable._adjustSingleViewBox draws from (x, y-14) down 24.
            const { x, y } = v.view_;
            const width = Math.ceil(v._nameWidth + v._valueWidth + 35);
            const overlap = monitors.find(m => Math.abs(m.y - y) < 23 && m.x + m.width > x + 1 && x + width > m.x + 1);
            if (overlap) {
                hints.push(`변수 ${v.name_}와 ${overlap.name}의 표시 영역이 겹칩니다. x, y를 모두 생략해 자동 배치하거나 위치를 조정하세요.`);
            }
            monitors.push({ name: v.name_, x, y, width });
            if (x < -240 || x + width > 240 || y - 14 < -135 || y + 10 > 135) {
                hints.push(`변수 ${v.name_}: 표시 영역이 무대를 벗어납니다. x ${x}, y ${y}, 폭 약 ${width}. 변수는 y가 아래로 증가합니다.`);
            }
        }
        // Draw a single display object on a detached surface. Do not hide
        // anything on the real stage or advance the game to measure coverage.
        function checkBackdrop(objects) {
            const targets = [], layers = [];
            for (const { name, entity: e } of objects) {
                const view = e.object;
                if (!e.getVisible() || !view?.visible || !view.parent?.getChildIndex ||
                    !view.draw || !view.updateContext || !view.alpha || view.mask) continue;
                const width = e.getWidth() * Math.abs(e.getScaleX());
                const height = e.getHeight() * Math.abs(e.getScaleY());
                const record = { name, view, order: view.parent.getChildIndex(view) };
                if (width >= 480 && height >= 270 && view.alpha === 1 && !view.rotation) {
                    layers.push(record);
                } else if ((width < 480 || height < 270) &&
                    Math.abs(e.getX()) < 240 + width / 2 && Math.abs(e.getY()) < 135 + height / 2) {
                    targets.push(record);
                }
            }
            if (!layers.length || !targets.length) return;
            const canvas = document.createElement('canvas');
            canvas.width = 480;
            canvas.height = 270;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (!ctx) return;
            const paints = (view, full) => {
                ctx.clearRect(0, 0, 480, 270);
                ctx.save();
                ctx.translate(240, 135);
                view.updateContext(ctx);
                view.draw(ctx);
                ctx.restore();
                const data = ctx.getImageData(0, 0, 480, 270).data;
                for (let i = 3; i < data.length; i += 4) {
                    if (full && data[i] !== 255) return false;
                    if (!full && data[i]) return true;
                }
                return full;
            };
            for (const layer of layers) {
                const behind = targets.filter(t => t.view.parent === layer.view.parent && t.order < layer.order);
                if (!behind.length || !paints(layer.view, true)) continue;
                const target = behind.find(t => paints(t.view, false));
                if (target) {
                    hints.push(`‘${layer.name}’ 오브젝트가 무대 전체를 불투명하게 덮어 ‘${target.name}’ 오브젝트를 가립니다. 배경이라면 objects 맨 뒤로 옮기세요. 의도한 전환이면 다음 화면을 확인하세요.`);
                    return;
                }
            }
        }
        if (checkLayers) {
            // A foreign canvas or a different renderer can disallow reading pixels.
            try {
                checkBackdrop(objects);
            } catch (error) {
                hints.push(`가림을 측정하지 못했습니다(${error.name}). 캡처에서 레이어 순서를 확인하세요.`);
            }
        }
        return hints;
    }, checkLayers);
}
