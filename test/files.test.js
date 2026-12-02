// The Files app's logic and its mock adapter (sites/files): sorting, filters, the virtual window, search, and
// what the mock does that a real swarm does (pages, offline holders, errors, progress, cancel).
import test from 'brittle'
import { sortEntries, filterEntries, windowRows, createHistory, search, availability, sizeText, timeText, nameError, initials, fileKind, PAGE, matchChats } from '../sites/files/lib/logic.js'
import { createMock } from '../sites/files/lib/mock.js'
import { describe, createActivity } from '../sites/files/lib/activity.js'
import { nest } from '../sites/files/lib/tree.js'
import { ICONS } from '../sites/files/lib/icon.js'
import { createTransfers } from '../sites/files/lib/transfers.js'

/** @param {string} name @param {object} [o] */
const file = (name, o = {}) => ({ id: name, kind: 'file', name, parent: 'top', size: 10, mtime: 1000, by: null, holders: [], ...o })
const folder = (name) => ({ ...file(name), kind: 'folder', size: null, mtime: null })
const here = { device: 'd1', name: 'Laptop', online: true, path: '/x' }
const away = { device: 'd2', name: 'Phone', online: false }
const live = { device: 'd3', name: 'Mac', online: true }
const mock = () => createMock({ latency: 0, fetchMs: 0, events: false, big: 250 })
const get = async (api, space, folderId) => {
  const all = []
  for (let page; !page || page.items.length === PAGE; ) { page = await api.list(space, folderId, { after: all[all.length - 1]?.id }); all.push(...page.items) }
  return all
}

test('sort: folders first, then the key; names as a person reads them', (t) => {
  const items = [file('b10.txt', { size: 5 }), file('b2.txt', { size: 9 }), folder('Zed'), file('A.txt', { size: 7, mtime: 5 })]
  t.alike(sortEntries(items, 'name').map((e) => e.name), ['Zed', 'A.txt', 'b2.txt', 'b10.txt'])
  t.alike(sortEntries(items, 'name', -1).map((e) => e.name), ['Zed', 'b10.txt', 'b2.txt', 'A.txt'])
  t.alike(sortEntries(items, 'size', -1).map((e) => e.name), ['Zed', 'b2.txt', 'A.txt', 'b10.txt'])
  t.alike(sortEntries(items, 'mtime', -1).map((e) => e.name).at(-1), 'A.txt')
  t.is(items[0].name, 'b10.txt', 'the input is left alone')
})

test('filters: on this device, unavailable; folders stay', (t) => {
  const items = [folder('F'), file('here', { holders: [here, away] }), file('live', { holders: [live] }), file('gone', { holders: [away] }), file('none')]
  t.alike(items.map((e) => availability(e)), ['folder', 'device', 'online', 'unavailable', 'unavailable'])
  t.alike(filterEntries(items, 'all').length, 5)
  t.alike(filterEntries(items, 'device').map((e) => e.name), ['F', 'here'])
  t.alike(filterEntries(items, 'unavailable').map((e) => e.name), ['F', 'gone', 'none'])
})

test('virtual window: only the rows in view, and spacers for the rest', (t) => {
  const w = windowRows(10000, 1, 72, 7200, 720, 4)
  t.is(w.start, 96); t.is(w.end, 114)
  t.is(w.before, 96 * 72); t.is(w.after, (10000 - 114) * 72)
  t.alike(windowRows(0, 1, 56, 0, 500), { start: 0, end: 0, before: 0, after: 0 })
  const g = windowRows(95, 4, 148, 0, 500, 1)
  t.is(g.start, 0); t.is(g.end, 20, 'a grid window is whole rows of 4')
  const past = windowRows(10, 1, 56, 99999, 500)
  t.ok(past.start <= past.end && past.end === 10, 'scrolled past the end')
})

test('mock: pages of 100, folders first, complete false where devices are offline', async (t) => {
  const api = mock()
  const big = (await api.list('archive', 'archive')).items.find((e) => e.name === 'Raw')
  const first = await api.list('archive', big.id)
  t.is(first.items.length, PAGE)
  t.is((await get(api, 'archive', big.id)).length, 250)
  const second = await api.list('archive', big.id, { after: first.items[99].id })
  t.is(second.items[0].name, 'sample-00101.csv')
  const research = (await get(api, 'studio', 'studio')).find((e) => e.name === 'Research')
  t.is((await api.list('studio', research.id)).complete, false)
  t.is((await api.list('studio', 'studio')).complete, true)
})

