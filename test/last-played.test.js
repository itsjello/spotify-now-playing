const { test, before, beforeEach, after } = require("node:test");
const assert = require("node:assert");

process.env.LASTFM_API_KEY = "dummy";
process.env.LASTFM_USER = "test";

const { handler } = require("../netlify/functions/last-played");

const cache = require("../netlify/lib/cache");
const { fakeLastfm } = require("../test-support/fake-lastfm");

const emptyStore = () => ({ get: async () => null, setJSON: async () => { } });
const lastfm = fakeLastfm();
before(() => lastfm.start());
after(() => lastfm.stop());
beforeEach(() => {
    lastfm.reset();
    cache.reset(emptyStore);
});

test("returns 502 on fetch failure", async () => {
    lastfm.drop();
    const response = await handler({ httpMethod: "GET" });
    assert.strictEqual(response.statusCode, 502);
    assert.strictEqual(response.headers["Access-Control-Allow-Origin"], "https://itsjello.github.io");
    assert.deepStrictEqual(JSON.parse(response.body), { error: "Last.fm request failed" });
});

test("returns 504 on timeout", async () => {
    lastfm.hang();
    const response = await handler({ httpMethod: "GET" });
    assert.strictEqual(response.statusCode, 504);
    assert.strictEqual(response.headers["Access-Control-Allow-Origin"], "https://itsjello.github.io");
    assert.deepStrictEqual(JSON.parse(response.body), { error: "Last.fm request timed out" });
});

test("returns 504 when reading the body times out", async () => {
    lastfm.stallBody();
    const response = await handler({ httpMethod: "GET" });
    assert.strictEqual(response.statusCode, 504);
    assert.strictEqual(response.headers["Access-Control-Allow-Origin"], "https://itsjello.github.io");
    assert.deepStrictEqual(JSON.parse(response.body), { error: "Last.fm request timed out" });
});

test("returns 502 when the body is not valid JSON", async () => {
    lastfm.reply(200, "<html>Oops</html>");
    const response = await handler({ httpMethod: "GET" });
    assert.strictEqual(response.statusCode, 502);
    assert.strictEqual(response.headers["Access-Control-Allow-Origin"], "https://itsjello.github.io");
    assert.deepStrictEqual(JSON.parse(response.body), { error: "Invalid response from Last.fm" });
});

const rateLimits = [
    ["HTTP 429", 429, "<html>Too many requests</html>"],
    ["error code 29 in a 200 response", 200, '{"error":29,"message":"Rate limit exceeded"}'],
];

for (const [name, status, body] of rateLimits) {
    test(`returns 503 on ${name}`, async () => {
        lastfm.reply(status, body);
        const response = await handler({ httpMethod: "GET" });
        assert.strictEqual(response.statusCode, 503);
        assert.strictEqual(response.headers["Access-Control-Allow-Origin"], "https://itsjello.github.io");
        assert.deepStrictEqual(JSON.parse(response.body), { error: "Try again later" });
    });
}

const retryAfterCases = [
    ["is missing", undefined, "60"],
    ["is not a number or date", "soon", "60"],
    ["is in range", "120", "120"],
    ["is too small", "1", "30"],
    ["is too large", "3600", "300"],
    ["is a date in the past", "Mon, 01 Jan 2024 00:00:00 GMT", "30"],
];

for (const [name, header, expected] of retryAfterCases) {
    test(`sends Retry-After ${expected} when Last.fm's value ${name}`, async () => {
        const headers = header === undefined ? {} : { "Retry-After": header };
        lastfm.reply(429, "", headers);
        const response = await handler({ httpMethod: "GET" });
        assert.strictEqual(response.headers["Retry-After"], expected);
        assert.strictEqual(response.headers["Access-Control-Expose-Headers"], "Retry-After");
    });
}

const otherErrors = [
    ["HTTP 403 for an invalid API key", 403, '{"error":10,"message":"Invalid API key"}'],
    ["an error code in a 200 response", 200, '{"error":8,"message":"Operation failed"}'],
];

for (const [name, status, body] of otherErrors) {
    test(`returns 502 on ${name}`, async () => {
        lastfm.reply(status, body);
        const response = await handler({ httpMethod: "GET" });
        assert.strictEqual(response.statusCode, 502);
        assert.strictEqual(response.headers["Access-Control-Allow-Origin"], "https://itsjello.github.io");
        assert.deepStrictEqual(JSON.parse(response.body), { error: "Last.fm request failed" });
    });
}

const fullTrack = {
    name: "Song",
    artist: { "#text": "Artist" },
    album: { "#text": "Album" },
    image: [{ size: "small", "#text": "https://example.com/a.png" }],
    url: "https://example.com/song",
};

function replyWith(data) {
    lastfm.reply(200, JSON.stringify(data));
}

