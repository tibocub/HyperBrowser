// The release channel desktop follows. The payload is the whole APK: Kotlin installs it, Android checks its signature.
/* global Bare */
import Updater from 'pear-runtime-updater'
import Corestore from 'corestore'
import Hyperswarm from 'hyperswarm'
import path from 'path'

const [dir, version, upgrade, bootstrap, delay] = Bare.argv
const name = 'Hyperscape.apk'
const say = (m) => Bare.IPC.write(JSON.stringify(m) + '\n')
const store = new Corestore(path.join(dir, 'pear-runtime', 'corestore'))
const swarm = new Hyperswarm({ bootstrap: bootstrap ? bootstrap.split(',').map((b) => { const [host, port] = b.split(':'); return { host, port: Number(port) } }) : undefined })
const updater = new Updater({ dir, version, upgrade, name, store, bundled: true, delay: delay ? Number(delay) : undefined })
updater.on('error', (err) => say({ t: 'log', line: 'update error: ' + err.message }))
updater.on('updating', () => say({ t: 'log', line: 'updating' }))
updater.on('updated', () => say({ t: 'update', version: updater.nextVersion, file: path.join(updater.next, 'by-arch', Bare.platform + '-' + Bare.arch, 'app', name) }))
swarm.on('connection', (c) => store.replicate(c))
updater.ready().then(() => {
  say({ t: 'log', line: 'Hyperscape ' + version + ', following ' + upgrade })
  swarm.join(updater.drive.core.discoveryKey, { client: true, server: false })
}, (err) => say({ t: 'log', line: 'update error: ' + err.message }))
