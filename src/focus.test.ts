import { assert, test } from 'orca/testing'
import type { WorkspaceInfo } from './catalog'
import { ACTIVE_FOR_MS, Focus } from './focus'

const MIN = 60_000

function setup(activity: Record<string, number | null>, excluded: string[] = []) {
  const describe = (id: string): WorkspaceInfo =>
    excluded.includes(id)
      ? { workspace: null, project: null, branch: null, kind: null, excluded: true }
      : { workspace: id, project: `project-${id}`, branch: null, kind: 'worktree' }
  return new Focus({ describe, lastActivity: (id) => activity[id] ?? null })
}

/** The values after the first snapshot, which always reads 0. */
const seconds = (focus: Focus): Record<string, number> => {
  focus.metric()
  return Object.fromEntries(focus.metric().points.map((point) => [String(point.attributes['orca.project']), (point as { value: number }).value]))
}

test('focus counts the focused workspace while its terminals were active', () => {
  const activity: Record<string, number | null> = { a: 0, b: 0 }
  const focus = setup(activity)
  focus.focus('a', 0)
  activity.a = 2 * MIN
  focus.tick(3 * MIN)
  focus.focus('b', 4 * MIN)
  activity.b = 4 * MIN
  focus.tick(5 * MIN)
  assert.deepEqual(seconds(focus), { 'project-a': 240, 'project-b': 60 })
})

test('focus stops counting 5 minutes after the last activity, asleep or away', () => {
  const focus = setup({ a: 0 })
  focus.focus('a', 0)
  focus.tick(2 * MIN)
  // A laptop asleep for hours: only the active window counts.
  focus.tick(300 * MIN)
  assert.deepEqual(seconds(focus), { 'project-a': ACTIVE_FOR_MS / 1000 })
  focus.tick(400 * MIN)
  assert.deepEqual(seconds(focus), { 'project-a': ACTIVE_FOR_MS / 1000 })
})

test('focus counts nothing without a focused workspace, activity, or for a project left out', () => {
  const focus = setup({ a: null, x: 0 }, ['x'])
  focus.tick(MIN)
  focus.focus('a', MIN)
  focus.tick(2 * MIN)
  focus.focus('x', 2 * MIN)
  focus.tick(3 * MIN)
  focus.focus(null, 3 * MIN)
  focus.tick(10 * MIN)
  assert.deepEqual(focus.metric().points, [])
})

test('focus never counts the same time twice, and restarts after a privacy change', () => {
  const focus = setup({ a: 10 * MIN })
  focus.focus('a', 9 * MIN)
  focus.tick(10 * MIN)
  focus.tick(10 * MIN)
  focus.focus('a', 11 * MIN)
  focus.tick(11 * MIN)
  assert.deepEqual(seconds(focus), { 'project-a': 120 })
  focus.restart()
  assert.deepEqual(focus.metric().points, [])
})

test('a new focus series goes out at 0 first, so increase() counts all of it', () => {
  const focus = setup({ a: 10 * MIN })
  focus.focus('a', 0)
  focus.tick(10 * MIN)
  const value = (focus_: Focus) => (focus_.metric().points[0] as { value: number }).value
  assert.equal(value(focus), 0)
  assert.equal(value(focus), 600)
  focus.restart()
  focus.tick(11 * MIN)
  assert.equal(value(focus), 0)
})
