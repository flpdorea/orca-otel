// The signal contract holds three ways: docs/signals.md documents exactly what src/signals.ts
// lists, and the worker sends nothing the catalog does not list.
import { readFileSync } from 'node:fs'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { WorkspaceInfo } from './catalog'
import { EVENTS, INT_ATTRIBUTES, METRICS, RESOURCE, SPANS, VALUES } from './signals'
import { keyValues } from './otlp'
import { Tracker } from './tracker'
import * as main from './worker'

/** The listed values, by any attribute key. */
const LISTED: Record<string, readonly string[]> = VALUES

const DOC = new URL('../docs/signals.md', import.meta.url)

type Row = string[][]

/** The rows of the first table under `## heading`, each cell as the backticked names in it. */
export function tableRows(doc: string, heading: string): Row[] {
  const start = doc.indexOf(`\n## ${heading}\n`)
  if (start < 0) throw new Error(`docs/signals.md has no "## ${heading}" section`)
  const next = doc.indexOf('\n## ', start + 1)
  const section = doc.slice(start, next < 0 ? undefined : next)
  return section
    .split('\n')
    .filter((line) => line.startsWith('| `'))
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => [...cell.matchAll(/`([^`]+)`/g)].map((match) => match[1]))
    )
}

const sorted = (values: readonly string[]) => [...values].sort()
const TYPE = { gauge: 'gauge', sum: 'counter', histogram: 'histogram' } as const

/** Reads the type, which is plain text, from the metric's row. */
function metricTypes(doc: string): Map<string, string> {
  const types = new Map<string, string>()
  for (const match of doc.matchAll(/^\| `([a-z._]+)` \| (gauge|counter|histogram) \|/gm)) types.set(match[1], match[2])
  return types
}

test('docs/signals.md documents every metric of the catalog, with its type, unit and attributes, and nothing else', () => {
  const doc = readFileSync(DOC, 'utf8')
  const rows = tableRows(doc, 'Metrics')
  const types = metricTypes(doc)
  assert.deepEqual(sorted(rows.map((row) => row[0][0])), sorted(Object.values(METRICS).map((spec) => spec.name)))
  for (const spec of Object.values(METRICS)) {
    const row = rows.find((cells) => cells[0][0] === spec.name)
    assert.equal(types.get(spec.name), TYPE[spec.kind], `${spec.name} type`)
    assert.deepEqual(row?.[2], spec.unit ? [spec.unit] : [], `${spec.name} unit`)
    assert.deepEqual(sorted(row?.[3] ?? []), sorted(spec.attributes), `${spec.name} attributes`)
  }
})

test('docs/signals.md documents every log event, span, resource attribute and value of the catalog, and nothing else', () => {
  const doc = readFileSync(DOC, 'utf8')
  const byName = (rows: Row[]) => new Map(rows.map((row) => [row[0][0], sorted(row[1] ?? [])]))
  const catalog = (specs: Record<string, { name: string; attributes: readonly string[] }>) =>
    new Map(Object.values(specs).map((spec) => [spec.name, sorted(spec.attributes)]))
  assert.deepEqual(byName(tableRows(doc, 'Logs')), catalog(EVENTS))
  assert.deepEqual(byName(tableRows(doc, 'Traces')), catalog(SPANS))
  assert.deepEqual(sorted(tableRows(doc, 'Resource').map((row) => row[0][0])), sorted(RESOURCE))
  assert.deepEqual(
    new Map(tableRows(doc, 'Attribute values').map((row) => [row[0][0], row[1]])),
    new Map(Object.entries(VALUES).map(([key, values]) => [key, [...values]]))
  )
})

test('docs/signals.md lists the attributes sent as integers, each of which belongs to some signal', () => {
  const doc = readFileSync(DOC, 'utf8')
  assert.deepEqual(tableRows(doc, 'Attribute types').map((row) => row[0][0]), [...INT_ATTRIBUTES])
  for (const key of INT_ATTRIBUTES) assert.ok(doc.includes(`| \`${key}\` | int |`), `${key} is documented as int`)
  const all = new Set<string>([...Object.values(METRICS), ...Object.values(EVENTS), ...Object.values(SPANS)].flatMap((spec) => [...spec.attributes]))
  assert.deepEqual(INT_ATTRIBUTES.filter((key) => !all.has(key)), [])
})

