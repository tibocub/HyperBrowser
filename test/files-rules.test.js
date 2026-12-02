// Folder rules, history and revert in the Files app (spec 041): the dialog's state, the reason the controls are grey,
// the history list, and what the mock does with rules (inheritance, refusals naming the folder, restore, revert).
import test from 'brittle'
import { roleChoices, overrideEffect, ruleSource, ruleDraft, ruleOfDraft, writeReason, changeLine, authorsOf, restoreState, revertPoints, revertSummary, reportText } from '../sites/files/lib/rules.js'
import { errorText, knownRules, codeOf } from '../sites/files/lib/logic.js'
import { createMock } from '../sites/files/lib/mock.js'

const NOW = Date.UTC(2026, 5, 10, 12, 0)
const DAY = 86400000
const mock = () => createMock({ latency: 0, fetchMs: 0, importMs: 0, events: false, big: 5, now: NOW })
const change = (o = {}) => ({ id: 'f', kind: 'file', name: 'a.txt', version: 2, by: { identity: 'x', name: 'Ada' }, time: NOW - 60000, size: 1500, hash: 'h', changes: ['edited'], counts: true, ...o })

test('the "Only" choices are the ranks the space has; a custom role is a member', (t) => {
  t.alike(roleChoices([{ role: 'owner' }, { role: 'editor' }, { role: 'trusted' }]).map((c) => c.value), ['admin', 'member'])
  t.alike(roleChoices([{ role: 'owner' }, { role: 'moderator' }, { role: 'reader' }]).map((c) => c.value), ['admin', 'moderator'], 'a reader is no rank to choose')
  t.alike(roleChoices([{ role: 'owner' }]).map((c) => c.value), ['admin'])
})

test('the dialog state: inherit, only a role, overrides, read-only for non-admins', (t) => {
  const none = ruleDraft({ rule: null }, true)
  t.alike([none.mode, none.readOnly, ruleOfDraft(none)], ['inherit', false, {}], 'no rule saves as the empty rule, which removes it')
  const only = ruleDraft({ rule: { minRole: 'moderator', members: [{ identity: 'a', write: false }] } }, false)
  t.alike([only.mode, only.minRole, only.readOnly], ['role', 'moderator', true])
  t.alike(ruleOfDraft(only), { minRole: 'moderator', members: [{ identity: 'a', write: false }] })
  const names = ruleDraft({ rule: { members: [{ identity: 'a', write: true }] } }, true)
  t.alike([names.mode, ruleOfDraft(names)], ['inherit', { members: [{ identity: 'a', write: true }] }], 'overrides alone leave the rest to the rule above')
  const copy = ruleDraft({ rule: { minRole: 'admin', members: [{ identity: 'a', write: true }] } }, true)
  copy.overrides[0].write = false
  t.is(ruleDraft({ rule: { minRole: 'admin', members: [{ identity: 'a', write: true }] } }, true).overrides[0].write, true, 'a draft is a copy')
  const name = (id) => ({ p: 'Projects' })[id]
  t.is(ruleSource({ effective: null }, 'f', 'top', name).startsWith('Space roles'), true)
  t.is(ruleSource({ effective: { folder: 'f' } }, 'f', 'top', name), 'Set on this folder.')
  t.is(ruleSource({ effective: { folder: 'p' } }, 'f', 'top', name), 'Inherited from Projects.')
  t.is(ruleSource({ effective: { folder: 'top' } }, 'f', 'top', name), 'Inherited from the whole space.')
  t.ok(overrideEffect({ write: true }, { role: 'reader', name: 'Rae' }).includes('stays one'), 'a reader stays a reader')
  t.ok(overrideEffect({ write: false }, { role: 'admin', name: 'Al' }).includes('always writes'))
  t.ok(overrideEffect({ write: true }, { role: 'editor', name: 'Ed' }).includes('can write here'))
})

