// The panel and worker contract, declared once: src/panel.tsx and src/worker.ts both read it.

/** What the headers panel may know: the names set and how secrets are kept, never the values. */
export type HeadersStatus = {
  /** `os-keyring`: secrets are encrypted at rest; `unavailable`: Orca cannot store them. */
  protection: 'os-keyring' | 'unavailable'
  /** Names of the headers set, in order; empty when none are. */
  names: string[]
}

/** What the salt panel may know: whether a shared salt is set, never the salt. */
export type SaltStatus = {
  protection: HeadersStatus['protection']
  /** null when the secret cannot be read now (a locked keyring). */
  shared: boolean | null
}

declare module 'orca' {
  // oxlint-disable-next-line typescript/consistent-type-definitions -- declaration merging needs an interface
  interface PluginRequests {
    /** The headers set and the secret protection, without the values. */
    'headers.status': { output: HeadersStatus }
    /** Replaces the headers with `value`, in the OTEL_EXPORTER_OTLP_HEADERS format. */
    'headers.save': { input: { value: string }; output: HeadersStatus }
    /** Removes the headers. */
    'headers.clear': { output: HeadersStatus }
    /** Whether a shared hash salt is set. */
    'salt.status': { output: SaltStatus }
    /** Sets the salt names hash with, shared by every machine given the same one. */
    'salt.save': { input: { value: string }; output: SaltStatus }
    /** Removes the shared salt: names hash with this machine's own salt again. */
    'salt.clear': { output: SaltStatus }
  }
}
