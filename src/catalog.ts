// Names for workspace ids: events carry ids, people read names.

export type WorkspaceRow = {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  project?: string | null
  projectId?: string | null
  path: string
  branch: string | null
}

export type WorkspaceInfo = {
  workspace: string
  project: string
  branch: string | null
  kind: 'worktree' | 'folder' | null
}

export const UNKNOWN: WorkspaceInfo = { workspace: 'unknown', project: 'unknown', branch: null, kind: null }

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

  constructor(
    private list: () => Promise<WorkspaceRow[]>,
    private now: () => number = Date.now,
    private minIntervalMs = 10_000,
    private log?: (message: string) => void
  ) {}

  refresh(force = false): Promise<void> {
    if (this.running) return this.running
    if (!force && this.now() - this.lastRefresh < this.minIntervalMs) return Promise.resolve()
    this.lastRefresh = this.now()
    this.running = this.list()
      .then((rows) => {
        this.byId = new Map(rows.map((row) => [row.id, row]))
        this.byPath = new Map(rows.map((row) => [row.path, row]))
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

  describe(...ids: (string | null | undefined)[]): WorkspaceInfo {
    for (const id of ids) {
      const row = this.row(id)
      if (row) {
        return { workspace: row.name, project: projectOf(row), branch: row.branch, kind: row.kind }
      }
    }
    return UNKNOWN
  }

  /** How many workspaces each project has, by kind. */
  counts(): { project: string; kind: string; count: number }[] {
    const counts = new Map<string, { project: string; kind: string; count: number }>()
    for (const row of this.byId.values()) {
      const project = projectOf(row)
      const key = `${project}\u0000${row.kind}`
      const entry = counts.get(key) ?? { project, kind: row.kind, count: 0 }
      entry.count += 1
      counts.set(key, entry)
    }
    return [...counts.values()]
  }
}