test('docs/signals.md states the histogram buckets of the catalog', () => {
  const doc = readFileSync(DOC, 'utf8')
  for (const spec of Object.values(METRICS)) {
    if (!('bounds' in spec)) continue
    const bounds = spec.bounds.map(String)
    const text = `\`${spec.name}\` has buckets at ${bounds.slice(0, -1).join(', ')} and ${bounds.at(-1)} seconds.`
    assert.ok(doc.includes(text), `docs/signals.md should say: ${text}`)
  }
})

test('every attribute with listed values belongs to some signal', () => {
  const all = new Set<string>([...Object.values(METRICS), ...Object.values(EVENTS), ...Object.values(SPANS)].flatMap((spec) => [...spec.attributes]))
  assert.deepEqual(Object.keys(VALUES).filter((key) => !all.has(key)), [])
})

test('the table reader finds names in backticks only, and says which section is missing', () => {
  const doc = '# X\n\n## Logs\n\n| Event | Attributes |\n|---|---|\n| `a.b` | `c`, `d` and more |\n\n## Next\n| `z` | |\n'
  assert.deepEqual(tableRows(doc, 'Logs'), [[['a.b'], ['c', 'd']]])
  assert.throws(() => tableRows(doc, 'Traces'), /no "## Traces" section/)
})

type KeyValue = { key: string; value: Record<string, unknown> }

/** The attribute keys each signal was seen with, across all its records. */
const seenKeys = new Map<string, Set<string>>()

/** Every way `attributes` breaks the contract for `allowed`, as messages. */
function violations(where: string, attributes: KeyValue[], allowed: readonly string[]): string[] {
  const found: string[] = []
  const keys = seenKeys.get(where) ?? new Set<string>()
  seenKeys.set(where, keys)
  for (const { key, value } of attributes) {
    keys.add(key)
    if (!allowed.includes(key)) found.push(`${where} sends attribute ${key}, which the catalog does not list`)
    const type = (INT_ATTRIBUTES as readonly string[]).includes(key) ? 'intValue' : 'stringValue'
    if (Object.keys(value).join() !== type) found.push(`${where} sends ${key} as ${Object.keys(value).join()}, not ${type}`)
    const text = Object.values(value)[0]
    const values = LISTED[key]
    if (values && !values.includes(String(text))) found.push(`${where} sends ${key}=${String(text)}, not a listed value`)
  }
  return found
}

