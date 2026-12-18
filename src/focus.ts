// Where a person's attention goes: seconds a workspace is focused in Orca while its terminals
// are in use. Orca gives no idle, input or window-focus signal, so "in use" means terminal
// output in the last 5 minutes: an agent or a dev server writing keeps it counting.
import type { WorkspaceInfo } from './catalog'
import type { Attributes, Metric } from './otlp'

/** A focused workspace counts this long after its terminals' last activity. */
export const ACTIVE_FOR_MS = 5 * 60_000

export type FocusSource = {
  describe: (id: string) => WorkspaceInfo
  /** When the workspace's terminals were last active, or null when unknown. */
  lastActivity: (id: string) => number | null
}

export class Focus {
  private focused: string | null = null
  /** Up to when the focused workspace has been counted. */
  private countedTo = 0
  private seconds = new Map<string, { attributes: Attributes; value: number }>()
  /**
   * Series already exported. A new one goes out at 0 first: Prometheus's `increase()` cannot
   * count a series' first sample, which here can hold minutes.
   */
  private reported = new Set<string>()

  constructor(private source: FocusSource) {}

  /** The focused workspace changed: what came before is counted first. */
  focus(id: string | null, nowMs: number): void {
    if (id === this.focused) return
    this.tick(nowMs)
    this.focused = id
    this.countedTo = nowMs
  }

  /**
   * Counts the focused workspace up to `nowMs`, but only the part of that time within
   * `ACTIVE_FOR_MS` of its last activity: a machine left alone, or asleep, stops counting.
   */
  tick(nowMs: number): void {
    const id = this.focused
    const from = this.countedTo
    this.countedTo = Math.max(from, nowMs)
    if (!id) return
    const last = this.source.lastActivity(id)
    if (last === null) return
    const ms = Math.min(nowMs, last + ACTIVE_FOR_MS) - from
    if (ms <= 0) return
    const info = this.source.describe(id)
    if (info.excluded) return
    const attributes: Attributes = { 'orca.project': info.project, 'orca.workspace.kind': info.kind }
    const key = JSON.stringify(attributes)
    const entry = this.seconds.get(key) ?? { attributes, value: 0 }
    entry.value += ms / 1000
    this.seconds.set(key, entry)
  }

  /** Starts the counter over, as the tracker's counters after a privacy change. */
  restart(): void {
    this.seconds.clear()
    this.reported.clear()
  }

  metric(): Metric {
    return {
      kind: 'sum',
      name: 'orca.workspace.focus',
      unit: 's',
      description:
        'Seconds a workspace was focused in Orca while its terminals were in use (output in the last 5 minutes, an agent\'s included), by project and kind.',
      points: [...this.seconds].map(([key, { attributes, value }]) => {
        const first = !this.reported.has(key)
        this.reported.add(key)
        return { attributes, value: first ? 0 : Math.round(value) }
      })
    }
  }
}
