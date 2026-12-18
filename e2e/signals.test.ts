// End to end: the real worker, a real OpenTelemetry Collector and a real Prometheus. Checks that
// every metric docs/signals.md documents arrives under the name Prometheus gives it, with the labels
// dashboards use, and that logs and spans reach the Collector. Run it with e2e/run.sh; without
// its environment it is skipped, so `orca plugin test .` stays offline.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { assert, mockHost, mountWorker } from 'orca/testing'
import * as main from '../src/worker'

const endpoint = process.env.OTEL_E2E_ENDPOINT
const prometheus = process.env.OTEL_E2E_PROMETHEUS
const files = process.env.OTEL_E2E_FILES
const skip = !endpoint || !prometheus || !files ? 'set by e2e/run.sh' : false

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * The metrics the Metrics table of docs/signals.md documents, with their type and unit. Throws on a row it
 * cannot read (another unit, say), so a new metric is never skipped without notice.
 */
export function documentedMetrics(readme: string): { name: string; type: string; seconds: boolean }[] {
  const section = readme.slice(readme.indexOf('## Metrics'), readme.indexOf('## Logs'))
  const rows = section.split('\n').filter((line) => line.startsWith('| `'))
  return rows.map((row) => {
    const match = /^\| `([a-z.]+)` \| (counter|gauge|histogram)(, s)? \|/.exec(row)
    if (!match) throw new Error(`cannot read this Metrics row; teach prometheusName its unit: ${row}`)
    return { name: match[1], type: match[2], seconds: Boolean(match[3]) }
  })
}

/** The name Prometheus's OTLP receiver gives a metric (underscores, unit and type suffixes). */
export function prometheusName({ name, type, seconds }: { name: string; type: string; seconds: boolean }): string {
  const base = `${name.replace(/\./g, '_')}${seconds ? '_seconds' : ''}`
  if (type === 'counter') return `${base}_total`
  if (type === 'histogram') return `${base}_bucket`
  return base
}

async function query(expr: string): Promise<{ metric: Record<string, string>; value: [number, string] }[]> {
  const response = await fetch(`${prometheus}/api/v1/query?query=${encodeURIComponent(expr)}`)
  const body = (await response.json()) as { data: { result: { metric: Record<string, string>; value: [number, string] }[] } }
  return body.data.result
}

/** Waits for `expr` to have a result in Prometheus; the Collector batches for a second. */
async function series(expr: string, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const result = await query(expr)
    if (result.length > 0 || Date.now() > deadline) return result
    await sleep(1000)
  }
}

/** Every attribute value of every record the Collector wrote to `file`, as one string. */
function written(file: string): string {
  try {
    return readFileSync(join(files ?? '', file), 'utf8')
  } catch {
    return ''
  }
}

