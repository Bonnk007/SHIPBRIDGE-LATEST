import { useMemo, useState } from 'react'
import { checkFlow, flowTitle, healthReport, SEVERITIES } from '../lib/healthCheck.js'
import { deferRevoke } from '../lib/downloadUtils.js'

const COLOR = { critical: 'var(--red)', high: 'var(--red)', medium: 'var(--amber2)', low: 'var(--text2)' }
const scoreColor = (n) => n >= 85 ? 'var(--green)' : n >= 60 ? 'var(--amber2)' : 'var(--red)'
const card = { background: 'var(--bg2)', border: '1px solid var(--border)', borderRadius: 8 }

function UploadButton({ onUpload, primary, children }) {
  return (
    <label className={`btn btn-sm ${primary ? 'btn-primary' : 'btn-ghost'}`} style={{ cursor: 'pointer' }}>
      {children}
      <input type="file" accept=".zip" multiple hidden onChange={e => { onUpload(e.target.files); e.target.value = '' }} />
    </label>
  )
}

export default function HealthCheck({ registry, onUpload }) {
  const results = useMemo(
    () => [...registry.values()].map(flow => ({ flow, ...checkFlow(flow) })), [registry])
  const [selId, setSelId] = useState(null)
  const current = results.find(r => r.flow.id === selId) || results[0]

  if (!current) {
    return (
      <div style={{ flex: 1, maxWidth: 560, margin: '60px auto', padding: '0 20px', textAlign: 'center' }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, margin: '0 0 8px' }}>Health Check</h1>
        <p style={{ fontSize: 14.5, color: 'var(--text2)', margin: '0 0 18px' }}>
          Upload an iFlow ZIP to find missing error handling, fixed passwords, hardcoded URLs and more.
          It runs in your browser and doesn't use AI.
        </p>
        <UploadButton onUpload={onUpload} primary>Upload iFlow ZIP</UploadButton>
      </div>
    )
  }

  function download() {
    const url = URL.createObjectURL(new Blob([healthReport(current.flow, current)], { type: 'text/markdown' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `health-check-${flowTitle(current.flow).replace(/[^\w.-]+/g, '_')}.md`
    a.click()
    deferRevoke(url)
  }

  return (
    <div style={{ flex: 1, overflow: 'auto', padding: '24px 28px 90px' }}>
      <div style={{ maxWidth: 920, margin: '0 auto' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 18 }}>
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0, flex: 1 }}>Health Check</h1>
          <UploadButton onUpload={onUpload}>+ iFlow</UploadButton>
          <button className="btn btn-ghost btn-sm" onClick={download}>⬇ Report</button>
        </div>

        {results.length > 1 && (
          <div style={{ ...card, overflow: 'hidden', marginBottom: 18 }}>
            {results.map(r => {
              const active = r === current
              return (
                <button key={r.flow.id} onClick={() => setSelId(r.flow.id)} aria-pressed={active} style={{
                  display: 'flex', alignItems: 'center', gap: 12, width: '100%', padding: '9px 16px', border: 'none',
                  borderBottom: '1px solid var(--border)', background: active ? 'var(--blue-bg)' : 'transparent',
                  color: 'var(--text)', cursor: 'pointer', fontFamily: 'inherit', fontSize: 14, textAlign: 'left',
                }}>
                  <span style={{ flex: 1, minWidth: 0, fontWeight: active ? 600 : 400, overflowWrap: 'anywhere' }}>{flowTitle(r.flow)}</span>
                  <span style={{ fontWeight: 700, color: scoreColor(r.score) }}>{r.score}</span>
                </button>
              )
            })}
          </div>
        )}

        <div style={{ ...card, padding: '18px 20px', marginBottom: 18, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 20 }}>
          <div style={{ fontSize: 46, fontWeight: 300, lineHeight: 1, color: scoreColor(current.score) }}>
            {current.score}<span style={{ fontSize: 16, color: 'var(--text3)' }}> / 100</span>
          </div>
          <div style={{ flex: '1 1 240px', minWidth: 0 }}>
            <div style={{ fontSize: 16, fontWeight: 600, overflowWrap: 'anywhere' }}>{flowTitle(current.flow)}</div>
            <div style={{ fontSize: 13.5, color: 'var(--text2)' }}>
              {current.problems.length
                ? `${current.problems.length} of ${current.problems.length + current.passed.length} checks need attention`
                : 'All checks passed'}
            </div>
          </div>
        </div>

        {current.problems.map(p => (
          <section key={p.id} style={{ ...card, padding: '14px 18px', marginBottom: 12 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 10 }}>
              <span style={{ fontSize: 12.5, fontWeight: 700, color: COLOR[p.severity] }}>{SEVERITIES[p.severity].label}</span>
              <h2 style={{ fontSize: 15.5, fontWeight: 600, margin: 0 }}>{p.title}</h2>
            </div>
            <p style={{ fontSize: 13.5, color: 'var(--text2)', margin: '4px 0 8px' }}>{p.why}</p>
            <ul style={{ listStyle: 'none', margin: '0 0 8px', padding: 0, fontSize: 13.5 }}>
              {p.findings.map((f, i) => (
                <li key={i} style={{ padding: '4px 0', borderTop: '1px solid var(--border)', overflowWrap: 'anywhere' }}>
                  <strong>{f.where}</strong> <span style={{ color: 'var(--text2)' }}>{f.detail}</span>
                </li>
              ))}
            </ul>
            <div style={{ fontSize: 13.5 }}><strong>Fix:</strong> {p.fix}</div>
          </section>
        ))}

        {current.passed.length > 0 && (
          <details style={{ ...card, padding: '12px 18px', fontSize: 13.5 }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{current.passed.length} checks passed</summary>
            <ul style={{ margin: '8px 0 0', padding: 0, listStyle: 'none', color: 'var(--text2)' }}>
              {current.passed.map(p => <li key={p.id} style={{ padding: '3px 0' }}>✓ {p.title}</li>)}
            </ul>
          </details>
        )}
        <p style={{ fontSize: 12.5, color: 'var(--text3)', marginTop: 14 }}>
          These are fixed rules, so a high score is not a guarantee. Review the iFlow before you deploy.
        </p>
      </div>
    </div>
  )
}
