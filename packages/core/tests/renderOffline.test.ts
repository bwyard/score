import { describe, it, expect } from 'vitest'
import { webAudioBackend } from '../src/backend/web-audio.js'
import type { BackendContext, BackendRenderContext } from '../src/backend/types.js'

const makeContext = (): BackendContext => webAudioBackend.createContext({ offline: { length: 44100 } })

const beep = (seconds: number) => (context: BackendRenderContext): void => {
  const osc = context.createOscillator({ frequency: 440 })
  osc.connect(context.destination)
  osc.start(0)
  osc.stop(seconds)
}

const hiss = (context: BackendRenderContext): void => {
  const noise = context.createNoise({ type: 'white' })
  noise.connect(context.destination)
  noise.start(0)
  noise.stop(0.1)
}

describe('renderOffline', () => {
  it('renders to a buffer at the context sample rate', async () => {
    const context = makeContext()
    const buffer = await context.renderOffline({ duration: 0.5, render: beep(0.5) })
    expect(buffer.sampleRate).toBe(context.sampleRate)
    expect(buffer.duration).toBeCloseTo(0.5, 2)
    expect(buffer.peak).toBeGreaterThan(0.9)
  })

  it('trims trailing silence', async () => {
    const buffer = await makeContext().renderOffline({ duration: 2, render: beep(0.25) })
    expect(buffer.duration).toBeGreaterThan(0.24)
    expect(buffer.duration).toBeLessThan(0.27)
  })

  it('returns a playable buffer when nothing makes sound', async () => {
    const buffer = await makeContext().renderOffline({ duration: 0.5, render: () => {} })
    expect(buffer.length).toBeGreaterThan(0)
    expect(buffer.peak).toBe(0)
  })

  it('gives the same noise for the same seed and different noise for another', async () => {
    const context = makeContext()
    const peakFor = async (seed: number): Promise<number> =>
      (await context.renderOffline({ duration: 0.2, seed, render: hiss })).peak
    expect(await peakFor(1)).toBe(await peakFor(1))
    expect(await peakFor(1)).not.toBe(await peakFor(2))
  })

  it('rejects when the render callback throws', async () => {
    const failing = (): void => { throw new Error('bad voice') }
    await expect(makeContext().renderOffline({ duration: 0.1, render: failing })).rejects.toThrow('bad voice')
  })
})
