# Last played

`netlify/functions/last-played.js` fetches the latest Last.fm track for `https://itsjello.github.io`.

Proposed behavior is not implemented yet. JSON responses should include the current site's CORS headers. A timeout should always return `504`, whether it happens during the request or while reading the body.

| Last.fm outcome | Current behavior | Proposed behavior |
| --- | --- | --- |
| Network failure (`fetch` throws, not a timeout) | Uncaught rejection; no application-controlled error response. | `502`, generic error. |
| Request or body hangs | No application timeout. | Abort after 3 seconds, covering both the request and reading the body; `504`, generic error. |
| Other HTTP errors, including an invalid API key | Logs raw body and forwards status; body-read failure is uncaught. | `502`, generic error. |
| Rate limit (HTTP `429` or Last.fm code `29`) | Forwards HTTP error status; error in HTTP `200` is treated as empty history. | `503` with `Retry-After`, exposed via `Access-Control-Expose-Headers`. Values are clamped to 30–300 seconds; 60 if Last.fm provides none or an invalid value. |
| Other error in HTTP `200` | Treated as empty history when `recenttracks` is absent. | `502`, generic error. |
| Invalid JSON | Uncaught parsing failure. | `502`, generic error. |
| Invalid structure, or missing track name or artist | May throw, omit fields, or report empty history. | `502`, generic error. |
| Missing optional fields (album, image, URL) | Missing `album` or `image` throws; missing `url` is omitted. | `200` with empty strings for those fields. |
| Valid empty history | `200`, `playing: false`, no track. | Keep current behavior. |
