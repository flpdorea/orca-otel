import { assert, test } from 'orca/testing'
import { Catalog, type WorkspaceList } from './catalog'
import { globToRegExp, parseGlobs, Privacy, type PrivacyOptions } from './privacy'
import { Tracker } from './tracker'

const HOME = '/home/u'
const privacy = (options: Partial<PrivacyOptions>) =>
  new Privacy({ include: [], exclude: [], projectNames: 'keep', otherNames: 'keep', salt: 'salt-a', ...options }, HOME)

test('globs: * stays within a folder, ** crosses folders, ~/ is the home folder', () => {
  assert.ok(globToRegExp('acme-*', HOME).test('acme-web'))
  assert.ok(!globToRegExp('acme-*', HOME).test('other'))
  assert.ok(globToRegExp('~/work/*', HOME).test('/home/u/work/a'))
  assert.ok(!globToRegExp('~/work/*', HOME).test('/home/u/work/a/b'))
  assert.ok(globToRegExp('~/work/**', HOME).test('/home/u/work/a/b'))
  assert.ok(globToRegExp('/srv/**/repo', HOME).test('/srv/repo'))
  assert.ok(globToRegExp('a.b?', HOME).test('a.bc'))
  assert.ok(!globToRegExp('a.b', HOME).test('axb'))
  assert.deepEqual(parseGlobs(' a, ,b '), ['a', 'b'])
})

test('include and exclude: names or folders, exclude wins, an unknown folder stays out', () => {
  const only = privacy({ include: ['fleet', '~/clients/**'] })
  assert.ok(only.allows('fleet', null))
  assert.ok(only.allows('acme', '/home/u/clients/acme'))
  assert.ok(!only.allows('acme', '/home/u/other/acme'))
  assert.ok(!only.allows('acme', null))
  const not = privacy({ include: ['*'], exclude: ['secret-*', '~/clients/**'] })
  assert.ok(not.allows('fleet', '/home/u/fleet'))
  assert.ok(!not.allows('secret-x', '/home/u/x'))
  assert.ok(!not.allows('acme', '/home/u/clients/acme'))
  // A folder filter cannot tell, so the project stays out rather than leak.
  assert.ok(!not.allows('fleet', null))
})

test('names: kept, hashed alike under one salt and apart under another, or left out', () => {
  assert.equal(privacy({}).project('acme'), 'acme')
  const a = privacy({ projectNames: 'hash', otherNames: 'hash' })
  const hashed = a.project('acme')
  assert.match(hashed ?? '', /^h-[0-9a-f]{12}$/)
  assert.equal(a.project('acme'), hashed)
  assert.notEqual(a.other('main'), a.project('acme'))
  assert.notEqual(privacy({ projectNames: 'hash', salt: 'salt-b' }).project('acme'), hashed)
  const dropped = privacy({ projectNames: 'drop', otherNames: 'drop' })
  assert.equal(dropped.project('acme'), null)
  assert.equal(dropped.other('main'), null)
  assert.equal(a.other(null), null)
})

const list: WorkspaceList = {
  workspaces: [
    { id: 'p1::/home/u/w/acme-1', kind: 'worktree', name: 'acme-1', project: 'acme', projectId: 'p1', path: '/home/u/w/acme-1', branch: 'feat/secret', status: { terminalCount: 1 } },
    { id: 'p2::/home/u/w/fleet-1', kind: 'worktree', name: 'fleet-1', project: 'fleet', projectId: 'p2', path: '/home/u/w/fleet-1', branch: 'main', status: { terminalCount: 1 } }
  ],
  truncated: false,
  projectPaths: { p1: '/home/u/clients/acme', p2: '/home/u/fleet' }
}

test('the catalog filters projects by their folder, not the worktree, and names what it keeps', async () => {
  const catalog = new Catalog(async () => list)
  catalog.setPrivacy(privacy({ exclude: ['~/clients/**'], otherNames: 'drop' }))
  await catalog.refresh(true)
  assert.equal(catalog.describe('p1::/home/u/w/acme-1').excluded, true)
  const fleet = catalog.describe('p2::/home/u/w/fleet-1')
  assert.equal(fleet.project, 'fleet')
  assert.equal(fleet.branch, null)
  assert.equal(fleet.workspace, null)
  assert.deepEqual(catalog.counts().map((count) => count.project), ['fleet'])
})

