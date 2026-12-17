// Turns Orca's agent status changes into tasks: a task runs from the first status other
// than `done` to the next `done`. `blocked` and `waiting` both mean the agent needs a person
// (which one appears depends on the agent); both count as `needs_input` here.
import type { WorkspaceInfo } from './catalog'
import { type Attributes, type LogRecord, type Metric, randomId, type Span } from './otlp'

export type AgentState = 'working' | 'blocked' | 'waiting' | 'done'

export type StatusEvent = {
  workspaceId: string | null
  workspaceListId?: string
  paneKey: string
  state: AgentState
  receivedAt: number
  mainAgent?: { state: AgentState; outcome?: string; stateStartedAt: number }
  sessionId?: string
}

type Task = { startMs: number; traceId: string; spanId: string; needsInputMs: number }

type Agent = {
  paneKey: string
  workspaceIds: (string | null | undefined)[]
  sessionId?: string
  state: AgentState
  sinceMs: number
  lastSeenMs: number
  task?: Task
}

export const DURATION_BOUNDS = [10, 30, 60, 120, 300, 600, 1200, 1800, 3600, 7200, 14400]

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
  private workspaceEvents = new Counter()

  constructor(private describe: Describe) {}

  /** A status change: returns the log to send and, when a task ended, its span. */
  onStatus(event: StatusEvent, nowMs: number): { log?: LogRecord; span?: Span } {
    const at = Number.isFinite(event.receivedAt) && event.receivedAt > 0 ? event.receivedAt : nowMs
    let agent = this.agents.get(event.paneKey)
    const ids = [event.workspaceListId, event.workspaceId]
    if (!agent) {
      // First sight, possibly mid-task after Orca or the plugin restarted: start where Orca says.
      const started = event.mainAgent?.stateStartedAt
      // `previous` reads as done, so the first state shows as a change.
      agent = { paneKey: event.paneKey, workspaceIds: ids, state: 'done', sinceMs: at, lastSeenMs: at }
      if (event.state !== 'done') {
        const startMs = started && started > 0 && started <= at ? started : at
        agent.task = { startMs, traceId: randomId(16), spanId: randomId(8), needsInputMs: 0 }
      }
      this.agents.set(event.paneKey, agent)
    }
    agent.lastSeenMs = at
    agent.workspaceIds = ids
    if (event.sessionId) agent.sessionId = event.sessionId
    const previous = agent.state
    // Orca repeats a state (one event per hook the agent fires): only changes count.
    if (previous === event.state) return {}
    if (needsInput(previous) && agent.task) agent.task.needsInputMs += Math.max(0, at - agent.sinceMs)
    agent.state = event.state
    agent.sinceMs = at

    const info = this.describe(...ids)
    const common: Attributes = {
      ...workspaceAttributes(info),
      'session.id': agent.sessionId,
      'orca.pane.key': agent.paneKey
    }
    const outcome = event.mainAgent?.outcome ?? null
    const log: LogRecord = {
      timeMs: at,
      body: `agent ${group(event.state)}`,
      severity: outcome === 'failure' ? 'WARN' : 'INFO',
      attributes: {
        'event.name': 'orca.agent.state_changed',
        'orca.agent.state': group(event.state),
        'orca.agent.previous_state': group(previous),
        'orca.agent.outcome': outcome,
        ...common
      }
    }

    if (event.state !== 'done' && !agent.task) {
      agent.task = { startMs: at, traceId: randomId(16), spanId: randomId(8), needsInputMs: 0 }
      return { log }
    }
    if (event.state === 'done' && agent.task) {
      const task = agent.task
      agent.task = undefined
      const seconds = Math.max(0, (at - task.startMs) / 1000)
      const result = outcome ?? 'unknown'
      this.tasks.add({ 'orca.project': info.project, 'orca.agent.outcome': result })
      this.durations.record({ 'orca.project': info.project }, seconds)
      const span: Span = {
        traceId: task.traceId,
        spanId: task.spanId,
        name: 'agent task',
        startMs: task.startMs,
        endMs: at,
        error: outcome === 'failure',
        attributes: {
          ...common,
          'orca.agent.outcome': result,
          'orca.agent.needs_input_ms': Math.round(task.needsInputMs)
        }
      }
      return { log, span }
    }
    return { log }
  }

  /** A workspace was created or removed: returns its log. */
  onWorkspace(kind: 'created' | 'removed', info: WorkspaceInfo, nowMs: number): LogRecord {
    this.workspaceEvents.add({ 'orca.project': info.project, 'orca.workspace.event': kind })
    return {
      timeMs: nowMs,
      body: `workspace ${kind}`,
      attributes: { 'event.name': `orca.workspace.${kind}`, ...workspaceAttributes(info) }
    }
  }

  /** Drops agents nobody will hear from again, so memory stays bounded. */
  prune(nowMs: number): void {
    for (const [key, agent] of this.agents) {
      const quiet = nowMs - agent.lastSeenMs
      if ((agent.state === 'done' && quiet > FORGET_DONE_MS) || quiet > FORGET_ANY_MS) this.agents.delete(key)
    }
  }

  metrics(nowMs: number): Metric[] {
    const current = new Counter()
    let oldestWorking = 0
    let oldestNeedsInput = 0
    const sessions: { value: number; attributes: Attributes }[] = []
    for (const agent of this.agents.values()) {
      const info = this.describe(...agent.workspaceIds)
      if (agent.state !== 'done') {
        current.add({ 'orca.project': info.project, 'orca.agent.state': group(agent.state) })
        if (agent.state === 'working' && agent.task) {
          oldestWorking = Math.max(oldestWorking, (nowMs - agent.task.startMs) / 1000)
        }
        if (needsInput(agent.state)) oldestNeedsInput = Math.max(oldestNeedsInput, (nowMs - agent.sinceMs) / 1000)
      }
      if (agent.sessionId && nowMs - agent.lastSeenMs <= FORGET_DONE_MS) {
        sessions.push({ value: 1, attributes: { 'session.id': agent.sessionId, ...workspaceAttributes(info) } })
      }
    }
    return [
      {
        kind: 'gauge',
        name: 'orca.agents',
        unit: '{agent}',
        description: 'Agents working or needing input now, by project.',
        points: current.points()
      },
      {
        kind: 'gauge',
        name: 'orca.agent.oldest',
        unit: 's',
        description:
          'Longest current wait: a working task since it started, or an agent needing input since it asked. 0 when none.',
        points: [
          { value: Math.round(oldestWorking), attributes: { 'orca.agent.state': 'working' } },
          { value: Math.round(oldestNeedsInput), attributes: { 'orca.agent.state': 'needs_input' } }
        ]
      },
      {
        kind: 'gauge',
        name: 'orca.agent.session',
        unit: '',
        description: 'Always 1: ties an agent session id (Claude Code session.id) to its workspace, project and branch.',
        points: sessions
      },
      {
        kind: 'sum',
        name: 'orca.agent.tasks',
        unit: '{task}',
        description: 'Agent tasks finished, by project and outcome.',
        points: this.tasks.points()
      },
      {
        kind: 'histogram',
        name: 'orca.agent.task.duration',
        unit: 's',
        description: 'How long agent tasks ran, needing input included, by project.',
        bounds: DURATION_BOUNDS,
        points: this.durations.points()
      },
      {
        kind: 'sum',
        name: 'orca.workspace.events',
        unit: '{event}',
        description: 'Workspaces created and removed, by project.',
        points: this.workspaceEvents.points()
      }
    ]
  }
}
