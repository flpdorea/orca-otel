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
    for (const name of ['orca.exporter.up', 'orca.workspace.count', 'orca.agent.oldest']) {
      assert.ok(sentNames.includes(name), name)
    }
    // No agent heard of yet: a metric without a data point would make Prometheus refuse the request.
    assert.ok(!sentNames.includes('orca.agent.count'))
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
  const host = mockHost({ settings: { endpoint: '  ', intervalSeconds: 1, projectNames: 'shout' } })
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
      intervalSeconds: 5,
      includeProjects: '',
      excludeProjects: '',
      projectNames: 'keep',
      branchNames: 'keep'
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

const acmeList = {
  workspaces: [
    { id: 'p1::/home/u/w1', kind: 'worktree', name: 'acme-w1', project: 'acme', projectId: 'p1', path: '/home/u/w1', branch: 'feat/acme-deal', hostId: 'local' },
    { id: 'p2::/home/u/w2', kind: 'worktree', name: 'fleet-w2', project: 'fleet', projectId: 'p2', path: '/home/u/w2', branch: 'main', hostId: 'local' }
  ],
  truncated: false
}
const projects = { projects: [{ id: 'p1', name: 'acme', kind: 'git', hostId: null, path: '/home/u/clients/acme' }, { id: 'p2', name: 'fleet', kind: 'git', hostId: null, path: '/home/u/fleet' }], truncated: false }

test('an excluded project never reaches the receiver, and hashed names go out instead of real ones', async () => {
  const { sent, restore } = captureFetch()
  const host = mockHost({
    settings: { excludeProjects: '**/clients/**', branchNames: 'hash' },
    results: { 'workspace.list': acmeList, 'project.list': projects }
  })
  const worker = await mountWorker(main, { host })
  try {
    for (const [id, pane] of [['p1::/home/u/w1', 'a'], ['p2::/home/u/w2', 'b']]) {
      await worker.emit('agent.status.changed', { workspaceId: id, workspaceListId: id, paneKey: pane, state: 'working', receivedAt: 1000 })
      await worker.emit('agent.status.changed', { workspaceId: id, workspaceListId: id, paneKey: pane, state: 'done', receivedAt: 2000 })
    }
    await worker.deactivate()
    const text = JSON.stringify(sent.map((s) => s.body))
    assert.ok(!text.includes('acme'), 'no trace of the excluded project')
    assert.ok(text.includes('"fleet"'), 'the other project goes out')
    assert.ok(!text.includes('"main"') && !text.includes('fleet-w2'), 'branch and workspace names hashed')
    assert.match(text, /"h-[0-9a-f]{12}"/)
  } finally {
    restore()
  }
})

test('hashes stay the same across restarts, with the salt kept in plugin storage', async () => {
  const { sent, restore } = captureFetch()
  const host = mockHost({ settings: { projectNames: 'hash' }, results: { 'workspace.list': workspaces } })
  const hashes: string[] = []
  try {
    for (let run = 0; run < 2; run += 1) {
      const worker = await mountWorker(main, { host })
      await worker.emit('agent.status.changed', { workspaceId: 'p1::/home/u/w1', paneKey: `k${run}`, state: 'working', receivedAt: 1000 })
      await worker.deactivate()
      const log = sent.filter((s) => s.url.endsWith('/v1/logs')).at(-1)
      const attributes = log?.body.resourceLogs[0].scopeLogs[0].logRecords[0].attributes ?? []
      hashes.push(attributes.find((a: any) => a.key === 'orca.project')?.value.stringValue)
    }
    assert.match(hashes[0], /^h-/)
    assert.equal(hashes[0], hashes[1])
  } finally {
    restore()
  }
})

