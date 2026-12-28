// How long an answer is reused before asking Last.fm again.
const FRESH_MS = 30 * 1000;
// How old the last good answer may be and still be served during an outage.
const MAX_STALE_MS = 24 * 60 * 60 * 1000;
// The store is only a backup, so never wait long for it.
const STORE_TIMEOUT_MS = 1000;
const STORE_NAME = "last-played";
const KEY = "last-good";

let lastGood;     // { body, fetchedAt }
let lastFailure;  // { response, retryAt }
let inFlight;     // promise shared by everyone waiting on the same refresh

function createStore(event) {
    const { connectLambda, getStore } = require("@netlify/blobs");
    connectLambda(event);
    return getStore(STORE_NAME);
}

let openStore = createStore;

function withTimeout(promise) {
    let timer;
    const timeout = new Promise((resolve, reject) => {
        timer = setTimeout(() => reject(new DOMException("store timed out", "TimeoutError")), STORE_TIMEOUT_MS);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// The saved copy survives cold starts. If it is unavailable, carry on with memory.
async function readSaved(event) {
    try {
        return await withTimeout(openStore(event).get(KEY, { type: "json" }));
    } catch (err) {
        console.error("Could not read saved answer:", err.name);
    }
}

async function save(event, value) {
    try {
        await withTimeout(openStore(event).setJSON(KEY, value));
    } catch (err) {
        console.error("Could not save answer:", err.name);
    }
}

function answer(body, fetchedAt, stale, reuseMs) {
    const seconds = Math.max(1, Math.ceil(reuseMs / 1000));
    return {
        body: {
            ...body,
            // An old answer can't say that something is playing right now.
            ...(stale && { playing: false }),
            stale,
            fetchedAt: new Date(fetchedAt).toISOString()
        },
        headers: {
            "Cache-Control": "public, max-age=0, must-revalidate",
            "Netlify-CDN-Cache-Control": stale
                ? `public, durable, max-age=${seconds}`
                : `public, durable, max-age=${seconds}, stale-while-revalidate=30`
        }
    };
}

async function fallback(event) {
    const saved = await readSaved(event);
    if (saved && (!lastGood || saved.fetchedAt > lastGood.fetchedAt)) {
        lastGood = saved;
    }

    if (lastGood && Date.now() - lastGood.fetchedAt <= MAX_STALE_MS) {
        const { body, fetchedAt } = lastGood;
        return { statusCode: 200, ...answer(body, fetchedAt, true, lastFailure.retryAt - Date.now()) };
    }

    const { response } = lastFailure;
    if (!response.headers["Retry-After"]) {
        return response;
    }
    // Send the time left to wait, not the wait first announced.
    const secondsLeft = Math.max(1, Math.ceil((lastFailure.retryAt - Date.now()) / 1000));
    return { ...response, headers: { ...response.headers, "Retry-After": String(secondsLeft) } };
}

async function refresh(event, fetchLatest) {
    // After a failure, wait before calling Last.fm again.
    if (lastFailure && Date.now() < lastFailure.retryAt) {
        return fallback(event);
    }

    const response = await fetchLatest();

    if (response.statusCode !== 200) {
        const retryAfter = Number(response.headers["Retry-After"]) * 1000;
        lastFailure = { response, retryAt: Date.now() + (retryAfter || FRESH_MS) };
        return fallback(event);
    }

    lastFailure = undefined;
    lastGood = { body: response.body, fetchedAt: Date.now() };
    await save(event, lastGood);
    return { statusCode: 200, ...answer(lastGood.body, lastGood.fetchedAt, false, FRESH_MS) };
}

// Resolves to { statusCode, body, headers }.
function cached(event, fetchLatest) {
    const age = lastGood ? Date.now() - lastGood.fetchedAt : Infinity;
    if (!lastFailure && age < FRESH_MS) {
        return Promise.resolve({
            statusCode: 200,
            ...answer(lastGood.body, lastGood.fetchedAt, false, FRESH_MS - age)
        });
    }

    inFlight ??= refresh(event, fetchLatest).finally(() => { inFlight = undefined; });
    return inFlight;
}

// For tests: forget everything and optionally use a fake store.
function reset(fakeStore = createStore) {
    lastGood = lastFailure = inFlight = undefined;
    openStore = fakeStore;
}

module.exports = { cached, reset, FRESH_MS, MAX_STALE_MS };
