// MYentry-game server — serves the editor and handles .ent load/export.
// No external network calls; everything under /lib/ is served from public/.

const express = require('express');
const fs = require('fs');
const http = require('http');
const path = require('path');
const zlib = require('zlib');
const multer = require('multer');

// All tar/hash helpers live in lib/ — single source of truth, shared with
// tools/make-ent.mjs. Format details in knowledge/01-binary-format.md.
const {
    entryStyleHash,
    tarHeader,
    makeTar,
    forEachTarEntry,
    extractTarFile,
} = require('./lib/tar-portable.js');
// Asset bundling (image rasterize + thumb + tar layout) is shared with make-ent.
const { createAssetBundler } = require('./lib/asset-bundler.js');
const { isGeneratedProject, restoreBuildMetadata } = require('./lib/project-data.js');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public'), {
    // Allow long-cached chunks; editor itself is no-store so code changes are seen.
    setHeaders: (res, p) => {
        if (/\.html$/.test(p)) res.setHeader('Cache-Control', 'no-store');
    }
}));

// ========== Session cache for loaded .ent (so /api/ent-asset/... can stream from tar) ==========

const { createSessionStore } = require('./lib/ent-session-store.js');
const sessions = createSessionStore();

// Entry.exportProject omits document fields that the block editor cannot edit.
// Retain only existing values from this file, outside the generator metadata.
function sourceInfo(project) {
    const fields = {};
    for (const key of ['name', 'category', 'isPracticalCourse', 'parent', 'copyright', 'license',
        'author', 'authorId', 'creator', 'creatorId', 'owner', 'ownerId', 'user', 'userId']) {
        if (Object.hasOwn(project, key)) fields[key] = project[key];
    }
    const generated = isGeneratedProject(project);
    if (!generated && Object.hasOwn(project, '_entryVibeCoding')) {
        fields._entryVibeCoding = project._entryVibeCoding;
    }
    return { fields, generated };
}

setInterval(() => sessions.gc(), 5 * 60 * 1000).unref();
process.once('exit', () => sessions.close());

const MIME_BY_EXT = {
    '.svg': 'image/svg+xml', '.png': 'image/png',
    '.jpg': 'image/jpeg',    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',     '.webp': 'image/webp',
    '.mp3': 'audio/mpeg',    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',     '.m4a': 'audio/mp4'
};
function mimeByExt(p) {
    return MIME_BY_EXT[path.extname(p).toLowerCase()] || 'application/octet-stream';
}

