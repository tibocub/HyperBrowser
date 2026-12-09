// Runs first in every site page: the shell's default theme, below the page's own CSS (see prepare.js)
const css = THEME_CSS
const add = () => {
  const style = document.createElement('style')
  style.textContent = css
  document.documentElement.prepend(style)
}
if (document.documentElement) add()
else new MutationObserver((_, watch) => { if (document.documentElement) { watch.disconnect(); add() } }).observe(document, { childList: true })
