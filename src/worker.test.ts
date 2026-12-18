import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

type Sent = { url: string; body: any; headers: Record<string, string> }

/** Replaces fetch for the test; returns what the worker sent. */
function captureFetch(): { sent: Sent[]; restore: () => void } {
  const original = globalThis.fetch
  const sent: Sent[] = []
  globalThis.fetch = (async (url: string, init: { body: string; headers: Record<string, string> }) => {
    sent.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers })
    return new Response(null, { status: 200 })
  }) as typeof fetch
  return { sent, restore: () => (globalThis.fetch = original) }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

const workspaces = {
  workspaces: [
    { id: 'p1::/home/u/w1', kind: 'worktree', name: 'w1', project: 'fleet', projectId: 'p1', path: '/home/u/w1', branch: 'feat/x', hostId: 'local' }
  ],
  truncated: false
}

function names(sent: Sent[], url: string): string[] {
  const metrics = sent.find((s) => s.url === url)
  return metrics ? metrics.body.resourceMetrics[0].scopeMetrics[0].metrics.map((m: any) => m.name) : []
}

test('sends a heartbeat to the configured endpoint, with the resource attributes set', async () => {
  const { sent, restore } = captureFetch()
  const host = mockHost({
    settings: { endpoint: 'http://collector:4318', resourceAttributes: 'fleet.context=personal' },
    results: { 'workspace.list': workspaces }
  })
  const worker = await mountWorker(main, { host })
  try {
    await settle()
    const metrics = sent.find((s) => s.url === 'http://collector:4318/v1/metrics')
    assert.ok(metrics, 'metrics sent')
    const resource = metrics.body.resourceMetrics[0].resource.attributes
    assert.ok(resource.some((a: any) => a.key === 'fleet.context' && a.value.stringValue === 'personal'))
    assert.ok(resource.some((a: any) => a.key === 'service.name' && a.value.stringValue === 'orca'))
    const sentNames = names(sent, 'http://collector:4318/v1/metrics')
    for (const name of ['orca.exporter.up', 'orca.workspaces', 'orca.agent.oldest']) {
      assert.ok(sentNames.includes(name), name)
    }
    // No agent heard of yet: a metric without a data point would make Prometheus refuse the request.
    assert.ok(!sentNames.includes('orca.agents'))
  } finally {
    await worker.deactivate()
    restore()
  }
})

test('turns agent status changes into a log and a task span named after the workspace', async () => {
  const { sent, restore } = captureFetch()
  const host = mockHost({ results: { 'workspace.list': workspaces } })
  const worker = await mountWorker(main, { host })
  try {
    const base = { workspaceId: 'p1::/home/u/w1', workspaceListId: 'p1::/home/u/w1', paneKey: 'k', sessionId: 's1' }
    await worker.emit('agent.status.changed', { ...base, state: 'working', receivedAt: 1000 })
    await worker.emit('agent.status.changed', {
      ...base,
      state: 'done',
      receivedAt: 5000,
      mainAgent: { state: 'done', outcome: 'success', stateStartedAt: 5000 }
    })
    await worker.deactivate()
    const traces = sent.find((s) => s.url.endsWith('/v1/traces'))
    assert.ok(traces, 'span sent')
    const span = traces.body.resourceSpans[0].scopeSpans[0].spans[0]
    const attributes = Object.fromEntries(span.attributes.map((a: any) => [a.key, Object.values(a.value)[0]]))
    assert.equal(attributes['orca.workspace'], 'w1')
    assert.equal(attributes['orca.project'], 'fleet')
    assert.equal(attributes['session.id'], 's1')
    assert.equal(span.endTimeUnixNano, '5000000000')
    const logs = sent.filter((s) => s.url.endsWith('/v1/logs'))
    assert.ok(logs.length > 0, 'logs sent')
  } finally {
    await worker.deactivate()
    restore()
  }
})

test('falls back to the defaults for missing or invalid settings', async () => {
  const host = mockHost({ settings: { endpoint: '  ', intervalSeconds: 1 } })
  const worker = await mountWorker({ default: async (orca) => {
    assert.deepEqual(await main.readConfig(orca), {
      endpoint: 'http://127.0.0.1:4318',
      logsEndpoint: '',
      metricsEndpoint: '',
      tracesEndpoint: '',
      exportLogs: true,
      exportMetrics: true,
      exportTraces: true,
      compression: 'none',
      resourceAttributes: '',
      intervalSeconds: 5
    })
  } }, { host })
  await worker.deactivate()
})

