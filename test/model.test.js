import test from 'brittle'
import { parseAddress, shortKey, place, upsert, move, reorder, remove, COLUMNS, checkShare, gb, inviteRows, invitedLine, joinError, storageText, totalText, nameError } from '../shell/model.js'

const KEY = 'yb'.repeat(26)

test('the address: a full key or an hg: link opens, anything else is refused', (t) => {
  t.alike(parseAddress(KEY), { key: KEY })
  t.alike(parseAddress('  ' + KEY + '\n'), { key: KEY }, 'pasted with spaces')
  t.alike(parseAddress('hg:abc123'), { key: 'hg:abc123' }, 'an invite or public link goes to the engine as is')
  for (const bad of ['', 'hello', KEY.slice(1), KEY + 'y', KEY.toUpperCase(), KEY.slice(0, 51) + 'l', 'hg:']) {
    t.ok(parseAddress(bad).error, JSON.stringify(bad))
  }
})

test('spec 022: a name (name@authority, hyper:// or hyperdns:// allowed) goes to HyperDNS', (t) => {
  t.alike(parseAddress('blog@bobsDNS'), { name: 'blog@bobsDNS' })
  t.alike(parseAddress(' hyper://blog@bobsDNS '), { name: 'blog@bobsDNS' })
  t.alike(parseAddress('hyperdns://blog@bobsDNS/'), { name: 'blog@bobsDNS' })
  t.alike(parseAddress('blog@hg:' + KEY), { name: 'blog@hg:' + KEY }, 'an authority by its link')
  for (const bad of ['blog@', '@bobsDNS', 'a@b@c', 'bl og@x', 'blog@bobs DNS', 'blog@bobsDNS/posts']) {
    t.ok(parseAddress(bad).error, JSON.stringify(bad))
  }
})

test('spec 022: a name that does not open says why, in plain words', (t) => {
  t.ok(nameError({ code: 'UNKNOWN_AUTHORITY' }).startsWith('No such authority'))
  t.ok(nameError({ code: 'UNKNOWN_NAME' }).startsWith('No such name'))
  t.ok(nameError({ code: 'UNAVAILABLE' }).startsWith('Nobody who has it is online'))
  t.ok(nameError({ code: 'NOT_A_SITE' }).startsWith('This name does not point to a site'))
  t.ok(nameError({ code: 'AMBIGUOUS_AUTHORITY' }).includes('link'))
  t.ok(nameError({ code: 'ERROR', message: 'boom' }).includes('boom'), 'anything else: its message')
  t.ok(nameError({ code: 'UNKNOWN_NAME' }).endsWith('(UNKNOWN_NAME)'))
})

test('the short key: 6 first, 3 last', (t) => {
  t.is(shortKey('6x99a3' + 'y'.repeat(43) + 'cjy'), '6x99a3…cjy')
  t.is(shortKey('hg:abc'), 'hg:abc', 'not a key: as it is')
})

test('the phone desktop: an icon goes before another, or last', (t) => {
  const icons = ['a', 'b', 'c'].map((id) => ({ id, title: id, kind: 'bookmark', col: 0, row: 0 }))
  const order = (l) => l.map((i) => i.id).join('')
  t.is(order(reorder(icons, 'c', 'a')), 'cab')
  t.is(order(reorder(icons, 'a', null)), 'bca')
  t.is(order(reorder(icons, 'a', 'c')), 'bac')
  t.is(reorder(icons, 'a', 'a'), icons, 'onto itself: unchanged')
  t.is(reorder(icons, 'a', 'zz'), icons, 'before nothing known: unchanged')
})

test('the desktop: first free cell, swap on move, a preset gets its key and keeps its cell', (t) => {
  let icons = []
  icons = upsert(icons, { id: 'preset:hb', key: null, title: 'Hyperscape', kind: 'installed' })
  icons = upsert(icons, { id: 'preset:forum', key: null, title: 'Forum', kind: 'installed' })
  t.alike(icons.map((i) => [i.col, i.row]), [[0, 0], [1, 0]])
  t.alike(place(icons), { col: 2, row: 0 })

  icons = upsert(icons, { id: KEY, key: KEY, title: 'Docs', kind: 'bookmark' })
  t.alike([icons[2].col, icons[2].row], [2, 0])
  icons = upsert(icons, { id: KEY, title: 'Docs 2' })
  t.is(icons.length, 3, 'same id: updated, not added')
  t.is(icons[2].title, 'Docs 2')
  t.is(icons[2].kind, 'bookmark', 'fields not given are kept')

  icons = move(icons, KEY, 0, 0)
  t.alike(icons.find((i) => i.id === KEY).col, 0, 'moved')
  t.alike(icons.find((i) => i.id === 'preset:hb').col, 2, 'the one there took its old cell')
  icons = move(icons, KEY, 5, 3)
  t.alike(place(icons), { col: 0, row: 0 }, 'the freed cell is first free again')
  t.is(move(icons, KEY, -1, 0), icons, 'off the grid: unchanged')
  t.is(move(icons, KEY, COLUMNS, 0), icons, 'past the last column: unchanged')

  const forumKey = 'ka'.repeat(26)
  const before = icons.find((i) => i.id === 'preset:forum')
  icons = upsert(icons, { id: forumKey, key: forumKey, title: 'Forum' }, 'preset:forum')
  const after = icons.find((i) => i.id === forumKey)
  t.alike([after.col, after.row, after.kind], [before.col, before.row, 'installed'])
  t.absent(icons.find((i) => i.id === 'preset:forum'))

  icons = remove(icons, KEY)
  t.is(icons.length, 2)
})

