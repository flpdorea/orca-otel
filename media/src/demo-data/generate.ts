// Fakes three days of Orca activity for the dashboard screenshots: eight agent panes across four
// projects, with tasks, waits for input, focus time and Claude Code's cost and token counters.
// Writes <out>/data.om (OpenMetrics, for `promtool tsdb create-blocks-from openmetrics`) and
// <out>/otlp/*.json (OTLP/HTTP JSON logs and spans for the Collector), and prints the time zone
// to show the dashboard in: one where it is mid-afternoon now, so the working hours line up.
// Seeded, so a run at the same time of day draws the same three days. Run it with Node 22.18 or later:
//   node media/src/demo-data/generate.ts <out>
import { mkdirSync, openSync, readFileSync, writeFileSync, writeSync, closeSync } from 'node:fs'
import { join } from 'node:path'

const out = process.argv[2] ?? '.'
const VERSION: string = JSON.parse(readFileSync(new URL('../../../orca-plugin.json', import.meta.url), 'utf8')).version
const STEP = 60
const DAYS = 3
const NOW = Math.floor(Date.now() / 1000)
// A little past now, so the instant queries of the "Now" row still find data while screenshots run.
const END = NOW + 15 * 60
const START = NOW - DAYS * 86400

// Seeded random numbers (mulberry32), so the data is the same on every run.
let seed = 20261218
function random(): number {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const uniform = (low: number, high: number) => low + random() * (high - low)
const choice = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]
function gauss(): number {
  return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
}
const lognormal = (median: number, sigma = 0.6) => median * Math.exp(gauss() * sigma)
const hex = (digits: number) => Array.from({ length: digits }, () => Math.floor(random() * 16).toString(16)).join('')
const uuid = () => `${hex(8)}-${hex(4)}-4${hex(3)}-${choice(['8', '9', 'a', 'b'])}${hex(3)}-${hex(12)}`

// The time zone where it is about 15:00 now.
const ZONES = [
  'Pacific/Honolulu', 'America/Anchorage', 'America/Los_Angeles', 'America/Denver', 'America/Chicago', 'America/New_York',
  'America/Sao_Paulo', 'Atlantic/South_Georgia', 'Atlantic/Azores', 'Europe/London', 'Europe/Berlin', 'Europe/Athens',
  'Europe/Istanbul', 'Asia/Dubai', 'Asia/Karachi', 'Asia/Dhaka', 'Asia/Bangkok', 'Asia/Singapore', 'Asia/Tokyo',
  'Australia/Brisbane', 'Pacific/Noumea', 'Pacific/Auckland'
]
function offsetHours(zone: string, at: number): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(at * 1000))
  const local = Number(parts.find((p) => p.type === 'hour')?.value) + Number(parts.find((p) => p.type === 'minute')?.value) / 60
  const utc = (at % 86400) / 3600
  return ((local - utc + 36) % 24) - 12
}
const zone = ZONES.map((name) => ({ name, offset: offsetHours(name, NOW) }))
  .map((z) => ({ ...z, distance: Math.abs((((NOW / 3600 + z.offset) % 24) + 24) % 24 - 15.3) }))
  .sort((a, b) => a.distance - b.distance)[0]
// The offset at each hour, so a daylight saving change inside the three days moves the work hours.
const offsets = new Map<number, number>()
const offsetAt = (t: number) => {
  const hour = Math.floor(t / 3600)
  if (!offsets.has(hour)) offsets.set(hour, offsetHours(zone.name, hour * 3600))
  return offsets.get(hour) as number
}
const localHour = (t: number) => ((((t / 3600 + offsetAt(t)) % 24) + 24) % 24)
const localDay = (t: number) => Math.floor((t + offsetAt(t) * 3600) / 86400)

