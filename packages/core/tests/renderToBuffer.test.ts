import { describe, it, expect } from 'vitest'
import { renderToBuffer } from '../src/backend/web-audio.js'

const fakeContext = (returned: string | null, delivered: string) => {
  const context: {
    oncomplete: ((event: { renderedBuffer: string }) => void) | null
    startRendering: () => Promise<string | null>
  } = {
    oncomplete: null,
    startRendering: () => {
      setTimeout(() => { context.oncomplete?.({ renderedBuffer: delivered }) }, 5)
      return Promise.resolve(returned)
    },
  }
  return context
}

describe('renderToBuffer', () => {
  it('returns the rendered buffer', async () => {
    await expect(renderToBuffer(fakeContext('buffer', 'late'))).resolves.toBe('buffer')
  })

  it('waits for the complete event when rendering resolves without a buffer', async () => {
    await expect(renderToBuffer(fakeContext(null, 'buffer'))).resolves.toBe('buffer')
  })
})
