// MYentry-game editor glue.
// Initializes Entry in #workspace, wires up .ent open/save.

(function () {
    'use strict';

    // Tell entry.min.js where to load async chunks (e.g. 522.*.js) from.
    window.PUBLIC_PATH_FOR_ENTRYJS = 'lib/entry-js/dist/';

    const statusEl = document.getElementById('status');
    let loadedSession = null;
    let loading = false;
    function releaseSession(id) {
        if (id) fetch('/api/ent-session/' + encodeURIComponent(id), { method: 'DELETE' }).catch(() => {});
    }
    async function responseError(res) {
        const body = await res.json().catch(() => ({}));
        return new Error(body.error || 'HTTP ' + res.status);
    }
    function setStatus(msg) { if (statusEl) statusEl.textContent = msg || ''; }

    function checkAudioVersions() {
        const sound = window.createjs?.SoundJS?.version;
        const preload = window.createjs?.PreloadJS?.version;
        if (sound === '0.6.0' && preload === '0.6.0') return true;
        const message = `소리 라이브러리 버전 오류 (SoundJS ${sound}, PreloadJS ${preload}). node scripts/setup-audio.mjs 실행이 필요합니다.`;
        window.__myentryInitError = new Error(message);
        setStatus(message);
        console.error('[editor] ' + message);
        return false;
    }

    function initEntry() {
        if (typeof Entry === 'undefined') {
            console.error('[editor] Entry global missing — check script load order.');
            setStatus('엔트리 로드 실패');
            return;
        }
        if (!checkAudioVersions()) return;
        const initOption = {
            libDir: '',
            entryDir: '',
            type: 'workspace',
            textCodingEnable: false,
            // Disable the hardware companion client — it tries to connect to
            // localhost:23518 and floods the console with WS errors. Our target
            // use case (authoring .ent game projects) doesn't need hardware.
            hardwareEnable: false
        };
        Entry.creationChangedEvent = new Entry.Event(window);
        Entry.init(document.getElementById('workspace'), initOption);
        // Entry.loadProject() with no args loads Entry's built-in starter —
        // a blank workspace with one default bot and scene id '7dwq'
        // (entryjs/src/class/project.js:82). When the user later opens a .ent,
        // loadEntFile() calls Entry.clearProject() first, which resets
        // Entry.scene.scenes_ entirely — so the incoming .ent can carry any
        // scene id (tested with 'zzzz', see tests/fixtures/scene-custom-id.ent).
        Entry.loadProject();
        setStatus('준비됨');

        // If the entry page was opened with ?open=1, immediately prompt the file picker.
        const qp = new URLSearchParams(location.search);
        if (qp.get('open') === '1') {
            setTimeout(() => document.getElementById('open-ent').click(), 100);
        }
    }

    // Load a .ent file into the current Entry session via /api/load.
    // `Entry.container.setObjects()` *appends* — it does not replace (see
    // entryjs/src/class/container.js:285). Without clearProject() the default
    // entrybot stays in the object list and the loaded project's sprite gets
    // mounted on top of existing DisplayObjects, which ends up showing the
    // entrybot's thumbnail alongside a blank/gray box for the new object.
    // MYentry/public/js/editor.js:345 uses the same clearProject() gate.
    async function loadEntFile(file) {
        if (!file || loading) return;
        loading = true;
        setStatus('불러오는 중…');
        try {
            const fd = new FormData();
            fd.append('ent', file, file.name || 'project.ent');
            const res = await fetch('/api/load', { method: 'POST', body: fd });
            if (!res.ok) throw await responseError(res);
            const project = await res.json();
            if (!project || !Array.isArray(project.objects)) {
                throw new Error('invalid project JSON');
            }
            // Never reuse the previous file's session if the new load fails
            // after clearProject. It also identifies the source of saved scenes.
            const previousSession = loadedSession;
            loadedSession = null;
            try {
                if (typeof Entry.clearProject === 'function') Entry.clearProject();
                await Entry.loadProject(project);
                loadedSession = project.__sid;
            } finally {
                releaseSession(previousSession);
                if (!loadedSession) releaseSession(project.__sid);
            }
            setStatus('불러오기 완료 · ' + (file.name || ''));
        } catch (e) {
            console.error('[editor] load failed', e);
            setStatus('불러오기 실패: ' + e.message);
            alert('불러오기 실패: ' + e.message);
        } finally {
            loading = false;
        }
    }

    // Export the current Entry project to a .ent file (via /api/export).
    window.exportEnt = async function exportEnt() {
        if (loading) return;
        if (typeof Entry === 'undefined' || !Entry.exportProject) {
            alert('엔트리가 아직 준비되지 않았습니다.');
            return;
        }
        setStatus('저장 준비 중…');
        try {
            const project = Entry.exportProject({});
            if (loadedSession) project.__sid = loadedSession;
            const res = await fetch('/api/export', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(project)
            });
            if (!res.ok) throw await responseError(res);
            const blob = await res.blob();
            const ts = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = 'myentry-game-' + ts + '.ent';
            document.body.appendChild(a);
            a.click();
            setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
            const missing = Number(res.headers.get('X-Missing-Scene-Targets'));
            setStatus(missing ? `저장 완료 · 이동 블록 ${missing}개의 대상 장면을 다시 선택해 주세요.` : '저장 완료');
        } catch (e) {
            console.error('[editor] export failed', e);
            setStatus('저장 실패: ' + e.message);
            alert('저장 실패: ' + e.message);
        }
    };

    // Block/python mode toggle (kept from entryjs example for debugging).
    window.changeWorkspaceMode = function changeWorkspaceMode(mode) {
        const option = {};
        if (mode === 'block') {
            option.boardType = Entry.Workspace.MODE_BOARD;
            option.textType = -1;
        } else {
            option.boardType = Entry.Workspace.MODE_VIMBOARD;
            option.textType = Entry.Vim ? Entry.Vim.TEXT_TYPE_PY : 0;
            option.runType  = Entry.Vim ? Entry.Vim.WORKSPACE_MODE : 0;
        }
        const ws = Entry.getMainWS();
        if (ws) ws.setMode(option);
    };

    // Expose a promise for tests to wait on ("Entry ready").
    window.__myentryReady = new Promise((resolve, reject) => {
        (function poll() {
            if (window.__myentryInitError) return reject(window.__myentryInitError);
            if (typeof Entry !== 'undefined' && Entry.container) return resolve();
            setTimeout(poll, 50);
        })();
    });
    // Keep the readiness promise rejected for callers without an unhandled-rejection event.
    window.__myentryReady.catch(() => {});

    function wire() {
        const open = document.getElementById('open-ent');
        if (open) {
            open.addEventListener('change', (e) => {
                const file = e.target.files && e.target.files[0];
                if (file) loadEntFile(file);
                e.target.value = '';
            });
        }
    }

    $(document).ready(function () {
        initEntry();
        wire();
    });
})();
