// Native hashing is the default: the swarmwire the engine uses loads its addon on every platform we ship.
import test from 'brittle'
import native from '../node_modules/swarmfs/node_modules/swarmwire-lib/lib/native.cjs'

test('swarmwire hashes natively here', (t) => {
  const off = typeof process !== 'undefined' && process.env && process.env.SWARMWIRE_NO_NATIVE
  if (off) return t.pass('switched off')
  t.ok(native, 'the addon of this platform loaded')
  t.is(typeof native?.hashRange, 'function', 'and is not older than the code that calls it')
})
