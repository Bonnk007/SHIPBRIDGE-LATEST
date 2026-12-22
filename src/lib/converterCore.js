// Pure conversion functions behind the Converter page. Kept out of the component
// so tests can import the real code.
import yaml from 'js-yaml'

// ── XML ────────────────────────────────────────────────────────────────────
export function prettyXML(xml) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  const err = doc.querySelector('parsererror')
  if (err) throw new Error(err.textContent.split('\n')[0])
  let ind = 0
  return new XMLSerializer().serializeToString(doc)
    .replace(/></g,'>\n<').split('\n').map(line => {
      const t = line.trim()
      if (t.startsWith('</')) ind = Math.max(0, ind - 1)
      const out = '  '.repeat(ind) + t
      if (t.startsWith('<') && !t.startsWith('</') && !t.startsWith('<?') && !t.startsWith('<!') && !t.endsWith('/>') && !t.match(/<.*>.*<\/.*>/)) ind++
      return out
    }).join('\n')
}
export function minifyXML(xml) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  if (doc.querySelector('parsererror')) throw new Error('Invalid XML')
  return new XMLSerializer().serializeToString(doc).replace(/>\s+</g,'><')
}
export function validateXML(xml) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  const err = doc.querySelector('parsererror')
  if (err) return { ok:false, msg: err.textContent.split('\n')[0] }
  return { ok:true, msg:`Valid XML — ${doc.querySelectorAll('*').length} elements` }
}
// Attributes become "@name" keys, and the text of an element that also has
// attributes or children becomes "#text". An element with text only stays a
// plain string. jsonToXML reads the same convention, so data survives both ways.
export function xmlToJSON(xml) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  if (doc.querySelector('parsererror')) throw new Error('Invalid XML')
  function node(n) {
    const obj = {}
    for (const a of n.attributes) obj['@' + a.name] = a.value
    let text = ''
    for (const c of n.childNodes) {
      if (c.nodeType === 3 || c.nodeType === 4) { text += c.nodeValue; continue }
      if (c.nodeType !== 1) continue
      const k = c.tagName, v = node(c)
      if (Object.hasOwn(obj, k)) { if (!Array.isArray(obj[k])) obj[k] = [obj[k]]; obj[k].push(v) }
      else obj[k] = v
    }
    text = text.trim()
    if (!Object.keys(obj).length) return text || null
    if (text) obj['#text'] = text
    return obj
  }
  return JSON.stringify(node(doc.documentElement), null, 2)
}
// XML element names cannot start with a digit or contain most punctuation
// (XML 1.0 §2.3 Name). JSON keys like "3" or "12184" produce invalid XML
// unless sanitized — CPI will reject them at import. Prefix digit-starting
// keys with an underscore and replace disallowed characters, matching what
// the built-in JSON-to-XML converters do.
export function xmlSafeName(name) {
  let n = String(name).replace(/[^A-Za-z0-9_.\-]/g, '_')
  if (!n) n = '_'
  if (/^[0-9.\-]/.test(n)) n = '_' + n
  return n
}

// Tag or attribute name. A prefix is kept only when its xmlns declaration is in
// scope; an undeclared prefix would make the document unparseable.
function qualifiedName(name, prefixes) {
  const m = /^([A-Za-z_][\w.\-]*):([A-Za-z_][\w.\-]*)$/.exec(name)
  return m && prefixes.has(m[1]) ? name : xmlSafeName(name)
}

export function jsonToXML(jsonStr, root='root') {
  const obj = JSON.parse(jsonStr)
  const pad = (d) => '  '.repeat(d)
  const isScalar = (v) => v === null || typeof v !== 'object'
  function conv(o, tag, depth, scope) {
    if (Array.isArray(o)) return o.map(i => conv(i, tag, depth, scope)).join('\n')
    const isObj = o !== null && typeof o === 'object'
    const entries = isObj ? Object.entries(o) : []
    const attrs = entries.filter(([k, v]) => k.length > 1 && k.startsWith('@') && isScalar(v))
    const prefixes = new Set(scope)
    for (const [k] of attrs) if (k.startsWith('@xmlns:')) prefixes.add(k.slice(7))
    const attrText = attrs.map(([k, v]) => {
      const name = k.slice(1)
      const safe = /^xmlns:[A-Za-z_][\w.\-]*$/.test(name) ? name : qualifiedName(name, prefixes)
      return ` ${safe}="${escXml(String(v ?? ''))}"`
    }).join('')
    const t = qualifiedName(tag, prefixes)
    const open = `${pad(depth)}<${t}${attrText}`
    if (o === null || o === undefined) return `${open}/>`
    if (!isObj) return `${open}>${escXml(String(o))}</${t}>`
    const text = isScalar(o['#text']) && o['#text'] != null ? escXml(String(o['#text'])) : ''
    const kids = entries.filter(e => !attrs.includes(e) && !(e[0] === '#text' && isScalar(e[1])))
    if (!kids.length && text) return `${open}>${text}</${t}>`
    const inner = kids.map(([k, v]) => conv(v, k, depth + 1, prefixes)).filter(Boolean)
    if (text) inner.unshift(pad(depth + 1) + text)
    return `${open}>\n${inner.join('\n')}\n${pad(depth)}</${t}>`
  }
  // XML allows one root element, so a top-level array needs a wrapper.
  const top = Array.isArray(obj) ? { item: obj } : obj
  return `<?xml version="1.0" encoding="UTF-8"?>\n` + conv(top, root, 0, ['xml'])
}
export const escXml = s => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')
export const unescXml = s => s.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&')  // &amp; last, or &amp;lt; is decoded twice