/** How likely an agent is to start a task now: office hours, a lunch dip, a little evening work. */
function activity(t: number): number {
  const hour = localHour(t)
  if (hour >= 12.25 && hour < 13.1) return 0.25
  if (hour >= 9 && hour < 18.5) return 1
  if (hour >= 8.5 && hour < 9) return 0.5
  if (hour >= 20.5 && hour < 22.5) return 0.12
  return 0
}

const BASE = {
  job: 'orca', instance: 'mbp-dev', host_name: 'mbp-dev', service_instance_id: 'mbp-dev',
  service_name: 'orca', service_version: VERSION, user_name: 'sam'
}
const TASK_BOUNDS = [10, 30, 60, 120, 300, 600, 1200, 1800, 3600, 7200, 14400]
const WAIT_BOUNDS = [5, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600, 7200, 14400]

type Pane = { agent: string; project: string; workspace: string; branch: string; kind: string; taskMin: number; waitMin: number }
const PANES: Pane[] = [
  { agent: 'claude', project: 'api', workspace: 'billing', branch: 'feat/usage-billing', kind: 'worktree', taskMin: 14, waitMin: 2.5 },
  { agent: 'claude', project: 'api', workspace: 'login-timeout', branch: 'fix/login-timeout', kind: 'worktree', taskMin: 6, waitMin: 1.5 },
  { agent: 'codex', project: 'api', workspace: 'rate-limits', branch: 'feat/rate-limits', kind: 'worktree', taskMin: 9, waitMin: 2 },
  { agent: 'claude', project: 'web', workspace: 'onboarding', branch: 'feat/onboarding-v2', kind: 'worktree', taskMin: 11, waitMin: 3 },
  { agent: 'codex', project: 'web', workspace: 'deps', branch: 'chore/bump-deps', kind: 'worktree', taskMin: 4, waitMin: 1 },
  { agent: 'claude', project: 'mobile', workspace: 'push', branch: 'feat/push-notifications', kind: 'worktree', taskMin: 17, waitMin: 4 },
  { agent: 'codex', project: 'mobile', workspace: 'resume-crash', branch: 'fix/crash-on-resume', kind: 'worktree', taskMin: 7, waitMin: 2 },
  { agent: 'claude', project: 'infra', workspace: 'infra', branch: 'main', kind: 'folder', taskMin: 9, waitMin: 2 }
]
// Orca rarely reports an outcome, so most tasks count as unknown.
const OUTCOMES: [string, number][] = [
  ['unknown', 0.47], ['success', 0.37], ['failure', 0.06], ['interruption', 0.04], ['cancellation', 0.03], ['superseded', 0.015], ['abandoned', 0.015]
]
function outcome(): string {
  let r = random()
  for (const [value, weight] of OUTCOMES) if ((r -= weight) <= 0) return value
  return 'unknown'
}

type Task = { pane: number; start: number; end: number; waits: [number, number][]; outcome: string; session: string }
const tasks: Task[] = []

// Ends each task's waits and duration; waits come in the middle of the work.
function makeTask(pane: number, start: number, session: string, work: number, waitCount: number): Task {
  const waits: [number, number][] = []
  let cursor = start + work * uniform(0.15, 0.4)
  for (let i = 0; i < waitCount; i++) {
    const wait = Math.min(45 * 60, Math.max(4, lognormal(PANES[pane].waitMin * 60, 0.8) * (random() < 0.03 ? 4 : 1)))
    waits.push([cursor, cursor + wait])
    cursor += wait + work * uniform(0.1, 0.3)
  }
  const waited = waits.reduce((sum, [s, e]) => sum + e - s, 0)
  return { pane, start, end: Math.max(cursor, start + work + waited), waits, outcome: outcome(), session }
}

