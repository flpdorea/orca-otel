import { assert, test } from 'orca/testing'
import { Health, MAX_TOOLTIP, NOTIFY_AFTER_MS, NOTIFY_EVERY_MS, originsOnly } from './health'

const MIN = 60_000

test('health starts neutral, turns green on a successful export and names the target', () => {
  const health = new Health('http://collector:4318')
  assert.equal(health.view(0).tone, 'neutral')
  assert.equal(health.record(3, [], 1000), null)
  const view = health.view(1000)
  assert.equal(view.tone, 'success')
  assert.ok(view.tooltip.includes('http://collector:4318'))
})

test('health warns while retrying, turns red and notifies after five minutes of failures', () => {
  const health = new Health('http://collector:4318')
  health.record(3, [], 0)
  assert.equal(health.record(3, ['metrics: fetch failed'], MIN), null)
  const retrying = health.view(MIN)
  assert.equal(retrying.tone, 'warning')
  assert.ok(retrying.tooltip.includes('metrics: fetch failed'))
  assert.equal(health.record(3, ['metrics: fetch failed'], MIN + NOTIFY_AFTER_MS - 1), null)
  const notice = health.record(3, ['metrics: fetch failed'], MIN + NOTIFY_AFTER_MS)
  assert.ok(notice, 'notified')
  assert.equal(notice.title, 'OTel exports are failing')
  assert.ok(notice.body.includes('5 minutes'))
  assert.equal(health.view(MIN + NOTIFY_AFTER_MS).tone, 'danger')
})

test('health notifies again at most once an hour, and once when exports resume', () => {
  const health = new Health('x')
  health.record(1, ['e'], 0)
  assert.ok(health.record(1, ['e'], NOTIFY_AFTER_MS))
  assert.equal(health.record(1, ['e'], NOTIFY_AFTER_MS + NOTIFY_EVERY_MS - 1), null)
  assert.ok(health.record(1, ['e'], NOTIFY_AFTER_MS + NOTIFY_EVERY_MS))
  const resumed = health.record(1, [], NOTIFY_AFTER_MS + NOTIFY_EVERY_MS + MIN)
  assert.equal(resumed?.title, 'OTel exports resumed')
  // A short failure afterwards, never notified, recovers without a notice.
  health.record(1, ['e'], 200 * MIN)
  assert.equal(health.record(1, [], 201 * MIN), null)
})

test('a flush that sent nothing changes nothing, so it cannot fake a recovery', () => {
  const health = new Health('x')
  assert.equal(health.record(0, [], 0), null)
  assert.equal(health.view(0).tone, 'neutral')
  health.record(1, ['logs: 404'], 0)
  assert.ok(health.record(1, ['logs: 404'], NOTIFY_AFTER_MS))
  assert.equal(health.record(0, [], NOTIFY_AFTER_MS + MIN), null)
  assert.equal(health.view(NOTIFY_AFTER_MS + MIN).tone, 'danger')
})

test('health stays quiet while every signal is off, and starts over when one is on again', () => {
  const health = new Health('x')
  health.record(1, ['e'], 0)
  health.setOff(true)
  assert.equal(health.record(1, ['e'], NOTIFY_AFTER_MS * 2), null)
  assert.ok(health.view(0).tooltip.includes('turned off'))
  health.setOff(false)
  assert.equal(health.view(0).tone, 'neutral')
})

test('health shows exports held for the keyring, and an outage before it still gets its notice', () => {
  const health = new Health('x')
  assert.equal(health.waiting(0), null)
  assert.equal(health.view(0).tone, 'warning')
  assert.ok(health.view(0).tooltip.includes('keyring'))
  health.record(1, ['e'], MIN)
  assert.equal(health.waiting(2 * MIN), null)
  assert.ok(health.view(2 * MIN).tooltip.includes('retrying'))
  assert.equal(health.waiting(MIN + NOTIFY_AFTER_MS)?.title, 'OTel exports are failing')
})

test('tooltips stay within what Orca accepts, keeping the state ahead of a long error', () => {
  const health = new Health('https://otlp-gateway-prod-eu-west-2.grafana.net')
  const error = (signal: string) => `${signal}: Error: https://otlp-gateway-prod-eu-west-2.grafana.net/otlp/v1/${signal} answered 503`
  health.record(3, [error('logs'), error('traces'), error('metrics'), 'x'.repeat(1000)], 0)
  const { tooltip } = health.view(0)
  assert.ok(tooltip.length <= MAX_TOOLTIP, `${tooltip.length} characters`)
  assert.ok(tooltip.startsWith('OTel Exporter: retrying since'))
})

test('tooltips and notifications show receivers by origin, never a path or query', () => {
  assert.equal(
    originsOnly('metrics: Error: https://ingest.example/v1/metrics?api-key=abc123 answered 503; logs: x'),
    'metrics: Error: https://ingest.example answered 503; logs: x'
  )
  const health = new Health('https://ingest.example')
  health.record(1, ['metrics: Error: https://ingest.example/t/tenant-7/v1/metrics?api-key=abc123 answered 503'], 0)
  const notice = health.record(1, ['metrics: Error: https://ingest.example/t/tenant-7/v1/metrics?api-key=abc123 answered 503'], NOTIFY_AFTER_MS)
  for (const text of [health.view(NOTIFY_AFTER_MS).tooltip, notice?.body ?? '']) {
    assert.ok(!text.includes('abc123') && !text.includes('tenant-7'), text)
  }
})
