// OTLP request headers, as OTEL_EXPORTER_OTLP_HEADERS writes them: `key=value` pairs separated by
// commas, values URL-decoded. They usually carry an API key, so they live in Orca's encrypted
// plugin secrets and are never logged.
import { parseAttributes } from './otlp'

/** The secret the headers are stored under. */
export const HEADERS_SECRET = 'otlpHeaders'

// RFC 9110 token characters.
const NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/
// Headers the exporter sets itself, or that fetch refuses.
const RESERVED = new Set(['content-type', 'content-encoding', 'content-length', 'host', 'connection', 'transfer-encoding'])

export type ParsedHeaders = { headers: Record<string, string>; errors: string[] }

/** Parses and checks headers; `errors` says what is wrong without repeating any value. */
export function parseHeaders(text: string): ParsedHeaders {
  const headers: Record<string, string> = {}
  const errors: string[] = []
  for (const part of text.split(',')) {
    if (part.trim() && !part.includes('=')) errors.push('each header needs the form name=value')
  }
  for (const [name, value] of Object.entries(parseAttributes(text))) {
    if (!NAME.test(name)) errors.push(`"${name}" is not a valid header name`)
    else if (RESERVED.has(name.toLowerCase())) errors.push(`"${name}" is set by the exporter itself`)
    else if (/[\r\n\0]/.test(value)) errors.push(`the value of "${name}" has a line break`)
    else headers[name] = value
  }
  return { headers, errors: [...new Set(errors)] }
}
