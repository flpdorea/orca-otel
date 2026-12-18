// Turns Orca's agent status changes into tasks: a task runs from the first status other
// than `done` to the next `done`. `blocked` and `waiting` both mean the agent needs a person
// (which one appears depends on the agent); both count as `needs_input` here.
import type { WorkspaceInfo } from './catalog'
import { type Attributes, type LogRecord, type Metric, randomId, type Span } from './otlp'
import { EVENTS, METRICS, metric, SPANS } from './signals'

export type AgentState = 'working' | 'blocked' | 'waiting' | 'done'

export type StatusEvent = {
  workspaceId: string | null
  workspaceListId?: string
  paneKey: string
  state: AgentState
  receivedAt: number
  mainAgent?: { state: AgentState; outcome?: string; stateStartedAt: number }
  sessionId?: string
  /** The agent's name, such as `claude` or `codex`, from `agents.list`; absent when unknown. */
  agentName?: string
}

type Task = {
  startMs: number
  traceId: string
  spanId: string
  needsInputMs: number
  /** When the lead agent finished its turn while background work it started kept the task going. */
  leadDoneMs?: number
}

type Agent = {
  paneKey: string
  workspaceIds: (string | null | undefined)[]
  sessionId?: string
  name: string
  state: AgentState
  sinceMs: number
  /** When the agent's current wait for input began; `blocked` and `waiting` are one wait. */
  waitSinceMs?: number
  lastSeenMs: number
  task?: Task
}

export const DURATION_BOUNDS = [...METRICS.taskDuration.bounds]

/** Agents done and quiet for this long are forgotten; any agent quiet for a week too. */
const FORGET_DONE_MS = 24 * 3600_000
const FORGET_ANY_MS = 7 * 24 * 3600_000

const needsInput = (state: AgentState): boolean => state === 'blocked' || state === 'waiting'

function group(state: AgentState): string {
  return needsInput(state) ? 'needs_input' : state
}

class Counter {
  private values = new Map<string, { attributes: Attributes; value: number }>()
  add(attributes: Attributes, value = 1): void {
    const key = JSON.stringify(attributes)
    const entry = this.values.get(key) ?? { attributes, value: 0 }
    entry.value += value
    this.values.set(key, entry)
  }
  points(): { attributes: Attributes; value: number }[] {
    return [...this.values.values()]
  }
}

class Histogram {
  private values = new Map<string, { attributes: Attributes; counts: number[]; sum: number; count: number }>()
  constructor(readonly bounds: number[]) {}
  record(attributes: Attributes, value: number): void {
    const key = JSON.stringify(attributes)
    const entry = this.values.get(key) ?? {
      attributes,
      counts: new Array<number>(this.bounds.length + 1).fill(0),
      sum: 0,
      count: 0
    }
    let index = this.bounds.findIndex((bound) => value <= bound)
    if (index < 0) index = this.bounds.length
    entry.counts[index] += 1
    entry.sum += value
    entry.count += 1
    this.values.set(key, entry)
  }
  points() {
    return [...this.values.values()]
  }
}

export type Describe = (...ids: (string | null | undefined)[]) => WorkspaceInfo

function workspaceAttributes(info: WorkspaceInfo): Attributes {
  return {
    'orca.project': info.project,
    'orca.workspace': info.workspace,
    'orca.workspace.kind': info.kind,
    'vcs.ref.head.name': info.branch
  }
}

export class Tracker {
  private agents = new Map<string, Agent>()
  private tasks = new Counter()
  private durations = new Histogram(DURATION_BOUNDS)
  private waits = new Histogram([...METRICS.waitDuration.bounds])
  private workspaceEvents = new Counter()
  /** Every (project, state) `orca.agent.count` has reported, so it can report 0 when none are left. */
  private agentKeys = new Map<string, Attributes>()

  constructor(private describe: Describe) {}

