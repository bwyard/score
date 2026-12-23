import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { BackendContext } from '@score/core'
import type { SongDefinition } from '@score/dsl'
import { createTransport, createStepSequencer } from '@score/sequencer'
import type { ScoreEngine } from '../src/engine.js'
import { createLiveSession } from '../src/live.js'

const STEP = 60 / 120 / 4

type Hit = { readonly song: string; readonly step: number; readonly time: number }

const setup = (buildMs: Readonly<Record<string, number>> = {}) => {
  const context = { currentTime: 0, close: vi.fn(() => Promise.resolve()) }
  const hits: Hit[] = []
  const disposed: string[] = []
  const pending: boolean[] = []
  const stops: (number | undefined)[] = []

  const createEngine = async (song: SongDefinition): Promise<ScoreEngine> => {
    const name = String(song.seed)
    await new Promise(resolve => setTimeout(resolve, buildMs[name] ?? 0))
    if (name === '666') throw new Error('cannot build')
    const transport = createTransport(context, { bpm: 120 })
    createStepSequencer(transport, { pattern: Array.from({ length: 32 }, () => 1) }, (_v, step, { time }) => {
      hits.push({ song: name, step, time })
    })
    return {
      start: from => { if (from) transport.seek(from.bar); transport.play(from?.time) },
      stop: at => { stops.push(at); transport.stop() },
      dispose: () => { disposed.push(name); transport.dispose() },
      onBar: callback => { transport.onBar(callback) },
    } as ScoreEngine
  }

  const session = createLiveSession({
    createEngine,
    createContext: () => context as unknown as BackendContext,
    onPending: value => { pending.push(value) },
  })

  const run = async (seconds: number) => {
    for (const _ of Array.from({ length: Math.round(seconds / 0.025) })) {
      context.currentTime += 0.025
      await vi.advanceTimersByTimeAsync(25)
    }
  }
  const load = async (seed: number) => {
    const loading = session.load({ seed } as SongDefinition)
    await run(0.05)
    return loading
  }
  return { session, hits, disposed, pending, stops, context, run, load }
}

describe('createLiveSession', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('swaps on the bar without dropping, doubling or shifting a step', async () => {
    const { session, hits, run, load } = setup()
    await load(1)
    session.play()
    await run(2.5)
    await load(2)
    await run(4)

    const start = hits[0]?.time ?? NaN
    hits.forEach(({ time, step }, i) => {
      expect(time).toBeCloseTo(start + i * STEP, 6)
      expect(step).toBe(i % 32)
    })
    const swap = hits.findIndex(({ song }) => song === '2')
    expect(swap).toBe(32)
    expect(hits.slice(swap).every(({ song }) => song === '2')).toBe(true)
  })

  describe('the seed', () => {
    const auto = (seed: number) => ({ seed, autoSeed: true }) as SongDefinition
    const open = () => {
      const seeds: number[] = []
      const played: number[] = []
      const session = createLiveSession({
        createEngine: song => {
          if (song.seed === 666) return Promise.reject(new Error('cannot build'))
          return Promise.resolve({ start: vi.fn(), stop: vi.fn(), dispose: vi.fn(), onBar: vi.fn() } as unknown as ScoreEngine)
        },
        createContext: () => ({ close: () => Promise.resolve() }) as unknown as BackendContext,
        onEngine: (_engine, song) => { played.push(song.seed) },
        onSeed: seed => { seeds.push(seed) },
      })
      return { session, seeds, played }
    }

    it('stays the same through edits when the song does not choose one', async () => {
      const { session, seeds, played } = open()
      await session.load(auto(1))
      await session.load(auto(2))
      expect(played).toEqual([1, 1])
      expect(seeds).toEqual([1])
    })

    it('follows the one written in the song, and is kept when that is removed', async () => {
      const { session, seeds, played } = open()
      await session.load(auto(1))
      await session.load({ seed: 9 } as SongDefinition)
      await session.load(auto(3))
      expect(played).toEqual([1, 9, 9])
      expect(seeds).toEqual([1, 9])
    })

    it('does not change when an edit cannot be built', async () => {
      const { session, seeds, played } = open()
      await session.load(auto(1))
      await expect(session.load({ seed: 666 } as SongDefinition)).rejects.toThrow('cannot build')
      await session.load(auto(3))
      expect(played).toEqual([1, 1])
      expect(seeds).toEqual([1])
    })
  })

  it('keeps the current song in time when an edit takes longer than a bar to build', async () => {
    const { session, hits, run, load } = setup({ 2: 3000 })
    await load(1)
    session.play()
    await run(0.5)
    const loading = session.load({ seed: 2 } as SongDefinition)
    await run(7)
    await loading
    const start = hits[0]?.time ?? NaN
    hits.forEach(({ time }, i) => { expect(time).toBeCloseTo(start + i * STEP, 6) })
    expect(hits.at(-1)?.song).toBe('2')
  })

  it('keeps playing when an edit cannot be built', async () => {
    const { session, hits, run } = setup()
    const first = session.load({ seed: 1 } as SongDefinition)
    await run(0.05)
    await first
    session.play()
    const failed = expect(session.load({ seed: 666 } as SongDefinition)).rejects.toThrow('cannot build')
    await run(4)
    await failed
    expect(hits.length).toBeGreaterThan(30)
    expect(hits.every(({ song }) => song === '1')).toBe(true)
  })

  it('plays only the last of several quick edits', async () => {
    const { session, hits, disposed, run, load } = setup({ 2: 500 })
    await load(1)
    session.play()
    const slow = session.load({ seed: 2 } as SongDefinition)
    await load(3)
    await run(4)
    await slow
    expect(new Set(hits.map(({ song }) => song))).toEqual(new Set(['1', '3']))
    expect(disposed).toContain('2')
  })

  it('lets the replaced song ring, then frees it', async () => {
    const { session, disposed, run, load } = setup()
    await load(1)
    session.play()
    await load(2)
    await run(3)
    expect(disposed).toEqual([])
    await run(9)
    expect(disposed).toEqual(['1'])
  })

  it('stops the replaced song at the time the new one starts', async () => {
    const { session, hits, stops, run, load } = setup()
    await load(1)
    session.play()
    await load(2)
    await run(4)
    expect(stops).toEqual([hits.find(({ song }) => song === '2')?.time])
  })

  it('reports when an edit is waiting and when it lands', async () => {
    const { session, pending, run, load } = setup()
    await load(1)
    session.play()
    await load(2)
    expect(pending).toEqual([true])
    await run(3)
    expect(pending).toEqual([true, false])
  })

  it('stops at once and drops a waiting edit', async () => {
    const { session, hits, pending, run, load } = setup()
    await load(1)
    session.play()
    await load(2)
    session.stop()
    const count = hits.length
    await run(4)
    expect(hits).toHaveLength(count)
    expect(pending).toEqual([true, false])
    expect(session.playing).toBe(false)
  })
})
