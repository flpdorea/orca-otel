// OTLP/HTTP with JSON bodies, written by hand so the plugin needs no dependencies.
// Encoding: https://opentelemetry.io/docs/specs/otlp/#json-protobuf-encoding
import { gzipSync } from 'node:zlib'

export type AttributeValue = string | number | boolean
/** Attributes; null, undefined and empty strings are left out. */
export type Attributes = Record<string, AttributeValue | null | undefined>

type KeyValue = { key: string; value: Record<string, unknown> }

export function keyValues(attributes: Attributes): KeyValue[] {
  const out: KeyValue[] = []
  for (const [key, value] of Object.entries(attributes)) {
    if (value === null || value === undefined || value === '') continue
    if (typeof value === 'string') out.push({ key, value: { stringValue: value } })
    else if (typeof value === 'boolean') out.push({ key, value: { boolValue: value } })
    else if (Number.isInteger(value)) out.push({ key, value: { intValue: String(value) } })
    else out.push({ key, value: { doubleValue: value } })
  }
  return out
}

/** Milliseconds since the epoch as the nanosecond string OTLP JSON uses. */
export function nanos(ms: number): string {
  return (BigInt(Math.trunc(ms)) * 1_000_000n).toString()
}

/** Parses `key=value,key2=value2` (the OTEL_RESOURCE_ATTRIBUTES format). */
export function parseAttributes(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of text.split(',')) {
    const index = part.indexOf('=')
    if (index <= 0) continue
    const key = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (key && value) out[key] = decode(value)
  }
  return out
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export type LogRecord = {
  timeMs: number
  body: string
  /** OTLP severity: 9 is INFO, 13 is WARN. */
  severity?: 'INFO' | 'WARN'
  attributes: Attributes
}

export type Span = {
  traceId: string
  spanId: string
  name: string
  startMs: number
  endMs: number
  attributes: Attributes
  error?: boolean
}

export type Point = { value: number; attributes: Attributes }
export type HistogramPoint = { counts: number[]; sum: number; count: number; attributes: Attributes }

export type Metric =
  | { kind: 'gauge'; name: string; unit: string; description: string; points: Point[] }
  | { kind: 'sum'; name: string; unit: string; description: string; points: Point[] }
  | {
      kind: 'histogram'
      name: string
      unit: string
      description: string
      bounds: number[]
      points: HistogramPoint[]
    }

export type Scope = { name: string; version: string }

function numberValue(value: number): Record<string, unknown> {
  return Number.isInteger(value) ? { asInt: String(value) } : { asDouble: value }
}

export function encodeLogs(resource: Attributes, scope: Scope, records: LogRecord[]): unknown {
  return {
    resourceLogs: [
      {
        resource: { attributes: keyValues(resource) },
        scopeLogs: [
          {
            scope,
            logRecords: records.map((record) => ({
              timeUnixNano: nanos(record.timeMs),
              observedTimeUnixNano: nanos(record.timeMs),
              severityNumber: record.severity === 'WARN' ? 13 : 9,
              severityText: record.severity ?? 'INFO',
              body: { stringValue: record.body },
              attributes: keyValues(record.attributes)
            }))
          }
        ]
      }
    ]
  }
}

export function encodeSpans(resource: Attributes, scope: Scope, spans: Span[]): unknown {
  return {
    resourceSpans: [
      {
        resource: { attributes: keyValues(resource) },
        scopeSpans: [
          {
            scope,
            spans: spans.map((span) => ({
              traceId: span.traceId,
              spanId: span.spanId,
              name: span.name,
              // SPAN_KIND_INTERNAL
              kind: 1,
              startTimeUnixNano: nanos(span.startMs),
              endTimeUnixNano: nanos(span.endMs),
              attributes: keyValues(span.attributes),
              // STATUS_CODE_ERROR or STATUS_CODE_UNSET
              status: { code: span.error ? 2 : 0 }
            }))
          }
        ]
      }
    ]
  }
}

