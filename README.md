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

## Tests

```bash
npm test
```

The tests replace `fetch` with fakes, so they need no network or API key.
