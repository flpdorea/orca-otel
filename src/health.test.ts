import { assert, test } from 'orca/testing'
import { Health, NOTIFY_AFTER_MS, NOTIFY_EVERY_MS } from './health'

const MIN = 60_000

test('health starts neutral, turns green on a successful export and names the target', () => {
  const health = new Health('http://collector:4318')
  assert.equal(health.view(0).tone, 'neutral')
  assert.equal(health.record([], 1000), null)
  const view = health.view(1000)
  assert.equal(view.tone, 'success')
  assert.ok(view.tooltip.includes('http://collector:4318'))
})

test('health warns while retrying, turns red and notifies after five minutes of failures', () => {
  const health = new Health('http://collector:4318')
  health.record([], 0)
  assert.equal(health.record(['metrics: fetch failed'], MIN), null)
  const retrying = health.view(MIN)
  assert.equal(retrying.tone, 'warning')
  assert.ok(retrying.tooltip.includes('metrics: fetch failed'))
  assert.equal(health.record(['metrics: fetch failed'], MIN + NOTIFY_AFTER_MS - 1), null)
  const notice = health.record(['metrics: fetch failed'], MIN + NOTIFY_AFTER_MS)
  assert.ok(notice, 'notified')
  assert.equal(notice.title, 'OTel exports are failing')
  assert.ok(notice.body.includes('5 minutes'))
  assert.equal(health.view(MIN + NOTIFY_AFTER_MS).tone, 'danger')
})

test('health notifies again at most once an hour, and once when exports resume', () => {
  const health = new Health('x')
  health.record(['e'], 0)
  assert.ok(health.record(['e'], NOTIFY_AFTER_MS))
  assert.equal(health.record(['e'], NOTIFY_AFTER_MS + NOTIFY_EVERY_MS - 1), null)
  assert.ok(health.record(['e'], NOTIFY_AFTER_MS + NOTIFY_EVERY_MS))
  const resumed = health.record([], NOTIFY_AFTER_MS + NOTIFY_EVERY_MS + MIN)
  assert.equal(resumed?.title, 'OTel exports resumed')
  // A short failure afterwards, never notified, recovers without a notice.
  health.record(['e'], 200 * MIN)
  assert.equal(health.record([], 201 * MIN), null)
})

test('health stays quiet while every signal is off, and starts over when one is on again', () => {
  const health = new Health('x')
  health.record(['e'], 0)
  health.setOff(true)
  assert.equal(health.record(['e'], NOTIFY_AFTER_MS * 2), null)
  assert.ok(health.view(0).tooltip.includes('turned off'))
  health.setOff(false)
  assert.equal(health.view(0).tone, 'neutral')
})

test('health shows exports held for the keyring, unless they were already failing', () => {
  const health = new Health('x')
  health.waiting()
  assert.equal(health.view(0).tone, 'warning')
  assert.ok(health.view(0).tooltip.includes('keyring'))
  health.record(['e'], 0)
  health.waiting()
  assert.ok(health.view(0).tooltip.includes('retrying'))
})

test('health clips long errors', () => {
  const health = new Health('x')
  health.record(['x'.repeat(1000)], 0)
  assert.ok(health.view(0).tooltip.length < 500)
})