/** Sums and histograms are cumulative from `startMs`, the time the plugin started counting. */
export function encodeMetrics(
  resource: Attributes,
  scope: Scope,
  metrics: Metric[],
  startMs: number,
  nowMs: number
): unknown {
  const start = nanos(startMs)
  const now = nanos(nowMs)
  return {
    resourceMetrics: [
      {
        resource: { attributes: keyValues(resource) },
        scopeMetrics: [
          {
            scope,
            // Prometheus refuses a whole request with 500 when one metric in it has no data point.
            metrics: metrics.filter((metric) => metric.points.length > 0).map((metric) => {
              const head = { name: metric.name, unit: metric.unit, description: metric.description }
              if (metric.kind === 'gauge') {
                return {
                  ...head,
                  gauge: {
                    dataPoints: metric.points.map((point) => ({
                      timeUnixNano: now,
                      ...numberValue(point.value),
                      attributes: keyValues(point.attributes)
                    }))
                  }
                }
              }
              if (metric.kind === 'sum') {
                return {
                  ...head,
                  sum: {
                    // AGGREGATION_TEMPORALITY_CUMULATIVE
                    aggregationTemporality: 2,
                    isMonotonic: true,
                    dataPoints: metric.points.map((point) => ({
                      startTimeUnixNano: start,
                      timeUnixNano: now,
                      ...numberValue(point.value),
                      attributes: keyValues(point.attributes)
                    }))
                  }
                }
              }
              return {
                ...head,
                histogram: {
                  aggregationTemporality: 2,
                  dataPoints: metric.points.map((point) => ({
                    startTimeUnixNano: start,
                    timeUnixNano: now,
                    count: String(point.count),
                    sum: point.sum,
                    bucketCounts: point.counts.map(String),
                    explicitBounds: metric.bounds,
                    attributes: keyValues(point.attributes)
                  }))
                }
              }
            })
          }
        ]
      }
    ]
  }
}

export type SendOptions = {
  /** Sends the body gzipped, with `Content-Encoding: gzip`. */
  gzip?: boolean
  /** Extra request headers, such as an API key; the exporter's own headers win. */
  headers?: Record<string, string>
}

/** Rejects to mean "try again later"; a `PermanentError` means the receiver will never take it. */
export type Send = (url: string, body: string, timeoutMs: number, options?: SendOptions) => Promise<void>

/** The receiver refused a batch for good (a 4xx other than 408 and 429): resending cannot help. */
export class PermanentError extends Error {}

/** Removes `user:password@` from URLs in a message, so credentials never reach the logs. */
export function redact(text: string): string {
  return text.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^/@\s]*@/gi, '$1')
}

/** POSTs a JSON body; rejects on a network error, a timeout or a status other than 2xx. */
export const fetchSend: Send = async (url, body, timeoutMs, options = {}) => {
  const headers: Record<string, string> = { ...options.headers, 'content-type': 'application/json' }
  if (options.gzip) headers['content-encoding'] = 'gzip'
  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: options.gzip ? gzipSync(body) : body,
    signal: AbortSignal.timeout(timeoutMs)
  })
  // Release the connection; the body (an OTLP partial-success report, if any) is not used.
  await response.body?.cancel().catch(() => undefined)
  if (response.ok) return
  const message = `${url} answered ${response.status}`
  const retryable = response.status === 408 || response.status === 429 || response.status >= 500
  throw retryable ? new Error(message) : new PermanentError(message)
}

const SEND_TIMEOUT_MS = 5000

export type Signal = 'logs' | 'metrics' | 'traces'

/**
 * Where each signal goes: a full URL, as OTEL_EXPORTER_OTLP_{LOGS,METRICS,TRACES}_ENDPOINT.
 * A signal without one is turned off: it is neither queued nor sent.
 */
export type SignalUrls = Partial<Record<Signal, string>>

/**
 * Each signal's URL: its own endpoint, used as given, or else the base endpoint plus
 * `/v1/<signal>`, as the OTLP exporter environment variables work.
 */
export function signalUrls(endpoint: string, overrides: Partial<Record<Signal, string>> = {}): Required<SignalUrls> {
  const base = endpoint.trim().replace(/\/+$/, '')
  const url = (signal: Signal): string => overrides[signal]?.trim() || `${base}/v1/${signal}`
  return { logs: url('logs'), metrics: url('metrics'), traces: url('traces') }
}

