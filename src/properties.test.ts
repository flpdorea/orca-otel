// Property-based tests: rules that must hold for any input, checked on inputs fast-check
// generates and, when one fails, shrinks to the smallest counterexample. The seed is fixed, so CI
// always runs the same cases; set FC_SEED to explore others locally.
import * as fc from 'fast-check'
import { assert, test } from 'orca/testing'
import type { WorkspaceInfo } from './catalog'
import { Focus } from './focus'
import { parseHeaders } from './headers'
import { Health, MAX_TOOLTIP, NOTIFY_AFTER_MS, NOTIFY_EVERY_MS, originsOnly } from './health'
import { keyValues, nanos, parseAttributes } from './otlp'
import { globToRegExp, Privacy } from './privacy'

fc.configureGlobal({ seed: Number(process.env.FC_SEED ?? 20261218), numRuns: 200 })

/** A path segment: letters, digits and characters regular expressions treat specially. */
const segment = fc.stringMatching(/^[A-Za-z0-9._+()$^|{}[\]-]{1,12}$/)
const absolutePath = fc.array(segment, { minLength: 1, maxLength: 6 }).map((parts) => `/${parts.join('/')}`)

test('privacy: any glob compiles, and a literal path matches itself', () => {
  fc.assert(fc.property(fc.string({ unit: 'binary', maxLength: 40 }), (glob) => void globToRegExp(glob, '/home/u', false)))
  fc.assert(fc.property(absolutePath, (path) => globToRegExp(path, '/home/u', false).test(path)))
})

test('privacy: `*` never crosses a folder, `**` does', () => {
  fc.assert(
    fc.property(absolutePath, segment, segment, (base, a, b) => {
      assert.equal(globToRegExp(`${base}/*`, '/home/u', false).test(`${base}/${a}/${b}`), false)
      assert.equal(globToRegExp(`${base}/**`, '/home/u', false).test(`${base}/${a}/${b}`), true)
    })
  )
})

test('privacy: hashed names are stable, short and never the name itself', () => {
  fc.assert(
    fc.property(fc.string({ unit: 'grapheme', minLength: 1, maxLength: 60 }), fc.string({ minLength: 16 }), (name, salt) => {
      const privacy = new Privacy({ include: [], exclude: [], projectNames: 'hash', otherNames: 'hash', salt })
      const hashed = privacy.project(name)
      assert.match(hashed ?? '', /^h-[0-9a-f]{12}$/)
      assert.equal(privacy.project(name), hashed)
      assert.equal(privacy.other(name), hashed)
    })
  )
})

test('privacy: a folder filter never lets a project through when its folder is unknown', () => {
  fc.assert(
    fc.property(absolutePath, segment, (folder, project) => {
      const privacy = new Privacy({ include: [], exclude: [folder], projectNames: 'keep', otherNames: 'keep', salt: '' }, '/home/u')
      assert.equal(privacy.allows(project, null), false)
      assert.equal(privacy.allows(project, folder), false)
    })
  )
})

// RFC 9110 token characters, and values HTTP headers can carry.
const headerName = fc.stringMatching(/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,16}$/)
const headerValue = fc.stringMatching(/^[\x21-\x7e\xa0-\xff]([\x20-\x7e\xa0-\xff]{0,30}[\x21-\x7e\xa0-\xff])?$/)
const RESERVED = ['content-type', 'content-encoding', 'content-length', 'host', 'connection', 'transfer-encoding']

test('headers: parsing never throws and never yields a value HTTP cannot carry', () => {
  fc.assert(
    fc.property(fc.string({ unit: 'binary', maxLength: 80 }), (text) => {
      const { headers, errors } = parseHeaders(text)
      for (const [name, value] of Object.entries(headers)) {
        assert.match(name, /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/)
        assert.ok(!/[\r\n\0]/.test(value), 'no line break or NUL')
      }
      // Errors name headers by position only: none repeats the text, which may hold a key.
      for (const error of errors) assert.match(error, /^(the header|header \d+) /)
    })
  )
})

test('headers: any valid headers survive being written as OTEL_EXPORTER_OTLP_HEADERS and read back', () => {
  const entries = fc
    .uniqueArray(fc.tuple(headerName, headerValue), { minLength: 1, maxLength: 5, selector: ([name]) => name })
    .filter((pairs) => pairs.every(([name]) => !RESERVED.includes(name.toLowerCase())))
  fc.assert(
    fc.property(entries, (pairs) => {
      const text = pairs.map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join(',')
      assert.deepEqual(parseHeaders(text), { headers: Object.fromEntries(pairs), errors: [] })
    })
  )
})