test('the worker sends only the metrics, events, spans, attributes and values the catalog lists, and every metric', async () => {
  const original = globalThis.fetch
  const bodies: any[] = []
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    bodies.push(JSON.parse(init.body))
    return new Response(null, { status: 200 })
  }) as typeof fetch
  const now = Date.now()
  const row = { id: 'p1::/home/u/w1', kind: 'worktree', name: 'w1', project: 'fleet', projectId: 'p1', path: '/home/u/w1', branch: 'feat/x', hostId: 'local' }
  const host = mockHost({
    results: {
      'workspace.list': { workspaces: [{ ...row, status: { state: 'active', unread: false, terminalCount: 1, lastActivityAt: now } }], truncated: false },
      'agents.list': { agents: [{ terminalId: 't1', title: null, agent: 'claude', state: 'working', stateStartedAt: now, sessionId: 's1' }] }
    }
  })
  const worker = await mountWorker(main, { host })
  try {
    const base = { workspaceId: row.id, workspaceListId: row.id, paneKey: 'k', terminalId: 't1', sessionId: 's1' }
    await worker.emit('workspace.created', { workspaceId: row.id, workspaceListId: row.id, kind: 'worktree', path: row.path, branch: row.branch })
    await worker.emit('workspace.changed', { context: { workspaceId: row.id, branch: row.branch, displayName: 'w1', terminals: [] } })
    await worker.emit('agent.status.changed', { ...base, state: 'working', receivedAt: now })
    await worker.emit('agent.status.changed', { ...base, state: 'blocked', receivedAt: now + 1000 })
    await worker.emit('agent.status.changed', { ...base, state: 'done', receivedAt: now + 2000, mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: now + 2000 } })
    await worker.emit('agent.status.changed', { ...base, state: 'working', receivedAt: now + 3000 })
    await worker.emit('workspace.removed', { workspaceId: row.id, workspaceListId: row.id, kind: 'worktree', path: row.path })
    await new Promise((resolve) => setTimeout(resolve, 1100))
  } finally {
    await worker.deactivate()
    globalThis.fetch = original
  }

  const found: string[] = []
  const metricsSeen = new Set<string>()
  const eventsSeen = new Set<string>()
  const spansSeen = new Set<string>()
  const specs = Object.values(METRICS)
  for (const body of bodies) {
    for (const resource of [...(body.resourceMetrics ?? []), ...(body.resourceLogs ?? []), ...(body.resourceSpans ?? [])]) {
      found.push(...violations('the resource', resource.resource.attributes, RESOURCE))
    }
    for (const metric of (body.resourceMetrics ?? []).flatMap((r: any) => r.scopeMetrics).flatMap((s: any) => s.metrics)) {
      const spec = specs.find((candidate) => candidate.name === metric.name)
      if (!spec) {
        found.push(`metric ${metric.name} is not in the catalog`)
        continue
      }
      metricsSeen.add(metric.name)
      if (!metric[spec.kind]) found.push(`metric ${metric.name} is not a ${spec.kind}`)
      if (metric.unit !== spec.unit) found.push(`metric ${metric.name} has unit ${metric.unit}, not ${spec.unit}`)
      for (const point of metric[spec.kind]?.dataPoints ?? []) found.push(...violations(`metric ${metric.name}`, point.attributes, spec.attributes))
    }
    for (const record of (body.resourceLogs ?? []).flatMap((r: any) => r.scopeLogs).flatMap((s: any) => s.logRecords)) {
      const name = record.attributes.find((a: KeyValue) => a.key === 'event.name')?.value.stringValue
      const spec = Object.values(EVENTS).find((candidate) => candidate.name === name)
      if (!spec) {
        found.push(`log event ${name} is not in the catalog`)
        continue
      }
      eventsSeen.add(name)
      found.push(...violations(`log ${name}`, record.attributes, ['event.name', ...spec.attributes]))
    }
    for (const span of (body.resourceSpans ?? []).flatMap((r: any) => r.scopeSpans).flatMap((s: any) => s.spans)) {
      const spec = Object.values(SPANS).find((candidate) => candidate.name === span.name)
      if (!spec) {
        found.push(`span ${span.name} is not in the catalog`)
        continue
      }
      spansSeen.add(span.name)
      found.push(...violations(`span ${span.name}`, span.attributes, spec.attributes))
    }
  }
  assert.deepEqual(found, [])
  // And nothing listed goes missing: each signal, over all its records, sends every attribute it lists.
  const keysOf = (where: string) => sorted([...(seenKeys.get(where) ?? [])])
  assert.deepEqual(keysOf('the resource'), sorted(RESOURCE), 'resource attributes')
  for (const spec of specs) {
    if (spec.attributes.length > 0) assert.deepEqual(keysOf(`metric ${spec.name}`), sorted(spec.attributes), `${spec.name} attributes`)
  }
  for (const spec of Object.values(EVENTS)) assert.deepEqual(keysOf(`log ${spec.name}`), sorted(['event.name', ...spec.attributes]), `${spec.name} attributes`)
  for (const spec of Object.values(SPANS)) assert.deepEqual(keysOf(`span ${spec.name}`), sorted(spec.attributes), `${spec.name} attributes`)
  assert.deepEqual(sorted([...metricsSeen]), sorted(specs.map((spec) => spec.name)), 'every metric sent')
  assert.deepEqual(sorted([...eventsSeen]), sorted(Object.values(EVENTS).map((spec) => spec.name)), 'every log event sent')
  assert.deepEqual([...spansSeen], [SPANS.agentTask.name], 'the task span sent')
})

test('an abandoned agent logs only listed values', () => {
  const info: WorkspaceInfo = { workspace: 'w1', project: 'fleet', branch: 'main', kind: 'worktree' }
  const tracker = new Tracker(() => info)
  tracker.onStatus({ workspaceId: 'w', paneKey: 'k', state: 'waiting', receivedAt: 1000 }, 1000)
  const { logs, spans } = tracker.reap(() => true, 2000)
  const found = [
    ...logs.flatMap((log) => violations('the gone log', keyValues(log.attributes), ['event.name', ...EVENTS.agentStateChanged.attributes])),
    ...spans.flatMap((span) => violations('the abandoned span', keyValues(span.attributes), SPANS.agentTask.attributes))
  ]
  assert.equal(logs.length, 1)
  assert.deepEqual(found, [])
})
