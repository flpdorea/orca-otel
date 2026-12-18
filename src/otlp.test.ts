import { assert, test } from 'orca/testing'
import { gunzipSync } from 'node:zlib'
import { encodeMetrics, Exporter, keyValues, nanos, parseAttributes, PermanentError, randomId, redact, fetchSend, signalUrls } from './otlp'

const scope = { name: 'orca-otel-exporter', version: 'test' }

test('keyValues types values and leaves out empty ones', () => {
  assert.deepEqual(keyValues({ a: 'x', b: 2, c: 1.5, d: true, e: null, f: undefined, g: '' }), [
    { key: 'a', value: { stringValue: 'x' } },
    { key: 'b', value: { intValue: '2' } },
    { key: 'c', value: { doubleValue: 1.5 } },
    { key: 'd', value: { boolValue: true } }
  ])
})

test('nanos keeps precision past 2^53', () => {
  assert.equal(nanos(1797461769366), '1797461769366000000')
})

test('parseAttributes reads the OTEL_RESOURCE_ATTRIBUTES format', () => {
  assert.deepEqual(parseAttributes(' fleet.context=personal , bad, =x, k=a%20b, z=%E0'), {
    'fleet.context': 'personal',
    k: 'a b',
    z: '%E0'
  })
})

test('randomId gives lowercase hex of the asked length', () => {
  assert.match(randomId(16), /^[0-9a-f]{32}$/)
  assert.match(randomId(8), /^[0-9a-f]{16}$/)
})

test('encodeMetrics writes cumulative sums and histograms from the start time', () => {
  const body = encodeMetrics(
    { 'service.name': 'orca' },
    scope,
    [
      { kind: 'sum', name: 's', unit: '1', description: '', points: [{ value: 3, attributes: { p: 'x' } }] },
      {
        kind: 'histogram',
        name: 'h',
        unit: 's',
        description: '',
        bounds: [10],
        points: [{ counts: [1, 2], sum: 40.5, count: 3, attributes: {} }]
      }
    ],
    1000,
    2000
  ) as any
  const [sum, histogram] = body.resourceMetrics[0].scopeMetrics[0].metrics
  assert.deepEqual(sum.sum, {
    aggregationTemporality: 2,
    isMonotonic: true,
    dataPoints: [
      {
        startTimeUnixNano: '1000000000',
        timeUnixNano: '2000000000',
        asInt: '3',
        attributes: [{ key: 'p', value: { stringValue: 'x' } }]
      }
    ]
  })
  assert.deepEqual(histogram.histogram.dataPoints[0].bucketCounts, ['1', '2'])
  assert.equal(histogram.histogram.dataPoints[0].count, '3')
})

function recorder(fail: () => boolean) {
  const sent: { url: string; body: any }[] = []
  const send = async (url: string, body: string, _timeoutMs: number) => {
    if (fail()) throw new Error('down')
    sent.push({ url, body: JSON.parse(body) })
  }
  return { sent, send }
}

test('exporter sends logs, spans and metrics to their paths', async () => {
  const { sent, send } = recorder(() => false)
  const exporter = new Exporter({ urls: signalUrls('http://c:4318/'), resource: {}, scope, startMs: 0, send })
  exporter.log({ timeMs: 1, body: 'hi', attributes: {} })
  exporter.span({ traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), name: 'n', startMs: 1, endMs: 2, attributes: {} })
  await exporter.flush([{ kind: 'gauge', name: 'g', unit: '1', description: '', points: [] }], 3)
  assert.deepEqual(sent.map((s) => s.url).sort(), ['http://c:4318/v1/logs', 'http://c:4318/v1/metrics', 'http://c:4318/v1/traces'])
  sent.length = 0
  await exporter.flush([], 4)
  assert.equal(sent.length, 0)
})

test('exporter keeps records while the collector is down, up to the queue size', async () => {
  let down = true
  const { sent, send } = recorder(() => down)
  const messages: string[] = []
  const exporter = new Exporter({ urls: signalUrls('http://c'), resource: {}, scope, startMs: 0, send, maxQueue: 2, log: (m) => messages.push(m) })
  for (const body of ['1', '2', '3']) exporter.log({ timeMs: 1, body, attributes: {} })
  await exporter.flush([], 1)
  await exporter.flush([], 2)
  assert.equal(messages.length, 1)
  assert.equal(exporter.droppedCount, 1)
  down = false
  await exporter.flush([], 3)
  const bodies = sent[0].body.resourceLogs[0].scopeLogs[0].logRecords.map((r: any) => r.body.stringValue)
  assert.deepEqual(bodies, ['2', '3'])
  assert.equal(messages.length, 2)
})

