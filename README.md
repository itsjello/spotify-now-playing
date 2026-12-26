# Last played

`netlify/functions/last-played.js` fetches the latest Last.fm track for `https://itsjello.github.io`.

Proposed behavior is not implemented yet. Responses should include JSON and the current site's CORS headers.

| Last.fm outcome | Current behavior | Proposed behavior |
| --- | --- | --- |
| Network failure | Uncaught rejection. | `502`, generic error. |
| Request/body hangs | No application timeout. | Abort after 3 seconds; `504`. |
| HTTP error | Logs raw body and forwards status; body-read failure is uncaught. | `502`, generic error. |
| Rate limit (HTTP `429` or Last.fm code `29`) | Forwards HTTP error; error in HTTP `200` is treated as empty history. | `503`, bounded `Retry-After`. |
| Other error in HTTP `200` | Treated as empty history when `recenttracks` is absent. | `502`, generic error. |
| Invalid JSON | Uncaught parsing failure. | `502`, generic error. |
| Missing/malformed fields | May throw, omit fields, or report empty history. | `502` for invalid structure or missing name/artist; empty strings for absent optional fields. |
| Valid empty history | `200`, `playing: false`, no track. | Keep current behavior. |