// The present, scripted so the "Now" row reads like a busy afternoon: three agents working
// (the longest for 47 minutes) and two waiting on you (the longest for 12 minutes).
const FOREVER = END + 86400
const sessions = new Map<string, string>()
const sessionOf = (pane: number, t: number) => {
  const key = `${pane}:${localDay(t)}`
  if (!sessions.has(key)) sessions.set(key, uuid())
  return sessions.get(key) as string
}
// Minutes ago, off the minute, so the log times don't all end in the same second.
const ago = (minutes: number) => NOW - minutes * 60 - Math.floor(uniform(0, 50))
const present: Task[] = [
  { pane: 0, start: ago(47), end: FOREVER, waits: [[ago(31), ago(28)]], outcome: 'unknown', session: '' },
  { pane: 3, start: ago(25), end: FOREVER, waits: [[ago(12), FOREVER]], outcome: 'unknown', session: '' },
  { pane: 4, start: ago(8), end: FOREVER, waits: [], outcome: 'unknown', session: '' },
  { pane: 5, start: ago(19), end: FOREVER, waits: [[ago(14), ago(11)]], outcome: 'unknown', session: '' },
  { pane: 6, start: ago(6), end: FOREVER, waits: [[ago(3), FOREVER]], outcome: 'unknown', session: '' }
]
for (const task of present) task.session = sessionOf(task.pane, task.start)

PANES.forEach((pane, index) => {
  const scripted = present.find((task) => task.pane === index)
  const stop = scripted ? scripted.start - lognormal(6 * 60, 0.5) : NOW - lognormal(40 * 60, 0.6)
  let t = START + uniform(0, 3600)
  while (t < stop) {
    if (random() > activity(t)) {
      t += 300
      continue
    }
    const work = Math.min(150 * 60, Math.max(20, lognormal(pane.taskMin * 60, 0.65)))
    const task = makeTask(index, t, sessionOf(index, t), work, choice([0, 0, 1, 1, 1, 1, 2, 2, 3]))
    if (task.end > stop) break
    tasks.push(task)
    t = task.end + lognormal(7 * 60, 0.9)
  }
  if (scripted) tasks.push(scripted)
})
tasks.sort((a, b) => a.start - b.start)