test('mock: a space nobody is online for fails to list, errors carry SwarmFS codes', async (t) => {
  const api = mock()
  await t.exception(api.list('old', 'old'), /offline/)
  const err = await api.list('old', 'old').catch((e) => e)
  t.is(err.code, 'NOT_AVAILABLE')
  await t.exception(api.rename('family', 'family:1', 'x'), /read/)
  const top = await get(api, 'studio', 'studio')
  const brand = top.find((e) => e.name === 'Brand')
  t.is((await api.rename('studio', brand.id, 'Brand/x').catch((e) => e)).code, 'INVALID_NAME')
  t.is((await api.mkdir('studio', 'studio', 'Brand').catch((e) => e)).code, 'EXISTS')
  t.is((await api.move('studio', brand.id, brand.id).catch((e) => e)).code, 'MOVE_INTO_SELF')
})

test('mock: open fetches with progress, cancel stops it, nothing online is NOT_AVAILABLE', async (t) => {
  const api = mock()
  const aurora = (await get(api, 'studio', (await get(api, 'studio', 'studio')).find((e) => e.name === 'Projects').id)).find((e) => e.name === 'Aurora')
  const items = await get(api, 'studio', aurora.id)
  const fig = items.find((e) => e.name === 'Aurora overview.fig')
  const seen = []
  api.on('progress', (p) => seen.push(p.done))
  t.is(availability(fig), 'online')
  await api.open('studio', fig.id)
  t.ok(seen.length > 2 && seen.at(-1) === fig.size, 'progress up to the size')
  t.is(availability(await api.get('studio', fig.id)), 'device', 'then it is on this device')
  const gone = items.find((e) => e.name === 'Site photos 2019.zip')
  t.is((await api.open('studio', gone.id).catch((e) => e)).code, 'NOT_AVAILABLE')
  const slow = createMock({ latency: 0, fetchMs: 5000, events: false })
  const vid = (await get(slow, 'studio', aurora.id)).find((e) => e.name === 'Prototype walkthrough.mp4')
  const run = slow.open('studio', vid.id).catch((e) => e)
  await new Promise((r) => setTimeout(r, 20))
  await slow.cancel(vid.id)
  t.is((await run).code, 'CANCELLED')
})

test('mock: remove goes to the bin in a shared space and restore brings it back', async (t) => {
  const api = mock()
  const [first] = (await get(api, 'studio', 'studio')).filter((e) => e.kind === 'file')
  await api.remove('studio', first.id)
  t.is((await api.bin('studio')).length, 1)
  t.absent((await get(api, 'studio', 'studio')).some((e) => e.id === first.id))
  await api.restore('studio', first.id)
  t.ok((await get(api, 'studio', 'studio')).some((e) => e.name === first.name))
  t.is((await api.emptyBin('studio')).removed, 0)
})

test('search: walks every folder, stops when told, reports offline holders', async (t) => {
  const api = mock()
  const list = (f, o) => api.list('studio', f, o)
  const r = await search(list, 'studio', 'roadmap')
  t.alike(r.hits.map((h) => h.entry.name).sort(), ['Roadmap Q4 (Elena\'s copy).pdf', 'Roadmap Q4.pdf'])
  t.alike(r.hits[0].path, ['Projects', 'Aurora'])
  t.is(r.complete, false, 'Research is incomplete')
  t.is((await search(list, 'studio', '   ')).hits.length, 0)
  const stop = { aborted: false }
  const s = await search(list, 'studio', 'jpg', { stop, onHit: () => { stop.aborted = true } })
  t.ok(s.stopped && s.hits.length >= 1 && s.checked < 200, "the walk ends at the next page")
  t.is((await search(list, 'studio', 'reference', { max: 3 })).hits.length, 3, 'max')
})

test('text helpers', (t) => {
  t.is(sizeText(999), '999 B'); t.is(sizeText(24.8e6), '24.8 MB'); t.is(sizeText(186e6), '186 MB'); t.is(sizeText(null), '')
  const now = new Date(2026, 5, 15, 12, 0).getTime()
  t.is(timeText(now - 5 * 60000, now), '5 min ago')
  t.is(timeText(new Date(2026, 5, 15, 9, 18).getTime(), now), 'Today, 09:18')
  t.is(timeText(new Date(2026, 5, 14, 9, 18).getTime(), now), 'Yesterday')
  t.is(timeText(new Date(2025, 9, 24).getTime(), now), 'Oct 24, 2025')
  t.is(initials('Elena Park'), 'EP'); t.is(initials('Laptop'), 'LA')
  t.is(fileKind('a.PNG'), 'image'); t.is(fileKind('noext'), 'file')
  t.is(nameError('a/b') !== null, true); t.is(nameError('ok'), null); t.is(nameError('  '), 'A name can\'t be empty.')
})

