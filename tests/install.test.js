const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

test('update detects stale packages and missing aliases before launching the editor', async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'entry-install-'));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    await fs.mkdir(path.join(root, 'scripts'));
    await fs.copyFile(path.resolve(__dirname, '../scripts/check-install.mjs'), path.join(root, 'scripts/check-install.mjs'));
    const manifest = async (dir, input) => {
        const base = path.join(root, dir);
        await fs.mkdir(base, { recursive: true });
        await fs.writeFile(path.join(base, 'package.json'), JSON.stringify(input));
    };
    const pkg = {
        name: 'entry-setup-check', version: '1.0.0', private: true,
        dependencies: { '@sample/editor': '^2.0.0' },
        devDependencies: { 'sample-alias': 'npm:sample-tool@1.0.0' },
        scripts: { 'verify:setup': `node scripts/check-install.mjs && node -e "console.log('editor-started')"` },
    };
    await manifest('', pkg);
    const verify = () => {
        const win = process.platform === 'win32';
        const npm = process.env.npm_execpath;
        const cmd = npm ? process.execPath : win ? process.env.ComSpec : 'npm';
        const args = npm ? [npm] : win ? ['/d', '/c', 'npm.cmd'] : [];
        const r = spawnSync(cmd, [...args, 'run', '--silent', 'verify:setup'], {
            cwd: root, encoding: 'utf8', timeout: 45000, windowsHide: true,
            env: { ...process.env, npm_config_offline: 'true', npm_config_update_notifier: 'false' },
        });
        assert.ifError(r.error);
        return r;
    };
    // An old install directory is present. Checking its existence is not enough.
    await manifest('node_modules/@sample/editor', { name: '@sample/editor', version: '1.8.0' });
    const old = verify();
    assert.notEqual(old.status, 0);
    assert.match(old.stderr, /@sample\/editor .*1\.8\.0.*\^2\.0\.0/);
    assert.match(old.stderr, /sample-alias .*설치 안 됨/);
    assert.match(old.stderr, /npm install.*npm run verify:setup/);
    assert.doesNotMatch(old.stdout, /editor-started/);

    await manifest('node_modules/@sample/editor', { name: '@sample/editor', version: '2.4.0' });
    await manifest('node_modules/sample-alias', { name: 'sample-tool', version: '1.0.0' });
    const ready = verify();
    assert.equal(ready.status, 0, ready.stderr);
    assert.match(ready.stdout, /editor-started/);
});
