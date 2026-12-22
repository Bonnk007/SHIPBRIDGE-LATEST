import { describe, it, expect } from 'vitest'
import { xmlToJSON, jsonToXML, xmlToCSV, jsonToCSV, csvToXML, unescXml, escXml } from '../lib/converterCore.js'

const parse = (xml) => {
  const doc = new DOMParser().parseFromString(xml, 'text/xml')
  expect(doc.querySelector('parsererror')).toBeNull()
  return doc
}

describe('XML → JSON keeps attributes', () => {
  it('writes attributes as @name and mixed text as #text', () => {
    const out = JSON.parse(xmlToJSON('<Order id="42"><Item sku="A">Pen</Item><Note>hi</Note></Order>'))
    expect(out).toEqual({ '@id': '42', Item: { '@sku': 'A', '#text': 'Pen' }, Note: 'hi' })
  })
  it('reads CDATA and groups repeated elements', () => {
    expect(JSON.parse(xmlToJSON('<R><a><![CDATA[x<y]]></a><a>2</a></R>'))).toEqual({ a: ['x<y', '2'] })
  })
  it('round-trips attributes and declared namespaces', () => {
    const xml = '<ns0:Order xmlns:ns0="http://acme.com" id="1"><ns0:Item sku="A">Pen</ns0:Item></ns0:Order>'
    const back = parse(jsonToXML(xmlToJSON(xml), 'ns0:Order'))
    expect(back.documentElement.namespaceURI).toBe('http://acme.com')
    expect(back.documentElement.getAttribute('id')).toBe('1')
    const item = back.getElementsByTagNameNS('http://acme.com', 'Item')[0]
    expect(item.getAttribute('sku')).toBe('A')
    expect(item.textContent).toBe('Pen')
  })
})

describe('JSON / CSV → XML is always well-formed', () => {
  it('wraps a top-level array in one root', () => {
    expect(parse(jsonToXML('[{"a":1},{"a":2}]')).querySelectorAll('root > item > a')).toHaveLength(2)
  })
  it('does not emit an undeclared prefix', () => { parse(jsonToXML('{"x:y":1}')) })
  it('makes CSV headers into valid element names', () => {
    expect(parse(csvToXML('First Name,2024\nAsha,30', ',')).querySelector('First_Name').textContent).toBe('Asha')
  })
})

describe('→ CSV loses nothing', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(jsonToCSV(JSON.stringify([{ a: 'x,y', b: 'say "hi"', c: 'l1\nl2' }]))).toBe('a,b,c\n"x,y","say ""hi""","l1\nl2"')
  })
  it('includes columns missing from the first row', () => {
    expect(jsonToCSV('[{"a":1},{"a":2,"b":3}]')).toBe('a,b\n1,\n2,3')
  })
  it('writes nested objects as JSON', () => {
    expect(jsonToCSV('[{"b":{"c":1}}]')).toBe('b\n"{""c"":1}"')
  })
  it('quotes values from XML, for one row or many', () => {
    const row = '<row><name>Smith, John</name></row>'
    expect(xmlToCSV(`<R>${row}${row}</R>`)).toBe('name\n"Smith, John"\n"Smith, John"')
    expect(xmlToCSV(`<R v="1">${row}</R>`)).toBe('name\n"Smith, John"')
  })
})

it('unescape reverses escape exactly once', () => {
  expect(unescXml('&amp;lt;')).toBe('&lt;')
  expect(unescXml(escXml('a &lt; "b"'))).toBe('a &lt; "b"')
})
