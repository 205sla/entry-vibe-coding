// @ts-check
const { defineConfig } = require('@playwright/test');
// Playwright cleans outputDir before each invocation. Keep other runs,
// runtime evidence and viewer screenshots out of that directory.
process.env.ENTRY_TEST_RUN ??= Date.now() + '-' + process.pid;

module.exports = defineConfig({
    testDir: './tests',
    testMatch: /e2e\.spec\.js$/,
    // Runtime tests sample real timing and audio. Bound CPU contention on CI.
    workers: process.env.CI ? 2 : undefined,
    timeout: 60_000,
    use: {
        trace: 'retain-on-failure',
    },
    reporter: [['list']],
    outputDir: './test-results/e2e/' + process.env.ENTRY_TEST_RUN,
});
