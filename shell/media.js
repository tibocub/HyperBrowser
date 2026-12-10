// What a page may play or show from a file the engine holds (the Files app's viewer): the page never gets a path, only an
// address in its own site, `hyper://<site>/.hb/view/<token>`, that the shell answers from the file with byte ranges
// (Chromium seeks in audio and video by asking for them). A grant lasts for the session of that site's view and is
// never handed to another site. Pure Node: Electron's Response is made by views.js from what `respond` gives. The grants
// themselves are grants.js, which the phone shares.

import fs from 'fs'
import crypto from 'crypto'
import { VIEW, typeOf, createGrants as makeGrants, parseRange } from './grants.js'
import { Readable } from 'stream'

export { VIEW, typeOf, parseRange }

/** One read of a source: a player's range is answered a piece at a time. */
const CHUNK = 256 * 1024

/** @typedef {import('./grants.js').Source} Source @typedef {import('./grants.js').Grant} Grant */

export const createGrants = () => makeGrants(() => crypto.randomBytes(16).toString('hex'))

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