  /** A status change: returns the log to send and, when a task ended, its span. */
  onStatus(event: StatusEvent, nowMs: number): { log?: LogRecord; span?: Span } {
    const at = Number.isFinite(event.receivedAt) && event.receivedAt > 0 ? event.receivedAt : nowMs
    let agent = this.agents.get(event.paneKey)
    const ids = [event.workspaceListId, event.workspaceId]
    // When first heard of, possibly mid-task after Orca or the plugin restarted, the agent's
    // current state started where Orca says.
    let firstSince: number | undefined
    if (!agent) {
      const started = event.mainAgent?.stateStartedAt
      firstSince = started && started > 0 && started <= at ? started : at
      // `previous` reads as done, so the first state shows as a change.
      agent = { paneKey: event.paneKey, workspaceIds: ids, name: 'unknown', state: 'done', sinceMs: at, lastSeenMs: at }
      if (event.state !== 'done') {
        agent.task = { startMs: firstSince, traceId: randomId(16), spanId: randomId(8), needsInputMs: 0 }
        // Heard of after the lead's turn ended: Orca's time is when it ended, and the turn itself is
        // unknown, so none of the task counts as the lead's.
        if (event.mainAgent?.state === 'done') agent.task.leadDoneMs = firstSince
      }
      this.agents.set(event.paneKey, agent)
    }
    agent.lastSeenMs = at
    // Orca keeps the combined state going while background work the lead agent started (shells,
    // child agents) still runs: the lead's own state tells when its turn ended, and repeats of the
    // combined state carry it.
    if (agent.task && event.state !== 'done' && event.mainAgent) {
      if (event.mainAgent.state === 'done') agent.task.leadDoneMs ??= at
      else agent.task.leadDoneMs = undefined
    }
    agent.workspaceIds = ids
    if (event.sessionId) agent.sessionId = event.sessionId
    if (event.agentName) agent.name = event.agentName
    const previous = agent.state
    // Orca repeats a state (one event per hook the agent fires): only changes count.
    if (previous === event.state) return {}
    if (needsInput(previous) && agent.task) agent.task.needsInputMs += Math.max(0, at - agent.sinceMs)
    agent.state = event.state
    agent.sinceMs = firstSince ?? at
    if (needsInput(event.state) && !needsInput(previous)) agent.waitSinceMs = firstSince ?? at
    if (needsInput(previous) && !needsInput(event.state) && agent.waitSinceMs !== undefined) {
      this.recordWait(agent, Math.max(0, at - agent.waitSinceMs))
      agent.waitSinceMs = undefined
    }

    const info = this.describe(...ids)
    const common: Attributes = {
      ...workspaceAttributes(info),
      'session.id': agent.sessionId,
      'orca.pane.key': agent.paneKey,
      'orca.agent.name': agent.name
    }
    const outcome = event.mainAgent?.outcome ?? null
    const log: LogRecord = {
      timeMs: at,
      body: `agent ${group(event.state)}`,
      severity: outcome === 'failure' ? 'WARN' : 'INFO',
      attributes: {
        'event.name': EVENTS.agentStateChanged.name,
        'orca.agent.state': group(event.state),
        'orca.agent.previous_state': group(previous),
        'orca.agent.outcome': outcome,
        ...common
      }
    }

    // A project filtered out is still followed, so that a change to the filters finds its
    // agents in the right state, but nothing about it goes out.
    const out = (result: { log?: LogRecord; span?: Span }) => (info.excluded ? {} : result)
    if (event.state !== 'done' && !agent.task) {
      agent.task = { startMs: at, traceId: randomId(16), spanId: randomId(8), needsInputMs: 0 }
      // Background work came back after the lead's turn: none of this task is the lead's.
      if (event.mainAgent?.state === 'done') agent.task.leadDoneMs = at
      return out({ log })
    }
    if (event.state === 'done' && agent.task) {
      return out({ log, span: this.endTask(agent, at, outcome ?? 'unknown', outcome === 'failure') })
    }
    return out({ log })
  }

  /** A wait for input ended with an answer (an abandoned agent's wait is never recorded). */
  private recordWait(agent: Agent, ms: number): void {
    const info = this.describe(...agent.workspaceIds)
    if (info.excluded) return
    this.waits.record({ 'orca.project': info.project, 'orca.agent.name': agent.name }, ms / 1000)
  }

  /** Ends the agent's task: counts it and returns its span. */
  private endTask(agent: Agent, at: number, outcome: string, error: boolean): Span | undefined {
    const task = agent.task
    if (!task) return undefined
    agent.task = undefined
    const info = this.describe(...agent.workspaceIds)
    if (info.excluded) return undefined
    this.tasks.add({ 'orca.project': info.project, 'orca.agent.name': agent.name, 'orca.agent.outcome': outcome })
    // The duration is the lead agent's turn; the span runs on while its background work does.
    const leadEnd = task.leadDoneMs ?? at
    this.durations.record(
      { 'orca.project': info.project, 'orca.agent.name': agent.name },
      Math.max(0, (leadEnd - task.startMs) / 1000)
    )
    if (needsInput(agent.state)) task.needsInputMs += Math.max(0, at - agent.sinceMs)
    return {
      traceId: task.traceId,
      spanId: task.spanId,
      name: SPANS.agentTask.name,
      startMs: task.startMs,
      endMs: at,
      error,
      attributes: {
        ...workspaceAttributes(info),
        'session.id': agent.sessionId,
        'orca.pane.key': agent.paneKey,
        'orca.agent.name': agent.name,
        'orca.agent.outcome': outcome,
        // Whole seconds, so the attribute is always an integer for typed backends.
        'orca.agent.needs_input.duration': Math.round(task.needsInputMs / 1000),
        'orca.agent.background.duration': Math.round(Math.max(0, at - leadEnd) / 1000)
      }
    }
  }

