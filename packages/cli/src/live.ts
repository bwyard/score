// live.ts — keep playing while the song changes.

import { webAudioBackend } from '@score/core'
import type { BackendContext } from '@score/core'
import type { SongDefinition } from '@score/dsl'
import { createScoreEngine } from './engine.js'
import type { ScoreEngine } from './engine.js'

const TAIL_MS = 8000

/** Hooks and overrides for {@link createLiveSession}. */
export type LiveSessionOptions = {
  /** Called when an engine takes over, before its first step. Attach listeners here. */
  readonly onEngine?: (engine: ScoreEngine, song: SongDefinition) => void
  /** Called with `true` when an edit is waiting for the next bar, and `false` when it lands. */
  readonly onPending?: (pending: boolean) => void
  /** Called with the seed when the first song loads, and again when an edit writes a different one. */
  readonly onSeed?: (seed: number) => void
  /** How long a replaced song's echoes may ring, in milliseconds. Default `8000`. */
  readonly tailMs?: number
  readonly createEngine?: typeof createScoreEngine
  readonly createContext?: (seed: number) => BackendContext
}

/** A playing song that can be replaced without stopping. */
export type LiveSession = {
  /** The engine playing now, or `null` before the first song loads. */
  readonly engine: ScoreEngine | null
  readonly playing: boolean
  /**
   * Load a song. While playing, it takes over at the start of the next bar after it is ready.
   * If several loads overlap, the last one wins. A song without a seed keeps the one already
   * playing, so an edit does not change the parts that use chance.
   *
   * @throws \{ScoreError\} If the song cannot be built. The current song keeps playing.
   */
  readonly load: (song: SongDefinition) => Promise<void>
  readonly play: () => void
  /** Stop at once, including echoes of replaced songs, and drop any waiting edit. */
  readonly stop: () => void
  readonly dispose: () => void
}

type Prepared = { readonly engine: ScoreEngine; readonly song: SongDefinition }

/**
 * Create a session for live coding: edits land on the bar with no gap.
 *
 * Each new version is built while the current one plays. At the next bar the new
 * engine starts at the exact audio time the old one hands over, at the same bar
 * number, so the song continues as if it had always been written that way.
 *
 * @param options - Listeners and overrides.
 * @returns A {@link LiveSession}.
 *
 * @example
 * ```ts
 * const session = createLiveSession()
 * await session.load(song)
 * session.play()
 * await session.load(editedSong) // heard from the next bar
 * ```
 */
export const createLiveSession = (options: LiveSessionOptions = {}): LiveSession => {
  const createEngine  = options.createEngine ?? createScoreEngine
  const createContext = options.createContext ?? ((seed: number) => webAudioBackend.createContext({ seed }))
  const tailMs        = options.tailMs ?? TAIL_MS

  // HARDWARE BOUNDARY: what is playing now, and what plays next.
  const state: {
    context: BackendContext | null
    current: ScoreEngine | null
    waiting: Prepared | null
    playing: boolean
    latest:  number
    seed:    number | null
  } = { context: null, current: null, waiting: null, playing: false, latest: 0, seed: null }

  const ringing = new Map<ScoreEngine, ReturnType<typeof setTimeout>>()

  const release = (engine: ScoreEngine): void => {
    clearTimeout(ringing.get(engine))
    ringing.delete(engine)
    engine.dispose()
  }

  const retire = (engine: ScoreEngine, at?: number): void => {
    engine.stop(at)
    ringing.set(engine, setTimeout(() => { release(engine) }, tailMs))
  }

  const setWaiting = (prepared: Prepared | null): void => {
    const previous = state.waiting
    if (previous === prepared) return
    state.waiting = prepared
    previous?.engine.dispose()
    options.onPending?.(prepared !== null)
  }

  const adopt = ({ engine, song }: Prepared, at?: number): void => {
    const previous = state.current
    state.current = engine
    engine.onBar(({ time, bar }) => {
      const next = state.waiting
      if (next === null || state.current !== engine) return
      state.waiting = null
      adopt(next, time)
      next.engine.start({ time, bar })
      options.onPending?.(false)
    })
    options.onEngine?.(engine, song)
    if (previous) retire(previous, at)
  }

  const stop = (): void => {
    setWaiting(null)
    state.latest += 1
    state.playing = false
    state.current?.stop()
    Array.from(ringing.keys()).forEach(release)
  }

  return {
    get engine()  { return state.current },
    get playing() { return state.playing },

    load: async edit => {
      const song = edit.autoSeed === true && state.seed !== null ? { ...edit, seed: state.seed } : edit
      state.latest += 1
      const request = state.latest
      state.context ??= createContext(song.seed)
      const engine = await createEngine(song, { context: state.context })
      if (request !== state.latest) {
        engine.dispose()
        return
      }
      if (song.seed !== state.seed) {
        state.seed = song.seed
        options.onSeed?.(song.seed)
      }
      if (state.playing) setWaiting({ engine, song })
      else adopt({ engine, song })
    },

    play: () => {
      if (state.playing || state.current === null) return
      state.playing = true
      state.current.start()
    },

    stop,

    dispose: () => {
      stop()
      state.current?.dispose()
      state.current = null
      state.context?.close().catch(() => {})
      state.context = null
    },
  }
}
