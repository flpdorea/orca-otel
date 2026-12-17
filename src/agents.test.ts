import { assert, test } from 'orca/testing'
import { type AgentRow, AgentNames } from './agents'

function names(rows: AgentRow[] | Error) {
  const calls: string[] = []
  let now = 0
  const agentNames = new AgentNames(
    async (workspaceId) => {
      calls.push(workspaceId)
      if (rows instanceof Error) throw rows
      return rows
    },
    () => now
  )
  return { agentNames, calls, advance: (ms: number) => (now += ms) }
}

test('AgentNames matches by terminal, then session, and asks once per pane', async () => {
  const { agentNames, calls } = names([
    { terminalId: 't1', agent: 'claude', sessionId: 's1' },
    { terminalId: null, agent: 'codex', sessionId: 's2' }
  ])
  assert.equal(await agentNames.resolve({ paneKey: 'a', workspaceId: 'w', terminalId: 't1' }), 'claude')
  assert.equal(await agentNames.resolve({ paneKey: 'b', workspaceId: 'w', sessionId: 's2' }), 'codex')
  assert.equal(await agentNames.resolve({ paneKey: 'a', workspaceId: 'w', terminalId: 't1' }), 'claude')
  assert.deepEqual(calls, ['w', 'w'])
})

test('AgentNames answers unknown without a match, a workspace or a working list, and retries later', async () => {
  const { agentNames, calls, advance } = names(new Error('boom'))
  assert.equal(await agentNames.resolve({ paneKey: 'a', workspaceId: null, terminalId: 't1' }), 'unknown')
  assert.equal(await agentNames.resolve({ paneKey: 'a', workspaceId: 'w', terminalId: 't1' }), 'unknown')
  assert.equal(await agentNames.resolve({ paneKey: 'a', workspaceId: 'w', terminalId: 't1' }), 'unknown')
  assert.equal(calls.length, 1, 'not asked again right away')
  advance(60_000)
  await agentNames.resolve({ paneKey: 'a', workspaceId: 'w', terminalId: 't1' })
  assert.equal(calls.length, 2)
})

test('AgentNames asks again when the pane starts another session', async () => {
  let rows: AgentRow[] = [{ terminalId: 't1', agent: 'claude', sessionId: 's1' }]
  const agentNames = new AgentNames(async () => rows)
  assert.equal(await agentNames.resolve({ paneKey: 'a', workspaceId: 'w', terminalId: 't1', sessionId: 's1' }), 'claude')
  rows = [{ terminalId: 't1', agent: 'codex', sessionId: 's2' }]
  assert.equal(await agentNames.resolve({ paneKey: 'a', workspaceId: 'w', terminalId: 't1', sessionId: 's1' }), 'claude')
  assert.equal(await agentNames.resolve({ paneKey: 'a', workspaceId: 'w', terminalId: 't1', sessionId: 's2' }), 'codex')
})
