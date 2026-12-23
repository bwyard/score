import { describe, it, expect, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { attachShortcuts } from '../src/main/shortcuts.js'

type Press = { readonly type: string; readonly key: string; readonly control: boolean; readonly meta: boolean }
type Listener = (event: { preventDefault: () => void }, input: Press) => void

const setup = () => {
  const listeners: Listener[] = []
  const webContents = {
    on: (_name: string, listener: Listener) => { listeners.push(listener) },
    getZoomLevel: () => 1,
    setZoomLevel: vi.fn(),
    toggleDevTools: vi.fn(),
  }
  const panicStop = vi.fn()
  attachShortcuts({ webContents } as unknown as BrowserWindow, { panicStop })

  const press = (key: string, modifiers: Partial<Press> = {}) => {
    const preventDefault = vi.fn()
    const input = { type: 'keyDown', key, control: false, meta: false, ...modifiers }
    listeners.forEach(listener => { listener({ preventDefault }, input) })
    return preventDefault
  }
  return { webContents, panicStop, press }
}

describe('attachShortcuts', () => {
  it.each([{ control: true }, { meta: true }])('panic stops on the command key and full stop (%o)', modifiers => {
    const { panicStop, press } = setup()
    expect(press('.', modifiers)).toHaveBeenCalledOnce()
    expect(panicStop).toHaveBeenCalledOnce()
  })

  it.each([['=', 1.5], ['-', 0.5], ['0', 0]])('zooms on command and %s', (key, level) => {
    const { webContents, press } = setup()
    press(key, { control: true })
    expect(webContents.setZoomLevel).toHaveBeenCalledWith(level)
  })

  it('toggles developer tools on F12', () => {
    const { webContents, press } = setup()
    press('F12')
    expect(webContents.toggleDevTools).toHaveBeenCalledOnce()
  })

  it('leaves ordinary typing and key releases alone', () => {
    const { panicStop, webContents, press } = setup()
    expect(press('.')).not.toHaveBeenCalled()
    expect(press('=')).not.toHaveBeenCalled()
    expect(press('.', { control: true, type: 'keyUp' })).not.toHaveBeenCalled()
    expect(panicStop).not.toHaveBeenCalled()
    expect(webContents.setZoomLevel).not.toHaveBeenCalled()
  })
})
