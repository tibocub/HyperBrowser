// Shell-only calls: no page reaches seed.* (the Files app gets them through its own permission, spec 038).
// SwarmFS keeps each space's mode, cap and priority itself; this forwards the calls and tells hypergraph which
// spaces deserve an announce slot.

const RANK_EVERY = 60000 // a status read per minute at most: health moves slowly

/** @param {string} code @param {string} message */
const error = (code, message) => Object.assign(new Error(message), { code })
/** @param {unknown} v @returns {v is string} */
const str = (v) => typeof v === 'string' && v.length > 0

/**
 * A space's rank for hypergraph (lower first): mirrored spaces, then rare ones, the least healthy first (unknown
 * health counts as the worst); a browse-only space asks for no slot (`null`).
 * @param {{ mode: string, health: number | null }} s
 * @returns {number | null}
 */
export function rankOf (s) {
  if (s.mode === 'mirror') return 0
  if (s.mode === 'rare') return 1 + (s.health ?? 0)
  return null
}

/**
 * @param {object} opts
 * @param {import('swarmfs').SwarmFS} opts.sfs
 * @param {import('./types.js').Emit} opts.emit
 * @param {number} [opts.every] ms between two status reads for the ranks
 */
export function seed ({ sfs, emit, every = RANK_EVERY }) {
  let closed = false
  /** @type {ReturnType<typeof setTimeout> | null} */
  let later = null
  let last = 0
  const ranked = new Set() // spaces given a rank, to forget the ones that stop being tracked

  async function rank () {
    if (closed) return
    last = Date.now()
    const { spaces } = await sfs.seed.status()
    const now = new Set()
    for (const s of spaces) {
      if (s.kind !== 'files') continue // sites are hypergraph's own (its spec 032)
      sfs.hg.setSeedRank(s.key, rankOf(s))
      now.add(s.key)
    }
    for (const key of ranked) if (!now.has(key)) sfs.hg.setSeedRank(key, undefined)
    ranked.clear()
    for (const key of now) ranked.add(key)
  }

  // A burst of changes makes one status read, at most every RANK_EVERY.
  function soon () {
    if (closed || later) return
    later = setTimeout(() => { later = null; rank().catch(() => {}) }, Math.max(0, last + every - Date.now()))
  }

  /** @type {(e: { action: string, space?: string }) => void} */
  const onSeed = (e) => {
    emit('seed', e)
    if (e.action === 'changed') soon()
  }
  sfs.on('seed', onSeed)
  rank().catch(() => {})

  return {
    /**
     * @param {string} method
     * @param {import('./types.js').Params} p
     */
    async call (method, p) {
      switch (method) {
        case 'seed.status': return sfs.seed.status({ files: p.files === true })
        case 'seed.setMode':
          if (!str(p.space) || !str(p.mode)) throw error('INVALID_PARAMS', 'seed.setMode needs { space, mode }')
          await sfs.seed.setMode(p.space, /** @type {'browse' | 'rare' | 'mirror'} */ (p.mode))
          return rank().then(() => true)
        case 'seed.setCap':
          if (!(p.space === null || str(p.space)) || !(p.bytes === null || (typeof p.bytes === 'number' && p.bytes >= 0))) throw error('INVALID_PARAMS', 'seed.setCap needs { space | null, bytes | null }')
          await sfs.seed.setCap(p.space, p.bytes)
          return true
        case 'seed.setPriority':
          if (!str(p.space) || !str(p.id) || !str(p.level)) throw error('INVALID_PARAMS', 'seed.setPriority needs { space, id, level }')
          await sfs.seed.setPriority(p.space, p.id, /** @type {'critical' | 'normal' | 'low'} */ (p.level))
          return true
        case 'seed.setWanted':
          if (!str(p.space) || !(p.seeders === null || Number.isInteger(p.seeders))) throw error('INVALID_PARAMS', 'seed.setWanted needs { space, seeders | null }')
          await sfs.seed.setWanted(p.space, /** @type {number | null} */ (p.seeders))
          return true
        case 'seed.setUploadLimit':
          if (!(p.bytes === null || (typeof p.bytes === 'number' && p.bytes > 0))) throw error('INVALID_PARAMS', 'seed.setUploadLimit needs { bytes | null }')
          await sfs.seed.setUploadLimit(p.bytes === null ? null : Math.round(p.bytes))
          return true
        case 'seed.pin':
        case 'seed.unpin':
          if (!str(p.space) || !str(p.id)) throw error('INVALID_PARAMS', method + ' needs { space, id }')
          await sfs.seed[method === 'seed.pin' ? 'pin' : 'unpin'](p.space, p.id)
          return true
        case 'seed.pause': // the shell: on battery
          if (typeof p.on !== 'boolean') throw error('INVALID_PARAMS', 'seed.pause needs { on: true | false }')
          sfs.seed.pause(p.on)
          return true
        default: throw error('UNKNOWN_METHOD', 'unknown method ' + method)
      }
    },
    close () {
      closed = true
      if (later) clearTimeout(later)
      sfs.off('seed', onSeed)
    }
  }
}
