// A server per worker on an OS-assigned loopback port. No dependency on
// another checkout's server, shell process trees, taskkill or a fixed port.
const { test, expect } = require('@playwright/test');
const { localEditor } = require('../tools/lib/local-editor.js');

const editorTest = test.extend({
    // eslint-disable-next-line no-empty-pattern -- Playwright parses fixture dependencies from the first parameter.
    editorURL: [async ({}, use) => {
        const editor = await localEditor();
        try {
            await use(editor.url);
        } finally {
            await editor.close();
        }
    }, { scope: 'worker' }],
    baseURL: async ({ editorURL }, use) => use(editorURL),
});

module.exports = { test: editorTest, expect };