test('documented metrics, logs and spans reach Prometheus and the Collector', { skip, timeout: 180_000 }, async () => {
  const now = Date.now()
  const workspaces = {
    workspaces: [
      {
        id: 'p1::/home/u/e2e',
        kind: 'worktree',
        name: 'e2e-ws',
        project: 'e2e-project',
        projectId: 'p1',
        path: '/home/u/e2e',
        branch: 'feat/e2e',
        hostId: 'local',
        status: { state: 'active', unread: false, terminalCount: 1, lastActivityAt: now }
      }
    ],
    truncated: false
  }
  const host = mockHost({
    settings: { endpoint: endpoint ?? '', intervalSeconds: 5, resourceAttributes: 'deployment.environment=e2e' },
    results: {
      'workspace.list': workspaces,
      'project.list': { projects: [{ id: 'p1', name: 'e2e-project', kind: 'git', hostId: 'local', path: '/home/u/e2e' }], truncated: false },
      'agents.list': { agents: [{ terminalId: 't1', title: null, agent: 'codex', state: 'working', stateStartedAt: now, sessionId: 's-e2e' }] },
      'statusBar.update': { ok: true },
      'notifications.show': { delivered: true }
    }
  })
  const worker = await mountWorker(main, { host })
  const id = 'p1::/home/u/e2e'
  const base = { workspaceId: id, workspaceListId: id, paneKey: 'pane-e2e', terminalId: 't1', sessionId: 's-e2e' }
  await worker.emit('workspace.created', { workspaceId: id, workspaceListId: id, kind: 'worktree', path: '/home/u/e2e', branch: 'feat/e2e' })
  await worker.emit('workspace.changed', { context: { workspaceId: id, branch: 'feat/e2e', displayName: 'e2e-ws', terminals: [] } })
  // One finished task, and the agent working on a second one, so every gauge has a point.
  await worker.emit('agent.status.changed', { ...base, state: 'working', receivedAt: Date.now() })
  await worker.emit('agent.status.changed', { ...base, state: 'waiting', receivedAt: Date.now() })
  await worker.emit('agent.status.changed', {
    ...base,
    state: 'done',
    receivedAt: Date.now(),
    mainAgent: { state: 'done', outcome: 'success', stateStartedAt: Date.now() }
  })
  await worker.emit('agent.status.changed', { ...base, state: 'working', receivedAt: Date.now() })
  // Two flushes at least: a new focus series goes out at 0 first.
  await sleep(12_000)
  await worker.deactivate()
  assert.deepEqual(worker.logs.filter((line) => String(line).includes('failed')), [], 'no failure logged')

  const readme = readFileSync(new URL('../docs/signals.md', import.meta.url), 'utf8')
  const documented = documentedMetrics(readme)
  assert.ok(documented.length >= 10, `docs/signals.md lists ${documented.length} metrics`)
  const missing: string[] = []
  for (const metric of documented) {
    const name = prometheusName(metric)
    const result = await series(`${name}{deployment_environment="e2e"}`, missing.length > 0 ? 5_000 : 60_000)
    if (result.length === 0) missing.push(`${metric.name} as ${name}`)
  }
  assert.deepEqual(missing, [], 'documented metrics missing in Prometheus')

  // The labels the example dashboard filters and groups on.
  const agents = await series('orca_agents{deployment_environment="e2e", orca_agent_state="working"} > 0')
  assert.equal(agents[0]?.metric.orca_project, 'e2e-project')
  assert.equal(agents[0]?.metric.orca_agent_name, 'codex')
  assert.ok(agents[0]?.metric.user_name, 'user_name copied from the resource')
  const tasks = await series('orca_agent_tasks_total{deployment_environment="e2e"}')
  assert.equal(tasks[0]?.metric.orca_agent_outcome, 'success')
  const session = await series('orca_agent_session{deployment_environment="e2e"}')
  assert.equal(session[0]?.metric.session_id, 's-e2e')
  assert.equal(session[0]?.metric.vcs_ref_head_name, 'feat/e2e')

  // Logs and spans: the Collector's file exporter flushes after its batch.
  const deadline = Date.now() + 30_000
  while ((!written('logs.jsonl').includes('orca.agent.state_changed') || !written('traces.jsonl').includes('agent task')) && Date.now() < deadline) {
    await sleep(1000)
  }
  const logs = written('logs.jsonl')
  for (const event of ['orca.agent.state_changed', 'orca.workspace.created']) assert.ok(logs.includes(event), `log ${event}`)
  const traces = written('traces.jsonl')
  assert.ok(traces.includes('"agent task"'), 'task span')
  assert.ok(traces.includes('s-e2e'), 'span carries the session id')
})

test('the docs/signals.md parser finds the metrics table', () => {
  const readme = readFileSync(new URL('../docs/signals.md', import.meta.url), 'utf8')
  const names = documentedMetrics(readme).map(prometheusName)
  assert.ok(names.includes('orca_agent_task_duration_seconds_bucket'))
  assert.ok(names.includes('orca_workspace_focus_seconds_total'))
  assert.ok(names.includes('orca_agents'))
  assert.throws(() => documentedMetrics('## Metrics\n| `orca.agent.tokens` | counter, {token} | x |\n## Logs'), /cannot read/)
})
