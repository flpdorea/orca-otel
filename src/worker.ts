// Exports Orca's workspace and agent lifecycle as OpenTelemetry logs, metrics and traces,
// over OTLP/HTTP with JSON bodies. Orca transpiles this file when it loads: no build step.
import type { OrcaWorkerApi } from 'orca/worker'
import { hostname, userInfo } from 'node:os'
import { type Attributes, Exporter, type Metric, parseAttributes } from './otlp'

const VERSION = '0.1.0'
const SCOPE = { name: 'orca-otel', version: VERSION }

export const DEFAULTS = {
  endpoint: 'http://127.0.0.1:4318',
  resourceAttributes: '',
  intervalSeconds: 15
}

export type Config = typeof DEFAULTS

export async function readConfig(orca: OrcaWorkerApi): Promise<Config> {
  const values = await orca.settings.get()
  const endpoint = typeof values.endpoint === 'string' && values.endpoint.trim() ? values.endpoint.trim() : DEFAULTS.endpoint
  const resourceAttributes = typeof values.resourceAttributes === 'string' ? values.resourceAttributes : DEFAULTS.resourceAttributes
  const interval = typeof values.intervalSeconds === 'number' ? values.intervalSeconds : DEFAULTS.intervalSeconds
  return { endpoint, resourceAttributes, intervalSeconds: Math.min(300, Math.max(5, Math.trunc(interval))) }
}

/** The plugin's resource: who sends, from where, plus the attributes the person set. */
export function resourceFor(config: Config): Attributes {
  let user: string | undefined
  try {
    user = userInfo().username
  } catch {
    user = undefined
  }
  return {
    'service.name': 'orca',
    'service.version': VERSION,
    'host.name': hostname(),
    'user.name': user,
    // Tells two Orca hosts apart in Prometheus, which makes `instance` from it.
    'service.instance.id': hostname(),
    ...parseAttributes(config.resourceAttributes)
  }
}

type State = {
  exporter: Exporter
  timer: ReturnType<typeof setInterval>
  metrics: () => Metric[]
}

let state: State | null = null

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  const config = await readConfig(orca)
  const exporter = new Exporter({
    endpoint: config.endpoint,
    resource: resourceFor(config),
    scope: SCOPE,
    startMs: Date.now(),
    log: (message) => orca.log(message)
  })
  // Without a heartbeat, a silent exporter looks the same as an idle Orca.
  const metrics = (): Metric[] => [
    {
      kind: 'gauge',
      name: 'orca.exporter.up',
      unit: '1',
      description: 'Always 1 while the orca-otel plugin runs and exports.',
      points: [{ value: 1, attributes: {} }]
    },
    {
      kind: 'sum',
      name: 'orca.exporter.dropped',
      unit: '{record}',
      description: 'Logs and spans dropped because the collector was unreachable for too long.',
      points: [{ value: exporter.droppedCount, attributes: {} }]
    }
  ]
  const flush = (): void => {
    void exporter.flush(metrics(), Date.now())
  }
  const timer = setInterval(flush, config.intervalSeconds * 1000)
  state = { exporter, timer, metrics }

  orca.settings.onDidChange(() => {
    void readConfig(orca)
      .then((next) => {
        exporter.configure(next.endpoint, resourceFor(next))
        if (state && next.intervalSeconds !== config.intervalSeconds) {
          clearInterval(state.timer)
          config.intervalSeconds = next.intervalSeconds
          state.timer = setInterval(flush, next.intervalSeconds * 1000)
        }
      })
      .catch((error: unknown) => orca.log(`reading settings failed: ${String(error)}`))
  })
  flush()
}

export async function deactivate(): Promise<void> {
  if (!state) return
  const { exporter, timer, metrics } = state
  state = null
  clearInterval(timer)
  await exporter.close(metrics)
}
