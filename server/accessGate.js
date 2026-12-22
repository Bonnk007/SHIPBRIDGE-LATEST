// Express middleware for the deployment access key, with a limit on wrong
// guesses. The API rate limiter runs after this gate, so without its own limit
// a script could try keys forever.
import { createHash, timingSafeEqual } from 'crypto'

const digest = (s) => createHash('sha256').update(String(s)).digest()

export function createAccessGate({ password, maxWrong = 10, windowMs = 15 * 60_000, now = Date.now }) {
  const expected = digest(password)
  const wrong = new Map()   // ip -> timestamps of wrong keys inside the window

  const recent = (ip) => {
    const live = (wrong.get(ip) || []).filter(t => now() - t < windowMs)
    if (live.length) wrong.set(ip, live); else wrong.delete(ip)
    return live
  }

  function gate(req, res, next) {
    if (req.path === '/health') return next()
    const ip = req.ip || 'unknown'
    const supplied = req.headers['x-shipbridge-key']

    // Blocked callers are refused even with the right key; otherwise the reply
    // would still tell a guessing script when it had found it.
    const hits = recent(ip)
    if (hits.length >= maxWrong) {
      const retryAfter = Math.max(1, Math.ceil((hits[0] + windowMs - now()) / 1000))
      res.setHeader('Retry-After', String(retryAfter))
      return res.status(429).json({
        error: `Too many wrong access keys. Try again in ${Math.ceil(retryAfter / 60)} min.`,
        code: 'KEY_ATTEMPTS',
      })
    }

    if (supplied && timingSafeEqual(digest(supplied), expected)) return next()
    // No key at all is a first page load, not a guess.
    if (supplied) wrong.set(ip, [...hits, now()])
    res.status(401).json({ error: 'Access key required', code: 'UNAUTHORIZED' })
  }

  gate.sweep = () => { for (const ip of [...wrong.keys()]) recent(ip) }
  return gate
}