test('sends a signal to its own endpoint when one is set, and the rest under the base endpoint', async () => {
  const { sent, restore } = captureFetch()
  const host = mockHost({
    settings: { endpoint: 'http://collector:4318/', metricsEndpoint: ' https://metrics.example/otlp/v1/metrics ' },
    results: { 'workspace.list': workspaces }
  })
  const worker = await mountWorker(main, { host })
  try {
    const base = { workspaceId: 'p1::/home/u/w1', workspaceListId: 'p1::/home/u/w1', paneKey: 'k', sessionId: 's1' }
    await worker.emit('agent.status.changed', { ...base, state: 'working', receivedAt: 1000 })
    await worker.deactivate()
    const urls = new Set(sent.map((s) => s.url))
    assert.ok(urls.has('https://metrics.example/otlp/v1/metrics'), [...urls].join(' '))
    assert.ok(urls.has('http://collector:4318/v1/logs'), [...urls].join(' '))
    assert.ok(!urls.has('http://collector:4318/v1/metrics'))
  } finally {
    await worker.deactivate()
    restore()
  }
})

test('sends only the signals turned on', async () => {
  const { sent, restore } = captureFetch()
  const host = mockHost({ settings: { exportLogs: false, exportTraces: false }, results: { 'workspace.list': workspaces } })
  const worker = await mountWorker(main, { host })
  try {
    const base = { workspaceId: 'p1::/home/u/w1', workspaceListId: 'p1::/home/u/w1', paneKey: 'k', sessionId: 's1' }
    await worker.emit('agent.status.changed', { ...base, state: 'working', receivedAt: 1000 })
    await worker.emit('agent.status.changed', { ...base, state: 'done', receivedAt: 2000 })
    await worker.deactivate()
    const paths = new Set(sent.map((s) => new URL(s.url).pathname))
    assert.deepEqual([...paths], ['/v1/metrics'])
  } finally {
    await worker.deactivate()
    restore()
  }
})

test('the headers panel saves headers as a secret, sends them, and never hands values back or logs them', async () => {
  const { sent, restore } = captureFetch()
  const host = mockHost({ results: { 'workspace.list': workspaces, 'secrets.protection': { status: 'os-keyring' } } })
  const worker = await mountWorker(main, { host })
  try {
    assert.deepEqual(await worker.request('headers.status'), { protection: 'os-keyring', names: [] })
    const saved = await worker.request('headers.save', { value: 'authorization=Bearer%20s3cret,x-scope-orgid=t1' })
    assert.deepEqual(saved, { protection: 'os-keyring', names: ['authorization', 'x-scope-orgid'] })
    assert.equal(host.data().secrets.otlpHeaders, 'authorization=Bearer%20s3cret,x-scope-orgid=t1')
    await worker.deactivate()
    const last = sent[sent.length - 1]
    assert.equal(last.headers.authorization, 'Bearer s3cret')
    assert.equal(last.headers['content-type'], 'application/json')
    assert.ok(!worker.logs.some((line) => line.includes('s3cret')), worker.logs.join('\n'))
  } finally {
    await worker.deactivate()
    restore()
  }
})

test('the headers panel refuses invalid headers, and saving without a keyring', async () => {
  const host = mockHost({ results: { 'workspace.list': workspaces, 'secrets.protection': { status: 'unavailable' } } })
  const worker = await mountWorker(main, { host })
  try {
    await assert.rejects(worker.request('headers.save', { value: 'Bearer token' }), /name=value/)
    await assert.rejects(worker.request('headers.save', { value: 'authorization=x' }), /keyring/)
    assert.equal(host.data().secrets.otlpHeaders, undefined)
  } finally {
    await worker.deactivate()
  }
})

test('headers saved earlier are sent from the start, and removing them stops that', async () => {
  const { sent, restore } = captureFetch()
  const host = mockHost({ secrets: { otlpHeaders: 'x-api-key=k1' }, results: { 'workspace.list': workspaces } })
  const worker = await mountWorker(main, { host })
  try {
    await settle()
    assert.equal(sent[0].headers['x-api-key'], 'k1')
    assert.deepEqual((await worker.request('headers.clear')).names, [])
    sent.length = 0
    await worker.deactivate()
    assert.equal(sent[0].headers['x-api-key'], undefined)
  } finally {
    await worker.deactivate()
    restore()
  }
})

test('headers that cannot be read yet hold exports back until they can', async () => {
  const { sent, restore } = captureFetch()
  let locked = true
  const host = mockHost({
    results: {
      'workspace.list': workspaces,
      'secrets.get': () => {
        if (locked) throw new Error('keyring locked')
        return 'x-api-key=k1'
      }
    }
  })
  const worker = await mountWorker(main, { host })
  try {
    await settle()
    assert.equal(sent.length, 0, 'nothing sent without the key')
    locked = false
    await worker.deactivate()
    assert.ok(worker.logs.some((line) => line.includes('cannot be read yet')))
  } finally {
    await worker.deactivate()
    restore()
  }
})

