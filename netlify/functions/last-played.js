const { cached } = require("../lib/cache");

const corsHeaders = {
    "Access-Control-Allow-Origin": "https://itsjello.github.io",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, OPTIONS"
};
const TIMEOUT_MS = 3000;
// Tests override this with a local fake server.
const LASTFM_API_URL = "https://ws.audioscrobbler.com/2.0/";

exports.handler = async function (event) {
    if (event.httpMethod === "OPTIONS") {
        return {
            statusCode: 204,
            headers: corsHeaders,
            body: ""
        };
    }

    const lastfmKey = process.env.LASTFM_API_KEY;
    const lastfmUser = process.env.LASTFM_USER;

    if (!lastfmKey || !lastfmUser) {
        return jsonResponse(500, { ok: false, message: "Missing Last.fm credentials" });
    }

    const result = await cached(event, () => fetchLatest(lastfmKey, lastfmUser));
    return jsonResponse(result.statusCode, result.body, result.headers);
};

async function fetchLatest(lastfmKey, lastfmUser) {
    let recentlyPlayed;
    let body;
    try {
        recentlyPlayed = await fetch(
            `${process.env.LASTFM_API_URL || LASTFM_API_URL}?method=user.getrecenttracks&user=${encodeURIComponent(lastfmUser)}&api_key=${encodeURIComponent(lastfmKey)}&format=json&limit=1`,
            { signal: AbortSignal.timeout(TIMEOUT_MS) }
        );
        body = await recentlyPlayed.text();
    } catch (err) {
        console.error("Last.fm request failed", err.name, err.cause?.code);
        if (err.name === "TimeoutError") {
            return reply(504, { error: "Last.fm request timed out" });
        }
        return reply(502, { error: "Last.fm request failed" });
    }

    let data;
    try {
        data = JSON.parse(body);
    } catch (err) {
        // data stays undefined. The status is checked first.
    }

    // Last.fm can report a rate limit in the body of a 200 response.
    if (recentlyPlayed.status === 429 || data?.error === 29) {
        console.error("Last.fm rate limit:", recentlyPlayed.status, data?.error === 29 ? 29 : undefined);
        return reply(503, { error: "Try again later" }, {
            "Retry-After": String(retryAfterSeconds(recentlyPlayed.headers.get("Retry-After"))),
            "Access-Control-Expose-Headers": "Retry-After"
        });
    }

    if (!recentlyPlayed.ok || data?.error !== undefined) {
        // Log only the numeric code. The body could contain anything.
        const code = Number.isInteger(data?.error) ? data.error : undefined;
        console.error("Last.fm error:", recentlyPlayed.status, code);
        return reply(502, { error: "Last.fm request failed" });
    }

    if (data === undefined) {
        console.error("Last.fm returned invalid JSON:", recentlyPlayed.status);
        return reply(502, { error: "Invalid response from Last.fm" });
    }

    const tracks = data?.recenttracks?.track;
    if (typeof tracks !== "object" || tracks === null) {
        return invalidResponse("recenttracks.track missing");
    }

    // A lone track may arrive as an object instead of an array.
    const [track] = [].concat(tracks);
    if (track === undefined) {
        return reply(200, {
            playing: false,
            message: "No recently played tracks found"
        });
    }

    if (!track?.name || !track.artist?.["#text"]) {
        return invalidResponse("track has no name or artist");
    }

    const isPlaying = track["@attr"]?.nowplaying === "true";
    const smallImage = Array.isArray(track.image)
        ? track.image.find(image => image?.size === "small")
        : undefined;

    return reply(200, {
        playing: isPlaying,
        track: {
            name: track.name,
            artist: track.artist["#text"],
            album: track.album?.["#text"] || "",
            image: smallImage?.["#text"] || "",
            url: track.url || ""
        }
    });
}

function invalidResponse(reason) {
    console.error("Invalid Last.fm response:", reason);
    return reply(502, { error: "Invalid response from Last.fm" });
}

// Retry-After is either a number of seconds or an HTTP date.
function retryAfterSeconds(header) {
    let seconds = NaN;
    if (/^\d+$/.test(header ?? "")) {
        seconds = Number(header);
    } else if (header?.endsWith("GMT")) {
        seconds = Math.ceil((Date.parse(header) - Date.now()) / 1000);
    }

    if (Number.isNaN(seconds)) {
        return 60;
    }
    return Math.min(300, Math.max(30, seconds));
}

// A result before it is turned into an HTTP response.
function reply(statusCode, body, headers = {}) {
    return { statusCode, body, headers };
}

function jsonResponse(statusCode, body, extraHeaders = {}) {
    return {
        statusCode,
        headers: {
            "Content-Type": "application/json",
            ...corsHeaders,
            ...extraHeaders
        },
        body: JSON.stringify(body)
    };
}
