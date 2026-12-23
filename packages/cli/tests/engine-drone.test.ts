import { describe, expect, it } from 'vitest'
import { createOfflineContext } from '@score/core'
import { Song, Theremin } from '@score/dsl'
import { createScoreEngine } from '../src/engine.js'

const SAMPLE_RATE = 44100
const HANDOVER = 0.5

describe('a theremin through an edit', () => {
  it('sounds right up to the bar line where the new song takes over', async () => {
    const context = createOfflineContext({ length: SAMPLE_RATE, sampleRate: SAMPLE_RATE })
    const song = Song({ bpm: 120, seed: 1, tracks: [Theremin({ note: 'A4' })] })
    const before = await createScoreEngine(song, { context })
    const after = await createScoreEngine(song, { context })

    before.start()
    before.stop(HANDOVER)
    after.start({ time: HANDOVER, bar: 1 })

    const samples = (await context.startRendering()).getChannelData(0)
    const peakAt = (seconds: number): number =>
      samples.slice(seconds * SAMPLE_RATE, (seconds + 0.02) * SAMPLE_RATE).reduce((max, x) => Math.max(max, Math.abs(x)), 0)
    const steady = peakAt(0.3)
    expect(steady).toBeGreaterThan(0.01)
    ;[0.4, 0.44, 0.48, 0.52, 0.56].forEach(time => {
      expect(peakAt(time), `at ${String(time)} s`).toBeGreaterThan(steady / 2)
    })
    before.dispose()
    after.dispose()
  })
})
