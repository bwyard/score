// live-edit.e2e.ts — changing a song while it plays.

import type { Page } from '@playwright/test'
import { test, expect } from './fixtures.js'

type EditorWindow = {
  __errors: string[]
  __bars: number[]
  __scoreEditor: { getValue: () => string; setValue: (code: string) => void }
  scoreBridge: { on: (channel: string, listener: (payload: never) => void) => unknown }
}

const startPlaying = async (page: Page) => {
  await page.evaluate(() => {
    const win = window as unknown as EditorWindow
    win.__errors = []
    win.__bars = []
    for (const channel of ['song:error', 'engine:error', 'error:report']) {
      win.scoreBridge.on(channel, ({ message }: { message: string }) => { win.__errors.push(message) })
    }
    win.scoreBridge.on('engine:state', ({ bars }: { bars: number }) => { win.__bars.push(bars) })
  })
  await page.getByRole('button', { name: /run song/i }).click()
  await expect.poll(() => barCount(page), { timeout: 10_000 }).toBeGreaterThan(1)
}

const barCount = (page: Page) =>
  page.evaluate(() => (window as unknown as EditorWindow).__bars.at(-1) ?? 0)

const errors = (page: Page) =>
  page.evaluate(() => (window as unknown as EditorWindow).__errors)

test.describe('Live edits', () => {

  test('adds every picker instrument to a playing song', async ({ livecode: { page } }) => {
    test.setTimeout(120_000)
    await startPlaying(page)

    const add = page.getByRole('button', { name: /add track/i })
    const dialog = page.getByRole('dialog', { name: /pick an instrument/i })
    await add.click()
    const names = (await dialog.getByRole('button').allInnerTexts()).filter(name => name !== '✕')
    await page.keyboard.press('Escape')
    expect(names.length).toBeGreaterThan(15)

    for (const name of names) {
      await add.click()
      await dialog.getByRole('button', { name, exact: true }).click()
      await page.waitForTimeout(200)
    }

    const before = await barCount(page)
    await expect.poll(() => barCount(page), { timeout: 10_000 }).toBeGreaterThan(before + 1)
    expect(await errors(page)).toEqual([])
    await expect(page.getByRole('slider', { name: /pan$/i })).toHaveCount(7 + names.length)
  })

  test('keeps playing through a broken edit', async ({ livecode: { page } }) => {
    await startPlaying(page)
    await page.evaluate(() => { (window as unknown as EditorWindow).__scoreEditor.setValue('const oops = (') })
    await page.keyboard.press('Control+Enter')
    await page.getByRole('button', { name: /run song/i }).click().catch(() => undefined)
    await expect.poll(async () => (await errors(page)).length, { timeout: 10_000 }).toBeGreaterThan(0)

    const before = await barCount(page)
    await expect.poll(() => barCount(page), { timeout: 10_000 }).toBeGreaterThan(before + 1)
  })

})
