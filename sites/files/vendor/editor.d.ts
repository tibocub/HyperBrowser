// CodeMirror and Yjs, bundled by scripts/ide-vendor.mjs: what the Files app uses of them.

export interface Editor {
  get (): string
  set (text: string): void
  focus (): void
  undo (): boolean
  redo (): boolean
  search (): boolean
  destroy (): void
}

/**
 * An editor in `parent` (in its shadow root) for a file named `name`: its language from the extension.
 * wrap: long lines wrapped; tabSize: a tab's width and an indent's; lineNumbers: shown.
 * extensions: more CodeMirror extensions (co-editing); history: false when they bring their own undo.
 */
export function editor (parent: HTMLElement, opts?: {
  name?: string
  doc?: string
  onChange?: () => void
  label?: string
  wrap?: boolean
  tabSize?: number
  lineNumbers?: boolean
  extensions?: unknown[]
  history?: boolean
}): Editor

// any: Yjs and y-codemirror.next have their own types, which the page does not read
export const Y: any
export const Awareness: any
export function yCollab (ytext: any, awareness: any, opts?: { undoManager?: any }): unknown
export const undoKeys: unknown // the undo and redo keys of the shared document
export function encodeAwarenessUpdate (awareness: any, clients: number[]): Uint8Array
export function applyAwarenessUpdate (awareness: any, update: Uint8Array, origin: unknown): void
export function removeAwarenessStates (awareness: any, clients: number[], origin: unknown): void