// Metrics, one sample a minute.
type Series = Map<string, [number, number][]>
const families = new Map<string, { type: string; series: Series }>()
function sample(family: string, type: string, labels: string, t: number, value: number): void {
  if (!families.has(family)) families.set(family, { type, series: new Map() })
  const series = (families.get(family) as { series: Series }).series
  // A counter or histogram starts at 0 a step before its first value, as Prometheus's
  // created-timestamp zero ingestion does for the real stack; increase() then counts that value.
  if (!series.has(labels)) series.set(labels, type === 'gauge' || t <= START ? [] : [[t - STEP, 0]])
  ;(series.get(labels) as [number, number][]).push([t, value])
}
const labels = (extra: Record<string, string>) =>
  '{' + Object.entries({ ...BASE, ...extra }).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}="${v}"`).join(',') + '}'

const stateAt = (task: Task, t: number): string | null => {
  if (t < task.start || t >= task.end) return null
  return task.waits.some(([s, e]) => s <= t && t < e) ? 'needs_input' : 'working'
}
const bucketIndex = (bounds: number[], value: number) => {
  const index = bounds.findIndex((bound) => value <= bound)
  return index < 0 ? bounds.length : index
}
type Hist = { buckets: number[]; sum: number; count: number }
const finished = tasks.filter((task) => task.end <= END).sort((a, b) => a.end - b.end)
// As the tracker does: every answered wait counts, only the one an abandoned task cut short does not.
const answered = tasks.flatMap((task) => task.waits.filter(([, e]) => e <= END && (task.outcome !== 'abandoned' || e < task.end)).map(([s, e]) => ({ s, e, task }))).sort((a, b) => a.e - b.e)
const counts = new Map<string, number>()
const taskHist = new Map<string, Hist>()
const waitHist = new Map<string, Hist>()
const focus = new Map<string, number>()
const cost = new Map<string, number>()
const tokens = new Map<string, number>()
const workspaceEvents = new Map<string, number>()
const seenAgentKeys = new Set<string>()
let taskIndex = 0
let waitIndex = 0
let focused: string | null = null
let dropped = 0
const record = (store: Map<string, Hist>, key: string, bounds: number[], value: number) => {
  const hist = store.get(key) ?? { buckets: new Array(bounds.length + 1).fill(0), sum: 0, count: 0 }
  hist.buckets[bucketIndex(bounds, value)] += 1
  hist.sum += value
  hist.count += 1
  store.set(key, hist)
}

for (let t = START - (START % STEP); t < END; t += STEP) {
  const current = new Map<string, number>()
  const oldest = { working: 0, needs_input: 0 }
  const live = new Map<string, Pane>()
  for (const task of tasks) {
    if (task.start > t) break
    const pane = PANES[task.pane]
    if (Math.min(task.end, NOW) + 86400 >= t) live.set(task.session, pane)
    const state = stateAt(task, t)
    if (!state) continue
    const key = `${pane.project}|${pane.agent}|${state}`
    current.set(key, (current.get(key) ?? 0) + 1)
    seenAgentKeys.add(key)
    if (state === 'working') {
      oldest.working = Math.max(oldest.working, t - task.start)
      if (pane.agent === 'claude') {
        cost.set(task.session, (cost.get(task.session) ?? 0) + uniform(0.015, 0.06))
        for (const [type, rate] of [['input', 2400], ['output', 700], ['cacheRead', 14000], ['cacheCreation', 1800]] as const) {
          const k = `${task.session}|${type}`
          tokens.set(k, (tokens.get(k) ?? 0) + Math.round(rate * uniform(0.4, 1.6)))
        }
      }
    } else {
      const since = Math.max(...task.waits.filter(([s]) => s <= t).map(([s]) => s))
      oldest.needs_input = Math.max(oldest.needs_input, t - since)
    }
  }
  for (const key of seenAgentKeys) {
    const [project, agent, state] = key.split('|')
    sample('orca_agent_count', 'gauge', labels({ orca_project: project, orca_agent_name: agent, orca_agent_state: state }), t, current.get(key) ?? 0)
  }
  for (const [state, value] of Object.entries(oldest)) sample('orca_agent_oldest_seconds', 'gauge', labels({ orca_agent_state: state }), t, Math.round(value))
  for (const [session, pane] of live) {
    sample('orca_agent_session_info', 'gauge', labels({
      session_id: session, orca_agent_name: pane.agent, orca_project: pane.project, orca_workspace: pane.workspace,
      orca_workspace_kind: pane.kind, vcs_ref_head_name: pane.branch
    }), t, 1)
  }

  while (taskIndex < finished.length && finished[taskIndex].end <= t) {
    const task = finished[taskIndex++]
    const pane = PANES[task.pane]
    const key = `${pane.project}|${pane.agent}|${task.outcome}`
    counts.set(key, (counts.get(key) ?? 0) + 1)
    record(taskHist, `${pane.project}|${pane.agent}`, TASK_BOUNDS, task.end - task.start)
  }
  while (waitIndex < answered.length && answered[waitIndex].e <= t) {
    const { s, e, task } = answered[waitIndex++]
    const pane = PANES[task.pane]
    record(waitHist, `${pane.project}|${pane.agent}`, WAIT_BOUNDS, e - s)
  }
  for (const [key, value] of counts) {
    const [project, agent, result] = key.split('|')
    sample('orca_agent_tasks', 'counter', labels({ orca_project: project, orca_agent_name: agent, orca_agent_outcome: result }), t, value)
  }
  for (const [family, bounds, store] of [['orca_agent_task_duration_seconds', TASK_BOUNDS, taskHist], ['orca_agent_wait_duration_seconds', WAIT_BOUNDS, waitHist]] as const) {
    for (const [key, hist] of store) {
      const [project, agent] = key.split('|')
      const base = { orca_project: project, orca_agent_name: agent }
      let running = 0
      ;[...bounds, Infinity].forEach((bound, i) => {
        running += hist.buckets[i]
        sample(family, 'histogram', labels({ ...base, le: bound === Infinity ? '+Inf' : String(bound) }) + '|bucket', t, running)
      })
      sample(family, 'histogram', labels(base) + '|sum', t, Math.round(hist.sum * 1000) / 1000)
      sample(family, 'histogram', labels(base) + '|count', t, hist.count)
    }
  }

  // Focus: one project at a time, in stretches of about 40 minutes, with short breaks (a
  // meeting, another app) and slower afternoons after lunch.
  const at = activity(t)
  if (at === 0) focused = null
  else if (focused === null ? random() < 0.12 * at : random() < 0.025) focused = random() < 0.2 ? null : choice(['api', 'api', 'api', 'web', 'web', 'mobile', 'mobile', 'infra'])
  if (focused) focus.set(focused, (focus.get(focused) ?? 0) + Math.round(uniform(at < 1 ? 15 : 40, STEP)))
  for (const [project, value] of focus) {
    sample('orca_workspace_focus_time_seconds', 'counter', labels({ orca_project: project, orca_workspace_kind: project === 'infra' ? 'folder' : 'worktree' }), t, value)
  }

  // Workspaces: now and then one is created, and one is removed after its branch merges.
  if (random() < 0.0025 * at) {
    const project = choice(['api', 'web', 'mobile'])
    for (const event of ['created', 'removed']) {
      if (event === 'removed' && random() < 0.4) continue
      workspaceEvents.set(`${project}|${event}`, (workspaceEvents.get(`${project}|${event}`) ?? 0) + 1)
    }
  }
  for (const [key, value] of workspaceEvents) {
    const [project, event] = key.split('|')
    sample('orca_workspace_events', 'counter', labels({ orca_project: project, orca_workspace_event: event }), t, value)
  }
  for (const [project, kind, base] of [['api', 'worktree', 3], ['web', 'worktree', 2], ['mobile', 'worktree', 2], ['infra', 'folder', 1]] as const) {
    const delta = (workspaceEvents.get(`${project}|created`) ?? 0) - (workspaceEvents.get(`${project}|removed`) ?? 0)
    sample('orca_workspace_count', 'gauge', labels({ orca_project: project, orca_workspace_kind: kind }), t, base + (kind === 'worktree' ? delta : 0))
  }
  sample('orca_exporter_up', 'gauge', labels({}), t, 1)
  if (random() < 0.0004) dropped += 1 + Math.floor(random() * 3)
  sample('orca_exporter_dropped', 'counter', labels({}), t, dropped)

  // Claude Code's own counters, from its own exporter: they join on session_id.
  for (const [session, value] of cost) {
    sample('claude_code_cost_usage_USD', 'counter', `{model="claude-opus-5-5",service_name="claude-code",session_id="${session}",user_name="sam"}`, t, Math.round(value * 10000) / 10000)
  }
  for (const [key, value] of tokens) {
    const [session, type] = key.split('|')
    sample('claude_code_token_usage_tokens', 'counter', `{model="claude-opus-5-5",service_name="claude-code",session_id="${session}",type="${type}",user_name="sam"}`, t, value)
  }
}

mkdirSync(join(out, 'otlp'), { recursive: true })
const file = openSync(join(out, 'data.om'), 'w')
let lines = 0
for (const [family, { type, series }] of families) {
  writeSync(file, `# TYPE ${family} ${type}\n`)
  for (const [key, points] of series) {
    const [labelSet, part] = key.split('|')
    const suffix = part ? `_${part}` : type === 'counter' ? '_total' : ''
    let chunk = ''
    for (const [t, value] of points) chunk += `${family}${suffix}${labelSet} ${value} ${t}\n`
    writeSync(file, chunk)
    lines += points.length
  }
}
writeSync(file, '# EOF\n')
closeSync(file)

