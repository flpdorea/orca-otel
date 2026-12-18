import { assert, test } from 'orca/testing'
import { Catalog, UNKNOWN } from './catalog'
import type { Metric } from './otlp'
import { type AgentState, type StatusEvent, Tracker } from './tracker'

const info = { workspace: 'feat-x', project: 'fleet', branch: 'feat/x', kind: 'worktree' as const }
const describe = (...ids: (string | null | undefined)[]) => (ids.includes('ws1') ? info : UNKNOWN)

function status(state: AgentState, at: number, extra: Partial<StatusEvent> = {}): StatusEvent {
  return { workspaceId: 'p::/w', workspaceListId: 'ws1', paneKey: 'pane1', state, receivedAt: at, sessionId: 's1', ...extra }
}

function metric(metrics: Metric[], name: string): Metric {
  const found = metrics.find((m) => m.name === name)
  if (!found) throw new Error(`no metric ${name}`)
  return found
}

test('a task runs from the first busy state to done, ignoring repeats', () => {
  const tracker = new Tracker(describe)
  assert.ok(tracker.onStatus(status('working', 1000), 1000).log)
  assert.deepEqual(tracker.onStatus(status('working', 2000), 2000), {})
  tracker.onStatus(status('waiting', 3000), 3000)
  tracker.onStatus(status('working', 8000), 8000)
  const { log, span } = tracker.onStatus(status('done', 31_000, { mainAgent: { state: 'done', outcome: 'success', stateStartedAt: 31_000 } }), 31_000)
  assert.equal(log?.attributes['orca.agent.state'], 'done')
  assert.equal(log?.attributes['orca.agent.previous_state'], 'working')
  assert.ok(span)
  assert.equal(span.startMs, 1000)
  assert.equal(span.endMs, 31_000)
  assert.equal(span.attributes['orca.agent.needs_input.duration'], 5)
  assert.equal(span.attributes['orca.agent.outcome'], 'success')
  assert.equal(span.attributes['session.id'], 's1')
  assert.equal(span.attributes['orca.project'], 'fleet')
  assert.equal(span.attributes['vcs.ref.head.name'], 'feat/x')
  const metrics = tracker.metrics(40_000)
  const tasks = metric(metrics, 'orca.agent.tasks')
  assert.deepEqual(tasks.points, [{ attributes: { 'orca.project': 'fleet', 'orca.agent.name': 'unknown', 'orca.agent.outcome': 'success' }, value: 1 }])
  const duration = metric(metrics, 'orca.agent.task.duration')
  assert.ok(duration.kind === 'histogram')
  assert.equal(duration.points[0].sum, 30)
  assert.equal(duration.points[0].counts[1], 1)
})

test('a missing outcome counts as unknown, a failure marks the span', () => {
  const tracker = new Tracker(describe)
  tracker.onStatus(status('working', 0), 0)
  assert.equal(tracker.onStatus(status('done', 1000), 1000).span?.attributes['orca.agent.outcome'], 'unknown')
  tracker.onStatus(status('working', 2000), 2000)
  const failed = tracker.onStatus(status('done', 3000, { mainAgent: { state: 'done', outcome: 'failure', stateStartedAt: 3000 } }), 3000)
  assert.equal(failed.span?.error, true)
  assert.equal(failed.log?.severity, 'WARN')
})

test('an agent first seen mid-task starts at the time Orca gives', () => {
  const tracker = new Tracker(describe)
  tracker.onStatus(status('working', 10_000, { mainAgent: { state: 'working', stateStartedAt: 4000 } }), 10_000)
  assert.equal(tracker.onStatus(status('done', 12_000), 12_000).span?.startMs, 4000)
})

test('a done agent first seen sends nothing', () => {
  const tracker = new Tracker(describe)
  assert.deepEqual(tracker.onStatus(status('done', 1000), 1000), {})
})

