// A game's touch controls, drawn over its page: a stick, a look pad and buttons that press the keys its site.json
// `controls` names. The page only sees key events, as if from a keyboard. Injected by MainActivity (with
// `window.__hsControls` set before) into sites that declare controls.
(() => {
  const spec = window.__hsControls
  if (!spec) return
  const KEYCODES = { Space: 32, Enter: 13, Escape: 27, Tab: 9, ShiftLeft: 16, ShiftRight: 16, ControlLeft: 17, ControlRight: 17, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }
  const keyCode = (code) => KEYCODES[code] || (/^Key[A-Z]$/.test(code) ? code.charCodeAt(3) : /^Digit\d$/.test(code) ? code.charCodeAt(5) : 0)
  const keyName = (code) => /^Key[A-Z]$/.test(code) ? code[3].toLowerCase() : /^Digit\d$/.test(code) ? code[5] : code === 'Space' ? ' ' : code.replace(/(Left|Right)$/, '')

  const held = new Map() // code -> how many touches hold it
  const target = () => document.querySelector('canvas') || document.activeElement || document.body
  function send (type, code) {
    const k = keyCode(code)
    target().dispatchEvent(new KeyboardEvent(type, { code, key: keyName(code), keyCode: k, which: k, bubbles: true, cancelable: true }))
  }
  const press = (code) => { const n = (held.get(code) || 0) + 1; held.set(code, n); if (n === 1) send('keydown', code) }
  const release = (code) => { const n = (held.get(code) || 0) - 1; if (n > 0) return held.set(code, n); held.delete(code); send('keyup', code) }

  const css = document.createElement('style')
  css.textContent = `
    #hs-controls { position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; touch-action: none; user-select: none; -webkit-user-select: none; font: 700 18px monospace; }
    #hs-controls .hs { position: absolute; box-sizing: border-box; pointer-events: auto; touch-action: none; display: flex; align-items: center; justify-content: center; color: #000; background: rgba(255,255,255,.35); border: 2px solid rgba(0,0,0,.7); }
    #hs-controls .hs.on { background: rgba(0,0,0,.55); color: #fff; }
    #hs-controls .hs.round { border-radius: 50%; }
    #hs-controls .pad { background: transparent; border: 0; }
    #hs-controls .knob { position: absolute; width: 56px; height: 56px; border-radius: 50%; background: rgba(0,0,0,.55); border: 2px solid rgba(255,255,255,.8); pointer-events: none; }
    #hs-controls.off .hs:not(.toggle) { display: none; }
    #hs-controls .toggle { top: 8px; right: 64px; width: 40px; height: 40px; font-size: 14px; }
  `
  document.documentElement.append(css)

  const root = document.createElement('div')
  root.id = 'hs-controls'
  const box = (cls, style, text = '') => {
    const e = document.createElement('div')
    e.className = 'hs ' + cls
    Object.assign(e.style, style)
    e.textContent = text
    root.append(e)
    return e
  }

  // One touch per control: it is held by its pointer id, so several run at once.
  function hold (el, onDown, onMove, onUp) {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture(e.pointerId); onDown(e) })
    el.addEventListener('pointermove', (e) => { if (el.hasPointerCapture(e.pointerId)) onMove?.(e) })
    const up = (e) => { if (el.hasPointerCapture(e.pointerId)) { el.releasePointerCapture(e.pointerId); onUp(e) } }
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  // Four directions from a movement vector; both axes at once make a diagonal.
  function directions (keys, pressed, dx, dy, dead) {
    const want = [dy < -dead, dx < -dead, dy > dead, dx > dead]
    keys.forEach((code, i) => {
      if (want[i] && !pressed.has(code)) { pressed.add(code); press(code) } else if (!want[i] && pressed.has(code)) { pressed.delete(code); release(code) }
    })
  }

  if (spec.look) { // a drag that starts on the game's canvas turns the camera; the page's own buttons stay usable
    const pressed = new Set()
    const drags = new Map() // pointer id -> where it started
    document.addEventListener('pointerdown', (e) => {
      if (e.target instanceof HTMLCanvasElement && drags.size === 0) drags.set(e.pointerId, [e.clientX, e.clientY])
    }, true)
    document.addEventListener('pointermove', (e) => {
      const from = drags.get(e.pointerId)
      if (from) directions(spec.look, pressed, e.clientX - from[0], e.clientY - from[1], 24)
    }, true)
    const end = (e) => { if (drags.delete(e.pointerId)) directions(spec.look, pressed, 0, 0, 24) }
    document.addEventListener('pointerup', end, true)
    document.addEventListener('pointercancel', end, true)
  }

  if (spec.stick) {
    const R = 75
    const base = box('round', { left: '24px', bottom: '48px', width: 2 * R + 'px', height: 2 * R + 'px' })
    const knob = document.createElement('div')
    knob.className = 'knob'
    base.append(knob)
    const rest = () => Object.assign(knob.style, { left: R - 28 + 'px', top: R - 28 + 'px' })
    rest()
    const pressed = new Set()
    const move = (e) => {
      const r = base.getBoundingClientRect()
      let dx = e.clientX - (r.left + R)
      let dy = e.clientY - (r.top + R)
      const len = Math.hypot(dx, dy)
      if (len > R) { dx *= R / len; dy *= R / len }
      Object.assign(knob.style, { left: R - 28 + dx + 'px', top: R - 28 + dy + 'px' })
      directions(spec.stick, pressed, dx, dy, R * 0.3)
    }
    hold(base, move, move, () => { directions(spec.stick, pressed, 0, 0, R * 0.3); rest() })
  }

  // Buttons in columns of three from the bottom right, the first one nearest the thumb.
  const SIZE = 64
  ;(spec.buttons || []).forEach((b, i) => {
    const col = Math.floor(i / 3)
    const row = i % 3
    const el = box('round', { right: 20 + col * (SIZE + 12) + 'px', bottom: 48 + row * (SIZE + 12) + 'px', width: SIZE + 'px', height: SIZE + 'px' }, b.label)
    hold(el, () => { el.classList.add('on'); press(b.key) }, null, () => { el.classList.remove('on'); release(b.key) })
  })

  const toggle = box('toggle', {}, 'pad')
  toggle.addEventListener('click', () => root.classList.toggle('off'))

  const mount = () => document.body.append(root)
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount)
})()
