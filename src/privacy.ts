// What leaves the machine: which projects are exported at all, and whether project, branch and
// workspace names go out as they are, hashed or not at all.
import { createHmac, randomBytes } from 'node:crypto'
import { homedir } from 'node:os'

export type NameMode = 'keep' | 'hash' | 'drop'

export type PrivacyOptions = {
  /** Globs; when any is given, only projects matching one are exported. */
  include: string[]
  /** Globs; projects matching one are never exported. */
  exclude: string[]
  projectNames: NameMode
  /** Branch and workspace names. */
  otherNames: NameMode
  /** Keys the hash: the same name hashes alike only under the same salt. */
  salt: string
}

/** The storage key of the salt made on this machine. */
export const SALT_KEY = 'hashSalt'
/** The secret holding a salt shared across machines, set in the panel. */
export const SHARED_SALT_SECRET = 'sharedSalt'

export const newSalt = (): string => randomBytes(32).toString('hex')

/** Comma-separated globs, blanks left out. */
export function parseGlobs(text: string): string[] {
  return text
    .split(',')
    .map((glob) => glob.trim())
    .filter(Boolean)
}

/**
 * A glob as a regular expression: `**` matches anything, `*` anything but `/`, `?` one
 * character but `/`. A leading `~/` is the home folder.
 */
export function globToRegExp(glob: string, home = homedir(), ignoreCase = CASE_INSENSITIVE): RegExp {
  // Folders as people type them: a trailing `/`, `\` separators, a path relative to anywhere.
  let path = glob.replace(/\\/g, '/')
  if (path.length > 1) path = path.replace(/\/+$/, '')
  if (path.startsWith('~/')) path = `${home.replace(/\\/g, '/').replace(/\/+$/, '')}/${path.slice(2)}`
  else if (path.includes('/') && !path.startsWith('/') && !/^[a-z]:\//i.test(path) && !path.startsWith('**')) path = `**/${path}`
  const expanded = path
  let source = ''
  for (let index = 0; index < expanded.length; index += 1) {
    const char = expanded[index]
    if (char === '*' && expanded[index + 1] === '*') {
      // `/**/` also matches a single `/`, so `a/**/b` matches `a/b`.
      if (expanded[index + 2] === '/') {
        source += '(?:.*/)?'
        index += 2
      } else {
        source += '.*'
        index += 1
      }
    } else if (char === '*') {
      source += '[^/]*'
    } else if (char === '?') {
      source += '[^/]'
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
  }
  return new RegExp(`^${source}$`, ignoreCase ? 'i' : '')
}

/** macOS and Windows folders usually ignore case; Linux ones do not. */
const CASE_INSENSITIVE = process.platform === 'darwin' || process.platform === 'win32'

type Matcher = (name: string, path: string | null) => boolean

/** A glob with a `/` matches the project's folder; any other glob its name. */
function matcher(globs: string[], home?: string): Matcher {
  const tests = globs.map((glob) => {
    const pattern = globToRegExp(glob, home)
    const onPath = glob.includes('/') || glob.includes('\\')
    return (name: string, path: string | null): boolean | null => {
      if (!onPath) return pattern.test(name)
      // A folder Orca could not tell: null, which the caller resolves to the safe side.
      return path === null ? null : pattern.test(path.replace(/\\/g, '/').replace(/\/+$/, ''))
    }
  })
  return (name, path) => tests.some((test) => test(name, path) === true)
}

function unknownPath(globs: string[], path: string | null): boolean {
  return path === null && globs.some((glob) => glob.includes('/'))
}

export class Privacy {
  private included: Matcher
  private excluded: Matcher

  constructor(
    private options: PrivacyOptions,
    home?: string
  ) {
    this.included = matcher(options.include, home)
    this.excluded = matcher(options.exclude, home)
  }

  /**
   * Whether a project is exported. When its folder is unknown and a glob needs it, the answer
   * keeps it out: a filter meant to hide a project never lets it through.
   */
  allows(project: string, path: string | null): boolean {
    const { include, exclude } = this.options
    if (this.excluded(project, path) || unknownPath(exclude, path)) return false
    if (include.length === 0) return true
    return this.included(project, path)
  }

  /** Whether any project filter is set. */
  filters(): boolean {
    return this.options.include.length > 0 || this.options.exclude.length > 0
  }

  /** Whether a name mode hashes, and so needs the salt. */
  hashes(): boolean {
    return this.options.projectNames === 'hash' || this.options.otherNames === 'hash'
  }

  project(name: string): string | null {
    return this.name(name, this.options.projectNames)
  }

  /** A branch or workspace name. */
  other(name: string | null): string | null {
    return name === null ? null : this.name(name, this.options.otherNames)
  }

  private name(value: string, mode: NameMode): string | null {
    if (mode === 'keep') return value
    if (mode === 'drop') return null
    return `h-${createHmac('sha256', this.options.salt).update(value).digest('hex').slice(0, 12)}`
  }
}

/** Exports everything, names as they are. */
export const OPEN = new Privacy({ include: [], exclude: [], projectNames: 'keep', otherNames: 'keep', salt: '' })
