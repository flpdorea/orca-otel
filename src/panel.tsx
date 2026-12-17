/** @jsxImportSource orca */
// The OTel Exporter panel: sets the OTLP headers, which hold API keys, in Orca's encrypted
// plugin secrets. The worker keeps them; this panel only ever sees their names.
import { atom, Badge, Button, Field, Heading, Input, plugin, read, Row, set, Stack, Text, type PanelContext } from 'orca'
import type { HeadersStatus } from './protocol'

const status = atom<HeadersStatus | null>(null)
const draft = atom('')
const error = atom('')
const busy = atom(false)

function message(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason)
}

async function run(request: () => Promise<HeadersStatus>): Promise<void> {
  set(busy, true)
  set(error, '')
  try {
    set(status, await request())
    set(draft, '')
  } catch (reason) {
    set(error, message(reason))
  } finally {
    set(busy, false)
  }
}

const save = (): Promise<void> => run(() => plugin.request('headers.save', { value: read(draft) }))
const clear = (): Promise<void> => run(() => plugin.request('headers.clear'))

export function setup(_ctx: PanelContext): void {
  void plugin
    .request('headers.status')
    .then((value) => set(status, value))
    .catch((reason: unknown) => set(error, message(reason)))
}

export default function Panel() {
  const current = read(status)
  const unavailable = current?.protection === 'unavailable'
  const names = current?.names ?? []
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>OTLP headers</Heading>
        <Badge tone={names.length > 0 ? 'success' : 'neutral'}>{names.length > 0 ? `${names.length} set` : 'None set'}</Badge>
      </Row>
      <Text muted>
        Sent with every export, for backends that need an API key. They are kept in Orca's encrypted plugin secrets, never
        in Settings, and never shown again once saved.
      </Text>
      {names.length > 0 ? <Text>Set: {names.join(', ')}</Text> : null}
      {unavailable ? (
        <Text tone="warning">
          Orca has no OS keyring on this machine, so it cannot keep secrets encrypted. Send through a local OpenTelemetry
          Collector that holds the key instead.
        </Text>
      ) : null}
      <Field
        label="Headers"
        description="name=value pairs separated by commas, as OTEL_EXPORTER_OTLP_HEADERS. Saving replaces all of them."
        error={read(error) || undefined}
      >
        <Input
          label="Headers"
          labelHidden
          type="password"
          placeholder="authorization=Bearer …"
          value={read(draft)}
          invalid={read(error) !== ''}
          disabled={unavailable || read(busy)}
          onChange={(value) => set(draft, value)}
          onSubmit={() => void save()}
        />
      </Field>
      <Row gap="sm" justify="end">
        <Button variant="ghost" tone="danger" disabled={names.length === 0 || read(busy)} onPress={() => void clear()}>
          Remove
        </Button>
        <Button disabled={unavailable || read(busy) || read(draft).trim() === ''} onPress={() => void save()}>
          Save
        </Button>
      </Row>
    </Stack>
  )
}