  /**
   * Ends the agents that `isGone` says no longer exist (their workspace was removed or has no
   * terminal left) without Orca reporting them done: their tasks end with outcome `abandoned`,
   * so they stop counting as working or needing input.
   */
  reap(isGone: (workspaceIds: (string | null | undefined)[]) => boolean, nowMs: number): { logs: LogRecord[]; spans: Span[] } {
    const logs: LogRecord[] = []
    const spans: Span[] = []
    for (const [key, agent] of this.agents) {
      if (agent.state === 'done' || !isGone(agent.workspaceIds)) continue
      const span = this.endTask(agent, nowMs, 'abandoned', false)
      if (span) spans.push(span)
      const info = this.describe(...agent.workspaceIds)
      this.agents.delete(key)
      if (info.excluded) continue
      logs.push({
        timeMs: nowMs,
        body: 'agent gone',
        attributes: {
          'event.name': EVENTS.agentStateChanged.name,
          'orca.agent.state': 'gone',
          'orca.agent.previous_state': group(agent.state),
          'orca.agent.outcome': 'abandoned',
          ...workspaceAttributes(info),
          'session.id': agent.sessionId,
          'orca.pane.key': agent.paneKey,
          'orca.agent.name': agent.name
        }
      })
    }
    return { logs, spans }
  }

  /** A workspace was created or removed: returns its log, or null for a project filtered out. */
  onWorkspace(kind: 'created' | 'removed', info: WorkspaceInfo, nowMs: number): LogRecord | null {
    if (info.excluded) return null
    this.workspaceEvents.add({ 'orca.project': info.project, 'orca.workspace.event': kind })
    return {
      timeMs: nowMs,
      body: `workspace ${kind}`,
      attributes: { 'event.name': (kind === 'created' ? EVENTS.workspaceCreated : EVENTS.workspaceRemoved).name, ...workspaceAttributes(info) }
    }
  }

  /**
   * Starts every counter over, after the privacy settings changed: the series built so far carry
   * names as they were, which must not go out again. Backends read it as a counter reset.
   */
  restartCounters(): void {
    this.tasks = new Counter()
    this.durations = new Histogram(DURATION_BOUNDS)
    this.waits = new Histogram([...METRICS.waitDuration.bounds])
    this.workspaceEvents = new Counter()
    this.agentKeys.clear()
  }

  /** Drops agents nobody will hear from again, so memory stays bounded. */
  prune(nowMs: number): void {
    for (const [key, agent] of this.agents) {
      const quiet = nowMs - agent.lastSeenMs
      if ((agent.state === 'done' && quiet > FORGET_DONE_MS) || quiet > FORGET_ANY_MS) this.agents.delete(key)
    }
  }

  /** A gauge point that disappears would read as its last value for Prometheus's lookback: send 0. */
  private withZeros(points: { attributes: Attributes; value: number }[]): { attributes: Attributes; value: number }[] {
    const present = new Set(points.map((point) => JSON.stringify(point.attributes)))
    for (const point of points) this.agentKeys.set(JSON.stringify(point.attributes), point.attributes)
    const zeros = [...this.agentKeys].filter(([key]) => !present.has(key)).map(([, attributes]) => ({ attributes, value: 0 }))
    return [...points, ...zeros]
  }

  metrics(nowMs: number): Metric[] {
    const current = new Counter()
    let oldestWorking = 0
    let oldestNeedsInput = 0
    const sessions: { value: number; attributes: Attributes }[] = []
    for (const agent of this.agents.values()) {
      const info = this.describe(...agent.workspaceIds)
      if (info.excluded) continue
      if (agent.state !== 'done') {
        current.add({ 'orca.project': info.project, 'orca.agent.name': agent.name, 'orca.agent.state': group(agent.state) })
        // The lead agent's own work: background work left running is not a task running long.
        if (agent.state === 'working' && agent.task && agent.task.leadDoneMs === undefined) {
          oldestWorking = Math.max(oldestWorking, (nowMs - agent.task.startMs) / 1000)
        }
        if (needsInput(agent.state)) oldestNeedsInput = Math.max(oldestNeedsInput, (nowMs - (agent.waitSinceMs ?? agent.sinceMs)) / 1000)
      }
      if (agent.sessionId && nowMs - agent.lastSeenMs <= FORGET_DONE_MS) {
        sessions.push({
          value: 1,
          attributes: { 'session.id': agent.sessionId, 'orca.agent.name': agent.name, ...workspaceAttributes(info) }
        })
      }
    }
    return [
      metric(METRICS.agents, this.withZeros(current.points())),
      metric(METRICS.oldest, [
        { value: Math.round(oldestWorking), attributes: { 'orca.agent.state': 'working' } },
        { value: Math.round(oldestNeedsInput), attributes: { 'orca.agent.state': 'needs_input' } }
      ]),
      metric(METRICS.session, sessions),
      metric(METRICS.tasks, this.tasks.points()),
      metric(METRICS.taskDuration, this.durations.points()),
      metric(METRICS.waitDuration, this.waits.points()),
      metric(METRICS.workspaceEvents, this.workspaceEvents.points())
    ]
  }
}
