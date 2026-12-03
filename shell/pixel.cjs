// The one source of --px / --hb-px (the textures' unit): the largest whole number of device pixels, in CSS px
// (floor(dpr) / dpr), so a dither cell is never a mix of 2 and 3 device pixels. CSS can't read the ratio, so
// the shell sets it as an inline style (beats any page's own `--px: 1px` fallback) and again when the ratio
// changes (zoom, another display). It runs in an isolated world: the page can't see or stop it.
const PIXEL = `(() => {
  const set = () => {
    const d = devicePixelRatio, px = Math.max(1, Math.floor(d)) / d + 'px'
    document.documentElement.style.setProperty('--px', px)
    document.documentElement.style.setProperty('--hb-px', px)
    matchMedia('(resolution: ' + d + 'dppx)').addEventListener('change', set, { once: true })
  }
  set()
})()`

/** @param {import('electron').WebContents} wc */
const trackPixel = (wc) => wc.on('dom-ready', () => { wc.executeJavaScriptInIsolatedWorld(1000, [{ code: PIXEL }]).catch(() => {}) })

module.exports = { PIXEL, trackPixel }