// ── XSD generation ─────────────────────────────────────────────────────────
//
// Infer an XSD schema from a sample payload. This solves the SAP CPI pain
// point where developers paste sample XML into a mapping and need a .xsd to
// import — CPI has no built-in "sample → schema" step, so people use
// external websites or Notepad++ plugins today (see SAP Community blog
// "Graphical XSD Builder & XML To XSD Converter").
//
// The inference is deliberately loose — we build a starting-point schema
// the developer will tighten by hand. Every leaf is xs:string unless the
// text unambiguously looks numeric / boolean / date, in which case we pick
// the narrowest fitting built-in type. Repeated sibling elements become
// maxOccurs="unbounded" on the child. Optional siblings become minOccurs="0".

const XS_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/
const XS_DATE     = /^\d{4}-\d{2}-\d{2}$/
const XS_INT      = /^-?\d+$/
const XS_DECIMAL  = /^-?\d+\.\d+$/
const XS_BOOL     = /^(true|false)$/i

export function inferXsdType(samples) {
  const vals = samples.filter(v => v !== null && v !== undefined && v !== '')
  if (vals.length === 0) return 'xs:string'
  if (vals.every(v => XS_BOOL.test(v)))     return 'xs:boolean'
  if (vals.every(v => XS_INT.test(v)))      return 'xs:integer'
  if (vals.every(v => XS_INT.test(v) || XS_DECIMAL.test(v))) return 'xs:decimal'
  if (vals.every(v => XS_DATETIME.test(v))) return 'xs:dateTime'
  if (vals.every(v => XS_DATE.test(v)))     return 'xs:date'
  return 'xs:string'
}

// Walk one or more XML sample documents into a shape tree:
//   { children: Map<name, {samples, occurrences, node}>, textSamples: [...] }
// occurrences counts how many parent instances the child appeared in — an
// element seen in every parent is required, one seen sometimes is optional.
export function analyzeXmlNode(el, shape) {
  shape.instances = (shape.instances || 0) + 1
  const kids = [...el.children]
  const kidCountsThisParent = new Map()
  for (const kid of kids) {
    const name = kid.tagName
    kidCountsThisParent.set(name, (kidCountsThisParent.get(name) || 0) + 1)
    if (!shape.children) shape.children = new Map()
    if (!shape.children.has(name)) {
      shape.children.set(name, { instances: 0, maxInOneParent: 0, textSamples: [], childShape: null })
    }
    const child = shape.children.get(name)
    if (kid.children.length === 0) {
      // Leaf — collect text sample
      const text = (kid.textContent || '').trim()
      if (text) child.textSamples.push(text)
    } else {
      if (!child.childShape) child.childShape = {}
      analyzeXmlNode(kid, child.childShape)
    }
  }
  for (const [name, count] of kidCountsThisParent) {
    const child = shape.children.get(name)
    child.instances += 1                                    // seen in this parent
    if (count > child.maxInOneParent) child.maxInOneParent = count
  }
}