test('agent status logs carry the agent name agents.list gives', async () => {
  const { sent, restore } = captureFetch()
  const host = mockHost({
    results: {
      'workspace.list': workspaces,
      'agents.list': { agents: [{ terminalId: 'term-1', title: null, agent: 'claude', state: 'working', stateStartedAt: 1000, sessionId: 's1' }] }
    }
  })
  const worker = await mountWorker(main, { host })
  try {
    const base = { workspaceId: 'p1::/home/u/w1', workspaceListId: 'p1::/home/u/w1', paneKey: 'k', terminalId: 'term-1', sessionId: 's1' }
    await worker.emit('agent.status.changed', { ...base, state: 'working', receivedAt: 1000 })
    await worker.deactivate()
    assert.deepEqual(host.callsOf('agents.list'), [{ workspaceId: 'p1::/home/u/w1' }])
    const logs = sent.filter((s) => s.url.endsWith('/v1/logs'))
    const record = logs[0].body.resourceLogs[0].scopeLogs[0].logRecords[0]
    const name = record.attributes.find((a: { key: string }) => a.key === 'orca.agent.name')
    assert.equal(name?.value.stringValue, 'claude')
  } finally {
    await worker.deactivate()
    restore()
  }
})

test('status changes are handled in the order they came, even while agents.list is slow', async () => {
  const { sent, restore } = captureFetch()
  const host = mockHost({
    results: {
      'workspace.list': workspaces,
      'agents.list': async () => {
        await new Promise((resolve) => setTimeout(resolve, 30))
        return { agents: [{ terminalId: 'term-1', title: null, agent: 'claude', state: 'working', stateStartedAt: 1000, sessionId: 's1' }] }
      }
    }
  })
  const worker = await mountWorker(main, { host })
  try {
    const base = { workspaceId: 'p1::/home/u/w1', workspaceListId: 'p1::/home/u/w1', paneKey: 'k', terminalId: 'term-1', sessionId: 's1' }
    await Promise.all([
      worker.emit('agent.status.changed', { ...base, state: 'working', receivedAt: 1000 }),
      worker.emit('agent.status.changed', { ...base, state: 'done', receivedAt: 2000 })
    ])
    await worker.deactivate()
    const traces = sent.filter((s) => s.url.endsWith('/v1/traces'))
    assert.equal(traces.length, 1, 'the task ended, so its span was sent')
  } finally {
    await worker.deactivate()
    restore()
  }
})

function healthHost(settings: Record<string, string> = {}, extra: Record<string, unknown> = {}) {
  return mockHost({
    settings,
    secrets: { otlpHeaders: 'authorization=Bearer s3cret' },
    results: { 'workspace.list': workspaces, 'statusBar.update': { ok: true }, 'notifications.show': { delivered: true }, ...extra }
  })
}

const statusUpdates = (host: any) => host.callsOf('statusBar.update').map((call: any) => call.params ?? call)

test('the status bar item turns green after an export, naming the receiver without credentials', async () => {
  const { restore } = captureFetch()
  const host = healthHost({ endpoint: 'http://user:pw@collector:4318' })
  const worker = await mountWorker(main, { host })
  try {
    await settle()
    const last = statusUpdates(host).at(-1)
    assert.equal(last.id, 'health')
    assert.equal(last.tone, 'success')
    assert.ok(last.tooltip.includes('http://collector:4318'))
    for (const update of statusUpdates(host)) {
      assert.ok(!JSON.stringify(update).includes('s3cret'), 'no header value')
      assert.ok(!JSON.stringify(update).includes('pw@'), 'no credentials')
    }
  } finally {
    await worker.deactivate()
    restore()
  }
})

test('the status bar item warns when exports fail, and deactivating changes nothing more', async () => {
  const original = globalThis.fetch
  let status = 503
  globalThis.fetch = (async () => new Response(null, { status })) as typeof fetch
  const host = healthHost({ metricsEndpoint: 'https://ingest.example/v1/metrics?api-key=abc123' })
  const worker = await mountWorker(main, { host })
  try {
    await settle()
    const last = statusUpdates(host).at(-1)
    assert.equal(last.tone, 'warning')
    assert.ok(last.tooltip.includes('answered 503'))
    assert.ok(!last.tooltip.includes('abc123'), 'no query string')
    const count = statusUpdates(host).length
    // The last send at deactivate works, but the plugin is going away: no green, no notice.
    status = 200
    await worker.deactivate()
    assert.equal(statusUpdates(host).length, count)
    assert.equal(host.callsOf('notifications.show').length, 0)
  } finally {
    globalThis.fetch = original
  }
})

test('a host without a status bar logs that once', async () => {
  const { restore } = captureFetch()
  let calls = 0
  const host = mockHost({
    results: {
      'workspace.list': workspaces,
      'statusBar.update': () => {
        calls += 1
        throw new Error('desktop app only')
      }
    }
  })
  const worker = await mountWorker(main, { host })
  try {
    await settle()
    await worker.deactivate()
    assert.ok(calls >= 1)
    const lines = worker.logs.filter((line: any) => String(line.message ?? line).includes('status bar cannot be updated'))
    assert.equal(lines.length, 1)
  } finally {
    restore()
  }
})