test('gauges report agents by state and the oldest wait, 0 when none', () => {
  const tracker = new Tracker(describe)
  let metrics = tracker.metrics(0)
  assert.deepEqual(metric(metrics, 'orca.agent.oldest').points.map((p) => ('value' in p ? p.value : -1)), [0, 0])
  tracker.onStatus(status('working', 0, { paneKey: 'a' }), 0)
  tracker.onStatus(status('working', 1000, { paneKey: 'b' }), 1000)
  tracker.onStatus(status('blocked', 5000, { paneKey: 'b' }), 5000)
  metrics = tracker.metrics(65_000)
  assert.deepEqual(metric(metrics, 'orca.agent.count').points, [
    { attributes: { 'orca.project': 'fleet', 'orca.agent.name': 'unknown', 'orca.agent.state': 'working' }, value: 1 },
    { attributes: { 'orca.project': 'fleet', 'orca.agent.name': 'unknown', 'orca.agent.state': 'needs_input' }, value: 1 }
  ])
  assert.deepEqual(metric(metrics, 'orca.agent.oldest').points.map((p) => ('value' in p ? p.value : -1)), [65, 60])
  const sessions = metric(metrics, 'orca.agent.session.info').points
  assert.equal(sessions.length, 2)
  assert.equal(sessions[0].attributes['session.id'], 's1')
  assert.equal(sessions[0].attributes['orca.workspace'], 'feat-x')
})

test('prune forgets agents done and quiet for a day', () => {
  const tracker = new Tracker(describe)
  tracker.onStatus(status('working', 0), 0)
  tracker.onStatus(status('done', 1000), 1000)
  tracker.prune(1000 + 25 * 3600_000)
  assert.equal(metric(tracker.metrics(1000 + 25 * 3600_000), 'orca.agent.session.info').points.length, 0)
})

test('catalog resolves list ids and workspace ids by path, and survives a failed list', async () => {
  let fail = false
  const rows = [{ id: 'p::/home/w', kind: 'worktree' as const, name: 'w', project: 'fleet', projectId: 'p', path: '/home/w', branch: 'main' }]
  const catalog = new Catalog(async () => {
    if (fail) throw new Error('down')
    return { workspaces: rows, truncated: false }
  }, () => 0, 0)
  await catalog.refresh()
  assert.equal(catalog.describe('other::/home/w').workspace, 'w')
  assert.equal(catalog.describe(null, 'p::/home/w').project, 'fleet')
  assert.equal(catalog.describe('nope').workspace, 'unknown')
  fail = true
  await catalog.refresh(true)
  assert.equal(catalog.describe('p::/home/w').workspace, 'w')
  assert.deepEqual(catalog.counts(), [{ project: 'fleet', kind: 'worktree', count: 1 }])
})

test('an agent first seen needing input counts its wait from when Orca says it started', () => {
  const tracker = new Tracker(describe)
  tracker.onStatus(status('blocked', 7_200_000, { mainAgent: { state: 'blocked', stateStartedAt: 1000 } }), 7_200_000)
  const oldest = metric(tracker.metrics(7_201_000), 'orca.agent.oldest').points
  assert.equal(('value' in oldest[1] ? oldest[1].value : -1), 7200)
  const span = tracker.onStatus(status('done', 7_201_000), 7_201_000).span
  assert.equal(span?.attributes['orca.agent.needs_input.duration'], 7200)
})

