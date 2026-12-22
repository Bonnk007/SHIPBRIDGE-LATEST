# v48.29.0 — review fixes

Test baseline 309 → 331.

## Security

- **Real Trace no longer calls AI by itself.** Selecting a failed step used to
  start an explanation, unmasked if Share-safe was off. AI now runs only on
  Explain, and trace data, iFlow config and the question are always masked.
- **Live Trigger's token request no longer follows redirects,** which could carry
  `client_secret` to another host. Both token callers now share
  `server/oauthToken.js`.
- **An endpoint path can no longer change the host.** `buildTargetUrl` joins host
  and path and re-checks the origin. Paths without a leading `/` now work.
- Updated vulnerable runtime packages; `qs` is pinned through `overrides`.

## Correctness

- **Compare reports every adapter property** (timeout, proxy, retries, ...), not
  only the few flattened fields.
- **The iFlow structure diagram draws its connections.**
- **Converter:** XML attributes are kept as `@name` (and `#text`), CSV output is
  quoted and includes every column, JSON arrays and CSV headers with spaces give
  valid XML, Unescape decodes once.
- **Spec Builder** no longer fills in "JSON" as the format of any HTTP adapter.

## Other

- Pages stack on phones and the sidebar starts collapsed there.
- Converter functions moved to `src/lib/converterCore.js` and the diagram layout to
  `src/lib/flowLayout.js`, so tests import the real code.

## Behaviour to know about

XML → JSON output now contains `@` keys where the XML has attributes.
