// Some systems assign low ports such as 4045 for listen(0). Both Chromium
// and fetch can reject those ports even after the server starts successfully.
const { randomInt } = require('node:crypto');
const { startServer, sessions } = require('../../server.js');

async function localEditor(pick = randomInt) {
    // Bind directly in the dynamic range. Never probe then release the port
    // or reuse a stranger's server when another process wins the race.
    let server;
    for (let attempt = 1; ; attempt++) {
        try {
            [server] = await startServer({ host: '127.0.0.1', port: pick(49152, 65536) });
            break;
        } catch (error) {
            if (attempt >= 16 || !['EADDRINUSE', 'EACCES'].includes(error.code)) throw error;
        }
    }
    return {
        url: 'http://127.0.0.1:' + server.address().port,
        async close() {
            await new Promise(resolve => {
                server.close(resolve);
                server.closeAllConnections();
            });
            sessions.close();
        },
    };
}

module.exports = { localEditor };
