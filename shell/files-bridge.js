// What the shell does for a page's hyper.files calls (spec 038): the dialogs and the system's file manager are the
// shell's; a path never comes from the page. Electron's calls are passed in, so a test runs this without Electron.

// Types that run or install something when the system opens them: only shown in their folder. A name with no
// extension is one too (on Linux and macOS it can be a script); a trailing dot or space is dropped by Windows.
const RISKY = new Set(['exe', 'bat', 'cmd', 'com', 'msi', 'msp', 'scr', 'ps1', 'psm1', 'sh', 'bash', 'zsh', 'command', 'app', 'jar', 'lnk', 'url',
  'vbs', 'vbe', 'js', 'jse', 'mjs', 'cjs', 'wsf', 'wsh', 'reg', 'pif', 'cpl', 'msc', 'hta', 'dll', 'inf', 'scf', 'gadget', 'dmg', 'pkg', 'apk',
  'appimage', 'desktop', 'py', 'pl', 'rb', 'php', 'ps1xml', 'workflow', 'action', 'terminal', 'tool', 'run', 'bin', 'deb', 'rpm'])

/** @param {string} file */
export function opensCode (file) {
  const base = file.split(/[\\/]/).pop() ?? ''
  const dot = base.replace(/[. ]+$/, '').lastIndexOf('.')
  return dot <= 0 || RISKY.has(base.replace(/[. ]+$/, '').slice(dot + 1).toLowerCase())
}

/**
 * @typedef {object} Deps
 * @property {(method: string, args: unknown[]) => Promise<any>} call the engine's files.<method>
 * @property {() => Promise<unknown>} ask the permission is asked before a dialog shows
 * @property {() => Promise<string[]>} pickFiles
 * @property {() => Promise<string>} pickFolder
 * @property {(file: string) => Promise<string>} openPath '' when it opened, else why not (Electron's)
 * @property {(file: string) => void} showItemInFolder
 */

/**
 * @param {string} method hyper.files.<method>
 * @param {unknown} args the page's
 * @param {Deps} d
 */
export async function filesCall (method, args, d) {
  const [a, b, c] = Array.isArray(args) ? args : []
  switch (method) {
    case 'addFiles':
    case 'addFolder': {
      await d.ask()
      const picked = method === 'addFiles' ? await d.pickFiles() : [await d.pickFolder()]
      return d.call('drop', [a, b, picked])
    }
    case 'link': {
      await d.ask()
      return d.call('link', [a, b, await d.pickFolder()]) // whatever the page sent as a third argument is dropped
    }
    case 'open': {
      const r = await d.call('open', [a, b])
      const opened = !opensCode(r.path) && (await d.openPath(r.path)) === ''
      if (!opened) d.showItemInFolder(r.path)
      return { path: r.path, opened }
    }
    case 'download': { // the destination is the person's choice
      await d.ask()
      return d.call('download', [a, b, await d.pickFolder()])
    }
    case 'reveal': {
      d.showItemInFolder((await d.call('reveal', [a, b])).path)
      return true
    }
    case 'drop': // the preload made these paths from dropped File objects
      return d.call('drop', [a, b, c])
    default:
      return d.call(method, Array.isArray(args) ? args : [])
  }
}