test('otlp: resource attributes survive OTEL_RESOURCE_ATTRIBUTES encoding', () => {
  const entries = fc.uniqueArray(
    fc.tuple(fc.stringMatching(/^[a-z][a-z0-9_.]{0,20}$/), fc.string({ unit: 'grapheme', minLength: 1, maxLength: 30 })),
    { maxLength: 6, selector: ([key]) => key }
  )
  fc.assert(
    fc.property(entries, (pairs) => {
      const text = pairs.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join(',')
      assert.deepEqual(parseAttributes(text), Object.fromEntries(pairs))
    })
  )
})

test('otlp: every attribute value keeps its type and value through the JSON encoding', () => {
  const value = fc.oneof(
    fc.string({ unit: 'grapheme', minLength: 1 }),
    fc.boolean(),
    fc.maxSafeInteger(),
    fc.double({ noNaN: true, noDefaultInfinity: true }).filter((n) => !Number.isInteger(n))
  )
  fc.assert(
    fc.property(fc.dictionary(fc.string({ minLength: 1 }), value), (attributes) => {
      const decoded = JSON.parse(JSON.stringify(keyValues(attributes))) as { key: string; value: Record<string, unknown> }[]
      assert.equal(decoded.length, Object.keys(attributes).length)
      for (const { key, value: encoded } of decoded) {
        const original = attributes[key]
        if (typeof original === 'string') assert.deepEqual(encoded, { stringValue: original })
        else if (typeof original === 'boolean') assert.deepEqual(encoded, { boolValue: original })
        else if (Number.isInteger(original)) assert.deepEqual(encoded, { intValue: String(original) })
        else assert.deepEqual(encoded, { doubleValue: original })
      }
    })
  )
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 2 ** 47 }), (ms) => {
      assert.match(nanos(ms), /^\d+$/)
      assert.equal(BigInt(nanos(ms)), BigInt(ms) * 1_000_000n)
    })
  )
})

test('health: the tooltip never exceeds Orca\'s limit, and URLs keep their origin only', () => {
  const flush = fc.record({ attempted: fc.nat(3), failures: fc.array(fc.string({ maxLength: 400 }), { maxLength: 3 }), gap: fc.nat(3_600_000) })
  fc.assert(
    fc.property(fc.string({ maxLength: 300 }), fc.array(flush, { maxLength: 20 }), (target, flushes) => {
      const health = new Health(target)
      let now = 1_800_000_000_000
      for (const { attempted, failures, gap } of flushes) {
        now += gap
        health.record(attempted, failures, now)
        assert.ok(health.view(now).tooltip.length <= MAX_TOOLTIP)
      }
    })
  )
  fc.assert(
    fc.property(fc.domain().map((host) => `https://${host}`), fc.stringMatching(/^[a-z0-9]{24}$/), (origin, token) => {
      const text = originsOnly(`POST ${origin}/v1/metrics?key=${token} failed: 401`)
      assert.ok(!text.includes(token))
    })
  )
})

test('health: an outage notifies after 5 minutes, then at most hourly', () => {
  fc.assert(
    fc.property(fc.array(fc.integer({ min: 1, max: 20 * 60_000 }), { minLength: 1, maxLength: 60 }), (gaps) => {
      const health = new Health('http://127.0.0.1:4318')
      const start = 1_800_000_000_000
      let now = start
      const times: number[] = []
      for (const gap of gaps) {
        if (health.record(1, ['HTTP 503'], now)) times.push(now)
        now += gap
      }
      if (times.length > 0) assert.ok(times[0] - start >= NOTIFY_AFTER_MS)
      for (let index = 1; index < times.length; index += 1) assert.ok(times[index] - times[index - 1] >= NOTIFY_EVERY_MS)
    })
  )
})

test('focus: counted time is never negative and never more than the time that passed', () => {
  const step = fc.oneof(
    fc.record({ kind: fc.constant('focus' as const), id: fc.constantFrom('a', 'b', null), gap: fc.nat(600_000) }),
    fc.record({ kind: fc.constant('tick' as const), gap: fc.nat(600_000) }),
    fc.record({ kind: fc.constant('activity' as const), id: fc.constantFrom('a', 'b'), gap: fc.nat(600_000) })
  )
  fc.assert(
    fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
      const start = 1_800_000_000_000
      let now = start
      const activity = new Map<string, number>()
      const info = (id: string): WorkspaceInfo => ({ workspace: id, project: `p-${id}`, branch: null, kind: 'worktree' })
      const focus = new Focus({ describe: info, lastActivity: (id) => activity.get(id) ?? null })
      for (const item of steps) {
        now += item.gap
        if (item.kind === 'focus') focus.focus(item.id, now)
        else if (item.kind === 'tick') focus.tick(now)
        else activity.set(item.id, now)
      }
      focus.tick(now)
      focus.metric()
      const points = focus.metric().points as { value: number }[]
      for (const point of points) assert.ok(point.value >= 0)
      // Each point is rounded to the second, so allow half a second per series.
      const total = points.reduce((sum, point) => sum + point.value, 0)
      assert.ok(total <= (now - start) / 1000 + points.length * 0.5)
    })
  )
})
