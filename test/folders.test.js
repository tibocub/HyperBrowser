// The folders a person lets sites read or change (shell/folders.js).
import test from 'brittle'
import path from 'path'
import { folders } from '../shell/folders.js'
import { tmpDir, sleep } from './helpers.js'

const setup = (t) => {
  const root = tmpDir(t, 'folders')
  const own = path.join(root, 'app-data')
  const file = path.join(own, 'grants.json')
  return { root, own, file, store: folders(file, [own]), doom: path.join(root, 'doom') }
}

test('folders: asked once, kept across restarts, only that site and that folder, until taken back', async (t) => {
  const { file, own, store, doom } = setup(t)
  let asked = 0
  const yes = async () => { asked++; return true }
  t.absent(store.has('site', doom, false))
  t.ok(await store.request('site', 'Doom', doom, true, yes))
  t.ok(await store.request('site', 'Doom', doom, false, yes), 'writing covers reading')
  t.is(asked, 1)
  const again = folders(file, [own])
  t.ok(again.has('site', path.join(doom, 'wads', 'a.wad'), true), 'what is inside')
  t.absent(again.has('site', doom + '-other', false))
  t.absent(again.has('site', path.dirname(doom), false))
  t.absent(again.has('other', doom, false))
  t.alike(again.list(), [{ key: 'site', title: 'Doom', dir: doom, writable: true }])
  again.forget('site', doom)
  t.absent(again.has('site', doom, false))
  t.alike(folders(file, [own]).list(), [])
})

test('folders: reading does not cover writing; a refusal answers the same pick once', async (t) => {
  const { store, doom } = setup(t)
  t.ok(await store.request('site', 'Doom', doom, false, async () => true))
  t.absent(store.has('site', doom, true))
  let asked = 0
  const no = async () => { asked++; return false }
  // Chromium asks to write, then to read, for one pick
  const both = [await store.request('b', 'B', doom, true, no), await store.request('b', 'B', doom, false, no)]
  t.alike(both, [false, false])
  t.is(asked, 1)
  await sleep(2200)
  await store.request('b', 'B', doom, true, no)
  t.is(asked, 2, 'picked again later: asked again')
})

test('folders: never one that holds the app\'s own data, or sits in it', async (t) => {
  const { root, own, store } = setup(t)
  let asked = 0
  const yes = async () => { asked++; return true }
  const drive = own.slice(0, own.indexOf(path.sep) + 1) // the one that holds it: on Windows there are others
  for (const dir of [root, own, path.join(own, 'engine'), drive]) t.absent(await store.request('site', 'X', dir, false, yes), dir)
  t.is(asked, 0)
  t.absent(store.has('site', path.join(own, 'x'), false))
})