test('folder tree nesting and the icon set', (t) => {
  t.alike(nest(['b/c', 'a']).map((n) => [n.path, n.children.map((c) => c.path)]), [['a', []], ['b', ['b/c']]])
  for (const [name, rows] of Object.entries(ICONS)) t.ok(rows.length === 12 && rows.every((r) => /^[.#]{12}$/.test(r)), 'icon ' + name + ' is 12 x 12')
})

test('activity lines: a Windows path gives its file name, a fetched file its entry name, an unnamed member is Someone', async (t) => {
  t.is(describe({ action: 'fetched', path: 'C:\\data\\app-storage\\ab12.bin' }, String).text, 'ab12.bin is on this device now.')
  const listeners = new Map()
  const api = { on: (e, fn) => listeners.set(e, fn), get: async () => ({ name: 'plan.txt' }) }
  const log = createActivity(/** @type {any} */ (api), (k) => k)
  listeners.get('sync')({ action: 'fetched', space: 's', id: 'e1', path: 'C:\\data\\app-storage\\ab12.bin' })
  listeners.get('members')({ space: 's', joined: [{ identity: 'x', name: null }], left: [] })
  await new Promise((resolve) => setTimeout(resolve, 20))
  t.alike(log.items.map((n) => n.text).sort(), ['Someone joined s.', 'plan.txt is on this device now.'])
})

test('invite: the search finds contacts and groups by what is typed, names starting with it first; the mock sends only a real invite', async (t) => {
  const chats = [{ key: 'a', name: 'Ada', identity: 'i1' }, { key: 'b', name: 'Climbing group', identity: null }, { key: 'c', name: 'Blanca', identity: 'i2' }, { key: 'd', name: 'Ann', identity: 'i3' }]
  t.alike(matchChats(chats, 'a').map((c) => c.key), ['a', 'd', 'c'], 'Ada and Ann start with it, Blanca only contains it')
  t.alike(matchChats(chats, ' CLIMB ').map((c) => c.key), ['b'], 'case and spaces do not matter')
  t.alike(matchChats(chats, 'zz'), [])
  t.is(matchChats(chats, 'a', 2).length, 2, 'a cap')
  const api = mock()
  const [space] = await api.spaces()
  const code = await api.invite(space.key, { role: 'editor', uses: 1, expires: 0 })
  t.is(await api.sendInvite('chat-ada', code), true)
  await t.exception(api.sendInvite('chat-ada', 'nope'))
})

test('history: places visited, Back and Forward, a new place drops what was ahead', (t) => {
  const h = createHistory(4)
  const at = (space, folder = '') => ({ space, folder })
  t.is(h.back(), null, 'nothing before the first place')
  t.alike([h.canBack, h.canForward], [false, false])
  h.visit(at('a')) // Home of a
  h.visit(at('a', 'f1'))
  h.visit(at('a', 'f1'))
  t.alike([h.canBack, h.canForward], [true, false], 'the place already shown is not a new one')
  h.visit(at('b', 'g1')) // across spaces
  t.alike(h.back(), at('a', 'f1'))
  t.alike(h.back(), at('a'), 'back to Home')
  t.is(h.back(), null, 'the start')
  t.is(h.canBack, false)
  t.alike(h.forward(), at('a', 'f1'))
  h.visit(at('a', 'f2')) // a new place after going back
  t.is(h.canForward, false, 'the forward places are dropped')
  t.alike(h.back(), at('a', 'f1'))
  t.alike(h.forward(), at('a', 'f2'))
  for (const f of ['x', 'y', 'z']) h.visit(at('a', f))
  t.alike([h.back(), h.back(), h.back()].map((p) => p?.folder), ['y', 'x', 'f2'], 'only the last 4 places are kept')
  t.is(h.back(), null)
})

test('transfers: an import in the mock shows copy, hash and done, and cancel stops it', async (t) => {
  const api = createMock({ latency: 0, fetchMs: 80, events: false })
  const tr = createTransfers(api)
  const [space] = await api.spaces()
  const seen = []
  api.on('progress', (p) => { if (p.phase) seen.push(p.phase + ':' + tr.jobs.size) })
  const files = [{ name: 'a.bin', size: 800 }, { name: 'b.bin', size: 200 }]
  const out = await api.drop(space.key, space.key, files)
  t.is(out.length, 2)
  t.is(tr.jobs.size, 0, 'the job is gone when it is done')
  t.is(seen[0], 'copy:1')
  t.ok(seen.includes('hash:1'))
  t.is(seen.at(-1), 'done:0')

  const dropping = api.drop(space.key, space.key, [{ name: 'c.bin', size: 9 }])
  await new Promise((r) => { const off = api.on('progress', (p) => { if (p.phase === 'copy') { off(); r(tr.cancel(p.id)) } }) })
  t.is((await dropping.catch((e) => e)).code, 'CANCELLED')
  t.is(tr.jobs.size, 0)
})
