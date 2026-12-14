// A test process owns its loopback listener. Choosing port 0 lets the OS
// reserve the port atomically, even with several checkouts running in parallel.
const { startServer, sessions } = require('../../server.js');

async function localEditor() {
    const [server] = await startServer({ host: '127.0.0.1', port: 0 });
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
