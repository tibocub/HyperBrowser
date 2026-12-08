// A stand-in for frame-preload.cjs and split-preload.cjs, for shell.cjs: the frame page (shell/ui) on made-up
// state, no shell behind it. Not contextIsolated, so the test reads what the page sent (`frame.sent`).
const KEY = (/** @type {string} */ c) => c.repeat(52)
const tab = (/** @type {number} */ id, /** @type {string} */ title) => ({ id, key: id ? KEY('abcdefgh'[id]) : null, name: null, short: 'abcabc…abc', title, icon: null, status: 'ready', error: null, canBack: false, canForward: false, loading: false, state: null, held: null, kind: null })
const state = {
  current: 0,
  tabs: [tab(0, 'Desktop'), tab(1, 'Chat'), tab(2, 'A forum with a rather long title indeed'), tab(3, 'Files')],
  desktop: { icons: Array.from({ length: 10 }, (_, n) => ({ id: 'i' + n, key: n === 9 ? null : KEY('abcdefghij'[n]), title: n % 3 ? 'Icon ' + n : 'An icon with a long name ' + n, kind: n % 2 ? 'bookmark' : 'installed', col: n % 8, row: Math.floor(n / 8) })) },
  settings: { theme: 'light', accent: '#1f4fd1', tray: true, trayNoticed: true, circleNoticed: true, split: 0.55 },
  notes: { items: [1, 2, 3].map((n) => ({ app: 'chat', place: 'p' + n, id: 'n' + n, type: 'message', author: 'ab'.repeat(8), name: 'Alex ' + n, text: 'Hello ' + n, open: null, stamp: 1, at: 1, read: false, popup: false })), unread: { total: 3, byApp: {}, byPlace: { p1: 1, p2: 1, p3: 1 } }, apps: [{ key: 'chat', title: 'Chat', allow: true, hide: false, places: [{ key: 'p1', name: 'Garden', muted: false }, { key: 'p2', name: 'Work', muted: false }] }] },
  identity: 'ab'.repeat(16),
  identities: Array.from({ length: 6 }, (_, n) => ({ id: 'id' + n, name: 'Identity number ' + n, current: n === 0, anonymous: n === 3 })),
  i2p: null, note: null, joined: null, version: '0.0.0', update: null, open: 3, ready: true, maximized: false
}
/** @type {Record<string, unknown>} */
const answers = {
  hello: state,
  glyphs: {},
  devices: { identity: 'x', devices: [1, 2, 3, 4].map((n) => ({ publicKey: 'k'.repeat(10) + n, name: 'Device ' + n, current: n === 1, online: true })), removed: false, phrase: 'plain', owns: [] },
  'circles.list': [1, 2, 3, 4, 5, 6].map((n) => ({ key: 'c'.repeat(10) + n, name: 'Circle ' + n, members: n, holders: 1, total: null, role: 'owner', totalLine: '' })),
  'holding.get': { on: true, bytes: 5e9, used: 1e9, free: 4e9 },
  'folders.list': [],
  'i2p.settings': null
}
/** @type {Array<{ op: string, args: any }>} */
const sent = []
/** @type {(s: typeof state) => void} */
let on = () => {}
Object.assign(window, {
  frame: {
    sent,
    state,
    push: () => on(state),
    send: async (/** @type {string} */ op, /** @type {any} */ args) => { sent.push({ op, args }); return { result: op in answers ? answers[op] : true } },
    onState: (/** @type {typeof on} */ fn) => { on = fn },
    onFocusAddress: () => {}, onDevices: () => {}, onPair: () => {}, onCircles: () => {}
  },
  split: { on: () => {}, send: () => {} }
})
