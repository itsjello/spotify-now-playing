exports.handler = async function () {
    const clientId = process.env.SPOTIFY_CLIENT_ID
    const clientSecret = process.env.SPOTIFY_CLIENT_SECRET
    const refreshToken = process.env.SPOTIFY_REFRESH_TOKEN

    if (!clientId || !clientSecret || !refreshToken) {
        return {
            statusCode: 500,
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ok: false, message: "Missing Spotify credentials" })
        }
    }

    const accessToken = await getAccessToken({ clientId, clientSecret, refreshToken });

    const recentlyPlayed = await fetch(
        "https://api.spotify.com/v1/me/player/recently-played?limit=1",
        {
            headers: {
                Authorization: `Bearer ${accessToken}`
            }
        }
    );

    if (!recentlyPlayed.ok) {
        return jsonResponse(recentlyPlayed.status, {
            "error": "Spotify recently played request failed"
        });
    }

    const data = await recentlyPlayed.json();
    const item = data.items?.[0]
    if (!item) {
        return jsonResponse(200, {
            playing: false,
            message: "No recently played tracks found"
        });
    }

    const track = item.track;
    return jsonResponse(200, {
        playing: true,
        track: {
            name: track.name,
            artist: track.artists.map(
                (artist) => artist.name).join(", "),
            album: track.album.name,
            image: track.album.images?.[0]?.url || null,
            url: track.external_urls.spotify,
            played_at: item.played_at,
        }
    });
}


async function getAccessToken({ clientId, clientSecret, refreshToken }) {
    const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
    const response = await fetch(
        "https://accounts.spotify.com/api/token",
        {
            method: "POST",
            headers: {
                Authorization: `Basic ${credentials}`,
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({
                grant_type: "refresh_token",
                refresh_token: refreshToken
            })
        });

    if (!response.ok) {
        throw new Error(`Failed to get access token: ${response.statusText}`);
    }

    const data = await response.json();
    return data.access_token;
}


function jsonResponse(statusCode, body) {
    return {
        statusCode,
        headers: {
            "Content-Type": "application/json",
            "Access-Control-Allow-Origin": "*"
        },
        body: JSON.stringify(body)
    }
}
