// Which agent (claude, codex, ...) runs in each pane. Orca's status events do not say, so the
// name comes from `agents.list` for the event's workspace, matched by terminal or session.

export type AgentRow = { terminalId: string | null; agent: string | null; sessionId?: string | null }
export type ListAgents = (workspaceId: string) => Promise<AgentRow[]>
export type AgentRef = { paneKey: string; workspaceId?: string | null; terminalId?: string; sessionId?: string }

/** The name used when Orca does not know the agent, or could not be asked. */
export const UNKNOWN_AGENT = 'unknown'

/** A pane not found is asked about again after this long, not on every status change. */
const RETRY_MS = 60_000
const MAX_PANES = 5000

export class AgentNames {
  /** Each pane's name, with the session it was found for: a new session may be another agent. */
  private names = new Map<string, { name: string; sessionId?: string }>()
  private tried = new Map<string, number>()

  constructor(
    private list: ListAgents,
    private now: () => number = Date.now,
    private log: (message: string) => void = () => {}
  ) {}

  /** The agent's name, looked up once per pane and session; `unknown` when Orca cannot tell. */
  async resolve(ref: AgentRef): Promise<string> {
    const known = this.names.get(ref.paneKey)
    if (known && (!ref.sessionId || !known.sessionId || known.sessionId === ref.sessionId)) return known.name
    if (known) {
      // Another session in the same pane, such as Codex started after Claude Code quit.
      this.names.delete(ref.paneKey)
      this.tried.delete(ref.paneKey)
    }
    const last = this.tried.get(ref.paneKey)
    if (!ref.workspaceId || (last !== undefined && this.now() - last < RETRY_MS)) return UNKNOWN_AGENT
    this.remember(this.tried, ref.paneKey, this.now())
    try {
      const rows = await this.list(ref.workspaceId)
      const row = rows.find(
        (row) =>
          (ref.terminalId && row.terminalId === ref.terminalId) || (ref.sessionId && row.sessionId === ref.sessionId)
      )
      if (row?.agent) {
        this.remember(this.names, ref.paneKey, { name: row.agent, sessionId: ref.sessionId })
        this.tried.delete(ref.paneKey)
        return row.agent
      }
    } catch (error) {
      this.log(`listing agents failed: ${String(error)}`)
    }
    return UNKNOWN_AGENT
  }

  /** Keeps memory bounded: the oldest pane goes first. */
  private remember<T>(map: Map<string, T>, key: string, value: T): void {
    map.delete(key)
    map.set(key, value)
    if (map.size > MAX_PANES) map.delete(map.keys().next().value as string)
  }
}
