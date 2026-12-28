const { test, before, beforeEach, after } = require("node:test");
const assert = require("node:assert");

process.env.LASTFM_API_KEY = "dummy";
process.env.LASTFM_USER = "test";

const { handler } = require("../netlify/functions/last-played");
const cache = require("../netlify/lib/cache");
const { fakeLastfm } = require("../test-support/fake-lastfm");

const lastfm = fakeLastfm();
before(() => lastfm.start());
after(() => lastfm.stop());

let saved;
const goUp = () => lastfm.reply(200, JSON.stringify({ recenttracks: { track: [{
    name: "Song", artist: { "#text": "Artist" }, "@attr": { nowplaying: "true" }
}] } }));

// Stands in for Netlify Blobs, shared like the real one.
const store = () => ({
    get: async () => saved,
    setJSON: async (key, value) => { saved = structuredClone(value); },
});

beforeEach((t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
    t.mock.method(console, "error", () => {});
    saved = null;
    cache.reset(store);
    lastfm.reset();
    goUp();
});

const get = async () => {
    const response = await handler({ httpMethod: "GET" });
    return { ...response, data: JSON.parse(response.body) };
};

test("visitors arriving together share one call", async () => {
    const responses = await Promise.all(Array.from({ length: 10 }, get));
    assert.strictEqual(lastfm.calls, 1);
    assert.ok(responses.every(r => r.statusCode === 200 && r.data.track.name === "Song"));
});

test("reuses an answer until it is no longer fresh", async (t) => {
    await get();
    t.mock.timers.tick(cache.FRESH_MS - 1);
    await get();
    assert.strictEqual(lastfm.calls, 1);
    t.mock.timers.tick(1);
    await get();
    assert.strictEqual(lastfm.calls, 2);
});

test("serves the last good answer as stale when Last.fm is down", async (t) => {
    const good = await get();
    lastfm.drop();
    t.mock.timers.tick(cache.FRESH_MS);
    const response = await get();
    assert.strictEqual(response.statusCode, 200);
    assert.strictEqual(response.data.stale, true);
    assert.strictEqual(response.data.playing, false);
    assert.strictEqual(response.data.fetchedAt, good.data.fetchedAt);
    assert.strictEqual(response.headers["Access-Control-Allow-Origin"], "https://itsjello.github.io");
});

test("does not call Last.fm again straight after a failure", async () => {
    lastfm.drop();
    await Promise.all([get(), get()]);
    await get();
    assert.strictEqual(lastfm.calls, 1);
});

test("sends the time left in Retry-After during the back-off", async (t) => {
    lastfm.reply(429, "", { "Retry-After": "300" });
    assert.strictEqual((await get()).headers["Retry-After"], "300");
    t.mock.timers.tick(290_000);
    assert.strictEqual((await get()).headers["Retry-After"], "10");
    assert.strictEqual(lastfm.calls, 1);
});

test("encodes the username in the request", async (t) => {
    const original = process.env.LASTFM_USER;
    process.env.LASTFM_USER = "a&limit=50#+";
    t.after(() => { process.env.LASTFM_USER = original; });
    const fetched = t.mock.method(globalThis, "fetch");

    await get();
    const url = new URL(fetched.mock.calls[0].arguments[0]);
    assert.strictEqual(url.searchParams.get("user"), "a&limit=50#+");
    assert.strictEqual(url.searchParams.get("limit"), "1");
});

test("recovers once Last.fm is back", async (t) => {
    lastfm.drop();
    assert.strictEqual((await get()).statusCode, 502);
    goUp();
    t.mock.timers.tick(cache.FRESH_MS);
    const response = await get();
    assert.strictEqual(response.data.stale, false);
});

test("uses the saved answer after a cold start", async () => {
    await get();
    cache.reset(store);
    lastfm.drop();
    const response = await get();
    assert.strictEqual(response.statusCode, 200);
    assert.strictEqual(response.data.stale, true);
});

test("returns the error once the last good answer is too old", async (t) => {
    await get();
    lastfm.drop();
    t.mock.timers.tick(cache.MAX_STALE_MS + 1);
    const response = await get();
    assert.strictEqual(response.statusCode, 502);
    assert.strictEqual(response.headers["Netlify-CDN-Cache-Control"], undefined);
});

test("still answers when the store is broken", async () => {
    cache.reset(() => { throw new Error("no store"); });
    assert.strictEqual((await get()).statusCode, 200);
});

const hangs = () => new Promise(() => {});

test("answers when saving to the store hangs", { timeout: 3000 }, async () => {
    cache.reset(() => ({ get: async () => null, setJSON: hangs }));
    assert.strictEqual((await get()).statusCode, 200);
});

test("returns the error when reading the store hangs", { timeout: 3000 }, async () => {
    cache.reset(() => ({ get: hangs, setJSON: async () => {} }));
    lastfm.drop();
    assert.strictEqual((await get()).statusCode, 502);
});
