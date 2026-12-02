import test from 'brittle'
import path from 'path'
import { fileURLToPath } from 'url'
import { engine, siteApi, siteFolder, codeOf, eventually, sleep } from './helpers.js'
import { chat, copiesLine, circleOf, acceptLabel, spaceOf, spaceOutcome, spaceFailure, deviceNotices, disappearLabel, ENCRYPTED, ENCRYPTED_KEPT, KEEP_HISTORY_TEXT, HIDE_HISTORY_TEXT, DISAPPEAR_NOTE, DISAPPEAR } from '../sites/chat/lib/chat.js'
import { keepScroll, newLine } from '../sites/chat/lib/scroll.js'

const FOLDER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'sites', 'chat')

async function person (t, key, name) {
  const e = await engine(t)
  await e.rpc.request('apps.set', { chat: key })
  await e.rpc.request('site.open', { key })
  await e.rpc.request('site.consent', { key, allow: true })
  await e.rpc.request('site.permit', { key, permission: 'contacts', allow: true })
  const hyper = siteApi(e, key)
  await hyper.contacts.setMe({ name })
  return { e, hyper, c: chat(hyper), id: (await hyper.contacts.me()).identity }
}

async function befriend (a, b) {
  const { link } = await a.hyper.contacts.link()
  await b.hyper.contacts.add(link)
  await eventually(async () => (await a.hyper.contacts.list()).some((x) => x.identity === b.id && x.state === 'friend'), 30000)
  return (await b.hyper.contacts.list()).find((x) => x.identity === a.id)
}
const contactOf = async (p, other) => (await p.hyper.contacts.list()).find((x) => x.identity === other.id)
const texts = async (p, key) => (await p.hyper.instance(key).query('message').latest(50)).items.map((m) => m.text)

async function joinFromInvite (b, a) {
  const direct = (await contactOf(b, a)).chat
  let invite = null
  await eventually(async () => (invite = (await b.hyper.instance(direct).query('invite').latest(1)).items[0]), 30000)
  return b.c.join(invite.link)
}

// The caret across a redraw needs a real page: the sandbox self-test checks it (and this, in a browser).
test('a redraw keeps the reader in the message list, or at the end', (t) => {
  const list = (key, scrollTop) => ({ dataset: { key }, scrollTop, scrollHeight: 1000, clientHeight: 400 })
  t.is(keepScroll(null, 'a'), null, 'a conversation just opened: the end')
  t.is(keepScroll(list('a', 600), 'a'), null, 'at the end: stays there')
  t.is(keepScroll(list('a', 595), 'a'), null, 'a few pixels short still counts')
  t.is(keepScroll(list('a', 300), 'a'), 300, 'scrolled up: keeps the place')
  t.is(keepScroll(list('a', 300), 'a', true), null, 'your own message: the end')
  t.is(keepScroll(list('b', 300), 'a'), null, "another conversation doesn't inherit it")
})

test('the "New messages" line: above the first of the unread messages from others (spec 017 R8)', (t) => {
  const m = (author) => ({ author })
  const list = [m('ann'), m('me'), m('ann'), m('bob'), m('me'), m('ann')]
  t.is(newLine(list, 0, 'me'), -1, 'nothing unread: none, open at the end')
  t.is(newLine(list, 1, 'me'), 5, 'one: above the last')
  t.is(newLine(list, 2, 'me'), 3, "two: own messages in between don't count")
  t.is(newLine(list, 3, 'me'), 2)
  t.is(newLine(list, 50, 'me'), 0, 'more than shown: above the first from others')
  t.is(newLine([m('me')], 2, 'me'), -1, 'none from others: none')
  t.is(newLine([], 3, 'me'), -1)
})

