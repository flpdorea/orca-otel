// OTLP request headers, as OTEL_EXPORTER_OTLP_HEADERS writes them: `key=value` pairs separated by
// commas, values URL-decoded. They usually carry an API key, so they live in Orca's encrypted
// plugin secrets and are never logged.

/** The secret the headers are stored under. */
export const HEADERS_SECRET = 'otlpHeaders'

// RFC 9110 token characters.
const NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
// RFC 9110 field-value characters fetch accepts: tab, space, visible ASCII and Latin-1.
const VALUE = /^[\t\x20-\x7e\x80-\xff]*$/
// Headers the exporter sets itself, or that fetch refuses.
const RESERVED = new Set(['content-type', 'content-encoding', 'content-length', 'host', 'connection', 'transfer-encoding'])

export type ParsedHeaders = { headers: Record<string, string>; errors: string[] }

/**
 * Parses and checks headers. `errors` names a header by its position only: text typed in the
 * wrong form may hold the key, so no part of it is ever repeated.
 */
export function parseHeaders(text: string): ParsedHeaders {
  const headers: Record<string, string> = {}
  const errors: string[] = []
  const parts = text.split(',').filter((part) => part.trim() !== '')
  parts.forEach((part, index) => {
    const which = parts.length > 1 ? `header ${index + 1}` : 'the header'
    const at = part.indexOf('=')
    if (at < 0) return void errors.push(`${which} needs the form name=value`)
    const name = part.slice(0, at).trim()
    const raw = part.slice(at + 1).trim()
    if (!NAME.test(name)) return void errors.push(`${which} has an empty or invalid name`)
    if (RESERVED.has(name.toLowerCase())) return void errors.push(`${which} is one the exporter sets itself`)
    if (raw === '') return void errors.push(`${which} has an empty value`)
    let value: string
    try {
      value = decodeURIComponent(raw)
    } catch {
      return void errors.push(`${which} has a value that is not valid URL encoding`)
    }
    if (!VALUE.test(value)) return void errors.push(`${which} has a value with a character HTTP headers cannot carry`)
    headers[name] = value
  })
  return { headers, errors }
}
