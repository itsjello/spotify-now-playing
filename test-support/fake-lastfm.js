// A local HTTP server that stands in for Last.fm, so the real fetch is exercised.
const http = require("node:http");

function fakeLastfm() {
    let server;
    let behavior;

    const fake = {
        calls: 0,

        async start() {
            server = http.createServer((req, res) => {
                fake.calls++;
                behavior(req, res);
            });
            await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
            process.env.LASTFM_API_URL = `http://127.0.0.1:${server.address().port}/2.0/`;
        },

        async stop() {
            server.closeAllConnections();
            await new Promise(resolve => server.close(resolve));
        },

        reply(status, body, headers = {}) {
            behavior = (req, res) => {
                res.writeHead(status, { Connection: "close", ...headers });
                res.end(body);
            };
        },

        // Network failure: the connection closes with no response.
        drop() {
            behavior = req => req.socket.destroy();
        },

        // No response at all.
        hang() {
            behavior = () => { };
        },

        // Headers arrive, but the body never finishes.
        stallBody() {
            behavior = (req, res) => {
                res.writeHead(200);
                res.write('{"recenttracks":');
            };
        },

        reset() {
            fake.calls = 0;
            behavior = undefined;
        },
    };

    return fake;
}

module.exports = { fakeLastfm };
