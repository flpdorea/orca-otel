import { assert, test } from 'orca/testing'
import { parseHeaders } from './headers'

test('parseHeaders reads the OTEL_EXPORTER_OTLP_HEADERS format and decodes values', () => {
  assert.deepEqual(parseHeaders(' authorization=Bearer%20abc , x-scope-orgid=tenant-1 '), {
    headers: { authorization: 'Bearer abc', 'x-scope-orgid': 'tenant-1' },
    errors: []
  })
})

test('parseHeaders refuses bad names, headers the exporter sets, and pairs without =, without echoing values', () => {
  const { headers, errors } = parseHeaders('bad name=secret1,Content-Type=text/plain,Bearer secret2,ok=fine')
  assert.deepEqual(headers, { ok: 'fine' })
  assert.equal(errors.length, 3)
  for (const error of errors) assert.ok(!error.includes('secret'), error)
})