export type ExporterOptions = {
  urls: SignalUrls
  resource: Attributes
  scope: Scope
  startMs: number
  /** Gzips every request body. */
  gzip?: boolean
  /** Sent with every request; never logged. */
  headers?: Record<string, string>
  send?: Send
  /** Most logs and most spans kept while the collector is unreachable; the oldest go first. */
  maxQueue?: number
  log?: (message: string) => void
  /**
   * Hears each flush's outcome: how many requests went out, and one redacted message per signal
   * that failed. Not called once `close` has begun.
   */
  report?: (attempted: number, failures: string[], nowMs: number) => void
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Queues logs and spans, and sends them with a metrics snapshot on each flush. A failed
 * send keeps logs and spans for the next flush (up to `maxQueue`); metrics are cumulative,
 * so the next snapshot carries what a failed one missed. A batch the receiver refuses for
 * good is dropped. Never throws.
 */
export class Exporter {
  private logs: LogRecord[] = []
  private spans: Span[] = []
  private dropped = 0
  private failing = false
  private closing = false
  /** Raised by `discardQueued`: a batch in flight from before it is never put back. */
  private generation = 0
  private flushing: Promise<void> | null = null

  constructor(private options: ExporterOptions) {}

  /** Replaces the headers sent with every request. */
  setHeaders(headers: Record<string, string>): void {
    this.options = { ...this.options, headers }
  }

  /** A signal turned off here also loses what it had queued. */
  configure(urls: SignalUrls, resource: Attributes, gzip = false): void {
    this.options = { ...this.options, urls, resource, gzip }
    if (!urls.logs) this.logs = []
    if (!urls.traces) this.spans = []
  }

  /** Forgets queued logs and spans without sending them, such as after a privacy change. */
  discardQueued(): void {
    this.generation += 1
    this.logs = []
    this.spans = []
  }

  /** Logs and spans dropped because the queue was full or the receiver refused them. */
  get droppedCount(): number {
    return this.dropped
  }

  log(record: LogRecord): void {
    if (this.options.urls.logs) this.push(this.logs, record)
  }

  span(span: Span): void {
    if (this.options.urls.traces) this.push(this.spans, span)
  }

  private push<T>(queue: T[], item: T): void {
    queue.push(item)
    const max = this.options.maxQueue ?? 1000
    while (queue.length > max) {
      queue.shift()
      this.dropped += 1
    }
  }

  /** Sends what is queued and `metrics`; a flush already running is waited for, not doubled. */
  flush(metrics: Metric[], nowMs: number): Promise<void> {
    if (this.flushing) return this.flushing
    this.flushing = this.send(metrics, nowMs, SEND_TIMEOUT_MS).finally(() => {
      this.flushing = null
    })
    return this.flushing
  }

  /**
   * The last flush, within `budgetMs` (Orca gives `deactivate` 2 seconds): waits briefly for
   * a flush already running, then sends whatever is still queued.
   */
  async close(metrics: () => Metric[], budgetMs = 1800): Promise<void> {
    this.closing = true
    const deadline = Date.now() + budgetMs
    if (this.flushing) await Promise.race([this.flushing, sleep(budgetMs / 2)])
    await this.send(metrics(), Date.now(), Math.max(100, deadline - Date.now()))
  }

  private async send(metrics: Metric[], nowMs: number, timeoutMs: number): Promise<void> {
    const { urls, resource, scope, startMs, gzip, headers } = this.options
    const send = this.options.send ?? fetchSend
    const logs = this.logs
    const spans = this.spans
    const generation = this.generation
    this.logs = []
    this.spans = []
    const post = (url: string, body: unknown) => send(url, JSON.stringify(body), timeoutMs, { gzip, headers })
    const requests = [
      urls.logs && logs.length > 0 ? post(urls.logs, encodeLogs(resource, scope, logs)) : null,
      urls.traces && spans.length > 0 ? post(urls.traces, encodeSpans(resource, scope, spans)) : null,
      urls.metrics && metrics.length > 0 ? post(urls.metrics, encodeMetrics(resource, scope, metrics, startMs, nowMs)) : null
    ]
    const results = await Promise.allSettled(requests)
    // Put back what may go out later, ahead of what arrived meanwhile.
    const requeue = <T>(result: PromiseSettledResult<unknown>, batch: T[], queue: T[]): T[] => {
      if (result.status === 'fulfilled' || generation !== this.generation) return queue
      if (result.reason instanceof PermanentError) {
        this.dropped += batch.length
        return queue
      }
      return [...batch, ...queue]
    }
    this.logs = requeue(results[0], logs, this.logs)
    this.spans = requeue(results[1], spans, this.spans)
    this.trim()
    // Network errors (`fetch failed`) do not say which endpoint they came from.
    const signals: Signal[] = ['logs', 'traces', 'metrics']
    const failures = results.flatMap((result, index) =>
      result.status === 'rejected' ? [`${signals[index]}: ${String(result.reason)}`] : []
    )
    if (!this.closing) this.options.report?.(requests.filter(Boolean).length, failures.map(redact), nowMs)
    if (failures.length > 0 && !this.failing) {
      this.options.log?.(redact(`export failed, retrying on the next flush: ${failures.join('; ')}`))
    } else if (failures.length === 0 && this.failing) {
      this.options.log?.('export works again')
    }
    this.failing = failures.length > 0
  }

  private trim(): void {
    const max = this.options.maxQueue ?? 1000
    for (const queue of [this.logs, this.spans] as unknown[][]) {
      const extra = queue.length - max
      if (extra > 0) {
        queue.splice(0, extra)
        this.dropped += extra
      }
    }
  }
}

/** A random id of `bytes` bytes as lowercase hex: 16 for a trace id, 8 for a span id. */
export function randomId(bytes: number): string {
  const array = new Uint8Array(bytes)
  crypto.getRandomValues(array)
  return Array.from(array, (byte) => byte.toString(16).padStart(2, '0')).join('')
}
