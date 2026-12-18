// The exporter's health as Orca shows it: a status bar item, and a notification when exports
// keep failing. Pure: the worker feeds it flush outcomes and draws what it answers.

/** How long exports fail before a notification goes out. */
export const NOTIFY_AFTER_MS = 5 * 60_000
/** Least time between two notifications about the same outage. */
export const NOTIFY_EVERY_MS = 60 * 60_000
/** Longest error shown in a tooltip or notification. */
const MAX_ERROR = 300

export type Tone = 'neutral' | 'success' | 'warning' | 'danger'

export type StatusView = {
  text: string
  icon: 'activity' | 'warning' | 'error' | 'pause'
  tone: Tone
  tooltip: string
}

export type Notice = { title: string; body: string }

type Phase =
  | { kind: 'starting' }
  | { kind: 'off' }
  | { kind: 'waiting' }
  | { kind: 'ok' }
  | { kind: 'failing'; since: number; error: string }

const time = (ms: number): string => new Date(ms).toLocaleTimeString()
const minutes = (ms: number): string => {
  const count = Math.max(1, Math.round(ms / 60_000))
  return `${count} minute${count === 1 ? '' : 's'}`
}
const clip = (text: string): string => (text.length > MAX_ERROR ? `${text.slice(0, MAX_ERROR - 1)}…` : text)

export class Health {
  private phase: Phase = { kind: 'starting' }
  private lastSuccess: number | null = null
  private notifiedAt: number | null = null

  /** `target` names where exports go, already free of credentials. */
  constructor(private target: string) {}

  setTarget(target: string): void {
    this.target = target
  }

  /** Every signal is turned off, or one is on again. Nothing exported is not a failure. */
  setOff(off: boolean): void {
    if (off) {
      this.phase = { kind: 'off' }
      this.notifiedAt = null
    } else if (this.phase.kind === 'off') {
      this.phase = { kind: 'starting' }
    }
  }

  /** Exports wait for headers the keyring cannot give yet. */
  waiting(): void {
    if (this.phase.kind !== 'failing') this.phase = { kind: 'waiting' }
  }

  /**
   * One flush's outcome: no failures, or one message per signal that failed (already redacted).
   * Answers the notification to show now, if any.
   */
  record(failures: string[], nowMs: number): Notice | null {
    if (this.phase.kind === 'off') return null
    if (failures.length === 0) {
      const notified = this.phase.kind === 'failing' && this.notifiedAt !== null
      this.phase = { kind: 'ok' }
      this.lastSuccess = nowMs
      this.notifiedAt = null
      return notified ? { title: 'OTel exports resumed', body: `Exports reach ${this.target} again.` } : null
    }
    const error = clip(failures.join('; '))
    const since = this.phase.kind === 'failing' ? this.phase.since : nowMs
    this.phase = { kind: 'failing', since, error }
    const due = nowMs - since >= NOTIFY_AFTER_MS && (this.notifiedAt === null || nowMs - this.notifiedAt >= NOTIFY_EVERY_MS)
    if (!due) return null
    this.notifiedAt = nowMs
    return {
      title: 'OTel exports are failing',
      body: `Nothing reached ${this.target} for ${minutes(nowMs - since)}: ${error}`
    }
  }

  view(nowMs: number): StatusView {
    const last = this.lastSuccess === null ? 'none yet' : time(this.lastSuccess)
    switch (this.phase.kind) {
      case 'starting':
        return { text: 'OTel', icon: 'activity', tone: 'neutral', tooltip: `OTel Exporter: first export to ${this.target} pending` }
      case 'off':
        return { text: 'OTel', icon: 'pause', tone: 'neutral', tooltip: 'OTel Exporter: every signal is turned off in Settings' }
      case 'waiting':
        return {
          text: 'OTel',
          icon: 'warning',
          tone: 'warning',
          tooltip: 'OTel Exporter: waiting for the OS keyring to give the OTLP headers; exports are held until then'
        }
      case 'ok':
        return { text: 'OTel', icon: 'activity', tone: 'success', tooltip: `OTel Exporter: exporting to ${this.target}\nLast export: ${last}` }
      case 'failing': {
        const failing = nowMs - this.phase.since >= NOTIFY_AFTER_MS
        return {
          text: 'OTel',
          icon: failing ? 'error' : 'warning',
          tone: failing ? 'danger' : 'warning',
          tooltip: `OTel Exporter: ${failing ? 'failing' : 'retrying'} since ${time(this.phase.since)}\n${this.phase.error}\nLast export: ${last}`
        }
      }
    }
  }
}
