// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import http from 'node:http'
import { buildTargetUrl } from '../../server/urlAllowlist.js'
import { requestClientToken } from '../../server/oauthToken.js'

const HOST = 'https://t1.it-cpi.cfapps.eu10.hana.ondemand.com'

describe('buildTargetUrl', () => {
  it('joins with or without a leading slash', () => {
    expect(buildTargetUrl(HOST, 'http/orders')).toBe(HOST + '/http/orders')
    expect(buildTargetUrl(HOST + '/', '/http/orders?a=1')).toBe(HOST + '/http/orders?a=1')
  })
  it('never lets the path change the host', () => {
    for (const p of ['.evil.com/x', '@evil.com/x', '//evil.com/x', '\\\\evil.com', ':8443/x', 'https://evil.com']) {
      const url = buildTargetUrl(HOST, p)
      expect(url === null || new URL(url).origin === HOST, `${p} → ${url}`).toBe(true)
    }
  })
  it('rejects hosts off the allowlist or carrying credentials', () => {
    expect(buildTargetUrl('https://evil.com', '/x')).toBeNull()
    expect(buildTargetUrl('https://u:p@a.sap.com', '/x')).toBeNull()
    expect(buildTargetUrl('nonsense', '/x')).toBeNull()
  })
})

describe('requestClientToken', () => {
  let server, base
  const seen = []
  beforeAll(() => new Promise(done => {
    server = http.createServer((req, res) => {
      seen.push(req.url); req.resume()
      if (req.url === '/redir') { res.writeHead(307, { location: '/stolen' }); return res.end() }
      res.setHeader('content-type', 'application/json')
      res.end('{"access_token":"T","expires_in":60}')
    }).listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; done() })
  }))
  afterAll(() => new Promise(done => server.close(done)))

  it('returns the token', async () => {
    expect((await requestClientToken({ tokenUrl: base + '/ok', clientId: 'c', clientSecret: 's' })).access_token).toBe('T')
  })
  it('does not follow a redirect with the secret', async () => {
    await expect(requestClientToken({ tokenUrl: base + '/redir', clientId: 'c', clientSecret: 's' })).rejects.toThrow(/redirected/)
    expect(seen).not.toContain('/stolen')
  })
  it('refuses a host off the allowlist', async () => {
    await expect(requestClientToken({ tokenUrl: 'https://evil.com/token', clientId: 'c' })).rejects.toThrow(/allowlist/)
  })
})