test('the salt panel saves a shared salt as a secret, changes the hashes, and never hands it back', async () => {
  const { sent, restore } = captureFetch()
  const host = mockHost({
    settings: { projectNames: 'hash' },
    results: { 'workspace.list': workspaces, 'secrets.protection': { status: 'os-keyring' } }
  })
  const worker = await mountWorker(main, { host })
  try {
    await worker.emit('agent.status.changed', { workspaceId: 'p1::/home/u/w1', paneKey: 'a', state: 'working', receivedAt: 1000 })
    assert.deepEqual(await worker.request('salt.status'), { protection: 'os-keyring', shared: false })
    await assert.rejects(worker.request('salt.save', { value: 'short' }))
    await worker.request('salt.save', { value: 'team-salt-0123456789' })
    await worker.request('salt.clear')
    assert.equal(host.data().secrets.sharedSalt, undefined)
    const status = await worker.request('salt.save', { value: 'team-salt-0123456789' })
    assert.deepEqual(status, { protection: 'os-keyring', shared: true })
    assert.equal(host.data().secrets.sharedSalt, 'team-salt-0123456789')
    assert.ok(!JSON.stringify(worker.logs).includes('team-salt-0123456789'))
    await worker.emit('agent.status.changed', { workspaceId: 'p1::/home/u/w1', paneKey: 'b', state: 'working', receivedAt: 1000 })
    await worker.deactivate()
    const projectsSent = sent
      .filter((s) => s.url.endsWith('/v1/logs'))
      .flatMap((s) => s.body.resourceLogs[0].scopeLogs[0].logRecords)
      .map((r: any) => r.attributes.find((a: any) => a.key === 'orca.project')?.value.stringValue)
    // The log queued before the change was discarded; only the new hash goes out.
    assert.equal(new Set(projectsSent).size, 1)
  } finally {
    restore()
  }
})

test('plugin storage that fails does not stop the exporter when nothing is hashed', async () => {
  const { sent, restore } = captureFetch()
  const host = mockHost({
    results: {
      'workspace.list': workspaces,
      'storage.get': () => {
        throw new Error('storage unavailable')
      }
    }
  })
  const worker = await mountWorker(main, { host })
  try {
    await settle()
    assert.ok(sent.some((s) => s.url.endsWith('/v1/metrics')), 'exports go on')
    assert.ok(JSON.stringify(worker.logs).includes('cannot be read or kept in plugin storage'), 'storage failed')
  } finally {
    await worker.deactivate()
    restore()
  }
})

test('the salt panel says when the shared salt cannot be read, and hashing waits for it', async () => {
  const { sent, restore } = captureFetch()
  const host = mockHost({
    settings: { projectNames: 'hash' },
    results: {
      'workspace.list': workspaces,
      'secrets.protection': { status: 'os-keyring' },
      'secrets.get': () => {
        throw new Error('keyring locked')
      }
    }
  })
  const worker = await mountWorker(main, { host })
  try {
    await settle()
    assert.deepEqual(await worker.request('salt.status'), { protection: 'os-keyring', shared: null })
    await worker.deactivate()
    assert.equal(sent.length, 0, 'nothing sent while the salt is unknown')
  } finally {
    restore()
  }
})

test('focus time goes out for the workspace Orca says is focused', async () => {
  const { sent, restore } = captureFetch()
  const active = {
    workspaces: [{ ...workspaces.workspaces[0], status: { state: 'active', unread: false, terminalCount: 1, lastActivityAt: Date.now() } }],
    truncated: false
  }
  const host = mockHost({ results: { 'workspace.list': active } })
  const worker = await mountWorker(main, { host })
  try {
    await worker.emit('workspace.changed', { context: { workspaceId: 'p1::/home/u/w1', branch: 'feat/x', displayName: 'w1', terminals: [] } })
    await new Promise((resolve) => setTimeout(resolve, 1100))
    await worker.deactivate()
    const metrics = sent.filter((s) => s.url.endsWith('/v1/metrics')).at(-1)
    const focus = metrics?.body.resourceMetrics[0].scopeMetrics[0].metrics.find((m: any) => m.name === 'orca.workspace.focus.time')
    assert.ok(focus, 'focus metric sent')
    // Its first sample is 0 (see focus.ts); counting itself is covered in focus.test.ts.
    const point = focus.sum.dataPoints[0]
    assert.ok(point.attributes.some((a: any) => a.key === 'orca.project' && a.value.stringValue === 'fleet'))
  } finally {
    restore()
  }
})