test('reap ends agents whose workspace is gone, and the gauge drops to 0', () => {
  const tracker = new Tracker(describe)
  tracker.onStatus(status('working', 0, { paneKey: 'a' }), 0)
  tracker.onStatus(status('blocked', 0, { paneKey: 'b', workspaceListId: 'other', workspaceId: 'x::/other' }), 0)
  tracker.metrics(1000)
  const { logs, spans } = tracker.reap((ids) => ids.includes('ws1'), 5000)
  assert.equal(spans.length, 1)
  assert.equal(spans[0].attributes['orca.agent.outcome'], 'abandoned')
  assert.equal(logs[0].attributes['orca.agent.state'], 'gone')
  const agents = metric(tracker.metrics(6000), 'orca.agent.count').points
  assert.deepEqual(agents, [
    { attributes: { 'orca.project': 'unknown', 'orca.agent.name': 'unknown', 'orca.agent.state': 'needs_input' }, value: 1 },
    { attributes: { 'orca.project': 'fleet', 'orca.agent.name': 'unknown', 'orca.agent.state': 'working' }, value: 0 }
  ])
  const tasks = metric(tracker.metrics(6000), 'orca.agent.tasks').points
  assert.deepEqual(tasks, [{ attributes: { 'orca.project': 'fleet', 'orca.agent.name': 'unknown', 'orca.agent.outcome': 'abandoned' }, value: 1 }])
})

test('catalog: gone means missing from a whole list or left with no terminal', async () => {
  let list = {
    workspaces: [{ id: 'p::/a', kind: 'worktree' as const, name: 'a', path: '/a', branch: null, status: { terminalCount: 0 } }],
    truncated: false
  }
  const catalog = new Catalog(async () => list, () => 0, 0)
  await catalog.refresh()
  assert.equal(catalog.isGone(['p::/a']), true)
  assert.equal(catalog.isGone(['p::/b']), true)
  assert.equal(catalog.isGone([null, undefined]), false)
  assert.deepEqual(catalog.counts(), [{ project: 'unknown', kind: 'worktree', count: 1 }])
  list = { workspaces: [], truncated: true }
  await catalog.refresh(true)
  assert.equal(catalog.isGone(['p::/b']), false)
  // A pair seen before and now empty counts 0.
  assert.deepEqual(catalog.counts(), [{ project: 'unknown', kind: 'worktree', count: 0 }])
})

test('catalog: a forced refresh during a running one reads the list again', async () => {
  let calls = 0
  let release = () => {}
  const catalog = new Catalog(async () => {
    calls += 1
    if (calls === 1) await new Promise<void>((resolve) => (release = resolve))
    return { workspaces: calls === 1 ? [] : [{ id: 'new', kind: 'worktree' as const, name: 'n', path: '/n', branch: null }], truncated: false }
  }, () => 0, 0)
  const first = catalog.refresh()
  const forced = catalog.refresh(true)
  release()
  await first
  await forced
  assert.equal(calls, 2)
  assert.equal(catalog.describe('new').workspace, 'n')
})

test('the agent name labels its logs, span and metrics', () => {
  const tracker = new Tracker(describe)
  const { log } = tracker.onStatus(status('working', 1000, { agentName: 'codex' }), 1000)
  assert.equal(log?.attributes['orca.agent.name'], 'codex')
  const { span } = tracker.onStatus(status('done', 5000), 5000)
  assert.equal(span?.attributes['orca.agent.name'], 'codex', 'a later event without the name keeps it')
  const metrics = tracker.metrics(6000)
  assert.equal(metric(metrics, 'orca.agent.tasks').points[0].attributes['orca.agent.name'], 'codex')
  assert.equal(metric(metrics, 'orca.agent.task.duration').points[0].attributes['orca.agent.name'], 'codex')
})

/** The waits `orca.agent.wait.duration` counted, as [count, sum] per project and agent. */
function waits(tracker: Tracker, nowMs: number): [number, number][] {
  const histogram = metric(tracker.metrics(nowMs), 'orca.agent.wait.duration')
  assert.ok(histogram.kind === 'histogram')
  return histogram.points.map((point) => [point.count, point.sum])
}

test('each wait for input counts once when the agent goes on, blocked and waiting as one wait', () => {
  const tracker = new Tracker(describe)
  tracker.onStatus(status('working', 1000), 1000)
  tracker.onStatus(status('blocked', 2000), 2000)
  tracker.onStatus(status('waiting', 5000), 5000)
  // The oldest wait counts from the first ask, not from the switch to waiting.
  const gauge = metric(tracker.metrics(9000), 'orca.agent.oldest')
  assert.ok(gauge.kind === 'gauge')
  assert.equal(gauge.points.find((p) => p.attributes['orca.agent.state'] === 'needs_input')?.value, 7)
  assert.deepEqual(waits(tracker, 9000), [])
  tracker.onStatus(status('working', 12_000), 12_000)
  tracker.onStatus(status('waiting', 20_000), 20_000)
  tracker.onStatus(status('done', 23_000), 23_000)
  assert.deepEqual(waits(tracker, 30_000), [[2, 13]])
})