test('a direct conversation and a group where the owner hands out rights', async (t) => {
  t.timeout(300000)
  const owner = await engine(t)
  const { key } = await owner.rpc.request('site.publish', { folder: FOLDER })
  const [ann, bob, cleo, dan] = [await person(t, key, 'Ann'), await person(t, key, 'Bob'), await person(t, key, 'Cleo'), await person(t, key, 'Dan')]

  await befriend(ann, bob)
  const direct = (await ann.c.conversations()).find((x) => x.direct?.identity === bob.id)
  t.ok(direct, 'the direct conversation, named by the contact')
  await ann.c.send(direct.key, 'hi Bob')
  t.ok(await eventually(async () => (await texts(bob, direct.key)).includes('hi Bob'), 15000), 'Bob reads it')
  t.is(await codeOf(ann.c.send(direct.key, '  ')), 'INVALID_INPUT')

  await befriend(ann, cleo)
  const g = await ann.c.group('Climbing')
  t.is((await ann.c.conversations()).find((x) => x.key === g.key).role, 'owner')
  await ann.c.add(g.key, 'Climbing', await contactOf(ann, bob))
  await ann.c.add(g.key, 'Climbing', await contactOf(ann, cleo))
  t.is((await joinFromInvite(bob, ann)).key, g.key, 'Bob joined')
  await joinFromInvite(cleo, ann)
  t.ok(await eventually(async () => (await ann.c.names(g.key)).get(bob.id) === 'Bob', 15000), 'names in the group')

  await befriend(bob, dan)
  t.is(await codeOf(bob.c.add(g.key, 'Climbing', await contactOf(bob, dan))), 'NOT_ALLOWED', 'members don\'t add people')
  await ann.c.grant(g.key, bob.id, 'inviter')
  t.ok(await eventually(async () => (await bob.c.role(g.key)) === 'inviter', 15000))
  await bob.c.add(g.key, 'Climbing', await contactOf(bob, dan))
  await joinFromInvite(dan, bob)
  t.ok(await eventually(async () => (await dan.c.status(g.key)).access === 'full', 30000), 'Dan got the key: he reads from here on')
  t.is(await codeOf(bob.c.grant(g.key, dan.id, 'moderator')), 'NOT_ALLOWED', 'an inviter gives no rights')

  await ann.c.grant(g.key, cleo.id, 'moderator')
  const m = await bob.c.send(g.key, 'rude')
  t.ok(await eventually(async () => (await texts(cleo, g.key)).includes('rude'), 15000))
  t.ok(await eventually(async () => (await cleo.c.role(g.key)) === 'moderator', 15000))
  await cleo.c.remove(g.key, m, false)
  t.ok(await eventually(async () => !(await texts(ann, g.key)).includes('rude'), 15000), 'gone for everyone')
  await ann.c.send(g.key, 'welcome Dan')
  t.ok(await eventually(async () => (await texts(dan, g.key)).includes('welcome Dan'), 15000), 'Dan reads the group')
  await cleo.c.ban(g.key, dan.id)
  await sleep(2000) // the key changes before the next write
  await ann.c.send(g.key, 'after Dan')
  t.ok(await eventually(async () => (await texts(bob, g.key)).includes('after Dan'), 15000), 'members read it')
  await sleep(3000)
  t.absent((await texts(dan, g.key)).includes('after Dan'), 'Dan, banned, doesn\'t')
})

test('copies: "Kept by N of 5 copies, M online", a warning under 2 online, nothing without a circle', (t) => {
  t.is(copiesLine({ wanted: 0, kept: 0, online: 0 }), null, 'nothing handed: no line')
  t.alike(copiesLine({ wanted: 5, kept: 4, online: 3 }), { text: 'Kept by 4 of 5 copies, 3 online', warn: null })
  t.is(copiesLine({ wanted: 5, kept: 2, online: 1 }).warn, "Few copies online: people may not get this while you're offline")
  t.alike(circleOf({ text: 'hi' }), null, 'a plain message')
  t.alike(circleOf({ text: 'x', circle: 'hg:abc', circleName: 'Family' }), { link: 'hg:abc', name: 'Family' })
  t.alike(circleOf({ text: 'x', circle: 'https://evil' }), null, 'only an hg: link')
  t.is(acceptLabel('Ann', 'Family'), 'Accept Ann\'s invitation to "Family"', 'spec 019: the button names who invites and to what')
})

