// What a page may play or show from a file the engine holds (the Files app's viewer): the page never gets a path, only an
// address in its own site, `hyper://<site>/.hb/view/<token>`, that the shell answers from the file with byte ranges
// (Chromium seeks in audio and video by asking for them). A grant lasts for the session of that site's view and is
// never handed to another site. Pure Node: Electron's Response is made by views.js from what `respond` gives.

import fs from 'fs'
import crypto from 'crypto'
import { Readable } from 'stream'

export const VIEW = '/.hb/view/'

// Only what Chromium shows or plays by itself; anything else is not served here.
/** @type {Record<string, string>} */
const TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', weba: 'audio/webm',
  pdf: 'application/pdf',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', ogv: 'video/ogg'
}
const MAX_GRANTS = 200

/** @param {string} name @returns {string | null} */
export const typeOf = (name) => TYPES[(name.split('.').pop() ?? '').toLowerCase()] ?? null

/**
 * A file on disk, or a source of verified bytes by range (a transfer still going: the engine's `readStream`).
 * @typedef {{ size: number, read: (offset: number, length: number) => Promise<Uint8Array> }} Source
 * @typedef {{ file: string, type: string, source?: undefined } | { file?: undefined, type: string, source: Source }} Grant
 */

/** One read of a source: a player's range is answered a piece at a time. */
const CHUNK = 256 * 1024

export function createGrants () {
  /** @type {Map<string, Grant>} oldest first */
  const grants = new Map()
  return {
    /**
     * @param {string} file
     * @param {string} name what the person calls it: the type comes from its extension
     * @returns {{ token: string, type: string } | null} null: not a type shown here
     */
    grant (file, name) {
      const type = typeOf(name)
      if (!type) return null
      const token = crypto.randomBytes(16).toString('hex')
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
      const token = crypto.randomBytes(16).toString('hex')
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

/**
 * @param {Grant} grant
 * @param {string | null | undefined} rangeHeader
 * @returns {Promise<{ status: number, headers: Record<string, string>, body: ReadableStream | null }>}
 */
export async function respond (grant, rangeHeader) {
  const size = grant.source ? grant.source.size : (await fs.promises.stat(/** @type {string} */ (grant.file))).size
  const open = (/** @type {number} */ start, /** @type {number} */ end) => grant.source ? pieces(grant.source, start, end) : stream(/** @type {string} */ (grant.file), start, end)
  /** @type {Record<string, string>} */
  const headers = { 'content-type': grant.type, 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' }
  if (grant.type === 'image/svg+xml') headers['content-security-policy'] = "sandbox; default-src 'none'; style-src 'unsafe-inline'" // an image only: no script, whatever opens the address
  const range = parseRange(rangeHeader, size)
  if (range === 'unsatisfiable') return { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` }, body: null }
  if (range === 'whole') return { status: 200, headers: { ...headers, 'content-length': String(size) }, body: size === 0 ? null : open(0, size - 1) }
  return { status: 206, headers: { ...headers, 'content-range': `bytes ${range.start}-${range.end}/${size}`, 'content-length': String(range.end - range.start + 1) }, body: open(range.start, range.end) }
}

/**
 * The bytes `start` to `end` of a source, read a piece at a time as the player takes them; a player that goes elsewhere
 * (a seek) cancels the stream and no more is read.
 * @param {Source} source @param {number} start @param {number} end @returns {ReadableStream}
 */
function pieces (source, start, end) {
  let at = start
  return new ReadableStream({
    async pull (controller) {
      if (at > end) return controller.close()
      const bytes = await source.read(at, Math.min(CHUNK, end - at + 1))
      if (bytes.length === 0) return controller.error(new Error('the source ended early'))
      controller.enqueue(bytes)
      at += bytes.length
    }
  })
}

/** @param {string} file @param {number} start @param {number} end @returns {ReadableStream} */
const stream = (file, start, end) => /** @type {ReadableStream} */ (/** @type {unknown} */ (Readable.toWeb(fs.createReadStream(file, { start, end }))))
