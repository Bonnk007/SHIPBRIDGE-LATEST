import { describe, it, expect } from 'vitest'
import { parseIFlw } from '../lib/parser.js'
import { checkFlow, healthReport, RULES } from '../lib/healthCheck.js'

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const ext = (props) => `<bpmn2:extensionElements>${Object.entries(props).map(([k, v]) =>
  `<ifl:property><key>${k}</key><value>${esc(v)}</value></ifl:property>`).join('')}</bpmn2:extensionElements>`
const row = (name, value, type = 'constant') =>
  `<row><cell id='Action'>Create</cell><cell id='Type'>${type}</cell><cell id='Value'>${value}</cell><cell id='Name'>${name}</cell></row>`

// A flow through the real parser. `receiver` sets the HTTP adapter's properties.
function flow({ receiver = {}, headers = '', scripts = { 'a.groovy': 'return message' }, handler = true, defaultRoute = true,
  scriptRef = 'a.groovy', stepName = 'Build Order', mmaps = {}, mapping = '' } = {}) {
  const xml = `<bpmn2:definitions xmlns:bpmn2="b" xmlns:ifl="i"><bpmn2:collaboration id="C">
    <bpmn2:messageFlow id="M1" name="HTTP" sourceRef="Call" targetRef="P2">${ext({
      ComponentType: 'HTTP', direction: 'Receiver', httpAddressWithoutQuery: 'https://{{Host}}/pay',
      authenticationMethod: 'Basic', credentialName: 'BANK_CRED', httpRequestTimeout: '60000', ...receiver })}</bpmn2:messageFlow>
    </bpmn2:collaboration><bpmn2:process id="P">
    <bpmn2:startEvent id="S" name="Start">${ext({ activityType: 'StartEvent' })}</bpmn2:startEvent>
    <bpmn2:callActivity id="CM" name="Set Headers">${ext({ activityType: 'Enricher', headerTable: headers })}</bpmn2:callActivity>
    <bpmn2:callActivity id="G" name="${stepName}">${ext({ activityType: 'Script', script: scriptRef })}</bpmn2:callActivity>
    ${mapping && `<bpmn2:callActivity id="MM" name="Map Order">${ext({ activityType: 'Mapping', mappingname: mapping, mappinguri: `dir://mmap/src/main/resources/mapping/${mapping}.mmap` })}</bpmn2:callActivity>`}
    <bpmn2:exclusiveGateway id="R" name="Route by type">${ext({ activityType: 'ExclusiveGateway' })}</bpmn2:exclusiveGateway>
    <bpmn2:serviceTask id="Call" name="Pay Bank">${ext({ activityType: 'ExternalCall' })}</bpmn2:serviceTask>
    <bpmn2:endEvent id="E" name="End">${ext({ activityType: 'EndEvent' })}</bpmn2:endEvent>
    ${handler ? `<bpmn2:subProcess id="X" name="Handle errors">${ext({ activityType: 'ErrorEventSubProcessTemplate' })}</bpmn2:subProcess>` : ''}
    <bpmn2:sequenceFlow id="1" sourceRef="R" targetRef="Call"><bpmn2:conditionExpression>a = 1</bpmn2:conditionExpression></bpmn2:sequenceFlow>
    <bpmn2:sequenceFlow id="2" sourceRef="R" targetRef="E">${defaultRoute ? '' : '<bpmn2:conditionExpression>a = 2</bpmn2:conditionExpression>'}</bpmn2:sequenceFlow>
    </bpmn2:process></bpmn2:definitions>`
  return { ...parseIFlw(xml, 'Orders', scripts, {}, mmaps), scriptContents: scripts }
}
const failed = (opts) => checkFlow(flow(opts)).problems.map(p => p.id)
const script = (code) => failed({ scripts: { 'a.groovy': code } })

it('a well-built flow passes everything', () => {
  const r = checkFlow(flow())
  expect(r.problems).toEqual([])
  expect(r.score).toBe(100)
  expect(r.passed).toHaveLength(RULES.length)
})

describe('each rule finds its problem and nothing else', () => {
  it.each([
    ['no-exception-handling', { handler: false }],
    ['router-no-default', { defaultRoute: false }],
    ['hardcoded-url', { receiver: { httpAddressWithoutQuery: 'https://bank.com/pay' } }],
    ['no-receiver-auth', { receiver: { authenticationMethod: 'None' } }],
    ['no-timeout', { receiver: { httpRequestTimeout: '' } }],
    ['unused-files', { scripts: { 'a.groovy': 'return message', 'old.groovy': 'return message' } }],
    ['missing-script', { scriptRef: 'gone.groovy', scripts: {} }],
    ['default-names', { stepName: 'Groovy Script 2' }],
    ['hardcoded-secret', { headers: row('X-API-Key', 'abcd1234') }],
    ['payload-logging', { scripts: { 'a.groovy': 'log.addAttachmentAsString("p", body, "text/plain")' } }],
  ])('%s', (id, opts) => { expect(failed(opts)).toEqual([id]) })

  it('plain-http', () => {
    expect(failed({ receiver: { httpAddressWithoutQuery: 'http://{{Host}}/pay' } })).toEqual(['plain-http'])
    expect(failed({ receiver: { httpAddressWithoutQuery: 'http://{{Host}}/pay', proxyType: 'sapcc' } })).toEqual([])
  })
})

describe('secrets in scripts', () => {
  it.each([
    'def password = "hunter22"',
    'props.apiKey = \'abcd1234\'',
    'message.setHeader("Authorization", "Basic dXNlcjpwYXNz")',
    'message.setProperty("client_secret", "abcd1234")',
  ])('finds %s', (code) => { expect(script(code)).toEqual(['hardcoded-secret']) })

  it.each([
    'def passwordAlias = "BANK_CRED"',
    'def password = credential.getPassword()',
    'def password = "${header.pwd}"',
    'if (password == "none") return',
    '// def password = "hunter22"',
    '/* password = "hunter22" */',
    'message.setHeader("X-CSRF-Token", "Fetch")',
  ])('ignores %s', (code) => { expect(script(code)).toEqual([]) })
})

it('a header that names a credential alias, or is dynamic, is not a secret', () => {
  expect(failed({ headers: row('CredentialName', 'BANK_CRED') + row('Token', '${property.token}', 'expression') })).toEqual([])
})

it('a mapping referenced by name counts as used', () => {
  expect(failed({ mapping: 'MM_Order', mmaps: { 'MM_Order.mmap': 'x' } })).toEqual([])
  expect(failed({ mmaps: { 'MM_Order.mmap': 'x' } })).toEqual(['unused-files'])
})

it('reports the location but never the secret', () => {
  const f = flow({ scripts: { 'a.groovy': '\ndef password = "hunter22"' }, headers: row('X-API-Key', 'abcd1234') })
  const md = healthReport(f)
  expect(md).toContain('a.groovy, line 2')
  expect(md).not.toMatch(/hunter22|abcd1234/)
})

it('score never goes below zero and repeats cost less', () => {
  const one = checkFlow(flow({ scripts: { 'a.groovy': 'def pwd = "aaaa1"' } })).score
  const two = checkFlow(flow({ scripts: { 'a.groovy': 'def pwd = "aaaa1"\ndef secret = "bbbb2"' } })).score
  expect(one).toBe(75)
  expect(two).toBeGreaterThan(50)
  expect(two).toBeLessThan(one)
})