test("a circle's invite from Contacts: a message in the friends' conversation, with its link in the text too; joined by HyperBrowser", async (t) => {
  t.timeout(240000)
  const owner = await engine(t)
  const { key } = await owner.rpc.request('site.publish', { folder: FOLDER })
  const a = await person(t, key, 'Ann')
  const b = await person(t, key, 'Bob')
  const friend = await befriend(a, b)
  const ofA = await contactOf(a, b)
  t.alike(await a.hyper.contacts.circles(), [], 'no circle yet')
  const ring = await a.e.rpc.request('circles.create', { name: 'Family' })
  t.alike(await a.hyper.contacts.circles(), [{ key: ring.key, name: 'Family' }], 'the circles Ann may invite to')
  t.is(await codeOf(a.hyper.contacts.inviteToCircle('y'.repeat(52), ring.key)), 'NOT_FOUND', 'only a friend')
  await a.hyper.contacts.inviteToCircle(b.id, ring.key)
  let m = null
  await eventually(async () => (m = (await b.hyper.instance(friend.chat).query('message').latest(5)).items.find((x) => x.circle)), 30000)
  t.ok(m, 'Bob gets it in their conversation (' + ofA.chat.slice(0, 6) + ')')
  t.is(m.circleName, 'Family')
  t.ok(m.text.startsWith('Join my circle "Family": hg:') && m.text.endsWith(m.circle), 'an older Chat shows the plain link')
  t.alike(circleOf(m), { link: m.circle, name: 'Family' })
  t.alike(await b.hyper.contacts.circles(), [], "Bob's circles: none he may invite to")
  await b.e.rpc.request('circles.join', { link: m.circle }) // what HyperBrowser's flow does after Bob's yes
  t.ok(await eventually(async () => (await a.e.rpc.request('circles.members', { key: ring.key })).length === 2, 30000), 'Bob is in')
})

test("the shell invites two friends to a circle: each finds it in Chat; a pasted link joins", async (t) => {
  t.timeout(300000)
  const owner = await engine(t)
  const { key } = await owner.rpc.request('site.publish', { folder: FOLDER })
  const a = await person(t, key, 'Ann')
  const b = await person(t, key, 'Bob')
  const c = await person(t, key, 'Cid')
  const fromB = await befriend(a, b)
  const fromC = await befriend(a, c)
  const ring = await a.e.rpc.request('circles.create', { name: 'Family' })
  const friends = (await a.e.rpc.request('contacts.list')).filter((x) => x.state === 'friend').map((x) => x.identity).sort()
  t.alike(friends, [b.id, c.id].sort(), "the shell's contacts.list: Ann's friends")
  t.is(await codeOf(a.e.rpc.request('contacts.inviteToCircle', { identity: 'y'.repeat(52), circle: ring.key })), 'NOT_FOUND', 'not a friend: refused')
  for (const id of friends) t.is(await a.e.rpc.request('contacts.inviteToCircle', { identity: id, circle: ring.key }), true)
  const got = async (p, chat) => {
    let m = null
    await eventually(async () => (m = (await p.hyper.instance(chat).query('message').latest(5)).items.find((x) => x.circle)), 30000)
    return m
  }
  const mb = await got(b, fromB.chat)
  const mc = await got(c, fromC.chat)
  t.ok(mb && mc, 'each finds the invite in their conversation with Ann')
  t.not(mb.circle, mc.circle, 'one link per friend')
  await b.e.rpc.request('circles.join', { link: mb.circle })
  t.ok(await eventually(async () => (await a.e.rpc.request('circles.members', { key: ring.key })).some((m) => m.identity === b.id), 30000), 'Bob is in')
  t.is(await codeOf(c.e.rpc.request('circles.join', { link: mb.circle })), 'INVITE_USED_UP', "Bob's link is spent: Cid can't use it")
})