// Rewrite a fileurl/thumbUrl from a loaded project.json so the browser can fetch it.
//   temp/XX/YY/… → /api/ent-asset/<sid>/temp/XX/YY/…  (served from session-cached tar)
//   lib/…        → /lib/…                             (served from public/)
//   http(s):, data:, absolute /  → passthrough
function rewriteAssetUrl(url, sid) {
    if (typeof url !== 'string' || !url) return url;
    if (/^(https?:|data:|\/)/.test(url)) return url;
    const clean = url.replace(/^\.\//, '');
    if (/^temp\//.test(clean)) return '/api/ent-asset/' + sid + '/' + clean;
    if (/^lib\//.test(clean)) return '/' + clean;
    return url;
}

// ========== Endpoints ==========

// POST /api/load — receive an uploaded .ent, unzip + untar, return the project.json
// with fileurl/thumbUrl rewritten to /api/ent-asset/<sid>/...
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });
// A 50 MB upload of gzip-compressed zeros inflates to tens of GB; real .ent
// files are mostly PNG/MP3 and barely shrink, so 256 MB is five times the upload cap.
const MAX_TAR_BYTES = 256 * 1024 * 1024;

app.post('/api/load', upload.single('ent'), (req, res) => {
    try {
        if (!req.file || !req.file.buffer) {
            return res.status(400).json({ error: 'missing .ent file' });
        }
        let tarBuf;
        try {
            tarBuf = zlib.gunzipSync(req.file.buffer, { maxOutputLength: MAX_TAR_BYTES });
        } catch (e) {
            if (e.code === 'ERR_BUFFER_TOO_LARGE') {
                return res.status(413).json({ error: 'unpacked .ent exceeds ' + (MAX_TAR_BYTES >> 20) + ' MB' });
            }
            return res.status(400).json({ error: 'gunzip failed: ' + e.message });
        }
        // Walk the whole archive once: it is kept for /api/ent-asset and export,
        // so a malformed entry anywhere must be rejected here, not on first use.
        let jsonBuf = null;
        try {
            forEachTarEntry(tarBuf, e => {
                if (!jsonBuf && (e.name === 'temp/project.json' || e.name === './temp/project.json')) jsonBuf = e.data;
            });
        } catch (e) {
            if (e.code !== 'EBADTAR') throw e;
            return res.status(400).json({ error: 'invalid .ent archive: ' + e.message });
        }
        if (!jsonBuf) return res.status(400).json({ error: 'temp/project.json not found in .ent' });

        const sid = entryStyleHash().slice(0, 16);

        let project;
        try {
            const jsonStr = jsonBuf.toString('utf8')
                .replace(/\.\/bower_components\/entry-js\//g, 'lib/entry-js/')
                .replace(/\.\/node_modules\/@entrylabs\/entry\//g, 'lib/entry-js/');
            project = JSON.parse(jsonStr);
        } catch (e) {
            return res.status(400).json({ error: 'project.json parse error: ' + e.message });
        }

        (project.objects || []).forEach(o => {
            if (!o || !o.sprite) return;
            (o.sprite.pictures || []).forEach(p => {
                if (p.fileurl)  p.fileurl  = rewriteAssetUrl(p.fileurl,  sid);
                if (p.thumbUrl) p.thumbUrl = rewriteAssetUrl(p.thumbUrl, sid);
            });
            (o.sprite.sounds || []).forEach(s => {
                if (s.fileurl)  s.fileurl  = rewriteAssetUrl(s.fileurl, sid);
            });
        });

        sessions.set(sid, tarBuf, sourceInfo(project));
        project.__sid = sid;
        res.json(project);
    } catch (e) {
        console.error('[api/load] error:', e);
        res.status(500).json({ error: String(e.message || e) });
    }
});

app.delete('/api/ent-session/:sid', (req, res) => {
    sessions.remove(req.params.sid);
    res.sendStatus(204);
});

// GET /api/ent-asset/:sid/*  — stream a file embedded in the session's loaded tar.
app.get('/api/ent-asset/:sid/*', (req, res) => {
    const sid = req.params.sid;
    const subpath = req.params[0] || '';
    if (!/^temp\//.test(subpath) || /(^|\/)\.\.(\/|$)/.test(subpath)) {
        return res.status(400).end();
    }
    const rec = sessions.get(sid);
    if (!rec) return res.status(404).end();
    const buf = extractTarFile(rec.tarBuf, subpath);
    if (!buf) return res.status(404).end();
    res.setHeader('Content-Type', mimeByExt(subpath));
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(buf);
});

// Resolve a URL from the browser's project JSON into raw bytes + ext for export.
//   /api/ent-asset/<sid>/temp/…  → pulled from that session's tar
//   /<any-media-file>            → read from public/ (path-traversal-safe)
const MEDIA_EXT_RE = /\.(svg|png|jpg|jpeg|gif|webp|mp3|wav|ogg|m4a)$/i;
function resolveAsset(url, sid) {
    if (typeof url !== 'string' || !url) return null;
    if (/^(\.\/)?temp\//.test(url)) {
        if (!sid) return null;
        url = '/api/ent-asset/' + sid + '/' + url.replace(/^\.\//, '');
    }
    const m = /^\/api\/ent-asset\/([^/]+)\/(.+)$/.exec(url);
    if (m) {
        const rec = sessions.get(m[1]);
        if (!rec) return null;
        const buf = extractTarFile(rec.tarBuf, m[2]);
        if (!buf) return null;
        const ext = (path.extname(m[2]).slice(1) || 'bin').toLowerCase();
        return { buf, ext };
    }
    if (!url.startsWith('/') || url.startsWith('/api/')) return null;
    if (!MEDIA_EXT_RE.test(url)) return null;
    const publicDir = path.resolve(__dirname, 'public');
    const fsPath = path.resolve(publicDir, url.slice(1));
    if (!fsPath.startsWith(publicDir + path.sep) && fsPath !== publicDir) return null;
    if (!fs.existsSync(fsPath)) return null;
    const buf = fs.readFileSync(fsPath);
    const ext = (path.extname(url).slice(1) || 'bin').toLowerCase();
    return { buf, ext };
}

// POST /api/export — project JSON → .ent (tar.gz) download.
// Logic mirrors MYentry/server.js:413-556: bundle assets as temp/aa/bb/{image,thumb,sound}/<hash>.<ext>,
// rasterize SVGs, 96px thumbnails, ustar headers with 0755 dirs / 0644 files, gzip memLevel 6.
app.post('/api/export', express.json({ limit: '25mb' }), async (req, res) => {
    try {
        const project = req.body;
        if (!project || typeof project !== 'object' || !Array.isArray(project.objects)) {
            return res.status(400).json({ error: 'invalid project JSON' });
        }
        // Remove internal session marker before packaging.
        const sid = project.__sid;
        if ('__sid' in project) delete project.__sid;

        // Entry.exportProject omits custom metadata and newly added scenes
        // have fresh IDs. Only the active file's session supplies provenance.
        const source = sid ? sessions.get(sid)?.source : null;
        for (const [key, value] of Object.entries(source?.fields || {})) {
            if (!Object.hasOwn(project, key)) project[key] = value;
        }
        try {
            const diagnostics = {};
            restoreBuildMetadata(project, source?.generated, diagnostics);
            if (diagnostics.missingTargets) res.setHeader('X-Missing-Scene-Targets', diagnostics.missingTargets);
        } catch (error) {
            return res.status(422).json({ error: error.message });
        }

        // Shared bundler: handles dirs1/dirs2/dirs3 accumulation, SVG→PNG,
        // 96px thumb, and dedup via cacheKey. See lib/asset-bundler.js.
        const bundler = createAssetBundler();
        const passthroughCache = new Map();

        // Thin adapter: resolve URL → buffer, hand to the bundler.
        // Only external/data references may pass through. A missing local
        // asset must never turn a successful export into a broken project.
        const bundleAsset = async (url, kind) => {
            if (!url) throw Object.assign(new Error('모양 또는 소리의 파일 주소가 없습니다.'), { status: 422 });
            if (passthroughCache.has(url)) return passthroughCache.get(url);
            if (/^(https?:|data:)/.test(url)) {
                const r = { fileurl: url, filename: null, ext: null };
                passthroughCache.set(url, r);
                return r;
            }
            const asset = resolveAsset(url, sid);
            if (!asset) {
                throw Object.assign(new Error('저장할 에셋을 찾을 수 없습니다. 원본 작품을 다시 불러오세요: ' + url), { status: 409 });
            }
            const r = await bundler.bundle({
                buf: asset.buf, ext: asset.ext, kind, cacheKey: url,
            });
            return { fileurl: r.fileurl, filename: r.hash, ext: r.ext };
        };

        for (const obj of project.objects) {
            if (!obj || !obj.sprite) continue;
            for (const p of (obj.sprite.pictures || [])) {
                const r = await bundleAsset(p.fileurl, 'image');
                if (!r) continue;
                p.fileurl = r.fileurl;
                if (r.filename) p.filename = r.filename;
                if (r.ext) p.imageType = r.ext;
                // Drop thumbUrl — playentry.org's exports omit it (see
                // a real playentry export). Entry's updateThumbnailView
                // falls back to fileurl; and fileurl is now a PNG, which
                // CSS backgroundImage renders fine.
                delete p.thumbUrl;
            }
            for (const sn of (obj.sprite.sounds || [])) {
                const r = await bundleAsset(sn.fileurl, 'sound');
                if (!r) continue;
                sn.fileurl = r.fileurl;
                if (r.filename) sn.filename = r.filename;
            }
        }

        const projectJson = {
            name: 'temp/project.json',
            data: Buffer.from(JSON.stringify(project), 'utf8'),
            typeflag: '0'
        };

        const { dirs1, dirs2, dirs3, payloads } = bundler.getFiles();
        const files = [
            { name: 'temp/', data: Buffer.alloc(0), typeflag: '5' },
            ...dirs1,
            projectJson,
            ...dirs2,
            ...dirs3,
            ...payloads
        ];

        const gz = zlib.gzipSync(makeTar(files), { memLevel: 6 });
        const ts = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
        res.setHeader('Content-Type', 'application/x-gzip');
        res.setHeader('Content-Disposition', `attachment; filename="myentry-game-${ts}.ent"`);
        res.setHeader('Content-Length', gz.length);
        res.send(gz);
    } catch (e) {
        if (!e.status) console.error('[api/export] error:', e);
        res.status(e.status || 500).json({ error: String(e.message || e) });
    }
});

// Listen on loopback only unless HOST says otherwise: the editor accepts .ent
// uploads and has no login, so it must not be reachable from the LAN by
// accident (HOST=0.0.0.0 opens it on purpose). Both loopback families are
// bound — `localhost` resolves to ::1 first on Windows, and Node 18 clients do
// not fall back to 127.0.0.1 on their own.
async function startServer({ port = PORT, host = process.env.HOST } = {}) {
    const hosts = host ? [host] : ['127.0.0.1', '::1'];
    const servers = [];
    for (const [i, h] of hosts.entries()) {
        const server = http.createServer(app);
        try {
            await new Promise((resolve, reject) => {
                server.once('error', reject);
                server.listen(i === 0 ? port : servers[0].address().port, h, () => {
                    server.off('error', reject);
                    resolve();
                });
            });
        } catch (e) {
            // A machine without IPv6 has no ::1; the IPv4 loopback is enough there.
            if (i > 0 && (e.code === 'EADDRNOTAVAIL' || e.code === 'EAFNOSUPPORT')) continue;
            await Promise.all(servers.map(s => new Promise(r => s.close(r))));
            throw e;
        }
        servers.push(server);
    }
    return servers;
}

// Expose helpers for smoke tests (loaded via require()).
module.exports = {
    app, startServer, extractTarFile, forEachTarEntry,
    tarHeader, makeTar, entryStyleHash, sessions
};

if (require.main === module) {
    startServer().then(servers => {
        console.log('MYentry-game running at http://localhost:' + servers[0].address().port +
            (process.env.HOST ? ' (HOST=' + process.env.HOST + ')' : ''));
        let closing = false;
        const shutdown = () => {
            if (closing) return;
            closing = true;
            Promise.all(servers.map(s => new Promise(r => s.close(r)))).then(() => process.exit(0));
        };
        process.on('message', message => { if (message?.type === 'shutdown') shutdown(); });
        process.once('SIGINT', shutdown);
        process.once('SIGTERM', shutdown);
    }, error => {
        console.error('[server] listen failed:', error.message);
        process.exit(1);
    });
}