test('an excluded project sends no log, span or metric, and its agents still end cleanly', async () => {
  const catalog = new Catalog(async () => list)
  catalog.setPrivacy(privacy({ exclude: ['acme'] }))
  await catalog.refresh(true)
  const tracker = new Tracker((...ids) => catalog.describe(...ids))
  const base = { workspaceId: 'p1::/home/u/w/acme-1', paneKey: 'k', agentName: 'claude' }
  assert.deepEqual(tracker.onStatus({ ...base, state: 'working', receivedAt: 1000 }, 1000), {})
  assert.deepEqual(tracker.onStatus({ ...base, state: 'done', receivedAt: 2000 }, 2000), {})
  assert.equal(tracker.onWorkspace('removed', catalog.describe('p1::/home/u/w/acme-1'), 3000), null)
  const text = JSON.stringify(tracker.metrics(3000))
  assert.ok(!text.includes('acme') && !text.includes('secret'), text)
})

test('restarting counters forgets series named under the old settings', async () => {
  const catalog = new Catalog(async () => list)
  await catalog.refresh(true)
  const tracker = new Tracker((...ids) => catalog.describe(...ids))
  const base = { workspaceId: 'p1::/home/u/w/acme-1', paneKey: 'k', agentName: 'claude' }
  tracker.onStatus({ ...base, state: 'working', receivedAt: 1000 }, 1000)
  tracker.onStatus({ ...base, state: 'done', receivedAt: 2000 }, 2000)
  assert.ok(JSON.stringify(tracker.metrics(3000)).includes('"acme"'))
  catalog.setPrivacy(privacy({ projectNames: 'hash' }))
  tracker.restartCounters()
  assert.ok(!JSON.stringify(tracker.metrics(3000)).includes('"acme"'))
})

test('folder globs accept a trailing slash, backslashes and paths relative to anywhere', () => {
  assert.ok(globToRegExp('~/clients/acme/', HOME, false).test('/home/u/clients/acme'))
  assert.ok(globToRegExp('clients/**', HOME, false).test('/home/u/clients/acme'))
  assert.ok(globToRegExp('C:\\work\\**', HOME, false).test('C:/work/acme'))
  assert.ok(globToRegExp('~/Work/**', HOME, true).test('/home/u/work/x'))
  assert.ok(!globToRegExp('~/Work/**', HOME, false).test('/home/u/work/x'))
  const not = privacy({ exclude: ['~/clients/acme/'] })
  assert.ok(!not.allows('acme', '/home/u/clients/acme'))
})

test('an excluded project stays out after its workspace leaves the list', async () => {
  let current: WorkspaceList = list
  const catalog = new Catalog(async () => current)
  catalog.setPrivacy(privacy({ exclude: ['acme'] }))
  await catalog.refresh(true)
  const tracker = new Tracker((...ids) => catalog.describe(...ids))
  const base = { workspaceId: 'p1::/home/u/w/acme-1', paneKey: 'k', agentName: 'claude', sessionId: 's-acme' }
  tracker.onStatus({ ...base, state: 'working', receivedAt: 1000 }, 1000)
  current = { ...list, workspaces: list.workspaces.slice(1) }
  await catalog.refresh(true)
  assert.equal(catalog.describe('p1::/home/u/w/acme-1').excluded, true)
  const { logs, spans } = tracker.reap((ids) => catalog.isGone(ids), 5000)
  assert.deepEqual([logs.length, spans.length], [0, 0])
  const text = JSON.stringify(tracker.metrics(6000))
  assert.ok(!text.includes('acme') && !text.includes('s-acme') && !text.includes('unknown'), text)
})

test('a workspace Orca never listed stays out under any filter, and is unknown without one', async () => {
  const catalog = new Catalog(async () => list)
  await catalog.refresh(true)
  assert.equal(catalog.describe('p9::/elsewhere').unknown, true)
  catalog.setPrivacy(privacy({ exclude: ['secret-*'] }))
  assert.equal(catalog.describe('p9::/elsewhere').excluded, true)
})

test('a folder outside any project is hidden as its project, in the workspace name too', async () => {
  const catalog = new Catalog(async () => ({
    workspaces: [{ id: 'f::/home/u/acme-secret', kind: 'folder', name: 'acme-secret', project: null, path: '/home/u/acme-secret', branch: null }],
    truncated: false
  }))
  catalog.setPrivacy(privacy({ projectNames: 'hash', otherNames: 'keep' }))
  await catalog.refresh(true)
  const info = catalog.describe('f::/home/u/acme-secret')
  assert.match(info.project ?? '', /^h-/)
  assert.equal(info.workspace, info.project)
})

test('a failed project.list keeps the folders read before', async () => {
  let fail = false
  const catalog = new Catalog(async () => (fail ? { ...list, projectPaths: undefined } : list))
  catalog.setPrivacy(privacy({ exclude: ['~/clients/**'] }))
  await catalog.refresh(true)
  fail = true
  await catalog.refresh(true)
  assert.equal(catalog.describe('p2::/home/u/w/fleet-1').excluded, undefined)
  assert.equal(catalog.describe('p1::/home/u/w/acme-1').excluded, true)
})
