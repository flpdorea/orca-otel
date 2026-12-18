// The exporter's health as Orca shows it: a status bar item, and a notification when exports
// keep failing. Pure: the worker feeds it flush outcomes and draws what it answers.

/** How long exports fail before a notification goes out. */
export const NOTIFY_AFTER_MS = 5 * 60_000
/** Least time between two notifications about the same outage. */
export const NOTIFY_EVERY_MS = 60 * 60_000
/** Orca refuses a status bar tooltip longer than this (Orca 1.4.304). */
export const MAX_TOOLTIP = 256
/** Longest error shown in a notification. */
const MAX_ERROR = 200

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

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text)

/** A time, with its date when that is not the day of `nowMs`. */
const when = (ms: number, nowMs: number): string =>
  new Date(ms).toDateString() === new Date(nowMs).toDateString() ? new Date(ms).toLocaleTimeString() : new Date(ms).toLocaleString()

const minutes = (ms: number): string => {
  const count = Math.max(1, Math.round(ms / 60_000))
  return `${count} minute${count === 1 ? '' : 's'}`
}

/**
 * Replaces each URL in `text` with its origin: a receiver's path or query can hold a tenant id
 * or a key, and tooltips and notifications are seen by more than the log.
 */
export function originsOnly(text: string): string {
  return text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s;,]+/gi, (url) => {
    try {
      return new URL(url).origin
    } catch {
      return 'a URL'
    }
  })
}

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

  /**
   * Exports are held for headers the keyring cannot give yet. An outage that began before goes
   * on, and is notified as one: nothing is reaching the receiver either way.
   */
  waiting(nowMs: number): Notice | null {
    if (this.phase.kind === 'failing') return this.notice(nowMs)
    this.phase = { kind: 'waiting' }
    return null
  }

  /**
   * One flush's outcome: `attempted` requests, and one message per signal that failed. A flush
   * that sent nothing says nothing about the receiver and changes nothing. Answers the
   * notification to show now, if any.
   */
  record(attempted: number, failures: string[], nowMs: number): Notice | null {
    if (this.phase.kind === 'off' || attempted === 0) return null
    if (failures.length === 0) {
      const notified = this.phase.kind === 'failing' && this.notifiedAt !== null
      this.phase = { kind: 'ok' }
      this.lastSuccess = nowMs
      this.notifiedAt = null
      return notified ? { title: 'OTel exports resumed', body: `Exports reach ${this.target} again.` } : null
    }
    const error = originsOnly(failures.join('; '))
    const since = this.phase.kind === 'failing' ? this.phase.since : nowMs
    this.phase = { kind: 'failing', since, error }
    return this.notice(nowMs)
  }

  private notice(nowMs: number): Notice | null {
    if (this.phase.kind !== 'failing') return null
    const { since, error } = this.phase
    const due = nowMs - since >= NOTIFY_AFTER_MS && (this.notifiedAt === null || nowMs - this.notifiedAt >= NOTIFY_EVERY_MS)
    if (!due) return null
    this.notifiedAt = nowMs
    return {
      title: 'OTel exports are failing',
      body: `Nothing reached ${this.target} for ${minutes(nowMs - since)}: ${clip(error, MAX_ERROR)}`
    }
  }

  view(nowMs: number): StatusView {
    const view = this.draw(nowMs)
    return { ...view, tooltip: clip(view.tooltip, MAX_TOOLTIP) }
  }

  private draw(nowMs: number): StatusView {
    const last = this.lastSuccess === null ? 'none yet' : when(this.lastSuccess, nowMs)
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
        return { text: 'OTel', icon: 'activity', tone: 'success', tooltip: `OTel Exporter: exporting to ${this.target} · last export ${last}` }
      case 'failing': {
        const failing = nowMs - this.phase.since >= NOTIFY_AFTER_MS
        // The error goes last: clipping the tooltip cuts it, never the state.
        return {
          text: 'OTel',
          icon: failing ? 'error' : 'warning',
          tone: failing ? 'danger' : 'warning',
          tooltip: `OTel Exporter: ${failing ? 'failing' : 'retrying'} since ${when(this.phase.since, nowMs)} · last export ${last} · ${this.phase.error}`
        }
      }
    }
  }
}