test('exporter drops a batch the receiver refuses for good, and redacts credentials in logs', async () => {
  const messages: string[] = []
  const send = async () => {
    throw new PermanentError('http://user:token@c/v1/logs answered 404')
  }
  const exporter = new Exporter({ urls: signalUrls('http://user:token@c'), resource: {}, scope, startMs: 0, send, log: (m) => messages.push(m) })
  exporter.log({ timeMs: 1, body: 'x', attributes: {} })
  await exporter.flush([], 1)
  assert.equal(exporter.droppedCount, 1)
  assert.equal(messages.length, 1)
  assert.ok(!messages[0].includes('token'), messages[0])
  assert.equal(redact('see https://a:b@h/x and http://h/y'), 'see https://h/x and http://h/y')
})

test('close waits for a running flush, then sends what was queued meanwhile', async () => {
  const sent: string[] = []
  let release = () => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  let first = true
  const send = async (_url: string, body: string) => {
    if (first) {
      first = false
      await gate
    }
    sent.push(body)
  }
  const exporter = new Exporter({ urls: signalUrls('http://c'), resource: {}, scope, startMs: 0, send })
  exporter.log({ timeMs: 1, body: 'early', attributes: {} })
  void exporter.flush([], 1)
  exporter.log({ timeMs: 2, body: 'late', attributes: {} })
  setTimeout(release, 10)
  await exporter.close(() => [])
  assert.equal(sent.length, 2)
  assert.ok(sent[1].includes('late'))
})

test('encodeMetrics leaves out metrics without a data point', () => {
  const body = encodeMetrics({}, scope, [
    { kind: 'sum', name: 'empty', unit: '1', description: '', points: [] },
    { kind: 'gauge', name: 'full', unit: '1', description: '', points: [{ value: 1, attributes: {} }] }
  ], 0, 1) as { resourceMetrics: { scopeMetrics: { metrics: { name: string }[] }[] }[] }
  assert.deepEqual(body.resourceMetrics[0].scopeMetrics[0].metrics.map((m) => m.name), ['full'])
})

test('signalUrls uses the own endpoint of a signal as given, else the base plus /v1/<signal>', () => {
  assert.deepEqual(signalUrls(' http://c:4318// ', { traces: ' https://t.example/api/traces ', logs: '  ' }), {
    logs: 'http://c:4318/v1/logs',
    metrics: 'http://c:4318/v1/metrics',
    traces: 'https://t.example/api/traces'
  })
})

test('a signal without a URL is turned off: neither queued nor sent', async () => {
  const { sent, send } = recorder(() => false)
  const exporter = new Exporter({ urls: { metrics: 'http://c/v1/metrics' }, resource: {}, scope, startMs: 0, send })
  exporter.log({ timeMs: 1, body: 'x', attributes: {} })
  exporter.span({ traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), name: 'n', startMs: 1, endMs: 2, attributes: {} })
  await exporter.flush([{ kind: 'gauge', name: 'g', unit: '1', description: '', points: [] }], 3)
  assert.deepEqual(sent.map((s) => s.url), ['http://c/v1/metrics'])
  assert.equal(exporter.droppedCount, 0)
  exporter.configure({ logs: 'http://c/v1/logs' }, {})
  await exporter.flush([{ kind: 'gauge', name: 'g', unit: '1', description: '', points: [] }], 4)
  assert.equal(sent.length, 1, 'metrics now off, and nothing was queued for logs')
})

test('fetchSend gzips the body and says so when asked', async () => {
  const original = globalThis.fetch
  const seen: { headers: Record<string, string>; body: Uint8Array | string }[] = []
  globalThis.fetch = (async (_url: string, init: { headers: Record<string, string>; body: Uint8Array | string }) => {
    seen.push({ headers: init.headers, body: init.body })
    return new Response(null, { status: 200 })
  }) as typeof fetch
  try {
    await fetchSend('http://c/v1/logs', '{"a":1}', 1000, { gzip: true })
    await fetchSend('http://c/v1/logs', '{"a":2}', 1000)
  } finally {
    globalThis.fetch = original
  }
  assert.equal(seen[0].headers['content-encoding'], 'gzip')
  assert.equal(gunzipSync(seen[0].body as Uint8Array).toString(), '{"a":1}')
  assert.equal(seen[1].headers['content-encoding'], undefined)
  assert.equal(seen[1].body, '{"a":2}')
})

test('a batch in flight when the queue is discarded is not put back if it fails', async () => {
  let release: (() => void) | undefined
  let calls = 0
  const exporter = new Exporter({
    urls: { logs: 'http://c/v1/logs' },
    resource: {},
    scope: { name: 't', version: '0' },
    startMs: 0,
    send: async () => {
      calls += 1
      if (calls === 1) {
        await new Promise<void>((resolve) => (release = resolve))
        throw new Error('timeout')
      }
    }
  })
  exporter.log({ timeMs: 1, body: 'old', attributes: { 'orca.project': 'acme' } })
  const flushing = exporter.flush([], 1)
  exporter.discardQueued()
  release?.()
  await flushing
  // Nothing is queued now, so the next flush sends nothing at all.
  await exporter.flush([], 2)
  assert.equal(calls, 1)
})
