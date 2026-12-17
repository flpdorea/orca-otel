import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

type Sent = { url: string; body: any }

/** Replaces fetch for the test; returns what the worker sent. */
function captureFetch(): { sent: Sent[]; restore: () => void } {
  const original = globalThis.fetch
  const sent: Sent[] = []
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    sent.push({ url: String(url), body: JSON.parse(init.body) })
    return new Response(null, { status: 200 })
  }) as typeof fetch
  return { sent, restore: () => (globalThis.fetch = original) }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

test('sends a heartbeat to the configured endpoint, with the resource attributes set', async () => {
  const { sent, restore } = captureFetch()
  try {
    const host = mockHost({ settings: { endpoint: 'http://collector:4318', resourceAttributes: 'fleet.context=personal' } })
    const worker = await mountWorker(main, { host })
    await settle()
    const metrics = sent.find((s) => s.url === 'http://collector:4318/v1/metrics')
    assert.ok(metrics, 'metrics sent')
    const resource = metrics.body.resourceMetrics[0].resource.attributes
    assert.ok(resource.some((a: any) => a.key === 'fleet.context' && a.value.stringValue === 'personal'))
    assert.ok(resource.some((a: any) => a.key === 'service.name' && a.value.stringValue === 'orca'))
    const names = metrics.body.resourceMetrics[0].scopeMetrics[0].metrics.map((m: any) => m.name)
    assert.deepEqual(names, ['orca.exporter.up', 'orca.exporter.dropped'])
    await worker.deactivate()
  } finally {
    restore()
  }
})

test('falls back to the defaults for missing or invalid settings', async () => {
  const host = mockHost({ settings: { endpoint: '  ', intervalSeconds: 1 } })
  const worker = await mountWorker({ default: async (orca) => {
    assert.deepEqual(await main.readConfig(orca), { endpoint: 'http://127.0.0.1:4318', resourceAttributes: '', intervalSeconds: 5 })
  } }, { host })
  await worker.deactivate()
})
