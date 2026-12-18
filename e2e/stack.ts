// The containers the end-to-end tests run against, started with Testcontainers: Prometheus with
// its OTLP receiver, and an OpenTelemetry Collector that sends metrics to it and writes logs and
// traces to files. Both use the images examples/compose/compose.yaml pins, so Dependabot's bumps
// of the compose file reach these tests too. The tests run only with OTEL_E2E=1 (npm run e2e).
import { chmodSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
// Orca loads plugin files without a bundler: only test files may import packages, so the tests
// hand Testcontainers in.
import type { GenericContainer, StartedNetwork, StartedTestContainer } from 'testcontainers'

export type Testcontainers = typeof import('testcontainers')

export const enabled = process.env.OTEL_E2E === '1'
export const skip = enabled ? false : 'set OTEL_E2E=1 (npm run e2e) to run against Docker'

const root = new URL('..', import.meta.url).pathname

/** The image compose.yaml pins for `repository`, digest included. */
export function composeImage(compose: string, repository: string): string {
  const escaped = repository.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  const match = new RegExp(`image: (${escaped}@sha256:[0-9a-f]{64})`).exec(compose)
  if (!match) throw new Error(`examples/compose/compose.yaml pins no ${repository} image by digest`)
  return match[1]
}

const compose = () => readFileSync(join(root, 'examples/compose/compose.yaml'), 'utf8')
export const prometheusImage = () => composeImage(compose(), 'prom/prometheus')
export const collectorImage = () => composeImage(compose(), 'otel/opentelemetry-collector-contrib')

export type Stack = {
  /** The Collector's OTLP/HTTP endpoint, as the plugin's endpoint setting. */
  endpoint: string
  prometheus: string
  /** Where the Collector writes logs.jsonl and traces.jsonl. */
  files: string
  logs: () => Promise<string>
  stop: () => Promise<void>
}

/** Prometheus alone, with the example alert rules and their tests copied to /rules. */
export function prometheus({ GenericContainer, Wait }: Testcontainers): GenericContainer {
  return new GenericContainer(prometheusImage())
    .withCopyFilesToContainer([
      { source: join(root, 'e2e/prometheus.yml'), target: '/etc/prometheus/prometheus.yml' },
      { source: join(root, 'examples/alerts.yaml'), target: '/rules/alerts.yaml' },
      { source: join(root, 'examples/alerts.test.yaml'), target: '/rules/alerts.test.yaml' }
    ])
    .withCommand([
      '--config.file=/etc/prometheus/prometheus.yml',
      '--web.enable-otlp-receiver',
      '--enable-feature=created-timestamp-zero-ingestion'
    ])
    .withExposedPorts(9090)
    .withWaitStrategy(Wait.forHttp('/-/ready', 9090))
}

export async function startStack(tc: Testcontainers): Promise<Stack> {
  const { GenericContainer, Network, Wait } = tc
  const files = mkdtempSync(join(tmpdir(), 'orca-e2e-'))
  // The Collector runs as another user and must write here.
  chmodSync(files, 0o777)
  let network: StartedNetwork | undefined
  const started: StartedTestContainer[] = []
  const stop = async () => {
    for (const container of started.reverse()) await container.stop().catch(() => undefined)
    await network?.stop().catch(() => undefined)
    rmSync(files, { recursive: true, force: true })
  }
  try {
    network = await new Network().start()
    const prom = await prometheus(tc).withNetwork(network).withNetworkAliases('prometheus').start()
    started.push(prom)
    const collector = await new GenericContainer(collectorImage())
      .withNetwork(network)
      .withCopyFilesToContainer([{ source: join(root, 'e2e/collector.yaml'), target: '/etc/otelcol/config.yaml' }])
      .withBindMounts([{ source: files, target: '/out' }])
      .withCommand(['--config=/etc/otelcol/config.yaml'])
      .withExposedPorts(4318)
      .withWaitStrategy(Wait.forLogMessage(/Everything is ready/))
      .start()
    started.push(collector)
    const url = (container: StartedTestContainer, port: number) => `http://${container.getHost()}:${container.getMappedPort(port)}`
    const logs = async () => {
      const read = async (container: StartedTestContainer) => {
        const chunks: string[] = []
        const stream = await container.logs({ tail: 50 })
        stream.on('data', (chunk) => chunks.push(String(chunk)))
        await new Promise((resolve) => setTimeout(resolve, 500))
        stream.destroy()
        return chunks.join('')
      }
      return `Collector:\n${await read(collector)}\nPrometheus:\n${await read(prom)}`
    }
    return { endpoint: url(collector, 4318), prometheus: url(prom, 9090), files, logs, stop }
  } catch (error) {
    await stop()
    throw error
  }
}
