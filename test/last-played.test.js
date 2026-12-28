const { test, afterEach } = require("node:test");
const assert = require("node:assert");

process.env.LASTFM_API_KEY = "dummy";
process.env.LASTFM_USER = "test";

const { handler } = require("../netlify/functions/last-played");

const realFetch = global.fetch;
afterEach(() => {
    global.fetch = realFetch;
});

test("returns 502 on fetch failure", async () => {
    global.fetch = async () => { throw new TypeError("fetch failed"); };
    const response = await handler({ httpMethod: "GET" });
    assert.strictEqual(response.statusCode, 502);
    assert.strictEqual(response.headers["Access-Control-Allow-Origin"], "https://itsjello.github.io");
    assert.deepStrictEqual(JSON.parse(response.body), { error: "Last.fm request failed" });
});

test("returns 504 on timeout", async () => {
    global.fetch = async () => { throw new DOMException("timed out", "TimeoutError"); };
    const response = await handler({ httpMethod: "GET" });
    assert.strictEqual(response.statusCode, 504);
    assert.strictEqual(response.headers["Access-Control-Allow-Origin"], "https://itsjello.github.io");
    assert.deepStrictEqual(JSON.parse(response.body), { error: "Last.fm request timed out" });
});

test("returns 504 when reading the body times out", async () => {
    global.fetch = async () => ({
        ok: true,
        status: 200,
        text: async () => { throw new DOMException("timed out", "TimeoutError"); },
        json: async () => { throw new DOMException("timed out", "TimeoutError"); }
    });
    const response = await handler({ httpMethod: "GET" });
    assert.strictEqual(response.statusCode, 504);
    assert.strictEqual(response.headers["Access-Control-Allow-Origin"], "https://itsjello.github.io");
    assert.deepStrictEqual(JSON.parse(response.body), { error: "Last.fm request timed out" });
});