import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../test-results/', import.meta.url));

// Each invocation owns its output. Parallel e2e, runtime and author checks
// never clean one another's screenshots or a game's committed evidence.
export function outputDirectory(area) {
    const parent = path.join(root, area);
    fs.mkdirSync(parent, { recursive: true });
    return fs.mkdtempSync(path.join(parent, Date.now() + '-'));
}

let runtime;
export function runtimeDirectory(name) {
    // The parent runner and its scenario subprocesses share one directory.
    if (!runtime) {
        const run = process.env.ENTRY_RUNTIME_ID;
        runtime = run && /^\d+-[a-zA-Z0-9]+$/.test(run)
            ? path.join(root, 'runtime', run) : outputDirectory('runtime');
        process.env.ENTRY_RUNTIME_ID = path.basename(runtime);
    }
    const dir = path.join(runtime, name);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}