test('conversations are encrypted, each member reading from their join on; both people of a direct one are admins; messages can disappear', async (t) => {
  t.timeout(300000)
  const owner = await engine(t)
  const { key } = await owner.rpc.request('site.publish', { folder: FOLDER })
  const [ann, bob, cleo] = [await person(t, key, 'Ann'), await person(t, key, 'Bob'), await person(t, key, 'Cleo')]

  await befriend(ann, bob)
  const direct = (await ann.c.conversations()).find((x) => x.direct?.identity === bob.id)
  t.is((await ann.c.info(direct.key)).history, 'hidden', 'a direct conversation hides its history')
  t.ok(await eventually(async () => (await bob.c.role(direct.key)) === 'admin', 30000), 'Bob, who joined it, is an admin too')
  await bob.c.disappearAfter(direct.key, 3600e3)
  t.ok(await eventually(async () => (await ann.c.info(direct.key)).disappearing === 3600e3, 15000), 'either one sets the timer: Ann sees it')
  t.is(await codeOf(ann.c.disappearAfter(direct.key, 10)), 'INVALID_PARAMS', 'under a minute: refused')

  const g = await ann.c.group('Book club')
  t.is((await ann.c.info(g.key)).history, 'hidden', 'a group hides its history')
  await ann.c.send(g.key, 'before Cleo')
  await befriend(ann, cleo)
  await ann.c.add(g.key, 'Book club', await contactOf(ann, cleo))
  await joinFromInvite(cleo, ann)
  t.ok(await eventually(async () => (await cleo.c.status(g.key)).access === 'full', 30000), 'Cleo got the key')
  await ann.c.send(g.key, 'after Cleo')
  t.ok(await eventually(async () => (await texts(cleo, g.key)).includes('after Cleo'), 15000), 'Cleo reads what came after she joined')
  t.absent((await texts(cleo, g.key)).includes('before Cleo'), 'not before')
  t.is(await codeOf(cleo.c.keepHistory(g.key, true)), 'NOT_ALLOWED', 'a member does not choose')
  await ann.c.keepHistory(g.key, true)
  t.ok(await eventually(async () => (await cleo.c.info(g.key)).history === 'visible', 15000), 'an admin keeps the history for new members')
})

test('"X added a device" lines, the labels of the timer, and the wording says encrypted, never more', (t) => {
  const member = (identity, ...added) => ({ identity, role: 'member', you: false, banned: false, removed: false, devices: added.map((a, i) => ({ device: 'd' + i, log: 'l' + i, added: a })) })
  const names = { ann: 'Ann', me: 'you' }
  const lines = deviceNotices([member('ann', 30, 10, 20), member('me', 5, 40), member('bob', null)], (id) => names[id] || id)
  t.alike(lines.map((l) => [l.at, l.text]), [[20, 'Ann added a device'], [30, 'Ann added a device'], [40, 'You added a device']], 'every device after the first, by when it came')
  t.alike(DISAPPEAR.map(([ms]) => ms), [null, 3600e3, 24 * 3600e3, 7 * 24 * 3600e3, 30 * 24 * 3600e3], 'off, 1 hour, 1 day, 7 days, 30 days')
  t.is(disappearLabel(null), 'Off')
  t.is(disappearLabel(7 * 24 * 3600e3), '7 days')
  for (const text of [ENCRYPTED, ENCRYPTED_KEPT, KEEP_HISTORY_TEXT, HIDE_HISTORY_TEXT, DISAPPEAR_NOTE]) t.absent(/secure|forward secre|safe/i.test(text), 'no claim beyond "encrypted": ' + text.slice(0, 30))
  t.ok(ENCRYPTED.startsWith('Encrypted') && ENCRYPTED_KEPT.startsWith('Encrypted'))
  t.ok(/modified app/.test(DISAPPEAR_NOTE), 'it says a modified app can keep messages')
})