test('the reason the controls are grey, and the refusal text that names the folder', (t) => {
  t.is(writeReason({ allowed: true, effective: null, reader: false }, ''), '')
  t.is(writeReason({ allowed: false, effective: { minRole: 'admin' }, reader: false }, 'Policies'), 'Only admins can change files here, set on Policies.')
  t.is(writeReason({ allowed: false, effective: null, reader: true }, ''), 'You can read this space but not change it.')
  knownRules.set('pol', { name: 'Policies', minRole: 'admin' })
  t.is(errorText({ code: 'NOT_ALLOWED', folder: 'pol' }), 'Only admins can change files in Policies.')
  t.is(errorText({ code: 'NOT_ALLOWED', folder: 'unknown' }), 'Only some people can change files here.')
  t.is(errorText({ code: 'CONTENT_UNAVAILABLE' }), 'No device that holds this version is online.')
  t.is(errorText({ code: 'NOT_ALLOWED' }), 'You don\'t have the right to do that here.', 'no folder: the old text')
  knownRules.clear()
})

test('history lines, the author filter list, which versions can be restored', (t) => {
  const l = changeLine(change({ changes: ['renamed', 'moved'] }), NOW)
  t.alike([l.what, l.who, l.when, l.size, l.ignored], ['Renamed, Moved', 'Ada', '1 min ago', '1.5 KB', false])
  t.is(changeLine(change({ changes: ['binned'], by: { identity: null, name: null }, counts: false }), NOW).who, 'Someone')
  t.alike(authorsOf([change(), change({ by: { identity: 'y', name: 'Bo' } }), change(), change({ by: { identity: null, name: 'x' } })]), [{ identity: 'x', name: 'Ada' }, { identity: 'y', name: 'Bo' }])
  t.is(restoreState(change(), false, true).ok, true)
  t.is(restoreState(change(), true, true).ok, false, 'the newest is the current')
  t.ok(restoreState(change(), false, false).why.includes('can’t'), 'needs write, says why')
  t.is(restoreState(change({ counts: false }), false, true).ok, false, 'a refused version never took effect')
  t.is(restoreState(change({ kind: 'folder' }), false, true).ok, false)
})

test('revert: the choices, the sentence, the report to copy', (t) => {
  const points = revertPoints(NOW)
  t.is(points[0].at, NOW - 3600000)
  t.ok(points[1].at <= NOW && NOW - points[1].at < DAY && points[2].at === points[1].at - DAY)
  const sentence = revertSummary('Projects', NOW - 2 * DAY, NOW)
  t.ok(sentence.includes('Every file in Projects goes back') && sentence.includes('including changes by you') && sentence.includes('added since go to the bin'))
  const text = reportText({ restored: [{ id: 'a', name: 'a.txt', what: ['content'] }], failed: [{ id: 'b', name: 'b.txt', code: 'CONTENT_UNAVAILABLE', message: '' }], skipped: 3, own: 1, note: '1 was yours' }, 'Projects')
  t.is(text, ['Revert of Projects', 'Restored (1):', '  a.txt (content)', 'Could not restore (1):', '  b.txt: No device that holds this version is online.', 'Already as it was: 3', '1 was yours'].join('\n'))
})

