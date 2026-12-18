// The containers the end-to-end tests run against, started with Testcontainers: Prometheus with
// its OTLP receiver, and an OpenTelemetry Collector that sends metrics to it and writes logs and
// traces to files. Both use the images examples/compose/compose.yaml pins, so Dependabot's bumps
// of the compose file reach these tests too. The tests run only with OTEL_E2E=1 (npm run e2e).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
// Orca loads plugin files without a bundler: only test files may import packages, so the tests
// hand Testcontainers in.
import type { GenericContainer, StartedNetwork, StartedTestContainer } from 'testcontainers'

export type Testcontainers = typeof import('testcontainers')

export const enabled = process.env.OTEL_E2E === '1'
export const skip = enabled ? false : 'set OTEL_E2E=1 (npm run e2e) to run against Docker'

const root = fileURLToPath(new URL('..', import.meta.url))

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
  /** A file the Collector wrote under /out (logs.jsonl, traces.jsonl), or '' while there is none. */
  read: (file: string) => Promise<string>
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
  let network: StartedNetwork | undefined
  const started: StartedTestContainer[] = []
  const stop = async () => {
    for (const container of started.reverse()) await container.stop().catch(() => undefined)
    await network?.stop().catch(() => undefined)
  }
  try {
    network = await new Network().start()
    const prom = await prometheus(tc).withNetwork(network).withNetworkAliases('prometheus').start()
    started.push(prom)
    const collector = await new GenericContainer(collectorImage())
      .withNetwork(network)
      .withCopyFilesToContainer([{ source: join(root, 'e2e/collector.yaml'), target: '/etc/otelcol/config.yaml' }])
      // Its files stay inside the container and are read with `docker cp`, which works with any
      // Docker host (a bind mount would not with a remote one). As root, so it can write to /out.
      .withCopyContentToContainer([{ content: '', target: '/out/.keep' }])
      .withUser('0')
      .withCommand(['--config=/etc/otelcol/config.yaml'])
      .withExposedPorts(4318)
      .withWaitStrategy(Wait.forLogMessage(/Everything is ready/))
      .start()
    started.push(collector)
    const url = (container: StartedTestContainer, port: number) => `http://${container.getHost()}:${container.getMappedPort(port)}`
    const logs = async () => {
      // Never throws, so a failure to read logs cannot hide the test's own failure.
      const read = async (container: StartedTestContainer) => {
        try {
          const chunks: string[] = []
          const stream = await container.logs({ tail: 50 })
          stream.on('data', (chunk) => chunks.push(String(chunk)))
          await new Promise((resolve) => setTimeout(resolve, 2000))
          stream.destroy()
          return chunks.join('')
        } catch (error) {
          return `(cannot read its logs: ${String(error)})`
        }
      }
      return `Collector:\n${await read(collector)}\nPrometheus:\n${await read(prom)}`
    }
    const read = async (file: string) => {
      try {
        return untar(await collector.copyArchiveFromContainer(`/out/${file}`))
      } catch {
        return ''
      }
    }
    return { endpoint: url(collector, 4318), prometheus: url(prom, 9090), read, logs, stop }
  } catch (error) {
    await stop()
    throw error
  }
}

/** The content of the single file in a tar stream, as `docker cp` sends it. */
export async function untar(stream: AsyncIterable<unknown> | Iterable<unknown>): Promise<string> {
  const parts: Buffer[] = []
  for await (const chunk of stream) parts.push(Buffer.from(chunk as Uint8Array))
  const archive = Buffer.concat(parts)
  // A ustar header is 512 bytes; the file's size is octal at offset 124, its content follows.
  const size = Number.parseInt(archive.subarray(124, 136).toString('ascii').replace(/\0/g, '').trim(), 8)
  if (!Number.isFinite(size)) throw new Error('not a tar archive')
  return archive.subarray(512, 512 + size).toString('utf8')
}