test('a newcomer whose key comes only later, after the inviter was offline, still publishes its name', async (t) => {
  t.timeout(300000)
  const owner = await engine(t)
  const { key } = await owner.rpc.request('site.publish', { folder: FOLDER })
  const ann = await person(t, key, 'Ann')
  const cleo = await person(t, key, 'Cleo')
  await befriend(ann, cleo)
  const g = await ann.c.group('Night owls')
  await ann.c.add(g.key, 'Night owls', await contactOf(ann, cleo))
  const direct = (await contactOf(cleo, ann)).chat
  let invite = null
  await eventually(async () => (invite = (await cleo.hyper.instance(direct).query('invite').latest(1)).items[0]), 30000)
  await cleo.hyper.instances.join(invite.link) // let in; the key comes with the next key change
  await ann.e.rpc.request('close') // the only member who may change the key goes offline at once
  const stop = cleo.c.keepProfile(g.key) // as Chat does when the conversation is open
  t.teardown(stop)
  await sleep(3000)
  t.is((await cleo.c.status(g.key)).access, 'waiting', 'no key yet: nobody who may change it is online')

  const back = await engine(t, { dir: ann.e.dir })
  await back.rpc.request('site.open', { key })
  const annAgain = chat(siteApi(back, key))
  t.ok(await eventually(async () => (await annAgain.names(g.key)).get(cleo.id) === 'Cleo', 60000), 'once Ann is back, Cleo gets the key and her name appears')
})

test('the name is put when access turns full during a check that read waiting: no status event is dropped', async (t) => {
  let listener = null
  let release = null
  let calls = 0
  const puts = []
  const space = {
    on: (event, fn) => { if (event === 'status') listener = fn; return () => { listener = null } },
    status: () => {
      calls++
      if (calls === 1) return new Promise((resolve) => { release = () => resolve({ access: 'waiting' }) }) // read before the key came
      return Promise.resolve({ access: 'full' })
    },
    query: () => ({ by: () => ({ latest: async () => ({ items: [] }) }) }),
    put: async (type, values) => { puts.push([type, values]) }
  }
  const fake = { instance: () => space, contacts: { me: async () => ({ name: 'Cleo' }) }, info: async () => ({ identity: 'cleo' }) }
  const c = chat(fake)
  c.keepProfile('k')
  await eventually(() => release !== null, 5000)
  listener() // access turned full while the first check still waits on status()
  release()
  t.ok(await eventually(() => puts.length === 1, 5000), 'the name is put')
  t.alike(puts[0], ['profile', { name: 'Cleo' }])
  t.is(listener, null, 'and it stops listening once the name is in place')
})

