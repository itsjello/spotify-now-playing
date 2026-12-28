const corsHeaders = {
    "Access-Control-Allow-Origin": "https://itsjello.github.io",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET, OPTIONS"
};
const TIMEOUT_MS = 3000;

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
        return {
            statusCode: 500,
            headers: {
                "Content-Type": "application/json",
                ...corsHeaders
            },
            body: JSON.stringify({ok: false, message: "Missing Last.fm credentials" })
        }
    }

    let recentlyPlayed;
    try {
        recentlyPlayed = await fetch(
            `https://ws.audioscrobbler.com/2.0/?method=user.getrecenttracks&user=${lastfmUser}&api_key=${lastfmKey}&format=json&limit=1`,
            { signal: AbortSignal.timeout(TIMEOUT_MS) }
        );
    } catch (err) {
        console.error("Last.fm request failed", err.name, err.cause?.code);
        if (err.name === "TimeoutError") {
            return jsonResponse(504, { error: "Last.fm request timed out" });
        }
        return jsonResponse(502, { error: "Last.fm request failed" });
    }

    if (!recentlyPlayed.ok) {
        const errorMessage = await recentlyPlayed.text();
        console.error("Last.fm error:", errorMessage);
        return jsonResponse(recentlyPlayed.status, {
            "error": "Last.fm request failed"
        });
    }

    const data = await recentlyPlayed.json();
    const track = data.recenttracks?.track?.[0]
    console.log("Data:", data.recenttracks);
    if (!track) {
        return jsonResponse(200, {
            playing: false,
            message: "No recently played tracks found"
        });
    }

    console.log("Track:", track);
    const isPlaying = track["@attr"]?.nowplaying === "true";
    console.log("Is playing:", isPlaying);
    return jsonResponse(200, {
        playing: isPlaying,
        track: {
            name: track.name,
            artist: track.artist["#text"],
            album: track.album["#text"],
            image: track.image.find(image => image.size === "small")?.["#text"],
            url: track.url
        }
    });
}



function jsonResponse(statusCode, body) {
    return {
        statusCode,
        headers: {
            "Content-Type": "application/json",
            ...corsHeaders
        },
        body: JSON.stringify(body)
    }
}
