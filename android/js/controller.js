// A game's touch controls, drawn over its page from the site.json `controls` (see docs/site-api.md): sticks,
// trackballs and buttons that act as keys, as a virtual gamepad (analog axes and buttons, read through the browser's
// Gamepad API) or as the mouse. The player can move, resize and remap them; that is kept per site on this phone.
// Injected by MainActivity into sites that declare controls, with `window.__hsControls` set before.
(() => {
  const defaults = window.__hsControls
  if (!defaults) return
  const STORE = 'hs-controls'
  let elements
  try { elements = JSON.parse(localStorage.getItem(STORE) || 'null')?.elements } catch (e) {}
  if (!Array.isArray(elements)) elements = JSON.parse(JSON.stringify(defaults.elements))
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify({ elements })) } catch (e) {} }

  // ---- what the controls produce ---------------------------------------------------------------------------------
  const KEYCODES = { Space: 32, Enter: 13, Escape: 27, Tab: 9, ShiftLeft: 16, ShiftRight: 16, ControlLeft: 17, ControlRight: 17, AltLeft: 18, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }
  const keyCode = (code) => KEYCODES[code] || (/^Key[A-Z]$/.test(code) ? code.charCodeAt(3) : /^Digit\d$/.test(code) ? code.charCodeAt(5) : 0)
  const keyName = (code) => /^Key[A-Z]$/.test(code) ? code[3].toLowerCase() : /^Digit\d$/.test(code) ? code[5] : code === 'Space' ? ' ' : code.replace(/(Left|Right)$/, '')
  const target = () => document.querySelector('canvas') || document.activeElement || document.body

  const held = new Map() // key code -> how many controls hold it
  function key (type, code) {
    const k = keyCode(code)
    target().dispatchEvent(new KeyboardEvent(type, { code, key: keyName(code), keyCode: k, which: k, bubbles: true, cancelable: true }))
  }
  const press = (code) => { const n = (held.get(code) || 0) + 1; held.set(code, n); if (n === 1) key('keydown', code) }
  const release = (code) => { const n = (held.get(code) || 0) - 1; if (n > 0) return held.set(code, n); held.delete(code); key('keyup', code) }

  // The virtual gamepad: standard mapping, 4 axes and 17 buttons, always connected and listed after the real ones.
  const pad = { id: 'Hyperscape touch controller', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })), vibrationActuator: null }
  const realPads = navigator.getGamepads?.bind(navigator)
  navigator.getGamepads = () => {
    const out = realPads ? Array.from(realPads()) : []
    let i = out.findIndex((p) => !p)
    if (i < 0) i = out.length
    pad.index = i
    pad.timestamp = performance.now()
    out[i] = pad
    return out
  }
  // A page learns of a gamepad from a `gamepadconnected` event, which browsers send on a first button press: the virtual
  // pad is always there, so each listener the page adds is told about it right away.
  const addListener = EventTarget.prototype.addEventListener
  window.addEventListener = function (type, fn, opts) {
    addListener.call(this, type, fn, opts)
    if (type !== 'gamepadconnected' || !fn) return
    setTimeout(() => { // not at once: a library registers its listener while it is still starting up
      const ev = new Event('gamepadconnected')
      ev.gamepad = pad
      try { typeof fn === 'function' ? fn.call(window, ev) : fn.handleEvent(ev) } catch (e) { console.error(e) }
    }, 1500)
  }
  const axis = (n, v) => { pad.axes[n] = Math.max(-1, Math.min(1, v)) }
  // A game polls the pad once a frame: a quick tap that is over before the next poll would never be seen, so a button
  // stays down for at least 60 ms.
  const since = new Map()
  const padButton = (n, on) => {
    const b = pad.buttons[n]
    if (on) since.set(n, performance.now())
    else if (b.pressed && performance.now() - since.get(n) < 60) {
      const t = since.get(n)
      return setTimeout(() => { if (since.get(n) === t) padButton(n, false) }, 60 - (performance.now() - t))
    }
    b.pressed = b.touched = on
    b.value = on ? 1 : 0
  }
  const mouseButton = (n, on) => target().dispatchEvent(new MouseEvent(on ? 'mousedown' : 'mouseup', { button: n, buttons: on ? 1 << n : 0, bubbles: true, cancelable: true }))
  // Games turn with mouse movement only while the pointer is locked, which a phone's WebView never grants: the lock is
  // emulated (for the page and for the library below it, SDL), and the trackball's movement is what the "mouse" does.
  let lockEl = null
  const lockChanged = () => document.dispatchEvent(new Event('pointerlockchange'))
  Object.defineProperty(Document.prototype, 'pointerLockElement', { get: () => lockEl, configurable: true })
  Element.prototype.requestPointerLock = function () { if (lockEl !== this) { lockEl = this; lockChanged() } return Promise.resolve() }
  Document.prototype.exitPointerLock = function () { if (lockEl) { lockEl = null; lockChanged() } }
  const look = (dx, dy) => target().dispatchEvent(new MouseEvent('mousemove', { movementX: dx, movementY: dy, bubbles: true }))
  // the wheel: -1 up, 1 down (a shooter's previous and next weapon, a menu's scroll)
  const wheel = (dir) => target().dispatchEvent(new WheelEvent('wheel', { deltaY: dir * 100, deltaMode: 0, bubbles: true, cancelable: true }))
  // A game that takes the pointer lock is in play; without it, in a menu: there a stick is the arrow keys and a drag scrolls.
  const inMenu = () => !lockEl
  const ARROWS = ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']

  // ---- the elements ----------------------------------------------------------------------------------------------
  const css = document.createElement('style')
  css.textContent = `
    #hs-controls { position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; touch-action: none; user-select: none; -webkit-user-select: none; font: 700 16px monospace; }
    #hs-controls.off .hs:not(.fixed), #hs-controls.hidden { display: none; }
    #hs-controls .hs { position: absolute; box-sizing: border-box; pointer-events: auto; touch-action: none; display: flex; align-items: center; justify-content: center; color: #000; background: rgba(255,255,255,.35); border: 2px solid rgba(0,0,0,.7); border-radius: 50% !important; }
    #hs-controls .hs.on { background: rgba(0,0,0,.55); color: #fff; }
    #hs-controls .trackball { pointer-events: none; visibility: hidden; } /* the whole screen is the trackball: shown only to move it */
    #hs-controls.edit .trackball { pointer-events: auto; visibility: visible; background: rgba(255,255,255,.08); border-style: dashed; border-color: rgba(0,0,0,.35); }
    #hs-controls .knob { position: absolute; width: 36%; height: 36%; border-radius: 50% !important; background: rgba(0,0,0,.55); border: 2px solid rgba(255,255,255,.8); pointer-events: none; }
    #hs-controls .fixed { width: 44px; height: 44px; top: 8px; font-size: 13px; border-radius: 0 !important; }
    #hs-controls.edit .hs:not(.fixed) { outline: 2px dashed #e00; }
    #hs-controls .sel { outline: 3px solid #e00 !important; }
    #hs-controls .panel { position: absolute; left: 50%; top: 8px; transform: translateX(-50%); pointer-events: auto; background: #fff; color: #000; border: 2px solid #000; padding: 8px; display: none; gap: 6px; flex-wrap: wrap; max-width: 70%; font: 14px monospace; }
    #hs-controls.edit .panel { display: flex; }
    #hs-controls .panel button, #hs-controls .panel select, #hs-controls .panel input { font: inherit; min-height: 36px; }
  `
  document.documentElement.append(css)
  const root = document.createElement('div')
  root.id = 'hs-controls'
  const nodes = new Map() // element id -> its node
  const balls = new Map() // trackball id -> its motion
  const resets = [] // what a lost touch leaves behind, undone
  const teardowns = []
  let editing = false

  const layout = (e, node) => {
    const d = e.size / 100 * Math.min(innerWidth, innerHeight)
    Object.assign(node.style, { width: d + 'px', height: d + 'px', left: e.x / 100 * innerWidth - d / 2 + 'px', top: e.y / 100 * innerHeight - d / 2 + 'px' })
  }
  const mk = (tag, props, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el }

  // One touch per pointer id: several controls work at once.
  function hold (node, down, move, up) {
    const ids = new Set()
    node.addEventListener('pointerdown', (ev) => { if (editing) return; ev.preventDefault(); node.setPointerCapture(ev.pointerId); ids.add(ev.pointerId); down(ev) })
    node.addEventListener('pointermove', (ev) => { if (ids.has(ev.pointerId)) move?.(ev) })
    const end = (ev) => { if (ids.delete(ev.pointerId)) up(ev) }
    node.addEventListener('pointerup', end)
    node.addEventListener('pointercancel', end)
    node.addEventListener('lostpointercapture', end) // capture goes without a pointerup when the control is hidden or rebuilt
    resets.push(() => ids.clear())
  }

  const DEAD = 0.25
  function keysFrom (keys, on, vx, vy, dead) { // four directions from a vector; both axes make a diagonal
    const want = [vy < -dead, vx < -dead, vy > dead, vx > dead]
    keys.forEach((code, i) => {
      if (want[i] && !on.has(code)) { on.add(code); press(code) } else if (!want[i] && on.has(code)) { on.delete(code); release(code) }
    })
  }

  function stick (e, node) {
    const knob = mk('div', { className: 'knob' })
    node.append(knob)
    const on = new Set()
    let using = null
    const show = (x, y) => Object.assign(knob.style, { left: 50 + x * 32 - 18 + '%', top: 50 + y * 32 - 18 + '%' })
    show(0, 0)
    const set = (vx, vy) => {
      if (e.output.axes) { axis(e.output.axes[0], vx); axis(e.output.axes[1], vy) } else {
        const keys = inMenu() ? ARROWS : e.output.keys // the lock came or went: what was held is let go
        if (using && using !== keys) { for (const c of on) release(c); on.clear() }
        using = keys
        keysFrom(keys, on, vx, vy, DEAD)
      }
      show(vx, vy)
    }
    const move = (ev) => { // analog: how far from the centre the finger is, up to the edge
      const r = node.getBoundingClientRect()
      let vx = (ev.clientX - r.left - r.width / 2) / (r.width * 0.32)
      let vy = (ev.clientY - r.top - r.height / 2) / (r.width * 0.32)
      const len = Math.hypot(vx, vy)
      if (len > 1) { vx /= len; vy /= len }
      set(vx, vy)
    }
    hold(node, move, move, () => set(0, 0))
    resets.push(() => set(0, 0))
  }

  // A trackball: the finger drags it, and what it was doing carries on after the finger lifts, slowing down until it
  // stops; a touch stops it at once.
  const TAU = 380 // ms for the speed to fall to a third
  const SPEED = 2.2 // px/ms that is a full stick
  const JOY = 0.45 // px/ms of turning with a joystick held to its edge (a game turns fast: this is the slow end)
  function trackball (e, node) {
    const b = { vx: 0, vy: 0, dx: 0, dy: 0, fingers: new Set(), on: new Set(), joy: new Map() }
    balls.set(e.id, b)
    let last = 0
    let raf = 0
    const kick = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame) } }
    b.begin = (id) => { b.fingers.add(id); b.vx = b.vy = 0; kick() }
    b.feed = (id, dx, dy) => { if (b.fingers.has(id)) { b.dx += dx; b.dy += dy } }
    b.end = (id) => { b.fingers.delete(id) }
    b.kick = kick
    const o = e.output
    function frame (now) {
      raf = 0
      const dt = Math.max(1, now - last)
      last = now
      let mx
      let my
      if (b.fingers.size) {
        b.vx = b.vx * 0.5 + b.dx / dt * 0.5
        b.vy = b.vy * 0.5 + b.dy / dt * 0.5
        mx = b.dx
        my = b.dy
      } else {
        const k = Math.exp(-dt / TAU)
        b.vx *= k
        b.vy *= k
        mx = b.vx * dt
        my = b.vy * dt
        if (Math.hypot(b.vx, b.vy) < 0.02) b.vx = b.vy = 0
      }
      b.dx = b.dy = 0
      for (const [jx, jy] of b.joy.values()) { mx += jx * dt * JOY; my += jy * dt * JOY } // a finger held off-centre keeps turning
      if (o.look) { if ((mx || my) && !inMenu()) look(mx * 1.6, my * 1.6) } else if (o.axes) { axis(o.axes[0], b.vx / SPEED); axis(o.axes[1], b.vy / SPEED) } else keysFrom(o.keys, b.on, b.vx / SPEED, b.vy / SPEED, DEAD)
      if (b.fingers.size || b.vx || b.vy || b.joy.size) raf = requestAnimationFrame(frame)
    }
    // Only a touch that lands on the game's canvas turns it: the page's own buttons and menus stay usable. The browser would also turn the touch into a mouse click (a shot, in a shooter) at the end of
    // every drag, so that is cancelled, and only a short tap in place is sent on as a click, but only while the game has no pointer lock (in a menu): in the game a tap is not a shot.
    let forwarding = false
    const prev = new Map()
    const ac = new AbortController() // build() starts over: the old listeners go
    teardowns.push(() => ac.abort())
    const on = { capture: true, signal: ac.signal }
    // every touch on the canvas is a trackball's, the nearest one's when there are several: a touch the game saw itself
    // would be a click (a shot), so none should slip past just outside a circle
    const inside = (ev) => {
      const at = (t) => Math.hypot(ev.clientX - t.x / 100 * innerWidth, ev.clientY - t.y / 100 * innerHeight)
      return elements.filter((t) => t.type === 'trackball').every((t) => at(e) <= at(t))
    }
    document.addEventListener('pointerdown', (ev) => {
      if (editing || !(ev.target instanceof HTMLCanvasElement) || root.classList.contains('off') || root.classList.contains('hidden') || !inside(ev)) return
      ev.preventDefault()
      prev.set(ev.pointerId, [ev.clientX, ev.clientY, ev.clientX, ev.clientY, performance.now(), ev.target, 0])
      b.begin(ev.pointerId)
    }, on)
    document.addEventListener('pointermove', (ev) => {
      const p = prev.get(ev.pointerId)
      if (!p) return
      b.feed(ev.pointerId, ev.clientX - p[0], ev.clientY - p[1])
      if (inMenu()) { // a menu scrolls with the wheel: a drag up is a wheel down
        p[6] += ev.clientY - p[1]
        while (Math.abs(p[6]) >= 28) { wheel(p[6] < 0 ? 1 : -1); p[6] -= Math.sign(p[6]) * 28 }
      }
      p[0] = ev.clientX
      p[1] = ev.clientY
    }, on)
    const end = (ev) => {
      const p = prev.get(ev.pointerId)
      if (!p) return
      prev.delete(ev.pointerId)
      b.end(ev.pointerId)
      if (!lockEl && ev.type === 'pointerup' && Math.hypot(ev.clientX - p[2], ev.clientY - p[3]) < 12 && performance.now() - p[4] < 300) {
        // as a touch, which is how the game (SDL) gets positions for its menus; marked, so the code below lets it by
        forwarding = true
        const pt = new Touch({ identifier: 9999, target: p[5], clientX: ev.clientX, clientY: ev.clientY, pageX: ev.pageX, pageY: ev.pageY, screenX: ev.screenX, screenY: ev.screenY })
        const init = { bubbles: true, cancelable: true, view: window }
        p[5].dispatchEvent(new TouchEvent('touchstart', { ...init, touches: [pt], targetTouches: [pt], changedTouches: [pt] }))
        p[5].dispatchEvent(new TouchEvent('touchend', { ...init, touches: [], targetTouches: [], changedTouches: [pt] }))
        forwarding = false
      }
    }
    // Games (SDL) also listen to the raw touch events and make a mouse click of each one: a touch this trackball owns is
    // hidden from them. (On the window, capture phase: this script is the first to listen there, so it runs before the game's own listeners.)
    const owned = new Set()
    const live = () => !editing && !root.classList.contains('off') && !root.classList.contains('hidden')
    const touch = (ev) => {
      if (forwarding) return
      const all = [...ev.changedTouches]
      // The overlay's own controls count too: an event that carries a stick finger and a camera finger would otherwise
      // reach the game, which takes the finger it should not see for a mouse move (the view jumps).
      if (ev.type === 'touchstart') for (const t of all) if (live() && ((t.target instanceof HTMLCanvasElement && inside(t)) || (t.target instanceof Node && root.contains(t.target) && !t.target.closest('.fixed')))) owned.add(t.identifier)
      if (all.length && all.every((t) => owned.has(t.identifier))) {
        ev.stopImmediatePropagation()
        ev.preventDefault()
      }
      if (ev.type === 'touchend' || ev.type === 'touchcancel') for (const t of all) owned.delete(t.identifier)
    }
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) window.addEventListener(type, touch, { capture: true, passive: false, signal: ac.signal })
    document.addEventListener('pointerup', end, on)
    document.addEventListener('pointercancel', end, on)
    resets.push(() => { b.fingers.clear(); b.vx = b.vy = 0; kick() })
  }

  function button (e, node) {
    node.textContent = e.label
    const o = e.output
    const set = (on) => {
      node.classList.toggle('on', on)
      if (o.key) (on ? press : release)(o.key)
      else if (o.button !== undefined) padButton(o.button, on)
      else if (o.wheel) { if (on) wheel(o.wheel) }
      else mouseButton(o.mouse, on)
    }
    // a button that also turns a trackball while held (fire and look at once) is a joystick: how far the finger has gone
    // from where it came down is how fast the view turns
    const ball = () => e.drag && balls.get(e.drag)
    const from = new Map()
    const R = () => node.getBoundingClientRect().width * 0.9
    const aim = (ev) => {
      const p = from.get(ev.pointerId)
      if (!p || !ball()) return
      let vx = (ev.clientX - p[0]) / R()
      let vy = (ev.clientY - p[1]) / R()
      const len = Math.hypot(vx, vy)
      if (len > 1) { vx /= len; vy /= len }
      const k = len < 0.12 ? 0 : len // a steady finger does not drift
      ball().joy.set(ev.pointerId, [vx * k, vy * k])
      ball().kick()
    }
    let fingers = 0
    hold(node, (ev) => {
      fingers++
      set(true)
      if (ball()) { from.set(ev.pointerId, [ev.clientX, ev.clientY]); aim(ev) }
    }, aim, (ev) => {
      if (--fingers <= 0) { fingers = 0; set(false) }
      if (from.delete(ev.pointerId) && ball()) ball().joy.delete(ev.pointerId)
    })
    resets.push(() => { fingers = 0; set(false) })
  }

  function build () {
    for (const n of nodes.values()) n.remove()
    nodes.clear()
    balls.clear()
    resets.length = 0
    teardowns.splice(0).forEach((f) => f())
    for (const e of elements.filter((x) => x.type === 'trackball')) mount(e) // first, so buttons can name them
    for (const e of elements.filter((x) => x.type !== 'trackball')) mount(e)
    if (chosen) nodes.get(chosen.id)?.classList.add('sel')
  }
  function mount (e) {
    const node = mk('div', { className: 'hs ' + e.type })
    layout(e, node)
    root.append(node)
    nodes.set(e.id, node)
    ;({ stick, trackball, button })[e.type](e, node)
    node.addEventListener('pointerdown', (ev) => { if (editing) { ev.preventDefault(); node.setPointerCapture(ev.pointerId); select(e, node, ev) } })
  }

  // ---- the editor: drag to move, the panel to resize and remap ---------------------------------------------------
  let chosen = null
  const panel = mk('div', { className: 'panel' })
  const KEYS = ['Space', 'Enter', 'Escape', 'Tab', 'ShiftLeft', 'ControlLeft', 'AltLeft', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
    ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', (c) => 'Key' + c), ...Array.from('0123456789', (c) => 'Digit' + c)]
  const PADB = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'Back', 'Start', 'L3', 'R3', 'Up', 'Down', 'Left', 'Right']
  const OUTPUTS = {
    button: [...KEYS.map((k) => [k, { key: k }]), ...PADB.map((n, i) => ['pad ' + n, { button: i }]), ['mouse left', { mouse: 0 }], ['mouse right', { mouse: 2 }], ['wheel up', { wheel: -1 }], ['wheel down', { wheel: 1 }]],
    stick: [['left stick', { axes: [0, 1] }], ['right stick', { axes: [2, 3] }], ['WASD', { keys: ['KeyW', 'KeyA', 'KeyS', 'KeyD'] }], ['arrows', { keys: ['ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight'] }]]
  }
  OUTPUTS.trackball = [...OUTPUTS.stick, ['mouse look', { look: true }]]
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

  function select (e, node, ev) {
    chosen = e
    for (const n of nodes.values()) n.classList.toggle('sel', n === node)
    fill()
    const from = [ev.clientX, ev.clientY, e.x, e.y]
    const move = (m) => {
      e.x = Math.max(0, Math.min(100, from[2] + (m.clientX - from[0]) / innerWidth * 100))
      e.y = Math.max(0, Math.min(100, from[3] + (m.clientY - from[1]) / innerHeight * 100))
      layout(e, node)
    }
    const up = () => { node.removeEventListener('pointermove', move); node.removeEventListener('pointerup', up); node.removeEventListener('pointercancel', up); save() }
    node.addEventListener('pointermove', move)
    node.addEventListener('pointerup', up)
    node.addEventListener('pointercancel', up)
  }
  function fill () {
    panel.replaceChildren()
    const act = (text, fn) => mk('button', { textContent: text, onclick: () => { fn(); save(); build(); fill() } })
    if (chosen) {
      const e = chosen
      if (e.type === 'button') panel.append(mk('input', { value: e.label, size: 6, maxLength: 6, oninput: (ev) => { e.label = ev.target.value || '?'; nodes.get(e.id).textContent = e.label; save() } }))
      panel.append(
        mk('select', { onchange: (ev) => { e.output = OUTPUTS[e.type][ev.target.value][1]; save(); build() } },
          ...OUTPUTS[e.type].map(([name, o], i) => mk('option', { value: i, textContent: name, selected: same(o, e.output) }))),
        mk('input', { type: 'range', min: 4, max: 80, value: e.size, oninput: (ev) => { e.size = +ev.target.value; layout(e, nodes.get(e.id)); save() } }),
        act('remove', () => { elements = elements.filter((x) => x !== e); chosen = null }))
    }
    panel.append(
      act('+ button', () => { chosen = { id: 'b' + Date.now().toString(36), type: 'button', x: 50, y: 50, size: 15, label: '?', output: { key: 'Space' } }; elements.push(chosen) }),
      act('reset', () => { elements = JSON.parse(JSON.stringify(defaults.elements)); chosen = null }),
      mk('button', { textContent: 'done', onclick: () => edit(false) }))
  }
  function edit (on) {
    editing = on
    root.classList.toggle('edit', on)
    chosen = null
    for (const n of nodes.values()) n.classList.remove('sel')
    if (on) fill()
  }

  const fixed = (text, right, fn) => {
    const el = mk('div', { className: 'hs fixed', textContent: text })
    el.style.right = right + 'px'
    el.addEventListener('click', fn)
    root.append(el)
  }
  fixed('pad', 64, () => root.classList.toggle('off'))
  fixed('edit', 112, () => edit(!editing))
  root.append(panel)

  // Anything a rotation, a lost focus or a vanished touch left pressed is let go; the controls show only over a game, held sideways.
  const releaseAll = () => {
    for (const c of [...held.keys()]) { held.set(c, 1); release(c) }
    pad.axes.fill(0)
    pad.buttons.forEach((_, i) => padButton(i, false))
    resets.forEach((r) => r())
  }
  addEventListener('blur', releaseAll)
  addEventListener('resize', () => { releaseAll(); for (const e of elements) { const n = nodes.get(e.id); if (n) layout(e, n) } })
  document.addEventListener('visibilitychange', releaseAll)
  const sync = () => root.classList.toggle('hidden', innerHeight > innerWidth || !document.querySelector('canvas')?.getClientRects().length)
  setInterval(sync, 500)
  addEventListener('resize', sync)

  const start = () => { document.body.append(root); build() }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start)
})()
