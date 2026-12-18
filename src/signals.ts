// The signal contract: every metric, log event, span, attribute and attribute value the plugin
// sends. Dashboards and alerts are built on these names, so docs/signals.md documents each of
// them, and signals.test.ts fails when the document, this catalog or what the worker sends
// disagree.
import type { HistogramPoint, Metric, Point } from './otlp'

/** The attributes every workspace-scoped log and span carries. */
export const WORKSPACE_ATTRIBUTES = ['orca.project', 'orca.workspace', 'orca.workspace.kind', 'vcs.ref.head.name'] as const

const AGENT_ATTRIBUTES = [...WORKSPACE_ATTRIBUTES, 'session.id', 'orca.pane.key', 'orca.agent.name'] as const

export type MetricSpec = {
  name: string
  kind: 'gauge' | 'sum' | 'histogram'
  unit: string
  description: string
  attributes: readonly string[]
  /** Histogram bucket bounds, in the metric's unit. */
  bounds?: readonly number[]
}

export const METRICS = {
  agents: {
    name: 'orca.agent.count',
    kind: 'gauge',
    unit: '{agent}',
    description: 'Agents working or needing input now, by project and agent.',
    attributes: ['orca.project', 'orca.agent.name', 'orca.agent.state']
  },
  oldest: {
    name: 'orca.agent.oldest',
    kind: 'gauge',
    unit: 's',
    description: 'Longest current wait: a working task since it started, while its lead agent works, or an agent needing input since it asked. 0 when none.',
    attributes: ['orca.agent.state']
  },
  session: {
    name: 'orca.agent.session.info',
    kind: 'gauge',
    unit: '',
    description: 'Always 1: ties an agent session id (Claude Code session.id) to its workspace, project and branch.',
    attributes: ['session.id', 'orca.agent.name', ...WORKSPACE_ATTRIBUTES]
  },
  tasks: {
    name: 'orca.agent.tasks',
    kind: 'sum',
    unit: '{task}',
    description: 'Agent tasks finished, by project, agent and outcome.',
    attributes: ['orca.project', 'orca.agent.name', 'orca.agent.outcome']
  },
  taskDuration: {
    name: 'orca.agent.task.duration',
    kind: 'histogram',
    unit: 's',
    description: "How long agent tasks ran until the lead agent's turn ended, needing input included, by project and agent.",
    attributes: ['orca.project', 'orca.agent.name'],
    bounds: [10, 30, 60, 120, 300, 600, 1200, 1800, 3600, 7200, 14400]
  },
  waitDuration: {
    name: 'orca.agent.wait.duration',
    kind: 'histogram',
    unit: 's',
    description: 'How long each wait for input lasted until the agent went on, by project and agent.',
    attributes: ['orca.project', 'orca.agent.name'],
    bounds: [5, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600, 7200, 14400]
  },
  workspaces: {
    name: 'orca.workspace.count',
    kind: 'gauge',
    unit: '{workspace}',
    description: 'Workspaces Orca lists, by project and kind.',
    attributes: ['orca.project', 'orca.workspace.kind']
  },
  workspaceEvents: {
    name: 'orca.workspace.events',
    kind: 'sum',
    unit: '{event}',
    description: 'Workspaces created and removed, by project.',
    attributes: ['orca.project', 'orca.workspace.event']
  },
  focus: {
    name: 'orca.workspace.focus.time',
    kind: 'sum',
    unit: 's',
    description:
      "Seconds a workspace was focused in Orca while its terminals were in use (output in the last 5 minutes, an agent's included), by project and kind.",
    attributes: ['orca.project', 'orca.workspace.kind']
  },
  exporterUp: {
    name: 'orca.exporter.up',
    kind: 'gauge',
    unit: '',
    description: 'Always 1 while the orca-otel-exporter plugin runs and exports.',
    attributes: []
  },
  exporterDropped: {
    name: 'orca.exporter.dropped',
    kind: 'sum',
    unit: '{record}',
    description: 'Logs and spans dropped because the queue was full or the receiver refused them.',
    attributes: []
  }
} as const satisfies Record<string, MetricSpec>

/** Log records, by their `event.name`. */
export const EVENTS = {
  agentStateChanged: {
    name: 'orca.agent.state_changed',
    attributes: ['orca.agent.state', 'orca.agent.previous_state', 'orca.agent.outcome', ...AGENT_ATTRIBUTES]
  },
  workspaceCreated: { name: 'orca.workspace.created', attributes: WORKSPACE_ATTRIBUTES },
  workspaceRemoved: { name: 'orca.workspace.removed', attributes: WORKSPACE_ATTRIBUTES }
} as const

export const SPANS = {
  agentTask: {
    name: 'orca.agent.task',
    attributes: [...AGENT_ATTRIBUTES, 'orca.agent.outcome', 'orca.agent.needs_input.duration', 'orca.agent.background.duration']
  }
} as const

/** Resource attributes the plugin sets itself; the person's own come on top. */
export const RESOURCE = ['service.name', 'service.version', 'host.name', 'user.name', 'service.instance.id'] as const

/**
 * The values of attributes with a fixed set. `orca.agent.outcome` passes Orca's outcome on as it
 * comes, so a value Orca adds later shows up before it is listed here.
 */
export const VALUES = {
  'orca.agent.state': ['working', 'needs_input', 'done', 'gone'],
  'orca.agent.previous_state': ['working', 'needs_input', 'done'],
  'orca.agent.outcome': ['success', 'failure', 'cancellation', 'superseded', 'interruption', 'unconfirmed', 'unknown', 'abandoned'],
  'orca.workspace.kind': ['worktree', 'folder', 'bot'],
  'orca.workspace.event': ['created', 'removed']
} as const satisfies Record<string, readonly string[]>

/** The attributes sent as integers; every other attribute is a string. */
export const INT_ATTRIBUTES = ['orca.agent.needs_input.duration', 'orca.agent.background.duration'] as const

/** A metric for `spec`, with these points. */
export function metric(spec: MetricSpec & { kind: 'gauge' | 'sum' }, points: Point[]): Metric
export function metric(spec: MetricSpec & { kind: 'histogram' }, points: HistogramPoint[]): Metric
export function metric(spec: MetricSpec, points: Point[] | HistogramPoint[]): Metric {
  const head = { name: spec.name, unit: spec.unit, description: spec.description }
  if (spec.kind === 'histogram') return { kind: 'histogram', ...head, bounds: [...(spec.bounds ?? [])], points: points as HistogramPoint[] }
  return { kind: spec.kind, ...head, points: points as Point[] }
}
