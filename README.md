# Last played

`netlify/functions/last-played.js` fetches the latest Last.fm track for `https://itsjello.github.io`.

JSON responses include the current site's CORS headers.

| Outcome | Response |
| --- | --- |
| Track found | `200` with `playing` and `track` (`name`, `artist`, `album`, `image`, `url`). |
| Missing optional fields (album, image, URL) | `200` with empty strings for those fields. |
| Valid empty history | `200`, `playing: false`, no track. |
| Rate limit (HTTP `429` or Last.fm code `29`) | `503` with `Retry-After`, exposed via `Access-Control-Expose-Headers`. Values are clamped to 30–300 seconds; 60 if Last.fm provides none or an invalid value. |
| Request or body takes over 3 seconds | `504`, generic error. |
| Network failure | `502`, generic error. |
| Other HTTP errors, including an invalid API key | `502`, generic error. |
| Other error in HTTP `200` | `502`, generic error. |
| Invalid JSON | `502`, generic error. |
| Invalid structure, or missing track name or artist | `502`, generic error. |
| Missing `LASTFM_API_KEY` or `LASTFM_USER` | `500`, "Missing Last.fm credentials". |

## Caching and outages

- An answer is reused for **30 seconds**. Requests that arrive together on one function instance share a single Last.fm call. Netlify's CDN also caches the response.
- After a failure, the function waits 30 seconds (or `Retry-After` for a rate limit) before calling Last.fm again.
- If Last.fm fails, the last good answer is returned with `200`, `stale: true` and `playing: false`. The error responses above apply only when there is no usable answer.
- Every successful answer includes `stale` and `fetchedAt`.
- The last good answer is kept in memory and in Netlify Blobs, so it survives a cold start.

**Why 30 seconds:** songs last a few minutes, so the widget is at most about a minute behind (30 seconds cached, plus 30 while the CDN refreshes).

**Why 24 hours for stale answers:** it covers a long outage, and "last played" is still meaningful for a day. Older than that, showing it would mislead more than an error does. The age counts from when the answer was fetched.

**Limits:** separate function instances can each call Last.fm once, so a burst does not strictly guarantee one call overall. A stale answer also hides configuration errors, such as a revoked API key, for up to 24 hours; check the logs.

## Tests

```bash
npm test
```

The tests replace `fetch` with fakes, so they need no network or API key.
