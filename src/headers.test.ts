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

test('parseHeaders never repeats typed text, even a key typed in the wrong form', () => {
  const { headers, errors } = parseHeaders('Authorization: Bearer s3cretTOKEN==')
  assert.deepEqual(headers, {})
  assert.deepEqual(errors, ['the header has an empty or invalid name'])
})

test('parseHeaders refuses empty values and characters HTTP headers cannot carry', () => {
  assert.deepEqual(parseHeaders('a=1,x-scope-orgid=').errors, ['header 2 has an empty value'])
  assert.deepEqual(parseHeaders('a=%E2%80%A6').errors, ['the header has a value with a character HTTP headers cannot carry'])
  assert.deepEqual(parseHeaders('a=%ZZ').errors, ['the header has a value that is not valid URL encoding'])
  assert.deepEqual(parseHeaders('a=caf%C3%A9').headers, { a: 'café' })
})
