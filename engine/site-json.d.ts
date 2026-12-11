// A site.json, as engine/manifest.js parseManifest() checks it. Pure types: the IDE's page reads them too.

export type TypeDeclarations = import('hypergraph/lib/types.js').TypeDeclarations

/** A notifications watch of site.json, or a page's follow (place, where, by, popup: follows only). */
export interface Watch {
  type: string | string[]
  me?: string
  text?: string
  says?: string
  open?: string
  show?: 'dot'
  place?: string
  where?: Record<string, string | number | boolean>
  by?: string
  popup?: boolean
}

/** One piece of a game's touch controls. x, y: percent of the screen; size: percent of its short side. */
export interface ControlElement {
  id: string
  type: 'stick' | 'trackball' | 'button'
  x: number
  y: number
  size: number
  label?: string
  /** a button that also turns this trackball while held (fire and look at once) */
  drag?: string
  output: { keys: string[] } | { axes: number[] } | { look: true } | { key: string } | { button: number } | { mouse: number } | { wheel: 1 | -1 }
}

/** A game's touch controls: a stick, trackball or button list. The player can change them in the game. */
export interface Controls {
  elements: ControlElement[]
}

export interface Manifest {
  title: string
  entry: string
  icon?: string
  permissions: string[]
  public?: boolean
  types?: TypeDeclarations
  notifications?: Watch[]
  controls?: Controls
}
