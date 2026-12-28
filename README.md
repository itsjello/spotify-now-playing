# Last played

`netlify/functions/last-played.js` fetches the latest Last.fm track for `https://itsjello.github.io`.

JSON responses include the current site's CORS headers.

"Original" is the function before these changes (commit `dd94205`). "Crash" means an uncaught error, so the browser got a platform error without the function's JSON or CORS headers.

| Outcome | Original behavior | Current response |
| --- | --- | --- |
| Track found | `200` with `playing` and `track`. | Same, plus `stale` and `fetchedAt`. |
| Missing optional fields (album, image, URL) | Missing `album` or `image` crashed; missing `url` was left out. | `200` with empty strings for those fields. |
| Valid empty history | `200`, `playing: false`, no track. | Same, plus `stale` and `fetchedAt`. |
| Rate limit (HTTP `429` or Last.fm code `29`) | Forwarded `429`; code `29` in a `200` said no tracks were found. | `503` with `Retry-After`, exposed via `Access-Control-Expose-Headers`. The first wait is clamped to 30–300 seconds (60 if Last.fm provides none or an invalid value); later responses during that wait report the time remaining. |
| Request or body hangs | No timeout; waited until it failed or the platform stopped the function. | `504` after 3 seconds, generic error. |
| Network failure | Crash. | `502`, generic error. |
| Other HTTP errors, including an invalid API key | Forwarded Last.fm's status, such as `403`. | `502`, generic error. |
| Other error in HTTP `200` | Said no tracks were found. | `502`, generic error. |
| Invalid JSON | Crash. | `502`, generic error. |
| Invalid structure, or missing track name or artist | Missing artist or a `null` body crashed; missing name was left out; missing `recenttracks` said no tracks were found. | `502`, generic error. |
| Missing `LASTFM_API_KEY` or `LASTFM_USER` | `500`, "Missing Last.fm credentials". | Same. |

A track sent as a single object, not an array, was originally reported as no tracks found. It is now read normally.

## Caching and outages

- An answer is reused for **30 seconds**. Requests that arrive together on one function instance share a single Last.fm call. Netlify's CDN also caches the response.
- After a failure, the function waits 30 seconds (or `Retry-After` for a rate limit) before calling Last.fm again.
- If Last.fm fails, the last good answer is returned with `200`, `stale: true` and `playing: false`. The error responses above apply only when there is no usable answer.
- Every successful answer includes `stale` and `fetchedAt`.
- The last good answer is kept in memory and in Netlify Blobs, so it survives a cold start.

**Why 30 seconds:** songs last a few minutes, so the widget is at most about a minute behind (30 seconds cached, plus 30 while the CDN refreshes).

**Why 24 hours for stale answers:** it covers a long outage, and "last played" is still meaningful for a day. Older than that, showing it would mislead more than an error does. The age counts from when the answer was fetched.

**Limits:** separate function instances can each call Last.fm once, so a burst does not strictly guarantee one call overall. A stale answer also hides configuration errors, such as a revoked API key, for up to 24 hours; check the logs.

## Logs

Successful requests log nothing from the function. Failures log only:

| Failure | Logged |
| --- | --- |
| Network failure or timeout | Error name and code. |
| Rate limit | HTTP status, and code `29` if present. |
| Other Last.fm error | HTTP status and numeric error code. |
| Invalid JSON | HTTP status. |
| Invalid structure | A fixed reason written in the code. |
| Blobs read or save failure | Error name. |

**What was found:** the function logged raw Last.fm response bodies, and track data on successful requests. That exposed listening history, and anything a response might repeat back, including the request URL with the API key. Both were removed.

The API key is part of the request URL, so the URL, error messages and response bodies are never logged. Tests check that the key stays out of the logs and responses when requests fail. Entries logged before this change are not affected by it.

## Current site

The widget on `itsjello.github.io` ([`music.js`](https://itsjello.github.io/assets/portfolio/music.js)) sends a plain `GET` to `https://spotify-last-played.netlify.app/.netlify/functions/last-played`.

- **Production** still runs the original code, because this branch is not merged. Called with the site's origin, it returns `200` with the matching CORS header.
- **This branch** was checked on the deploy preview by running `fetch` from the browser console on the site. The browser received a readable `200` with the track, `stale: false` and `fetchedAt`, with no CORS error.
- **Compatibility:** the widget reads `playing` and `track`, which are unchanged in shape, and ignores the new `stale` and `fetchedAt` fields. A stale answer has `playing: false`, so the widget shows "Last played".

The preview check calls the function directly. The widget itself has not been run against this branch.

To repeat the check, open `https://itsjello.github.io`, open the browser console and run:

```js
fetch("https://deploy-preview-1--spotify-last-played.netlify.app/.netlify/functions/last-played")
  .then(async (r) => console.log(r.status, await r.json()));
```

Expect `200` and an object with `playing`, `stale` and `fetchedAt`. `track` is present only when there is a recently played track; otherwise there is a `message`. It has to run on that site, because CORS blocks the response on any other origin.

## Tests

```bash
npm test
```

The tests run a local HTTP server in place of Last.fm (`test-support/fake-lastfm.js`), so the real `fetch` is exercised without internet access or an API key. `LASTFM_API_URL` points the function at that server; leave it unset in Netlify.