const invalidStructures = [
    ["the body is null", null],
    ["recenttracks is missing", {}],
    ["track is missing", { recenttracks: {} }],
    ["the track is null", { recenttracks: { track: [null] } }],
    ["the track has no name", { recenttracks: { track: [{ ...fullTrack, name: undefined }] } }],
    ["the track has no artist", { recenttracks: { track: [{ ...fullTrack, artist: undefined }] } }],
];

for (const [name, data] of invalidStructures) {
    test(`returns 502 when ${name}`, async () => {
        replyWith(data);
        const response = await handler({ httpMethod: "GET" });
        assert.strictEqual(response.statusCode, 502);
        assert.deepStrictEqual(JSON.parse(response.body), { error: "Invalid response from Last.fm" });
    });
}

test("returns 200 with no track for an empty history", async () => {
    replyWith({ recenttracks: { track: [] } });
    const response = await handler({ httpMethod: "GET" });
    assert.strictEqual(response.statusCode, 200);
    assert.strictEqual(JSON.parse(response.body).playing, false);
});

test("accepts a lone track sent as an object", async () => {
    replyWith({ recenttracks: { track: fullTrack } });
    const response = await handler({ httpMethod: "GET" });
    assert.strictEqual(response.statusCode, 200);
    assert.strictEqual(JSON.parse(response.body).track?.name, "Song");
});

const missingOptional = [
    ["are missing", { album: undefined, image: undefined, url: undefined }],
    ["are null", { album: null, image: null, url: null }],
    ["have no text", { album: {}, image: [null, { size: "small" }], url: undefined }],
];

for (const [name, fields] of missingOptional) {
    test(`returns empty strings when optional fields ${name}`, async () => {
        replyWith({ recenttracks: { track: [{ ...fullTrack, ...fields }] } });
        const response = await handler({ httpMethod: "GET" });
        assert.strictEqual(response.statusCode, 200);
        assert.deepStrictEqual(JSON.parse(response.body).track, {
            name: "Song", artist: "Artist", album: "", image: "", url: ""
        });
    });
}

const logCases = [
    ["a successful request", 200, JSON.stringify({ recenttracks: { track: [{ ...fullTrack, name: "SECRET" }] } })],
    ["a rate limit", 429, "SECRET"],
    ["an HTTP error", 403, '{"error":10,"message":"SECRET"}'],
    ["a text error code", 200, '{"error":"SECRET"}'],
    ["invalid JSON", 200, "SECRET"],
    ["an invalid structure", 200, '{"other":"SECRET"}'],
];

for (const [name, status, body] of logCases) {
    test(`does not log response contents on ${name}`, async (t) => {
        const logged = [];
        for (const method of ["log", "error"]) {
            t.mock.method(console, method, (...args) => logged.push(JSON.stringify(args)));
        }
        lastfm.reply(status, body);
        await handler({ httpMethod: "GET" });
        assert.doesNotMatch(logged.join("\n"), /SECRET/);
    });
}

for (const variable of ["LASTFM_API_KEY", "LASTFM_USER"]) {
    test(`returns 500 without calling Last.fm when ${variable} is missing`, async (t) => {
        const original = process.env[variable];
        delete process.env[variable];
        t.after(() => { process.env[variable] = original; });

        const response = await handler({ httpMethod: "GET" });
        assert.strictEqual(response.statusCode, 500);
        assert.strictEqual(response.headers["Access-Control-Allow-Origin"], "https://itsjello.github.io");
        assert.deepStrictEqual(JSON.parse(response.body), { ok: false, message: "Missing Last.fm credentials" });
        assert.strictEqual(lastfm.calls, 0);
    });
}

const failedRequests = [
    ["the connection drops", () => lastfm.drop()],
    ["the request times out", () => lastfm.hang()],
    ["Last.fm echoes the key in an error", () => lastfm.reply(403, '{"error":10,"message":"bad key SECRET_KEY"}')],
    ["an error page echoes the key", () => lastfm.reply(500, "<html>api_key=SECRET_KEY</html>")],
];

for (const [name, fail] of failedRequests) {
    test(`does not log or return the API key when ${name}`, async (t) => {
        const original = process.env.LASTFM_API_KEY;
        process.env.LASTFM_API_KEY = "SECRET_KEY";
        t.after(() => { process.env.LASTFM_API_KEY = original; });
        const logged = [];
        for (const method of ["log", "error"]) {
            t.mock.method(console, method, (...args) => logged.push(args.map(String).join(" ")));
        }
        fail();

        const response = await handler({ httpMethod: "GET" });
        assert.ok(logged.length > 0, "the failure should be logged");
        assert.doesNotMatch(logged.join("\n"), /SECRET_KEY/);
        assert.doesNotMatch(response.body, /SECRET_KEY/);
    });
}
