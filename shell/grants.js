// What a page may play or show from a file the engine holds: the grants (a token for a file or a source of bytes) and the
// range header's parse. No Node module here: the phone's worklet (Bare) uses it too; media.js answers with it.

export const VIEW = '/.hb/view/'

// Only what Chromium shows or plays by itself; anything else is not served here.
/** @type {Record<string, string>} */
const TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', weba: 'audio/webm', m4b: 'audio/mp4', mka: 'audio/x-matroska', mpga: 'audio/mpeg',
  pdf: 'application/pdf',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', ogv: 'video/ogg', '3gp': 'video/3gpp', '3g2': 'video/3gpp2'
}
const MAX_GRANTS = 200

/** @param {string} name @returns {string | null} */
export const typeOf = (name) => TYPES[(name.split('.').pop() ?? '').toLowerCase()] ?? null

/**
 * A file on disk, or a source of verified bytes by range (a transfer still going: the engine's `readStream`).
 * @typedef {{ size: number, read: (offset: number, length: number) => Promise<Uint8Array> }} Source
 * @typedef {{ file: string, type: string, source?: undefined } | { file?: undefined, type: string, source: Source }} Grant
 */

/** @param {() => string} random a new unguessable token */
export function createGrants (random) {
  /** @type {Map<string, Grant>} oldest first */
  const grants = new Map()
  return {
    /**
     * @param {string} file
     * @param {string} name what the person calls it: the type comes from its extension
     * @param {boolean} [bytes] only its bytes, for the page's code to read (a file of the person's folder): never shown as what its name says
     * @returns {{ token: string, type: string } | null} null: not a type shown here
     */
    grant (file, name, bytes) {
      const type = bytes ? 'application/octet-stream' : typeOf(name)
      if (!type) return null
      const token = random()
      grants.set(token, { file, type })
      if (grants.size > MAX_GRANTS) grants.delete(/** @type {string} */ (grants.keys().next().value))
      return { token, type }
    },
    /**
     * Like `grant`, for bytes that are not all in a file yet.
     * @param {Source} source
     * @param {string} name
     * @returns {{ token: string, type: string } | null}
     */
    grantSource (source, name) {
      const type = typeOf(name)
      if (!type) return null
      const token = random()
      grants.set(token, { type, source })
      if (grants.size > MAX_GRANTS) grants.delete(/** @type {string} */ (grants.keys().next().value))
      return { token, type }
    },
    /** @param {string} token */
    get: (token) => grants.get(token) ?? null
  }
}

/**
 * `bytes=a-b`, `bytes=a-`, `bytes=-n` against a file of `size` bytes.
 * @param {string | null | undefined} header
 * @param {number} size
 * @returns {{ start: number, end: number } | 'whole' | 'unsatisfiable'}
 */
export function parseRange (header, size) {
  if (!header) return 'whole'
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!m || (m[1] === '' && m[2] === '')) return 'whole' // not a range we know: the whole file, as the standard allows
  let start = m[1] === '' ? size - Number(m[2]) : Number(m[1])
  let end = m[1] === '' || m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
  if (m[1] === '' && Number(m[2]) > size) start = 0
  if (!(start >= 0) || start >= size || end < start) return 'unsatisfiable'
  if (m[2] === '') end = size - 1
  return { start, end }
}

