// Layered layout: longest-path from start assigns each node to a column,
// then nodes in the same column stack vertically. Good enough for typical
// integration flows (linear + a few branches); doesn't try to be dagre.
export function layOutFlow(flow) {
  const stepMap = flow?.steps
  if (!stepMap) return null
  const nodes = Object.values(stepMap).filter(Boolean)
  if (!nodes.length) return null

  // parseIFlw names edge ends `source` / `target`, not the BPMN sourceRef / targetRef.
  const edges = (flow.edges || []).filter(e => e.source && e.target && stepMap[e.source] && stepMap[e.target])
  const outgoing = new Map()
  const incoming = new Map()
  for (const e of edges) {
    if (!outgoing.has(e.source)) outgoing.set(e.source, [])
    if (!incoming.has(e.target)) incoming.set(e.target, [])
    outgoing.get(e.source).push(e.target)
    incoming.get(e.target).push(e.source)
  }

  // Longest-path depth = column. Nodes with no incoming edges start at 0.
  // Iterative relaxation, capped so cycles don't loop forever.
  const depth = new Map(nodes.map(n => [n.id, 0]))
  const maxIters = nodes.length * 2
  for (let k = 0; k < maxIters; k++) {
    let changed = false
    for (const e of edges) {
      const d = (depth.get(e.source) || 0) + 1
      if (d > (depth.get(e.target) || 0)) { depth.set(e.target, d); changed = true }
    }
    if (!changed) break
  }

  // Group nodes by column, stack vertically within each column
  const cols = new Map()
  for (const n of nodes) {
    const d = depth.get(n.id) || 0
    if (!cols.has(d)) cols.set(d, [])
    cols.get(d).push(n)
  }
  const colOrder = [...cols.keys()].sort((a, b) => a - b)

  const NODE_W = 130, NODE_H = 42, COL_GAP = 55, ROW_GAP = 12, PAD = 20
  const laidNodes = []
  const pos = new Map()
  let maxRows = 0
  colOrder.forEach((col, ci) => {
    const list = cols.get(col)
    maxRows = Math.max(maxRows, list.length)
    list.forEach((n, ri) => {
      const x = PAD + NODE_W/2 + ci * (NODE_W + COL_GAP)
      const y = PAD + NODE_H/2 + ri * (NODE_H + ROW_GAP)
      pos.set(n.id, { x, y })
      laidNodes.push({ ...n, x, y, w: NODE_W, h: NODE_H })
    })
  })

  const laidEdges = edges.map(e => {
    const a = pos.get(e.source), b = pos.get(e.target)
    if (!a || !b) return null
    // Enter/exit through the vertical midline of each box
    return { x1: a.x + NODE_W/2, y1: a.y, x2: b.x - NODE_W/2 - 2, y2: b.y }
  }).filter(Boolean)

  const width  = PAD * 2 + colOrder.length * NODE_W + (colOrder.length - 1) * COL_GAP
  const height = PAD * 2 + maxRows * NODE_H + (maxRows - 1) * ROW_GAP
  return { nodes: laidNodes, edges: laidEdges, width, height }
}
