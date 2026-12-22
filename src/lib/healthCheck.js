// iFlow health check: fixed rules over the parsed iFlow. No AI and no tenant.
// Every finding points at something read from the ZIP. Secret values are never
// included in a finding, only where they were found.
import { isSensitiveKey } from './redaction.js'

export const SEVERITIES = {
  critical: { label: 'Critical', weight: 25 },
  high:     { label: 'High',     weight: 15 },
  medium:   { label: 'Medium',   weight: 7 },
  low:      { label: 'Low',      weight: 2 },
}

const isDynamic = (v) => /\$\{|\{\{/.test(v)       // expression or externalized parameter
const isUrl = (v) => /^https?:\/\//i.test(v)
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`

// ── Helpers over the parsed flow ──────────────────────────────────────────

const stepsOf = (flow) => Object.values(flow.steps || {})

function receivers(flow) {
  return (flow.adapterList || [])
    .filter(a => /receiver/i.test(a.direction || '') || (!/sender/i.test(a.direction || '') && flow.steps?.[a.sourceRef]))
    .map(a => ({ ...a, where: `${flow.steps?.[a.sourceRef]?.name || a.messageFlowName || 'Receiver'} (${a.adapterType})` }))
}

const isHttpFamily = (a) => /http|odata|soap|rest|successfactors/i.test(a.adapterType || '')
const isOnPremise = (a) => /sapcc|on-?premise/i.test(a.rawProps?.proxyType || '')

// Comments blanked, line numbers kept.
function codeLines(src) {
  return String(src || '')
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .split('\n')
    .map(l => l.replace(/(^|[^:"'])\/\/.*$/, '$1'))
}

function scanScripts(flow, test) {
  return Object.entries(flow.scriptContents || {}).flatMap(([name, src]) =>
    codeLines(src).flatMap((line, i) => {
      const detail = test(line)
      return detail ? [{ where: `${name}, line ${i + 1}`, detail }] : []
    }))
}

const SECRET_ASSIGN = /\b(\w*(?:password|passwd|pwd|secret|api_?key|access_?token|private_?key)\w*)\s*[:=]\s*(["'])([^"'$]{4,})\2/i
const SECRET_SET = /set(?:Header|Property)\(\s*["']([^"']+)["']\s*,\s*["']([^"'$]{4,})["']/
const AUTH_LITERAL = /["'](Basic|Bearer)\s+[A-Za-z0-9+/=._-]{8,}["']/
// Names of things that hold a secret, not the secret: `passwordAlias = "BANK_CRED"`.
const NAMES_A_SECRET = /(alias|name|header|property|param|field|url|key_?id)$/i
const CSRF = /csrf/i

function secretInLine(line) {
  const auth = line.match(AUTH_LITERAL)
  if (auth) return `Hardcoded ${auth[1]} authorization value`
  const assign = line.match(SECRET_ASSIGN)
  if (assign && !NAMES_A_SECRET.test(assign[1])) return `"${assign[1]}" is set to a fixed value`
  const set = line.match(SECRET_SET)
  if (set && isSensitiveKey(set[1]) && !CSRF.test(set[1]) && !NAMES_A_SECRET.test(set[1])) return `"${set[1]}" is set to a fixed value`
  return null
}

function constantRows(flow) {
  return stepsOf(flow).filter(s => s.kind === 'ContentModifier').flatMap(s =>
    [...(s.config?.headers || []), ...(s.config?.properties || [])]
      .filter(r => r.type === 'constant' && r.value && !isDynamic(r.value) && !/delete/i.test(r.action || ''))
      .map(r => ({ ...r, step: s.name })))
}

const DEFAULT_NAME = /^(groovy script|script|content modifier|message mapping|xslt mapping|router|filter|request reply|send|process call|general splitter|iterating splitter|gather|join|multicast|xml to json converter|json to xml converter)\s*\d+$/i

// ── Rules ─────────────────────────────────────────────────────────────────
// check(flow) returns [{ where, detail }], one entry per problem found.

export const RULES = [
  {
    id: 'hardcoded-secret', severity: 'critical', title: 'Passwords or tokens written in the iFlow',
    why: 'Anyone who can open or export the iFlow can read them.',
    fix: 'Store them in Security Material and read them by alias, using a credential name or SecureStoreService.',
    check: (flow) => [
      ...scanScripts(flow, secretInLine),
      ...constantRows(flow)
        .filter(r => isSensitiveKey(r.name) && !CSRF.test(r.name) && !NAMES_A_SECRET.test(r.name) && !/credential/i.test(r.name))
        .map(r => ({ where: r.step, detail: `"${r.name}" is set to a fixed value` })),
    ],
  },
  {
    id: 'no-exception-handling', severity: 'high', title: 'No exception handling',
    why: 'When a step fails, nobody is notified and the sender gets a generic error.',
    fix: 'Add an Exception Subprocess that logs the error and alerts someone or returns a clear response.',
    check: (flow) => stepsOf(flow).some(s => s.kind === 'ErrorSubProcess' || s.kind === 'ErrorStart')
      ? [] : [{ where: 'Whole iFlow', detail: 'No Exception Subprocess found' }],
  },
  {
    id: 'plain-http', severity: 'high', title: 'Unencrypted http:// receiver',
    why: 'Data and credentials travel in clear text.',
    fix: 'Use https://. Virtual hosts reached through Cloud Connector are not flagged.',
    check: (flow) => receivers(flow)
      .filter(a => /^http:\/\//i.test(a.address || '') && !isOnPremise(a))
      .map(a => ({ where: a.where, detail: a.address })),
  },
  {
    id: 'hardcoded-url', severity: 'medium', title: 'Hardcoded URLs',
    why: 'Someone has to edit the iFlow for each move between DEV, QA and PROD.',
    fix: 'Externalize the address as a parameter, for example {{ReceiverHost}}.',
    check: (flow) => [
      ...receivers(flow).filter(a => isUrl(a.address || '') && !isDynamic(a.address)).map(a => ({ where: a.where, detail: a.address })),
      ...constantRows(flow).filter(r => isUrl(r.value)).map(r => ({ where: r.step, detail: `"${r.name}" = ${r.value}` })),
      ...scanScripts(flow, l => /(?:new\s+URL|Http(?:Get|Post|Put|Patch|Delete))\s*\(\s*["']https?:\/\//.test(l) ? 'Calls a fixed URL' : null),
    ],
  },
  {
    id: 'no-receiver-auth', severity: 'medium', title: 'Receiver called without authentication',
    why: 'Fine for a public API, but usually a missed setting.',
    fix: 'Confirm it is intended, or set an authentication method and credential name.',
    check: (flow) => receivers(flow)
      .filter(a => isHttpFamily(a) && /^none$/i.test(a.authMethod || a.rawProps?.authentication || ''))
      .map(a => ({ where: a.where, detail: 'Authentication is set to None' })),
  },
  {
    id: 'router-no-default', severity: 'medium', title: 'Router without a default route',
    why: 'A message that matches no condition fails.',
    fix: 'Mark one route as the default.',
    check: (flow) => stepsOf(flow).filter(s => s.kind === 'Router').flatMap(s => {
      const out = (flow.edges || []).filter(e => e.source === s.id)
      return out.length > 1 && out.every(e => e.condition)
        ? [{ where: s.name, detail: `All ${out.length} routes have a condition` }] : []
    }),
  },
  {
    id: 'missing-script', severity: 'medium', title: 'Script not found in the ZIP',
    why: 'The step will fail unless the script comes from somewhere else.',
    fix: 'Check the script name, or re-export the iFlow.',
    check: (flow) => stepsOf(flow)
      .filter(s => s.kind === 'GroovyScript' && s.config?.scriptRef && !s.config.scriptBundleId && s.config.scriptMatch !== 'exact')
      .map(s => ({ where: s.name, detail: s.config.scriptRef })),
  },
  {
    id: 'payload-logging', severity: 'medium', title: 'Script saves payloads to the message log',
    why: 'It fills tenant storage and can expose business data to anyone with monitoring access.',
    fix: 'Remove it, or switch it on only through a debug parameter.',
    check: (flow) => scanScripts(flow, l => /\.addAttachmentAsString\s*\(/.test(l) ? 'Adds an attachment to the message log' : null),
  },
  {
    id: 'no-timeout', severity: 'low', title: 'No timeout set on a receiver',
    why: 'The adapter default applies, which may be too long or too short for this call.',
    fix: 'Set the timeout on purpose, based on how long the receiver normally takes.',
    check: (flow) => receivers(flow)
      .filter(a => isHttpFamily(a) && !Object.entries(a.rawProps || {}).some(([k, v]) => /time_?out/i.test(k) && String(v).trim()))
      .map(a => ({ where: a.where, detail: 'No timeout value in the adapter settings' })),
  },
  {
    id: 'unused-files', severity: 'low', title: 'Unused scripts or mappings',
    why: 'They confuse the next person and get shipped for no reason.',
    fix: 'Delete them, after checking that no message mapping uses the script as a custom function.',
    check: (flow) => {
      const refs = []
      const collect = (v) => {
        if (typeof v === 'string') refs.push(v)
        else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) {
          if (k !== 'preview' && k !== 'xsltContent' && k !== 'availableScripts' && k !== 'scriptMatchName') collect(x)
        }
      }
      stepsOf(flow).forEach(s => collect(s.config))
      const used = (file) => {
        const stem = file.replace(/\.[^.]+$/, '')
        return refs.some(r => r === stem || r.endsWith('/' + stem) || r === file || r.endsWith('/' + file))
      }
      const b = flow.bundled || {}
      return [...(b.scripts || []), ...(b.xslts || []), ...(b.mappings || [])]
        .filter(f => !used(f)).map(f => ({ where: f, detail: 'No step uses this file' }))
    },
  },
  {
    id: 'default-names', severity: 'low', title: 'Steps with default names',
    why: 'Names like "Content Modifier 3" make traces hard to read.',
    fix: 'Rename them to say what they do.',
    check: (flow) => stepsOf(flow).filter(s => DEFAULT_NAME.test((s.name || '').trim())).map(s => ({ where: s.name, detail: s.kind })),
  },
]

// CPI names the main process "Integration Process" by default, which says nothing
// in a list of flows, so use the artifact name unless the flow was named.
export const flowTitle = (flow) =>
  /^integration process\b/i.test(flow.name || '') && flow.iflwName ? flow.iflwName : flow.name

/**
 * Run every rule. The score starts at 100. A rule that fails costs its weight,
 * plus a quarter of it for each further finding, up to double.
 */
export function checkFlow(flow) {
  const problems = [], passed = []
  let lost = 0
  for (const { check, ...rule } of RULES) {
    const findings = check(flow)
    if (!findings.length) { passed.push(rule); continue }
    const { weight } = SEVERITIES[rule.severity]
    lost += Math.min(weight * 2, weight * (1 + (findings.length - 1) / 4))
    problems.push({ ...rule, findings })
  }
  const order = Object.keys(SEVERITIES)
  problems.sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity))
  return { score: Math.max(0, Math.round(100 - lost)), problems, passed }
}

export function healthReport(flow, result = checkFlow(flow)) {
  const L = [`# Health Check: ${flowTitle(flow)}`, '', `**Score: ${result.score} / 100**`, '',
    `${plural(result.problems.length, 'check')} failed, ${result.passed.length} passed.`, '']
  for (const p of result.problems) {
    L.push(`## ${SEVERITIES[p.severity].label}: ${p.title}`, '', p.why, '', `**Fix:** ${p.fix}`, '')
    p.findings.forEach(f => L.push(`- ${f.where}: ${f.detail}`))
    L.push('')
  }
  if (result.passed.length) L.push('## Passed', '', ...result.passed.map(p => `- ${p.title}`), '')
  L.push('_Fixed rules over the exported iFlow. A high score is not a guarantee; review before you deploy._', '')
  return L.join('\n')
}