test('a wait cut short by an abandoned agent, or in a project filtered out, is not counted', () => {
  const tracker = new Tracker(describe)
  tracker.onStatus(status('waiting', 1000), 1000)
  tracker.reap(() => true, 60_000)
  assert.deepEqual(waits(tracker, 60_000), [])
  const excluded = new Tracker(() => ({ ...info, excluded: true }))
  excluded.onStatus(status('waiting', 1000), 1000)
  excluded.onStatus(status('working', 2000), 2000)
  assert.deepEqual(waits(excluded, 3000), [])
})

test('an agent first seen needing input counts its wait from when Orca says it asked', () => {
  const tracker = new Tracker(describe)
  tracker.onStatus(status('waiting', 10_000, { mainAgent: { state: 'waiting', stateStartedAt: 4000 } }), 10_000)
  tracker.onStatus(status('working', 12_000), 12_000)
  assert.deepEqual(waits(tracker, 13_000), [[1, 8]])
})

test('a wait can follow done directly, repeats do not restart it, and one open across a privacy change still counts', () => {
  const tracker = new Tracker(describe)
  tracker.onStatus(status('done', 1000), 1000)
  tracker.onStatus(status('waiting', 2000), 2000)
  tracker.onStatus(status('done', 4000), 4000)
  assert.deepEqual(waits(tracker, 5000), [[1, 2]])
  tracker.onStatus(status('blocked', 10_000), 10_000)
  tracker.onStatus(status('blocked', 12_000), 12_000)
  tracker.restartCounters()
  tracker.onStatus(status('working', 15_000), 15_000)
  assert.deepEqual(waits(tracker, 16_000), [[1, 5]])
})

test('background work after the lead agent is done stays on the span, not in the duration', () => {
  const tracker = new Tracker(describe)
  tracker.onStatus(status('working', 0, { mainAgent: { state: 'working', stateStartedAt: 0 } }), 0)
  // The lead finishes its turn while a dev server it started keeps the combined state working.
  tracker.onStatus(status('working', 60_000, { mainAgent: { state: 'done', outcome: 'success', stateStartedAt: 60_000 } }), 60_000)
  tracker.onStatus(status('working', 90_000, { mainAgent: { state: 'done', outcome: 'success', stateStartedAt: 60_000 } }), 90_000)
  const { span } = tracker.onStatus(status('done', 300_000, { mainAgent: { state: 'done', outcome: 'success', stateStartedAt: 60_000 } }), 300_000)
  assert.equal(span?.startMs, 0)
  assert.equal(span?.endMs, 300_000)
  assert.equal(span?.attributes['orca.agent.background.duration'], 240)
  const duration = metric(tracker.metrics(310_000), 'orca.agent.task.duration')
  assert.ok(duration.kind === 'histogram')
  assert.equal(duration.points[0].sum, 60)
})

test('a lead agent that starts working again takes the task back, and without the lead the duration is all', () => {
  const tracker = new Tracker(describe)
  tracker.onStatus(status('working', 0, { mainAgent: { state: 'working', stateStartedAt: 0 } }), 0)
  tracker.onStatus(status('working', 10_000, { mainAgent: { state: 'done', stateStartedAt: 10_000 } }), 10_000)
  tracker.onStatus(status('working', 20_000, { mainAgent: { state: 'working', stateStartedAt: 20_000 } }), 20_000)
  const back = tracker.onStatus(status('done', 50_000, { mainAgent: { state: 'done', stateStartedAt: 50_000 } }), 50_000)
  assert.equal(back.span?.attributes['orca.agent.background.duration'], 0)
  tracker.onStatus(status('working', 60_000), 60_000)
  const plain = tracker.onStatus(status('done', 80_000), 80_000)
  assert.equal(plain.span?.attributes['orca.agent.background.duration'], 0)
  const duration = metric(tracker.metrics(90_000), 'orca.agent.task.duration')
  assert.ok(duration.kind === 'histogram')
  assert.equal(duration.points[0].sum, 70)
})

