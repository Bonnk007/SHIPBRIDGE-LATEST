// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'
import { createAccessGate } from '../../server/accessGate.js'

let clock, gate
const call = (key, { ip = '1.1.1.1', path = '/x' } = {}) => {
  const out = { status: 200, headers: {} }
  const res = {
    setHeader: (k, v) => { out.headers[k] = v },
    status: (s) => { out.status = s; return res },
    json: (b) => { out.body = b; return res },
  }
  gate({ path, ip, headers: key ? { 'x-shipbridge-key': key } : {} }, res, () => { out.passed = true })
  return out
}
beforeEach(() => {
  clock = 1_000_000
  gate = createAccessGate({ password: 'right', maxWrong: 3, windowMs: 60_000, now: () => clock })
})

describe('access gate', () => {
  it('lets the right key and /health through', () => {
    expect(call('right').passed).toBe(true)
    expect(call(null, { path: '/health' }).passed).toBe(true)
  })
  it('refuses wrong and missing keys', () => {
    expect(call('nope').status).toBe(401)
    expect(call(null).status).toBe(401)
  })
  it('blocks after the limit, even with the right key, then recovers', () => {
    for (let i = 0; i < 3; i++) expect(call('nope').status).toBe(401)
    const blocked = call('right')
    expect(blocked.status).toBe(429)
    expect(blocked.passed).toBeUndefined()
    expect(blocked.headers['Retry-After']).toBe('60')
    clock += 60_001
    expect(call('right').passed).toBe(true)
  })
  it('does not count page loads without a key', () => {
    for (let i = 0; i < 20; i++) call(null)
    expect(call('right').passed).toBe(true)
  })
  it('blocks one address without affecting another', () => {
    for (let i = 0; i < 3; i++) call('nope')
    expect(call('right', { ip: '2.2.2.2' }).passed).toBe(true)
  })
})
