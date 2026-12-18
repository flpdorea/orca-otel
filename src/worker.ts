// Exports Orca's workspace and agent lifecycle as OpenTelemetry logs, metrics and traces,
// over OTLP/HTTP with JSON bodies. Orca transpiles this file when it loads: no build step.
import type { OrcaWorkerApi } from 'orca/worker'
import { hostname, userInfo } from 'node:os'
import { AgentNames } from './agents'
import { Catalog, type WorkspaceRow } from './catalog'
import { Focus } from './focus'
import { HEADERS_SECRET, parseHeaders } from './headers'
import { Health, type Notice, type StatusView } from './health'
import { type NameMode, newSalt, parseGlobs, Privacy, SALT_KEY, SHARED_SALT_SECRET } from './privacy'
import type { HeadersStatus, SaltStatus } from './protocol'
import { type Attributes, Exporter, type Metric, parseAttributes, type SignalUrls, signalUrls } from './otlp'
import { type StatusEvent, Tracker } from './tracker'

const VERSION = '0.1.0' // x-release-please-version
const SCOPE = { name: 'orca-otel-exporter', version: VERSION }

export const DEFAULTS = {
  endpoint: 'http://127.0.0.1:4318',
  logsEndpoint: '',
  metricsEndpoint: '',
  tracesEndpoint: '',
  exportLogs: true,
  exportMetrics: true,
  exportTraces: true,
  compression: 'none' as 'none' | 'gzip',
  resourceAttributes: '',
  intervalSeconds: 15,
  includeProjects: '',
  excludeProjects: '',
  projectNames: 'keep' as NameMode,
  branchNames: 'keep' as NameMode
}

export type Config = typeof DEFAULTS

export async function readConfig(orca: OrcaWorkerApi): Promise<Config> {
  const values = await orca.settings.get()
  const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')
  const flag = (value: unknown): boolean => (typeof value === 'boolean' ? value : true)
  const endpoint = text(values.endpoint) || DEFAULTS.endpoint
  const resourceAttributes = typeof values.resourceAttributes === 'string' ? values.resourceAttributes : DEFAULTS.resourceAttributes
  const interval = typeof values.intervalSeconds === 'number' ? values.intervalSeconds : DEFAULTS.intervalSeconds
  return {
    endpoint,
    logsEndpoint: text(values.logsEndpoint),
    metricsEndpoint: text(values.metricsEndpoint),
    tracesEndpoint: text(values.tracesEndpoint),
    exportLogs: flag(values.exportLogs),
    exportMetrics: flag(values.exportMetrics),
    exportTraces: flag(values.exportTraces),
    compression: values.compression === 'gzip' ? 'gzip' : 'none',
    resourceAttributes,
    intervalSeconds: Math.min(300, Math.max(5, Math.trunc(interval))),
    includeProjects: text(values.includeProjects),
    excludeProjects: text(values.excludeProjects),
    projectNames: mode(values.projectNames),
    branchNames: mode(values.branchNames)
  }
}

const mode = (value: unknown): NameMode => (value === 'hash' || value === 'drop' ? value : 'keep')

/** The privacy settings of `config`, hashing with `salt`. */
export function privacyFor(config: Config, salt: string): Privacy {
  return new Privacy({
    include: parseGlobs(config.includeProjects),
    exclude: parseGlobs(config.excludeProjects),
    projectNames: config.projectNames,
    otherNames: config.branchNames,
    salt
  })
}

/** What decides the names that go out; when it changes, counters start over. */
const privacyKey = (config: Config, salt: string): string => {
  const hashing = config.projectNames === 'hash' || config.branchNames === 'hash'
  return JSON.stringify([config.includeProjects, config.excludeProjects, config.projectNames, config.branchNames, hashing ? salt : ''])
}

/** Where each signal goes under `config`; a signal turned off has no URL. */
export function urlsFor(config: Config): SignalUrls {
  const urls = signalUrls(config.endpoint, {
    logs: config.logsEndpoint,
    metrics: config.metricsEndpoint,
    traces: config.tracesEndpoint
  })
  return {
    logs: config.exportLogs ? urls.logs : undefined,
    metrics: config.exportMetrics ? urls.metrics : undefined,
    traces: config.exportTraces ? urls.traces : undefined
  }
}

/** Where exports go, for people: each receiver's origin, never a path or credentials. */
export function targetOf(urls: SignalUrls): string {
  const origins = new Set<string>()
  for (const url of Object.values(urls)) {
    if (!url) continue
    try {
      origins.add(new URL(url).origin)
    } catch {
      origins.add('an invalid URL')
    }
  }
  return [...origins].join(', ')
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
  /** Exports wait for secrets: the last send at deactivate is skipped too. */
  held: () => boolean
}

