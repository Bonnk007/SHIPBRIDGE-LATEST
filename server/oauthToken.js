// OAuth2 client_credentials request, shared by Live Trigger and Real Trace so
// both get the same protection of the client secret.
import { isAllowedUrl } from './urlAllowlist.js'

const fail = (message, status) => Object.assign(new Error(message), { status })

export async function requestClientToken({ tokenUrl, clientId, clientSecret }) {
  if (!isAllowedUrl(tokenUrl)) throw fail('Token URL is not on the allowlist (must be https:// on an allowed host)', 400)
  const { default: fetch } = await import('node-fetch')
  const r = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: clientId,
      client_secret: clientSecret || '',
    }).toString(),
    // This body contains client_secret, and node-fetch re-sends the body on a
    // 307/308. A redirect off the allowlisted host would hand the secret to
    // wherever it points, so surface the redirect instead of following it.
    redirect: 'manual',
  })
  if (r.status >= 300 && r.status < 400) {
    throw fail(`Token URL redirected (HTTP ${r.status}). Point ShipBridge at the final token endpoint directly.`, 502)
  }
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw fail(data.error_description || data.error || `Token request failed (HTTP ${r.status})`, r.status)
  return data
}