export function emitComplexType(shape, indent) {
  const pad = '  '.repeat(indent)
  const pad1 = '  '.repeat(indent + 1)
  const pad2 = '  '.repeat(indent + 2)
  if (!shape.children || shape.children.size === 0) return ''
  let out = `${pad}<xs:complexType>\n${pad1}<xs:sequence>\n`
  for (const [name, child] of shape.children) {
    const optional = child.instances < shape.instances ? ' minOccurs="0"' : ''
    const unbounded = child.maxInOneParent > 1 ? ' maxOccurs="unbounded"' : ''
    if (child.childShape) {
      out += `${pad2}<xs:element name="${xmlSafeName(name)}"${optional}${unbounded}>\n`
      out += emitComplexType(child.childShape, indent + 3)
      out += `${pad2}</xs:element>\n`
    } else {
      const type = inferXsdType(child.textSamples)
      out += `${pad2}<xs:element name="${xmlSafeName(name)}" type="${type}"${optional}${unbounded}/>\n`
    }
  }
  out += `${pad1}</xs:sequence>\n${pad}</xs:complexType>\n`
  return out
}

export function xmlToXSD(xml, targetNamespace) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  const err = doc.querySelector('parsererror')
  if (err) throw new Error(err.textContent.split('\n')[0])
  const root = doc.documentElement
  if (!root) throw new Error('XML has no root element')
  const shape = {}
  analyzeXmlNode(root, shape)
  // SAP CPI's Message Mapping import expects a schema with a single global
  // element and elementFormDefault="qualified" for reliable behaviour — see
  // SAP Community threads on XSD import issues. Adding a targetNamespace is
  // optional but recommended; passing it exposes xmlns and targetNamespace
  // together so the namespace prefix works inside CPI's mapping editor.
  const ns = targetNamespace || ''
  const nsAttr = ns
    ? ` targetNamespace="${escXml(ns)}" xmlns="${escXml(ns)}" elementFormDefault="qualified"`
    : ` elementFormDefault="qualified"`
  let out = `<?xml version="1.0" encoding="UTF-8"?>\n`
  out += `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema"${nsAttr}>\n`
  out += `  <xs:annotation>\n`
  out += `    <xs:documentation>Generated by ShipBridge from a sample payload. Type inference is a starting point — review restrictions, patterns and cardinalities before deploying.</xs:documentation>\n`
  out += `  </xs:annotation>\n`
  out += `  <xs:element name="${xmlSafeName(root.tagName)}">\n`
  out += emitComplexType(shape, 2)
  out += `  </xs:element>\n</xs:schema>\n`
  return out
}

// JSON → XSD reuses the XML pipeline: convert to XML first, then to XSD.
// This keeps one source of truth for shape inference and means both paths
// produce identical schemas from equivalent inputs.
export function jsonToXSD(jsonStr, root, targetNamespace) {
  const xml = jsonToXML(jsonStr, root || 'root')
  return xmlToXSD(xml, targetNamespace || '')
}


// ── CSV ─────────────────────────────────────────────────────────────────────
export function parseCSV(text, delim=',') {
  const rows=[];let row=[],field='',inQ=false,i=0
  while(i<text.length){
    const c=text[i]
    if(inQ){
      if(c==='"'&&text[i+1]==='"'){field+='"';i+=2;continue}
      if(c==='"'){inQ=false;i++;continue}
      field+=c
    }else{
      if(c==='"'){inQ=true;i++;continue}
      if(c===delim){row.push(field);field='';i++;continue}
      if(c==='\n'||(c==='\r'&&text[i+1]==='\n')){row.push(field);rows.push(row);row=[];field='';if(c==='\r')i++;i++;continue}
      field+=c
    }
    i++
  }
  if(field||row.length){row.push(field);rows.push(row)}
  return rows
}
export function csvToJSON(text,delim){
  const rows=parseCSV(text,delim);if(!rows.length)return'[]'
  const hdrs=rows[0]
  return JSON.stringify(rows.slice(1).filter(r=>r.some(f=>f.trim())).map(row=>{const o={};hdrs.forEach((h,i)=>{o[h.trim()]=row[i]?.trim()??''});return o}),null,2)
}
export function csvToXML(text,delim){
  const data=JSON.parse(csvToJSON(text,delim))
  return `<?xml version="1.0" encoding="UTF-8"?>\n<root>\n`+data.map(o=>`  <row>\n${Object.entries(o).map(([k,v])=>{const t=xmlSafeName(k);return `    <${t}>${escXml(v)}</${t}>`}).join('\n')}\n  </row>`).join('\n')+'\n</root>'
}
export function jsonToCSV(text){ return rowsToCSV(JSON.parse(text)) }

// Columns are the union of every row's keys, in first-seen order. Nested values
// are written as JSON, since CSV has no way to hold an object.
export function rowsToCSV(data){
  const isRow = v => v !== null && typeof v === 'object' && !Array.isArray(v)
  const rows = (Array.isArray(data) ? data : [data]).map(r => isRow(r) ? r : { value: r })
  const hdrs = [...new Set(rows.flatMap(r => Object.keys(r)))]
  const cell = v => {
    const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
  }
  return [hdrs, ...rows.map(r => hdrs.map(h => r[h]))].map(r => r.map(cell).join(',')).join('\n')
}

