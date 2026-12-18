// The example alert rules (examples/alerts.yaml) against their unit tests
// (examples/alerts.test.yaml), with promtool from the Prometheus image compose.yaml pins.
import { test } from 'node:test'
import { assert } from 'orca/testing'
import * as testcontainers from 'testcontainers'
import { composeImage, prometheus, skip, untar } from './stack'

test('the example alert rules pass their promtool tests', { skip, timeout: 300_000 }, async () => {
  const container = await prometheus(testcontainers).start()
  try {
    const result = await container.exec(['promtool', 'test', 'rules', '/rules/alerts.test.yaml'])
    assert.equal(result.exitCode, 0, result.output)
    assert.match(result.output, /SUCCESS/)
  } finally {
    await container.stop()
  }
})

test('composeImage finds a pinned image and refuses one without a digest', () => {
  const digest = 'a'.repeat(64)
  const compose = `services:\n  a:\n    image: prom/prometheus@sha256:${digest} # v3\n  b:\n    image: grafana/loki:3\n`
  assert.equal(composeImage(compose, 'prom/prometheus'), `prom/prometheus@sha256:${digest}`)
  assert.throws(() => composeImage(compose, 'grafana/loki'), /pins no grafana\/loki image by digest/)
})

test('untar reads the one file of a tar stream, as docker cp sends it', async () => {
  const header = Buffer.alloc(512)
  header.write('logs.jsonl', 0)
  header.write('00000000005\0', 124)
  const archive = Buffer.concat([header, Buffer.from('hello'), Buffer.alloc(1024 - 5)])
  assert.equal(await untar([archive.subarray(0, 300), archive.subarray(300)]), 'hello')
  await assert.rejects(untar([Buffer.alloc(512)]), /not a tar archive/)
})
