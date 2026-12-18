// Names for workspace ids: events carry ids, people read names. The privacy settings decide
// which names go out, and which projects not at all.
import { OPEN, type Privacy } from './privacy'

export type WorkspaceRow = {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  project?: string | null
  projectId?: string | null
  path: string
  branch: string | null
  /** With `includeStatus` (host API 1.7). */
  status?: { terminalCount: number }
}

export type WorkspaceList = {
  workspaces: WorkspaceRow[]
  truncated: boolean
  /** Each project's folder, by project id; absent when `project.list` could not be read. */
  projectPaths?: Record<string, string>
}

/** What signals say about a workspace, after the privacy settings; null names are left out. */
export type WorkspaceInfo = {
  workspace: string | null
  project: string | null
  branch: string | null
  kind: 'worktree' | 'folder' | null
  /** The project is filtered out: nothing about it is exported. */
  excluded?: boolean
}

export const UNKNOWN: WorkspaceInfo = { workspace: 'unknown', project: 'unknown', branch: null, kind: null }

const EXCLUDED: WorkspaceInfo = { workspace: null, project: null, branch: null, kind: null, excluded: true }

/** The part after `::` in ids such as `<projectId>::<path>`, or the whole id. */
function pathOf(id: string): string {
  const index = id.indexOf('::')
  return index >= 0 ? id.slice(index + 2) : id
}

/** A folder outside any project stands for itself. */
function projectOf(row: WorkspaceRow): string {
  return row.project || (row.kind === 'folder' ? row.name : 'unknown')
}

/**
 * Caches `workspace.list`. Refreshes at most every `minIntervalMs`, and never throws:
 * a failed refresh keeps the last list.
 */
export class Catalog {
  private byId = new Map<string, WorkspaceRow>()
  private byPath = new Map<string, WorkspaceRow>()
  private lastRefresh = -Infinity
  private running: Promise<void> | null = null
  private again: Promise<void> | null = null
  /** The last list read was whole: a workspace missing from it is gone. */
  private complete = false
  private countKeys = new Map<string, { project: string | null; kind: string }>()
  private projectPaths: Record<string, string> | null = null
  private privacy: Privacy = OPEN

  constructor(
    private list: () => Promise<WorkspaceList>,
    private now: () => number = Date.now,
    private minIntervalMs = 10_000,
    private log?: (message: string) => void
  ) {}

  /** New privacy settings apply to everything described from now on. */
  setPrivacy(privacy: Privacy): void {
    this.privacy = privacy
    this.countKeys.clear()
  }

  /** `force` reads the list again even when a read already running started too early. */
  refresh(force = false): Promise<void> {
    if (this.running) {
      if (!force) return this.running
      this.again ??= this.running.then(() => {
        this.again = null
        return this.refresh(true)
      })
      return this.again
    }
    if (!force && this.now() - this.lastRefresh < this.minIntervalMs) return Promise.resolve()
    this.lastRefresh = this.now()
    this.running = this.list()
      .then(({ workspaces, truncated, projectPaths }) => {
        this.projectPaths = projectPaths ?? null
        this.byId = new Map(workspaces.map((row) => [row.id, row]))
        this.byPath = new Map(workspaces.map((row) => [row.path, row]))
        this.complete = !truncated
      })
      .catch((error: unknown) => {
        this.log?.(`workspace.list failed: ${String(error)}`)
      })
      .finally(() => {
        this.running = null
      })
    return this.running
  }

  private row(id: string | null | undefined): WorkspaceRow | undefined {
    if (!id) return undefined
    return this.byId.get(id) ?? this.byPath.get(pathOf(id))
  }

  has(id: string | null | undefined): boolean {
    return this.row(id) !== undefined
  }

  /**
   * True when the workspace no longer exists, or exists with no terminal left: its agents
   * cannot be running. False when unsure (no id, a partial list, no status).
   */
  isGone(ids: (string | null | undefined)[]): boolean {
    const known = ids.filter((id): id is string => Boolean(id))
    if (known.length === 0) return false
    const row = known.map((id) => this.row(id)).find((found) => found !== undefined)
    if (!row) return this.complete
    return row.status !== undefined && row.status.terminalCount === 0
  }

  /** The project's folder: the workspace's own for a folder outside any project. */
  private projectPath(row: WorkspaceRow): string | null {
    if (row.projectId) return this.projectPaths?.[row.projectId] ?? null
    return row.kind === 'folder' ? row.path : null
  }

  private info(row: WorkspaceRow): WorkspaceInfo {
    const project = projectOf(row)
    if (!this.privacy.allows(project, this.projectPath(row))) return EXCLUDED
    return {
      workspace: this.privacy.other(row.name),
      project: this.privacy.project(project),
      branch: this.privacy.other(row.branch),
      kind: row.kind
    }
  }

  describe(...ids: (string | null | undefined)[]): WorkspaceInfo {
    for (const id of ids) {
      const row = this.row(id)
      if (row) return this.info(row)
    }
    // A workspace not in the list cannot be matched against the filters: an include filter
    // keeps it out, and its names are unknown anyway.
    return this.privacy.allows('unknown', null) ? UNKNOWN : EXCLUDED
  }

  /** How many workspaces each project has, by kind; 0 for a pair seen before and now empty. */
  counts(): { project: string | null; kind: string; count: number }[] {
    const counts = new Map<string, { project: string | null; kind: string; count: number }>()
    for (const [key, { project, kind }] of this.countKeys) counts.set(key, { project, kind, count: 0 })
    for (const row of this.byId.values()) {
      const info = this.info(row)
      if (info.excluded) continue
      const project = info.project
      const key = `${project}\u0000${row.kind}`
      this.countKeys.set(key, { project, kind: row.kind })
      const entry = counts.get(key) ?? { project, kind: row.kind, count: 0 }
      entry.count += 1
      counts.set(key, entry)
    }
    return [...counts.values()]
  }
}