/** How often the workspace list is read again, besides on workspace events and unknown ids. */
const CATALOG_REFRESH_MS = 60_000

let state: State | null = null

/** A host refusal the panel shows as is: `code` is one of Orca's host error codes. */
class HostError extends Error {
  constructor(
    readonly code: 'invalid_params' | 'conflict',
    message: string
  ) {
    super(message)
  }
}

async function protection(orca: OrcaWorkerApi): Promise<HeadersStatus['protection']> {
  try {
    const result = await orca.host.call('secrets.protection')
    return result.status
  } catch {
    return 'unavailable'
  }
}

/** The shared salt ('' when none is set), or null when the secret cannot be read now. */
async function sharedSalt(orca: OrcaWorkerApi): Promise<string | null> {
  try {
    return (await orca.secrets.get(SHARED_SALT_SECRET)) ?? ''
  } catch {
    return null
  }
}

/** The salt made on this machine, made on first use; null when plugin storage fails. */
async function localSalt(orca: OrcaWorkerApi): Promise<string | null> {
  try {
    const stored = await orca.storage.get(SALT_KEY)
    if (typeof stored === 'string' && stored.length >= 32) return stored
    const salt = newSalt()
    await orca.storage.set(SALT_KEY, salt)
    return salt
  } catch (error) {
    orca.log(`the hash salt cannot be read or kept in plugin storage: ${String(error)}`)
    return null
  }
}

/** The stored headers, or null when the secret cannot be read now (a locked keyring). */
async function storedHeaders(orca: OrcaWorkerApi): Promise<Record<string, string> | null> {
  try {
    const text = await orca.secrets.get(HEADERS_SECRET)
    return text ? parseHeaders(text).headers : {}
  } catch {
    return null
  }
}

