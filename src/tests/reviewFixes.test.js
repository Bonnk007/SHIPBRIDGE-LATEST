import { describe, it, expect } from 'vitest'
import { layOutFlow } from '../lib/flowLayout.js'
import { compareFlows } from '../lib/iflowCompare.js'
import { redactDesign, ALL_REDACTION_CATEGORIES } from '../lib/redaction.js'

it('flow diagram draws the edges parseIFlw produces', () => {
  const steps = Object.fromEntries(['a', 'b', 'c'].map(id => [id, { id, name: id, kind: 'X' }]))
  const l = layOutFlow({ steps, edges: [{ source: 'a', target: 'b' }, { source: 'b', target: 'c' }] })
  expect(l.edges).toHaveLength(2)
  const x = Object.fromEntries(l.nodes.map(n => [n.id, n.x]))
  expect(x.a < x.b && x.b < x.c).toBe(true)
})

describe('Compare sees every adapter property', () => {
  const flow = (address, raw) => ({
    edges: [],
    steps: { s: { id: 's', name: 'Pay', kind: 'ExternalCall', config: { adapterType: 'HTTP', address, rawProps: { httpAddressWithoutQuery: address, ...raw } } } },
  })
  const fields = (a, b) => compareFlows(a, b).adapters.flatMap(c => c.fields.map(f => f.field))

  it('reports a timeout change', () => {
    expect(fields(flow('https://x', { httpRequestTimeout: '60000' }), flow('https://x', { httpRequestTimeout: '10000' }))).toEqual(['httpRequestTimeout'])
  })
  it('reports an address change once', () => {
    expect(fields(flow('https://x'), flow('https://y'))).toEqual(['address'])
  })
  it('ignores regenerated metadata', () => {
    expect(fields(flow('https://x', { cmdVariantUri: '1' }), flow('https://x', { cmdVariantUri: '2' }))).toEqual([])
  })
})

it('design config is masked before it goes to AI', () => {
  const text = JSON.stringify(redactDesign({
    name: 'Set Headers',
    config: {
      address: 'https://bank.example.com/pay', credentialName: 'BANK_CRED',
      headerTable: '<row>topsecret</row>',
      headers: [{ name: 'Authorization', value: 'topsecret' }, { name: 'OrderType', value: 'A' }],
      rawProps: { httpRequestTimeout: '60000' },
    },
  }, ALL_REDACTION_CATEGORIES))
  for (const leak of ['bank.example.com', 'BANK_CRED', 'topsecret']) expect(text).not.toContain(leak)
  for (const kept of ['Set Headers', 'OrderType', '60000', '/pay']) expect(text).toContain(kept)
})