test("a files space's invitation: sent from Files into a direct conversation or a group, a card to accept, decline or find expired, revoked", async (t) => {
  t.timeout(300000)
  const owner = await engine(t)
  const { key } = await owner.rpc.request('site.publish', { folder: FOLDER })
  const a = await person(t, key, 'Ann')
  const b = await person(t, key, 'Bob')
  const friend = await befriend(a, b)
  const ofA = await contactOf(a, b)
  // Files, on Ann's engine: asks for contacts and files
  const { key: filesKey } = await a.e.rpc.request('site.publish', { folder: siteFolder(t, { manifest: { title: 'Files', permissions: ['space', 'files', 'contacts'] } }) })
  await a.e.rpc.request('site.open', { key: filesKey })
  await a.e.rpc.request('site.consent', { key: filesKey, allow: true })
  for (const permission of ['files', 'contacts']) await a.e.rpc.request('site.permit', { key: filesKey, permission, allow: true })
  const files = (method, ...args) => a.e.rpc.request('site.call', { key: filesKey, method: 'files.' + method, args })
  const people = (method, ...args) => a.e.rpc.request('site.call', { key: filesKey, method: 'contacts.' + method, args })

  const group = await a.c.group('Climbing')
  const chats = await people('chats')
  t.alike(chats.map((x) => [x.key, x.identity]).sort(), [[ofA.chat, b.id], [group.key, null]].sort(), 'a friend and a group, nothing else')
  const space = await files('create', 'Team')
  const code = await files('invite', space.key, { role: 'editor', uses: 1, expires: Date.now() + 3600e3 })
  t.is(await codeOf(people('inviteToSpace', 'y'.repeat(52), code)), 'NOT_FOUND', 'only your conversations')
  t.is(await codeOf(people('inviteToSpace', ofA.chat, 'hg:nope')), 'INVALID_PARAMS', 'only an invite')
  t.is(await codeOf(people('inviteToSpace', ofA.chat, (await a.e.rpc.request('circles.create', { name: 'C' }).then((r) => a.e.rpc.request('circles.invite', { key: r.key }))).link)), 'NOT_FOUND', "a circle's invite is not a files space's")

  t.is(await people('inviteToSpace', ofA.chat, code), true)
  let m = null
  await eventually(async () => (m = (await b.hyper.instance(friend.chat).query('message').latest(5)).items.find((x) => x.space)), 30000)
  const card = spaceOf(m)
  t.is(card.name, 'Team')
  t.is(card.role, 'editor')
  t.ok(card.expires > Date.now(), 'the role and the expiry come from the invite')
  t.absent(m.text.includes(m.space), 'the code is never in the text')
  t.is(spaceOutcome(card, undefined), null, 'open')
  t.alike(spaceOutcome(card, { state: 'declined' }), { state: 'declined' }, "declining is the reader's own mark: nothing is joined")
  t.is(await codeOf(a.hyper.contacts.joinSpaceInvite(ofA.chat, m.id)), 'NOT_FOUND', "the sender's own invitation isn't joined")
  t.is(await codeOf(b.hyper.contacts.joinSpaceInvite(friend.chat, 'nope')), 'NOT_FOUND', 'a message that is no invitation')
  t.is((await b.c.joinSpace(friend.chat, m.id)).name, 'Team', 'accepted: joined')
  t.ok(await eventually(async () => (await files('members', space.key)).length === 2, 60000), 'Bob is in the space')

  // a group: the invitation sits in the group's conversation
  const g2 = await files('invite', space.key, { role: 'editor', uses: 1, expires: Date.now() + 1500 })
  t.is(await people('inviteToSpace', group.key, g2), true)
  t.ok((await a.hyper.instance(group.key).query('message').latest(5)).items.some((x) => x.space === g2), 'a group works too')

  // expired: the card says so without asking, and a late accept reports it
  const old = spaceOf({ space: 'hg:x', spaceExpires: Date.now() - 1000 })
  t.alike(spaceOutcome(old, undefined), { state: 'expired' })
  t.alike(spaceFailure({ code: 'INVITE_EXPIRED' }), { state: 'expired' })
  t.alike(spaceFailure({ code: 'INVITE_REVOKED' }), { state: 'revoked' })
  t.is(spaceFailure({ code: 'INVITE_USED_UP' }).state, 'failed')
  t.is(spaceFailure({ code: 'X', message: 'boom' }).reason, 'boom')

  // revoked before it is accepted
  const c3 = await person(t, key, 'Cid')
  const fromC = await befriend(a, c3)
  const rcode = await files('invite', space.key, { role: 'editor', uses: 1 })
  await people('inviteToSpace', (await contactOf(a, c3)).chat, rcode)
  await files('revokeInvite', space.key, rcode)
  let mc = null
  await eventually(async () => (mc = (await c3.hyper.instance(fromC.chat).query('message').latest(5)).items.find((x) => x.space)), 30000)
  const failed = await c3.c.joinSpace(fromC.chat, mc.id).then(() => null, (e) => spaceFailure(e))
  t.is(failed?.state, 'revoked', 'a revoked invitation')
})