/** The status bar item `orca-plugin.json` declares. */
const STATUS_ITEM = 'health'

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  const config = await readConfig(orca)
  const initialHeaders = await storedHeaders(orca)
  const health = new Health(targetOf(urlsFor(config)))
  // The status bar and notifications exist only in the desktop app: elsewhere the calls fail.
  // The status bar is tried again on the next change; each kind of failure is logged once.
  let shown = ''
  let drawFailed = false
  let notifyFailed = false
  const draw = (): void => {
    const view: StatusView = health.view(Date.now())
    const key = JSON.stringify(view)
    if (key === shown) return
    shown = key
    orca.host.call('statusBar.update', { id: STATUS_ITEM, ...view }).catch((error: unknown) => {
      if (drawFailed) return
      drawFailed = true
      orca.log(`the status bar cannot be updated: ${String(error)}`)
    })
  }
  const notify = (notice: Notice | null): void => {
    if (!notice) return
    orca.host.call('notifications.show', notice).catch((error: unknown) => {
      if (notifyFailed) return
      notifyFailed = true
      orca.log(`showing a notification failed: ${String(error)}`)
    })
  }
  const noSignal = (urls: SignalUrls): boolean => !urls.logs && !urls.metrics && !urls.traces
  health.setOff(noSignal(urlsFor(config)))
  const exporter = new Exporter({
    headers: initialHeaders ?? {},
    urls: urlsFor(config),
    resource: resourceFor(config),
    gzip: config.compression === 'gzip',
    scope: SCOPE,
    startMs: Date.now(),
    log: (message) => orca.log(message),
    report: (attempted, failures, nowMs) => {
      notify(health.record(attempted, failures, nowMs))
      draw()
    }
  })
  const catalog = new Catalog(
    async () => {
      const result = await orca.host.call('workspace.list', { includeStatus: true })
      // Project folders, for filters on paths; without them those filters keep projects out.
      const projectPaths = await orca.host
        .call('project.list')
        .then(({ projects }) => Object.fromEntries(projects.map((project) => [project.id, project.path])))
        .catch((error: unknown) => {
          orca.log(`project.list failed: ${String(error)}`)
          return undefined
        })
      return { workspaces: result.workspaces as WorkspaceRow[], truncated: result.truncated, projectPaths }
    },
    Date.now,
    10_000,
    (message) => orca.log(message)
  )
  const tracker = new Tracker((...ids) => catalog.describe(...ids))
  const focus = new Focus({ describe: (id) => catalog.describe(id), lastActivity: (id) => catalog.lastActivity(id) })
  // Names hash with the shared salt when one is set, else with this machine's. While hashing
  // and the salt to use cannot be read yet, exports wait, as for headers: until then names hash
  // with a salt of the moment, and what was built with it is discarded once the real one is in.
  let machineSalt = await localSalt(orca)
  let shared = await sharedSalt(orca)
  const interimSalt = newSalt()
  const hashing = (): boolean => config.projectNames === 'hash' || config.branchNames === 'hash'
  const saltPending = (): boolean => hashing() && (shared === null || (shared === '' && machineSalt === null))
  let appliedPrivacy = ''
  const applyPrivacy = (): void => {
    const salt = saltPending() ? interimSalt : shared || machineSalt || interimSalt
    const key = privacyKey(config, salt)
    if (key === appliedPrivacy) return
    const first = appliedPrivacy === ''
    appliedPrivacy = key
    catalog.setPrivacy(privacyFor(config, salt))
    if (first) return
    // Series and records built so far carry names as they were: they must not go out now.
    tracker.restartCounters()
    focus.restart()
    exporter.discardQueued()
    orca.log('privacy settings changed: counters start over, and queued logs and spans were discarded')
  }
  applyPrivacy()
  const agentNames = new AgentNames(
    async (workspaceId) => (await orca.host.call('agents.list', { workspaceId })).agents,
    Date.now,
    (message) => orca.log(message)
  )

  // Without a heartbeat, a silent exporter looks the same as an idle Orca.
  const metrics = (): Metric[] => [
    ...tracker.metrics(Date.now()),
    // Counted up to now, the last snapshot at deactivate included.
    (focus.tick(Date.now()), focus.metric()),
    {
      kind: 'gauge',
      name: 'orca.workspaces',
      unit: '{workspace}',
      description: 'Workspaces Orca lists, by project and kind.',
      points: catalog.counts().map(({ project, kind, count }) => ({
        value: count,
        attributes: { 'orca.project': project, 'orca.workspace.kind': kind }
      }))
    },
    {
      kind: 'gauge',
      name: 'orca.exporter.up',
      unit: '',
      description: 'Always 1 while the orca-otel-exporter plugin runs and exports.',
      points: [{ value: 1, attributes: {} }]
    },
    {
      kind: 'sum',
      name: 'orca.exporter.dropped',
      unit: '{record}',
      description: 'Logs and spans dropped because the queue was full or the receiver refused them.',
      points: [{ value: exporter.droppedCount, attributes: {} }]
    }
  ]
  let lastCatalogRefresh = 0
  // Orca sends no last status for an agent whose terminal or workspace closed mid-task.
  const reap = (): void => {
    const { logs, spans } = tracker.reap((ids) => catalog.isGone(ids), Date.now())
    for (const log of logs) exporter.log(log)
    for (const span of spans) exporter.span(span)
  }
  // Headers that cannot be read yet (the keyring unlocks after Orca starts) are read again on
  // each flush; until then nothing is sent, since the backend would refuse it and logs and spans
  // would be dropped. The queues hold them meanwhile.
  let headersUnread = initialHeaders === null
  const held = (): boolean => headersUnread || saltPending()
  if (held()) orca.log('the plugin secrets cannot be read yet; exports wait until they can')
  const flush = async (): Promise<void> => {
    if (held()) {
      if (headersUnread) {
        const headers = await storedHeaders(orca)
        if (headers !== null) {
          headersUnread = false
          exporter.setHeaders(headers)
        }
      }
      if (shared === null) shared = await sharedSalt(orca)
      if (hashing() && machineSalt === null) machineSalt = await localSalt(orca)
      applyPrivacy()
      if (held()) {
        notify(health.waiting(Date.now()))
        draw()
        return
      }
      orca.log('the plugin secrets can be read again; exports resume')
    }
    const now = Date.now()
    tracker.prune(now)
    if (now - lastCatalogRefresh >= CATALOG_REFRESH_MS) {
      lastCatalogRefresh = now
      void catalog.refresh().then(reap)
    }
    void exporter.flush(metrics(), now)
  }

  // Handlers wait on Orca (the workspace list, agents.list): run events one at a time, in the
  // order they came, or a pane's `done` could be handled before the `working` before it.
  let pending: Promise<void> = Promise.resolve()
  const inOrder = (task: () => Promise<void>): Promise<void> => {
    pending = pending.then(task).catch((error: unknown) => orca.log(`handling an event failed: ${String(error)}`))
    return pending
  }

  orca.events.on('agent.status.changed', (payload) => inOrder(async () => {
    const event = payload as StatusEvent & { terminalId?: string }
    // A workspace created a moment ago may not be in the cached list yet.
    if (!catalog.has(event.workspaceListId) && !catalog.has(event.workspaceId)) await catalog.refresh()
    const agentName = await agentNames.resolve({
      paneKey: event.paneKey,
      workspaceId: event.workspaceListId ?? event.workspaceId,
      terminalId: event.terminalId,
      sessionId: event.sessionId
    })
    const { log, span } = tracker.onStatus({ ...event, agentName }, Date.now())
    if (log) exporter.log(log)
    if (span) exporter.span(span)
  }))
  for (const kind of ['created', 'removed'] as const) {
    orca.events.on(`workspace.${kind}`, (payload) => inOrder(async () => {
      const ids = [payload.workspaceListId, payload.workspaceId]
      // Described after the refresh, under the privacy settings of then: a removed workspace
      // from the row the catalog remembers.
      await catalog.refresh(true)
      const info = catalog.describe(...ids)
      // The event's own branch only when the list had none and names go out as they are.
      const branch = info.branch ?? ('branch' in payload && config.branchNames === 'keep' ? payload.branch : null)
      const log = tracker.onWorkspace(kind, { ...info, kind: payload.kind, branch }, Date.now())
      if (log) exporter.log(log)
      if (kind === 'removed') reap()
    }))
  }
  // A workspace focused after a quiet spell needs a fresh activity time, or its first minute is
  // lost: the list is read again (at most every 10 seconds).
  orca.events.on('workspace.changed', (payload) => {
    focus.focus(payload.context?.workspaceId ?? null, Date.now())
    void catalog.refresh()
  })
  // The headers panel: values go in, only names and the protection come back.
  const status = async (): Promise<HeadersStatus> => ({
    protection: await protection(orca),
    names: Object.keys((await storedHeaders(orca)) ?? {})
  })
  orca.panels.handle('headers.status', status)
  orca.panels.handle('headers.save', async ({ value }) => {
    if (typeof value !== 'string') throw new HostError('invalid_params', 'the headers must be text')
    const { headers, errors } = parseHeaders(value)
    if (errors.length > 0) throw new HostError('invalid_params', errors.join('; '))
    if (Object.keys(headers).length === 0) throw new HostError('invalid_params', 'no header given')
    if ((await protection(orca)) === 'unavailable') {
      throw new HostError('conflict', 'Orca has no encrypted store for secrets on this machine (no OS keyring), so the headers were not saved')
    }
    await orca.secrets.set(HEADERS_SECRET, value.trim())
    exporter.setHeaders(headers)
    headersUnread = false
    orca.log(`OTLP headers saved: ${Object.keys(headers).join(', ')}`)
    return status()
  })
  orca.panels.handle('headers.clear', async () => {
    await orca.secrets.delete(HEADERS_SECRET)
    exporter.setHeaders({})
    headersUnread = false
    orca.log('OTLP headers removed')
    return status()
  })

  // The shared salt panel: the salt goes in, only whether one is set comes back.
  const saltStatus = async (): Promise<SaltStatus> => {
    if (shared === null) shared = await sharedSalt(orca)
    return { protection: await protection(orca), shared: shared === null ? null : shared !== '' }
  }
  orca.panels.handle('salt.status', saltStatus)
  orca.panels.handle('salt.save', async ({ value }) => {
    if (typeof value !== 'string') throw new HostError('invalid_params', 'the salt must be text')
    const salt = value.trim()
    if (salt.length < 16) throw new HostError('invalid_params', 'use a salt of at least 16 characters')
    if ((await protection(orca)) === 'unavailable') {
      throw new HostError('conflict', 'Orca has no encrypted store for secrets on this machine (no OS keyring), so the salt was not saved')
    }
    await orca.secrets.set(SHARED_SALT_SECRET, salt)
    shared = salt
    applyPrivacy()
    orca.log('shared hash salt saved')
    return saltStatus()
  })
  orca.panels.handle('salt.clear', async () => {
    await orca.secrets.delete(SHARED_SALT_SECRET)
    shared = ''
    applyPrivacy()
    orca.log('shared hash salt removed; names hash with this machine\'s salt')
    return saltStatus()
  })

  const timer = setInterval(() => void flush(), config.intervalSeconds * 1000)
  state = { exporter, timer, metrics, held }

  orca.settings.onDidChange(() => {
    void readConfig(orca)
      .then((next) => {
        Object.assign(config, { ...next, intervalSeconds: config.intervalSeconds })
        applyPrivacy()
        const urls = urlsFor(next)
        exporter.configure(urls, resourceFor(next), next.compression === 'gzip')
        health.setTarget(targetOf(urls))
        health.setOff(noSignal(urls))
        draw()
        if (state && next.intervalSeconds !== config.intervalSeconds) {
          clearInterval(state.timer)
          config.intervalSeconds = next.intervalSeconds
          state.timer = setInterval(() => void flush(), next.intervalSeconds * 1000)
        }
      })
      .catch((error: unknown) => orca.log(`reading settings failed: ${String(error)}`))
  })
  draw()
  await catalog.refresh(true)
  lastCatalogRefresh = Date.now()
  void flush()
}

export async function deactivate(): Promise<void> {
  if (!state) return
  const { exporter, timer, metrics, held } = state
  state = null
  clearInterval(timer)
  if (held()) return
  await exporter.close(metrics)
}
