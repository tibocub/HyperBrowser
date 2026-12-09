import test from 'brittle'
import fs from 'fs'
import path from 'path'

// A page's `color` on every button beats the theme's hover and selected colours (author CSS beats the shell's user
// stylesheet whatever the specificity): ink text on an ink hover. The sites that use the theme must not set one.
test('a themed site gives no colour to every button', (t) => {
  const file = path.join(import.meta.dirname, '..', 'sites', 'files', 'app.css')
  const css = fs.readFileSync(file, 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const bare = selectors.split(',').some((s) => s.trim() === 'button')
    t.absent(bare && /(^|[;\s])color\s*:/.test(body), `${selectors.trim()} sets a colour on every button`)
  }
})