// Logs for the last day and spans for the last hours, as the plugin sends them.
type Value = string | number | null
const attributes = (values: Record<string, Value>) =>
  Object.entries(values)
    .filter(([, value]) => value !== null)
    .map(([key, value]) => ({ key, value: typeof value === 'number' ? { intValue: String(value) } : { stringValue: value } }))
const resource = { attributes: attributes({ 'service.name': 'orca', 'service.version': VERSION, 'host.name': 'mbp-dev', 'user.name': 'sam', 'service.instance.id': 'mbp-dev' }) }
const scope = { name: 'orca-otel-exporter', version: VERSION }
const nanos = (t: number) => String(Math.round(t * 1000)) + '000000'
const logs: { at: number; record: unknown }[] = []
const spans: unknown[] = []
for (const task of tasks) {
  if (task.end < NOW - 86400 && task.end <= END) continue
  const pane = PANES[task.pane]
  const common = {
    'orca.project': pane.project, 'orca.workspace': pane.workspace, 'orca.workspace.kind': pane.kind, 'vcs.ref.head.name': pane.branch,
    'session.id': task.session, 'orca.pane.key': `pane-${task.pane}`, 'orca.agent.name': pane.agent
  }
  const changes: [number, string, string, string | null][] = [[task.start, 'working', 'done', null]]
  for (const [s, e] of task.waits) {
    changes.push([s, 'needs_input', 'working', null])
    if (e <= NOW) changes.push([e, 'working', 'needs_input', null])
  }
  // Logs carry the outcome Orca reports, so none for unknown; the metric and the span say unknown.
  if (task.end <= NOW) changes.push([task.end, task.outcome === 'abandoned' ? 'gone' : 'done', changes[changes.length - 1][1], task.outcome === 'unknown' ? null : task.outcome])
  for (const [at, state, previous, result] of changes) {
    if (at > NOW || at < NOW - 86400) continue
    logs.push({
      at,
      record: {
        timeUnixNano: nanos(at), severityNumber: result === 'failure' ? 13 : 9, severityText: result === 'failure' ? 'WARN' : 'INFO', body: { stringValue: `agent ${state}` },
        attributes: attributes({ 'event.name': 'orca.agent.state_changed', 'orca.agent.state': state, 'orca.agent.previous_state': previous, 'orca.agent.outcome': result, ...common })
      }
    })
  }
  // Spans for the last three hours only: Tempo's search returns any 20 matches, not the newest.
  if (task.end > NOW || task.end < NOW - 3 * 3600) continue
  spans.push({
    traceId: hex(32), spanId: hex(16), name: 'orca.agent.task', kind: 1, startTimeUnixNano: nanos(task.start), endTimeUnixNano: nanos(task.end),
    status: task.outcome === 'failure' ? { code: 2 } : {},
    attributes: attributes({ ...common, 'orca.agent.outcome': task.outcome, 'orca.agent.needs_input.duration': Math.round(task.waits.reduce((sum, [s, e]) => sum + e - s, 0)) })
  })
}
logs.sort((a, b) => a.at - b.at)
for (let i = 0; i < logs.length; i += 500) {
  const body = { resourceLogs: [{ resource, scopeLogs: [{ scope, logRecords: logs.slice(i, i + 500).map((l) => l.record) }] }] }
  writeFileSync(join(out, 'otlp', `logs-${String(i / 500).padStart(3, '0')}.json`), JSON.stringify(body))
}
for (let i = 0; i < spans.length; i += 200) {
  const body = { resourceSpans: [{ resource, scopeSpans: [{ scope, spans: spans.slice(i, i + 200) }] }] }
  writeFileSync(join(out, 'otlp', `traces-${String(i / 200).padStart(3, '0')}.json`), JSON.stringify(body))
}
console.error(`${tasks.length} tasks, ${lines} samples, ${logs.length} logs, ${spans.length} spans; local time ${localHour(NOW).toFixed(1)} in ${zone.name}`)
console.log(zone.name)
