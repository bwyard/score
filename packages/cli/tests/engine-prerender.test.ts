import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { webAudioBackend } from '@score/core'
import type { BackendContext, RenderedBuffer } from '@score/core'
import { Song, Kick808, Clap909, Snare, HiHat, Synth } from '@score/dsl'
import { createScoreEngine } from '../src/engine.js'

type RenderOptions = Parameters<BackendContext['renderOffline']>[0]
type Render = { readonly options: RenderOptions; readonly result: Promise<RenderedBuffer> }

const realCreateContext = webAudioBackend.createContext.bind(webAudioBackend)
const renders: Render[] = []

beforeEach(() => {
  renders.length = 0
  vi.spyOn(webAudioBackend, 'createContext').mockImplementation(() => {
    const context = realCreateContext({ offline: { length: 44100 } })
    const renderOffline: BackendContext['renderOffline'] = options => {
      const result = context.renderOffline(options)
      renders.push({ options, result })
      return result
    }
    return Object.defineProperties({}, {
      ...Object.getOwnPropertyDescriptors(context),
      renderOffline: { value: renderOffline, enumerable: true },
    }) as BackendContext
  })
})
afterEach(() => { vi.restoreAllMocks() })

describe('engine percussion pre-rendering', () => {
  it('renders a tonal drum once and a noise drum four times', async () => {
    await createScoreEngine(Song(128, [Kick808(4)]))
    expect(renders.length).toBe(1)
    renders.length = 0
    await createScoreEngine(Song(128, [Clap909(2)]))
    expect(renders.length).toBe(4)
  })

  it('finishes every render before the engine is ready, and none are silent', async () => {
    await createScoreEngine(Song(128, [Kick808(4), Clap909(2), Snare(2), HiHat(8)]))
    const buffers = await Promise.all(renders.map(({ result }) => result))
    expect(buffers.length).toBeGreaterThan(0)
    buffers.forEach(buffer => { expect(buffer.peak).toBeGreaterThan(0.01) })
  })

  it('gives each noise render its own seed, derived from the song seed', async () => {
    const seedsFor = async (seed: number): Promise<ReadonlyArray<number | undefined>> => {
      renders.length = 0
      await createScoreEngine({ ...Song(128, [Clap909(2), Clap909(2)]), seed })
      return renders.map(({ options }) => options.seed)
    }
    const first = await seedsFor(5)
    expect(new Set(first).size).toBe(8)
    expect(await seedsFor(5)).toEqual(first)
    expect(await seedsFor(6)).not.toEqual(first)
  })

  it('leaves room for long decays', async () => {
    await createScoreEngine(Song(128, [Kick808(4).decay(5)]))
    expect(renders[0]?.options.duration).toBeGreaterThan(5)
  })

  it('does not pre-render melodic tracks', async () => {
    await createScoreEngine(Song(128, [Synth({ wave: 'sawtooth' })]))
    expect(renders.length).toBe(0)
  })
})
