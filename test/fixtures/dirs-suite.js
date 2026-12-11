// What a folder handle does, as Chromium's does it. One suite, run on the real thing (an OPFS folder in Electron) and on
// shell/dirs-page.cjs (a granted folder on disk): the same page code must work on both. Plain script: the browser reads it too.
// Each check is check(ok, what).
export async function suite (root, check) {
  const text = async (dir, name) => (await (await dir.getFileHandle(name)).getFile()).text()
  const put = async (dir, name, data) => { const w = await (await dir.getFileHandle(name, { create: true })).createWritable(); await w.write(data); await w.close() }
  const fails = async (name, fn) => { try { await fn(); return false } catch (e) { return e.name === name } }
  const list = async (dir) => { const out = []; for await (const [n, h] of dir.entries()) out.push(n + ':' + h.kind); return out.sort() }

  check((await list(root)).length === 0, 'a new folder is empty')
  check(root.kind === 'directory' && typeof root.name === 'string', 'a folder has a kind and a name')
  check(await fails('NotFoundError', () => root.getFileHandle('nope')), 'a missing file is NotFoundError')
  check(await fails('NotFoundError', () => root.getDirectoryHandle('nope')), 'a missing folder is NotFoundError')

  await put(root, 'a.txt', 'hello')
  check(await text(root, 'a.txt') === 'hello', 'what is written is read back')
  check((await (await root.getFileHandle('a.txt')).getFile()).size === 5, 'the file has its size')
  check((await (await root.getFileHandle('a.txt')).getFile()).name === 'a.txt', 'the file has its name')

  await put(root, 'a.txt', 'bye')
  check(await text(root, 'a.txt') === 'bye', 'a writable replaces the file')

  let w = await (await root.getFileHandle('a.txt')).createWritable({ keepExistingData: true })
  await w.write({ type: 'write', position: 1, data: 'Y' })
  await w.close()
  check(await text(root, 'a.txt') === 'bYe', 'keepExistingData and a write at a position')

  w = await (await root.getFileHandle('a.txt')).createWritable({ keepExistingData: true })
  await w.truncate(2)
  await w.close()
  check(await text(root, 'a.txt') === 'bY', 'truncate')

  w = await (await root.getFileHandle('a.txt')).createWritable()
  await w.write('abcdef')
  await w.seek(2)
  await w.write('ZZ')
  await w.close()
  check(await text(root, 'a.txt') === 'abZZef', 'seek then write')

  w = await (await root.getFileHandle('a.txt')).createWritable()
  await w.write('never')
  await w.abort()
  check(await text(root, 'a.txt') === 'abZZef', 'an aborted write changes nothing')

  w = await (await root.getFileHandle('a.txt')).createWritable()
  await w.write('open')
  check(await text(root, 'a.txt') === 'abZZef', 'a file changes when its writable is closed, not before')
  await w.close()

  const big = new Uint8Array(1300 * 1000).map((_, i) => (i * 7 + (i >> 8)) & 255)
  await put(root, 'big.bin', big)
  const back = new Uint8Array(await (await (await root.getFileHandle('big.bin')).getFile()).arrayBuffer())
  check(back.length === big.length && back.every((b, i) => b === big[i]), 'a file of over a megabyte comes back whole')
  await put(root, 'blob.bin', new Blob([new Uint8Array([1, 2, 3])]))
  check((await (await root.getFileHandle('blob.bin')).getFile()).size === 3, 'a Blob can be written')

  const sub = await root.getDirectoryHandle('sub', { create: true })
  const deep = await sub.getDirectoryHandle('deep', { create: true })
  await put(deep, 'f.txt', 'deep')
  check(await text(deep, 'f.txt') === 'deep', 'a file in a folder in a folder')
  check((await list(root)).join() === 'a.txt:file,big.bin:file,blob.bin:file,sub:directory', 'entries are name and handle with kind')
  const names = []
  for await (const k of root.keys()) names.push(k)
  const kinds = []
  for await (const v of root.values()) kinds.push(v.kind)
  check(names.length === 4 && kinds.length === 4, 'keys and values')
  check((await root.getDirectoryHandle('sub')).kind === 'directory', 'an existing folder opens without create')
  check(await fails('TypeMismatchError', () => root.getDirectoryHandle('a.txt')), 'a file is not a folder')
  check(await fails('TypeMismatchError', () => root.getFileHandle('sub')), 'a folder is not a file')
  check((await sub.resolve(await deep.getFileHandle('f.txt'))).join('/') === 'deep/f.txt', 'resolve gives the path below')
  check(await root.resolve(await deep.getFileHandle('f.txt')).then((p) => p.join('/')) === 'sub/deep/f.txt', 'resolve from the top')
  check(await (await root.getFileHandle('a.txt')).isSameEntry(await root.getFileHandle('a.txt')), 'the same file is the same entry')
  check(!(await (await root.getFileHandle('a.txt')).isSameEntry(await root.getFileHandle('big.bin'))), 'two files are not')
  check(await fails('InvalidModificationError', () => root.removeEntry('sub')), 'a folder with files needs recursive')
  check(await fails('TypeError', () => root.getFileHandle('a/b', { create: true })), 'a name has no slash')
  check(await fails('TypeError', () => root.getFileHandle('..', { create: true })), 'a name is not ..')
  check(await fails('TypeError', () => root.getFileHandle('', { create: true })), 'a name is not empty')
  await root.removeEntry('sub', { recursive: true })
  await root.removeEntry('a.txt')
  check(await fails('NotFoundError', () => root.removeEntry('a.txt')), 'removing what is not there is NotFoundError')
  check((await list(root)).join() === 'big.bin:file,blob.bin:file', 'removed means gone')
  check((await root.queryPermission({ mode: 'readwrite' })) === 'granted', 'the folder says it is granted')
}