test('the share: GB with decimals, 0.1 at least, at most free + held - 2 GB; lowering it says what goes', (t) => {
  const disk = { used: 0.4e9, free: 10e9 }
  t.alike(checkShare('1', disk), { bytes: 1e9, drop: 0 })
  t.alike(checkShare(' 2.5 ', disk), { bytes: 2.5e9, drop: 0 }, 'decimals')
  t.alike(checkShare('1,5', disk), { bytes: 1.5e9, drop: 0 }, 'a decimal comma too')
  t.alike(checkShare('0.1', disk), { bytes: 0.1e9, drop: 0.3e9 }, '0.1 is the least (below what is held: 0.3 GB would go)')
  for (const bad of ['', 'lots', '0', '0.05', '-1', '1e400', 'NaN']) t.is(checkShare(bad, disk).error, 'At least 0.1 GB', JSON.stringify(bad))
  t.alike(checkShare('8.4', disk), { bytes: 8.4e9, drop: 0 }, 'free + held - 2 GB: allowed')
  t.is(checkShare('8.5', disk).error, 'Only 8.4 GB free on this disk', 'past it: how much there is')
  t.is(checkShare('1', { used: 0, free: 1e9 }).error, 'Only 0 GB free on this disk', 'a nearly full disk')
  t.alike(checkShare('0.3', disk), { bytes: 0.3e9, drop: 0.1e9 }, 'below what is held: what would be dropped')
  t.is(gb(0.1e9), '0.1 GB')
  t.is(gb(1234567890), '1.2 GB')
  t.is(gb(0), '0 GB')
})

test('invite contacts: friends only, those already in the circle marked; the result line names failures', (t) => {
  const z = (c) => c.repeat(52)
  const contacts = [
    { identity: z('a'), name: 'Ann', state: 'friend' },
    { identity: z('b'), name: 'Bob', state: 'friend' },
    { identity: z('c'), name: 'Cid', state: 'incoming' },
    { identity: z('d'), name: '', state: 'friend' }
  ]
  t.alike(inviteRows(contacts, [{ identity: z('b') }, { identity: z('o') }]), [
    { identity: z('a'), name: 'Ann', in: false },
    { identity: z('b'), name: 'Bob', in: true },
    { identity: z('d'), name: shortKey(z('d')), in: false }
  ], 'requests are not friends; no name: the short key')
  t.alike(inviteRows([], []), [])
  t.is(invitedLine([{ name: 'Ann' }, { name: 'Bob' }]), 'Invites sent to 2 friends in Chat')
  t.is(invitedLine([{ name: 'Ann' }]), 'Invites sent to 1 friend in Chat')
  t.is(invitedLine([{ name: 'Ann' }, { name: 'Bob', error: 'not a friend' }]), 'Invites sent to 1 friend in Chat. Not sent to Bob (not a friend)')
})

test('joining errors: used or expired, full, not a circle invite', (t) => {
  for (const code of ['INVITE_EXPIRED', 'INVITE_USED_UP', 'INVITE_REVOKED']) t.is(joinError({ code }), 'This invite was already used or has expired', code)
  t.is(joinError({ code: 'CIRCLE_FULL' }), 'This circle is full (50)')
  for (const code of ['NOT_ALLOWED', 'INVALID_PARAMS', 'INVITE_INVALID']) t.is(joinError({ code }), 'This is not a circle invite', code)
  t.is(joinError({ code: 'ERROR', message: 'timed out' }), 'timed out', 'anything else: as it is')
})

test('spec 021: a holder\'s numbers in Members: held/share, one decimal, under 0.1 GB "<0.1"; the TOTAL line', (t) => {
  t.is(storageText({ share: 3e9, used: 0.8e9 }), '0.8/3 GB')
  t.is(storageText({ share: 2.5e9, used: 1.26e9 }), '1.3/2.5 GB', 'one decimal')
  t.is(storageText({ share: 1e9, used: 0.05e9 }), '<0.1/1 GB')
  t.is(storageText({ share: 1e9, used: 0 }), '<0.1/1 GB')
  t.is(storageText({ share: null, used: null }), '', 'not holding or not reported: nothing')
  t.is(storageText({}), '', 'an engine before 021: nothing')
  t.is(totalText(4.2e9), 'TOTAL ≈ 4.2 GB')
  t.is(totalText(null), '', 'no share known: no line')
  t.is(totalText(undefined), '')
})
