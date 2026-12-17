// OTLP/HTTP with JSON bodies, written by hand so the plugin needs no dependencies.
// Encoding: https://opentelemetry.io/docs/specs/otlp/#json-protobuf-encoding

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
            metrics: metrics.map((metric) => {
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

export type Send = (url: string, body: string) => Promise<void>

/** POSTs a JSON body; rejects on a network error, a timeout or a status other than 2xx. */
export const fetchSend: Send = async (url, body) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
    signal: AbortSignal.timeout(5000)
  })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
}

export type ExporterOptions = {
  endpoint: string
  resource: Attributes
  scope: Scope
  startMs: number
  send?: Send
  /** Most logs and most spans kept while the collector is unreachable; the oldest go first. */
  maxQueue?: number
  log?: (message: string) => void
}

/**
 * Queues logs and spans, and sends them with a metrics snapshot on each flush. A failed
 * send keeps logs and spans for the next flush (up to `maxQueue`); metrics are cumulative,
 * so the next snapshot carries what a failed one missed. Never throws.
 */
export class Exporter {
  private logs: LogRecord[] = []
  private spans: Span[] = []
  private dropped = 0
  private failing = false
  private flushing: Promise<void> | null = null

  constructor(private options: ExporterOptions) {}

  configure(endpoint: string, resource: Attributes): void {
    this.options = { ...this.options, endpoint, resource }
  }

  /** Logs and spans dropped because the queue was full. */
  get droppedCount(): number {
    return this.dropped
  }

  log(record: LogRecord): void {
    this.push(this.logs, record)
  }

  span(span: Span): void {
    this.push(this.spans, span)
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
    this.flushing = this.send(metrics, nowMs).finally(() => {
      this.flushing = null
    })
    return this.flushing
  }

  private async send(metrics: Metric[], nowMs: number): Promise<void> {
    const { endpoint, resource, scope, startMs } = this.options
    const send = this.options.send ?? fetchSend
    const base = endpoint.replace(/\/+$/, '')
    const logs = this.logs
    const spans = this.spans
    this.logs = []
    this.spans = []
    const results = await Promise.allSettled([
      logs.length > 0 ? send(`${base}/v1/logs`, JSON.stringify(encodeLogs(resource, scope, logs))) : null,
      spans.length > 0 ? send(`${base}/v1/traces`, JSON.stringify(encodeSpans(resource, scope, spans))) : null,
      metrics.length > 0
        ? send(`${base}/v1/metrics`, JSON.stringify(encodeMetrics(resource, scope, metrics, startMs, nowMs)))
        : null
    ])
    // Put back what did not go out, ahead of what arrived meanwhile.
    if (results[0].status === 'rejected') this.logs = [...logs, ...this.logs]
    if (results[1].status === 'rejected') this.spans = [...spans, ...this.spans]
    this.trim()
    const failure = results.find((result) => result.status === 'rejected')
    if (failure && !this.failing) {
      this.options.log?.(`export to ${base} failed, retrying on the next flush: ${String(failure.reason)}`)
    } else if (!failure && this.failing) {
      this.options.log?.(`export to ${base} works again`)
    }
    this.failing = failure !== undefined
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