// The repeating element becomes the rows. With no repetition, a lone wrapped
// element is one row; otherwise the document itself is.
export function xmlToCSV(xml){
  const doc = JSON.parse(xmlToJSON(xml))
  if (doc === null || typeof doc !== 'object') return rowsToCSV(doc)
  const kids = Object.entries(doc).filter(([k]) => !/^[@#]/.test(k)).map(([, v]) => v)
  const repeated = kids.find(Array.isArray)
  if (repeated) return rowsToCSV(repeated)
  if (kids.length === 1 && kids[0] !== null && typeof kids[0] === 'object') return rowsToCSV(kids[0])
  return rowsToCSV(doc)
}

// ── XPath ───────────────────────────────────────────────────────────────────
export function runXPath(xml,xpath){
  try{
    const doc=new DOMParser().parseFromString(xml,'text/xml')
    if(doc.querySelector('parsererror'))return{error:'Invalid XML'}
    const r=doc.evaluate(xpath,doc,null,XPathResult.ANY_TYPE,null)
    const vals=[]
    if(r.resultType===XPathResult.STRING_TYPE)return{values:[r.stringValue]}
    if(r.resultType===XPathResult.NUMBER_TYPE)return{values:[String(r.numberValue)]}
    if(r.resultType===XPathResult.BOOLEAN_TYPE)return{values:[String(r.booleanValue)]}
    let n=r.iterateNext()
    while(n){vals.push(n.textContent||new XMLSerializer().serializeToString(n));n=r.iterateNext()}
    return{values:vals.length?vals:['(no match)']}
  }catch(e){return{error:e.message}}
}

export function autoDetect(text){
  const t=text.trim()
  if(t.startsWith('<'))return'xml'
  if(t.startsWith('{')||t.startsWith('['))return'json'
  if(/^#{1,6}\s/m.test(t)||/^[-*]\s/m.test(t)||t.includes('```')||/\[.+\]\(.+\)/.test(t))return'md'
  if(t.includes(',')||t.includes(';')||t.includes('\t'))return'csv'
  return'text'
}

// Basic HTML indenter — good enough for the marked.parse() output. Not a
// general HTML formatter (no attribute wrapping, no comment handling), just
// enough to make blog-post markdown output legible instead of one long line.
export function prettyHTML(html) {
  const tokens = html.replace(/></g, '>\n<').split('\n')
  let depth = 0
  const VOID = new Set(['br','hr','img','input','meta','link','source','track','wbr','area','base','col','embed','param'])
  return tokens.map(line => {
    const t = line.trim()
    if (!t) return null
    const close = /^<\//.test(t)
    const selfClose = /\/>\s*$/.test(t) || VOID.has((t.match(/^<([a-z0-9]+)/i) || [])[1]?.toLowerCase())
    const openAndClose = /^<([a-z0-9]+)[^>]*>.*<\/\1>\s*$/i.test(t)
    if (close) depth = Math.max(0, depth - 1)
    const out = '  '.repeat(depth) + t
    if (!close && !selfClose && !openAndClose && /^</.test(t)) depth++
    return out
  }).filter(Boolean).join('\n')
}


// Detect what's in the output pane by sniffing the first non-whitespace char
// (and a couple of shapes for edge cases) and route to the right pretty-
// printer. Order matters — XML/XSD/HTML all start with '<', so try structured
// XML parsing first and fall back to HTML if the parser rejects it.
export function prettifyAny(text) {
  const trimmed = String(text || '').trim()
  if (!trimmed) return text
  const first = trimmed[0]

  // JSON — { or [
  if (first === '{' || first === '[') {
    try { return JSON.stringify(JSON.parse(trimmed), null, 2) } catch { /* fall through */ }
  }

  // XML / XSD / HTML — <
  if (first === '<') {
    // Try strict XML first (works for XML, XSD, valid XHTML)
    try { return prettyXML(trimmed) } catch { /* fall through */ }
    // Fall back to the HTML indenter (loose parse — works for marked's output)
    try { return prettyHTML(trimmed) } catch { /* fall through */ }
  }

  // YAML — no reliable first-char signal, try to load and re-dump
  try {
    const parsed = yaml.load(trimmed)
    if (parsed !== null && typeof parsed === 'object') return yaml.dump(parsed)
  } catch { /* fall through */ }

  // Nothing recognised — return original so we don't destroy CSV/plain text.
  return text
}
