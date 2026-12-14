// Windows cmd and early Node 20 releases pass tests/*.test.js literally.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = new URL('../tests/', import.meta.url);
const files = readdirSync(dir).filter(name => name.endsWith('.test.js')).sort()
    .map(name => fileURLToPath(new URL(name, dir)));
if (!files.length) throw new Error('No smoke tests found');
const child = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...files], { stdio: 'inherit' });
if (child.error) throw child.error;
process.exitCode = child.status ?? 1;