test('mock: rules inherit, refusals name the folder, a reader stays a reader', async (t) => {
  const api = mock()
  const projects = (await api.list('studio', 'studio')).items.find((e) => e.name === 'Projects')
  const aurora = (await api.list('studio', projects.id)).items.find((e) => e.name === 'Aurora')
  t.alike(await api.folderRule('studio', aurora.id), { rule: null, effective: null })
  await api.setFolderRule('studio', projects.id, { minRole: 'admin' })
  const below = await api.folderRule('studio', aurora.id)
  t.alike([below.rule, below.effective.folder], [null, projects.id], 'the nearest rule up the tree applies')
  const at = (people, who) => people.find((m) => m.identity === who).write
  let people = await api.members('studio', aurora.id)
  t.alike(at(people, 'milo'), { allowed: false, from: 'minRole', folder: projects.id }, 'an editor is held out')
  t.alike(at(people, 'elena'), { allowed: true, from: 'role', folder: null }, 'admins always write')
  await api.setFolderRule('studio', aurora.id, { members: [{ identity: 'milo', write: true }] })
  people = await api.members('studio', aurora.id)
  t.alike(at(people, 'milo'), { allowed: true, from: 'override', folder: aurora.id }, 'an override beats the rule above')
  t.alike(at(people, 'june'), { allowed: false, from: 'minRole', folder: projects.id }, 'a rule naming only people leaves the rest to the rule above')

  const refused = await api.mkdir('handbook', (await api.list('handbook', 'handbook')).items.find((e) => e.name === 'Policies').id, 'X').catch((e) => e)
  const policies = (await api.list('handbook', 'handbook')).items.find((e) => e.name === 'Policies')
  t.alike([codeOf(refused), refused.folder], ['NOT_ALLOWED', policies.id], 'a member is refused, naming the folder the rule is set on')
  t.is(await api.canWrite('handbook', policies.id), false)
  t.is(await api.canWrite('handbook', 'handbook'), true)
  t.is(codeOf(await api.setFolderRule('handbook', policies.id, {}).catch((e) => e)), 'NOT_ALLOWED', 'only owner and admins set rules')
  t.is(await api.canWrite('family', 'family'), false, 'a reader')
})

test('mock: history, restore a version, revert a folder', async (t) => {
  const api = mock()
  const projects = (await api.list('studio', 'studio')).items.find((e) => e.name === 'Projects')
  const aurora = (await api.list('studio', projects.id)).items.find((e) => e.name === 'Aurora')
  const road = (await api.list('studio', aurora.id)).items.find((e) => e.name === 'Roadmap Q4.pdf')
  const page = await api.history('studio', road.id)
  t.alike(page.items.map((c) => c.version), [3, 2, 1], 'newest first')
  t.alike((await api.history('studio', road.id, { author: 'elena' })).items.map((c) => c.version), [2], 'by one person')
  t.is((await api.history('studio', road.id, { limit: 2 })).next, '2', 'paged')
  t.alike((await api.history('studio', road.id, { limit: 2, after: '2' })).items.map((c) => c.version), [1])
  t.ok((await api.history('studio', aurora.id)).items.length > 3, 'a folder: everything under it')
  t.is(codeOf(await api.history('family', 'family').catch((e) => e)), 'NOT_ALLOWED', 'a space that hides its history')
  t.is(codeOf(await api.restore('studio', road.id, 1).catch((e) => e)), 'CONTENT_UNAVAILABLE', 'no online holder of that version')
  const restored = await api.restore('studio', road.id, 2)
  t.is(restored.size, 4.8e6, 'the older content is the file now')
  const after = await api.history('studio', road.id)
  t.alike([after.items[0].version, after.items[0].changes], [4, ['restored']], 'a restore is a new version')

  await api.rename('studio', road.id, 'Renamed.pdf')
  const asOf = NOW - 4 * DAY
  const first = await api.revertFolder('studio', aurora.id, asOf)
  t.ok(first.restored.some((r) => r.id === road.id && r.what.includes('name')), 'the name goes back: ' + JSON.stringify(first.restored.find((r) => r.id === road.id)))
  t.is((await api.get('studio', road.id)).name, 'Roadmap Q4.pdf')
  t.ok(first.own > 0 && first.note.includes('your own'), 'changes by the admin are undone too, and said')
  const again = await api.revertFolder('studio', aurora.id, asOf)
  t.absent(again.restored.some((r) => r.id === road.id), 'run again, nothing of it changes')
  t.ok(again.skipped > 0)
  t.is(codeOf(await api.revertFolder('handbook', 'handbook', asOf).catch((e) => e)), 'NOT_ALLOWED', 'owner and admins only')

  const progress = []
  api.on('progress', (p) => progress.push(p.phase))
  await api.revertFolder('studio', aurora.id, asOf)
  t.alike(progress, ['revert', 'done'], 'a job in the transfers panel')
  t.is(await api.keepVersions('studio'), 30)
  t.is(codeOf(await api.setKeepVersions('handbook', 7).catch((e) => e)), 'NOT_ALLOWED')
})