test('catalog: a project-less folder in the bots folder of Orca\'s profile is a bot, and counts as its own project', async () => {
  const catalog = new Catalog(
    async () => ({
      workspaces: [
        { id: 'b1', kind: 'folder', name: 'Clipper', project: null, path: '/home/u/.orca/bots/group-clipper', branch: null },
        { id: 'b2', kind: 'folder', name: 'Scout', project: null, path: 'C:\\Users\\u\\.orca\\bots\\scout', branch: null },
        { id: 'f1', kind: 'folder', name: 'notes', project: null, path: '/home/u/code/bots/notes', branch: null },
        { id: 'f2', kind: 'folder', name: 'x', project: null, path: '/home/u/code/orca-otel/bots/x', branch: null },
        { id: 'w1', kind: 'worktree', name: 'feat', project: 'api', path: '/home/u/api/feat', branch: 'feat' }
      ],
      truncated: false
    }),
    () => 0,
    0
  )
  await catalog.refresh()
  assert.equal(catalog.describe('b1').kind, 'bot')
  assert.equal(catalog.describe('b1').project, 'Clipper')
  assert.equal(catalog.describe('b2').kind, 'bot')
  assert.equal(catalog.describe('f1').kind, 'folder')
  assert.equal(catalog.describe('f2').kind, 'folder')
  assert.equal(catalog.describe('w1').kind, 'worktree')
  const counts = catalog.counts()
  assert.deepEqual(counts.find((c) => c.project === 'Clipper'), { project: 'Clipper', kind: 'bot', count: 1 })
})

test('an agent first heard of after its lead finished counts its task as background', () => {
  const tracker = new Tracker(describe)
  // After a restart: the lead ended its turn at 0, a dev server still runs at 3 hours.
  tracker.onStatus(status('working', 10_800_000, { mainAgent: { state: 'done', stateStartedAt: 1 } }), 10_800_000)
  const { span } = tracker.onStatus(status('done', 14_400_000, { mainAgent: { state: 'done', stateStartedAt: 1 } }), 14_400_000)
  assert.equal(span?.startMs, 1)
  assert.equal(span?.attributes['orca.agent.background.duration'], 14_400)
  const duration = metric(tracker.metrics(14_500_000), 'orca.agent.task.duration')
  assert.ok(duration.kind === 'histogram')
  assert.equal(duration.points[0].sum, 0)
})

test('background work that comes back after done is background from its first event, and not a task running long', () => {
  const tracker = new Tracker(describe)
  tracker.onStatus(status('working', 0, { mainAgent: { state: 'working', stateStartedAt: 0 } }), 0)
  tracker.onStatus(status('done', 10_000, { mainAgent: { state: 'done', stateStartedAt: 10_000 } }), 10_000)
  tracker.onStatus(status('working', 20_000, { mainAgent: { state: 'done', stateStartedAt: 10_000 } }), 20_000)
  const value = (name: string, state: string) => {
    const point = metric(tracker.metrics(3_620_000), name).points.find((p) => p.attributes['orca.agent.state'] === state)
    return point && 'value' in point ? point.value : -1
  }
  assert.equal(value('orca.agent.oldest', 'working'), 0)
  assert.equal(value('orca.agent.count', 'working'), 1)
  const { span } = tracker.onStatus(status('done', 80_000, { mainAgent: { state: 'done', stateStartedAt: 10_000 } }), 80_000)
  assert.equal(span?.attributes['orca.agent.background.duration'], 60)
})
