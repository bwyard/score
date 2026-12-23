// shortcuts.ts — Keyboard shortcuts for the Score Studio window.
//
// Handled on the window's own input events, so other applications keep these keys.
// Adding a shortcut: add ONE entry to SHORTCUTS below.

import type { BrowserWindow, Input } from 'electron'

/** Actions injected from index.ts, which keeps this module free of engine imports. */
export type ShortcutDeps = {
  readonly panicStop: () => void
}

type Shortcut = {
  readonly key:     string
  readonly command: boolean
  readonly run:     (win: BrowserWindow, deps: ShortcutDeps) => void
}

const zoomBy = (step: number) => (win: BrowserWindow): void => {
  win.webContents.setZoomLevel(win.webContents.getZoomLevel() + step)
}

const SHORTCUTS: readonly Shortcut[] = [
  { key: 'F12', command: false, run: win => { win.webContents.toggleDevTools() } },
  { key: '.',   command: true,  run: (_win, { panicStop }) => { panicStop() } },
  { key: '=',   command: true,  run: zoomBy(0.5) },
  { key: '-',   command: true,  run: zoomBy(-0.5) },
  { key: '0',   command: true,  run: win => { win.webContents.setZoomLevel(0) } },
]

/**
 * Find the shortcut that a key press triggers.
 *
 * @param input - Key press from Electron's `before-input-event`.
 * @returns The matching shortcut, or `undefined`.
 *
 * @example
 * ```ts
 * findShortcut({ type: 'keyDown', key: '.', control: true, meta: false }) // panic stop
 * ```
 */
export const findShortcut = (
  input: Pick<Input, 'type' | 'key' | 'control' | 'meta'>,
): Shortcut | undefined =>
  input.type === 'keyDown'
    ? SHORTCUTS.find(({ key, command }) => key === input.key && command === (input.control || input.meta))
    : undefined

/**
 * Handle Score Studio shortcuts while the given window has focus.
 *
 * @param win  - Window to listen on. Listeners go away with the window.
 * @param deps - External actions, e.g. panic stop.
 *
 * @example
 * ```ts
 * attachShortcuts(win, { panicStop })
 * ```
 */
export const attachShortcuts = (win: BrowserWindow, deps: ShortcutDeps): void => {
  win.webContents.on('before-input-event', (event, input) => {
    const shortcut = findShortcut(input)
    if (!shortcut) return
    event.preventDefault()
    shortcut.run(win, deps)
  })
}
