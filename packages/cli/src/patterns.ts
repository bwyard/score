// What a part plays in each bar. Everything here is a function of the step, the bar and the seed.

import { createScoreError } from '@score/core'
import type { PartDescriptor } from '@score/dsl'
import { fast } from '@score/pattern'
import type { PatternInput } from '@score/sequencer'

const STEPS_PER_BAR = 16

type Pitch = string | number
type SongSettings = { readonly bpm: number; readonly seed: number }
type InBar<T> = (bar: number) => ReadonlyArray<T>

const checked = (word: string, given: unknown): ReadonlyArray<unknown> => {
  if (!Array.isArray(given)) throw createScoreError(`${word} has to give back a list, and gave ${String(given)}`)
  return given as ReadonlyArray<unknown>
}

/** Remembers what it gave last. */
const lastOf = <K, T>(work: (key: K) => T): ((key: K) => T) => {
  const last: { known: { readonly key: K; readonly value: T } | undefined } = { known: undefined }
  return key => {
    if (last.known === undefined || last.known.key !== key) last.known = { key, value: work(key) }
    return last.known.value
  }
}

/**
 * Run a function of the song so that a mistake in it cannot stop the music. It is tried now, while the song before it
 * still plays. If it fails in a later bar, that bar plays as if the function were not there.
 */
const careful = <K, T>(word: string, first: K, change: (key: K) => T, unchanged: (key: K) => T): ((key: K) => T) => {
  change(first)
  const said = { already: false }
  return key => {
    try {
      return change(key)
    } catch (error) {
      if (!said.already) console.error(`[score-engine] ${word} went wrong, so its bar plays without it: ${error instanceof Error ? error.message : String(error)}`)
      said.already = true
      return unchanged(key)
    }
  }
}

/** A pattern that is a function, with a rest where it fails. */
const written = (pattern: PatternInput, seed: number): PatternInput => {
  if (Array.isArray(pattern)) return pattern
  type At = { readonly step: number; readonly bar: number; readonly seed?: number }
  const play = careful<At, number>('A pattern', { step: 0, bar: 0, seed }, at => pattern(at.step, at.bar, at.seed), () => 0)
  return (step, bar, given) => play({ step, bar, ...(given === undefined ? {} : { seed: given }) })
}

/** The steps of a pattern around one step of a bar, and which of them it is. */
const around = (pattern: PatternInput, step: number, bar: number, seed?: number): { readonly steps: number[]; readonly place: number } =>
  Array.isArray(pattern)
    ? { steps: [...pattern], place: (bar * STEPS_PER_BAR + step) % pattern.length }
    : { steps: Array.from({ length: STEPS_PER_BAR }, (_, i) => pattern(i, bar, seed)), place: step % STEPS_PER_BAR }

const startedAt = (pattern: PatternInput, phase: number): PatternInput => {
  const later = (length: number): number => ((Math.round(phase * length) % length) + length) % length
  if (!Array.isArray(pattern)) {
    return (step, bar, seed) => {
      const { steps, place } = around(pattern, step, bar, seed)
      return steps[(place + later(steps.length)) % steps.length] ?? 0
    }
  }
  if (pattern.length === 0) return pattern
  const first = later(pattern.length)
  return [...pattern.slice(first), ...pattern.slice(0, first)]
}

const applied = (pattern: PatternInput, change: NonNullable<PartDescriptor['_applyFn']>, { bpm, seed }: SongSettings): PatternInput => {
  const stepsIn: InBar<number> = bar => around(pattern, 0, bar, seed).steps
  const changedIn = lastOf(careful<number, ReadonlyArray<number>>('.apply()', 0, bar => {
    const steps = [...stepsIn(bar)]
    return checked('.apply()', change(steps, { bar, bpm, steps: steps.length, seed })) as ReadonlyArray<number>
  }, stepsIn))
  return (step, bar) => {
    const changed = changedIn(bar)
    const place = Array.isArray(pattern) ? (bar * STEPS_PER_BAR + step) % pattern.length : step % STEPS_PER_BAR
    return changed[place % changed.length] ?? 0
  }
}

/**
 * What `.every()` does to the pattern of a part.
 *
 * @param part - The part.
 * @param pattern - The pattern it plays, if it has one of its own.
 * @param song - Tempo of the song and seed of the part.
 * @returns The change and how often it comes, or nothing without `.every()`.
 *
 * @example
 * ```ts
 * everyOf(Kick(4).every(4, steps => steps.reverse()), [1, 0], { bpm: 120, seed: 1 })
 * ```
 */
export const everyOf = ({ _every }: PartDescriptor, pattern: PatternInput<Pitch> | undefined, { seed }: SongSettings) => {
  if (_every === undefined) return undefined
  const steps = around((pattern ?? [1]) as PatternInput, 0, 0, seed).steps
  const transform = careful<ReadonlyArray<number>, ReadonlyArray<number>>('.every()', steps, now => checked('.every()', _every.fn([...now])) as ReadonlyArray<number>, now => now)
  return { n: _every.n, transform: (now: number[]): number[] => [...transform(now)] }
}

/**
 * The rhythm of a part, after `.phase()`, `.repeat()` and `.apply()`.
 *
 * @param part - The part.
 * @param song - Tempo of the song and seed of the part, which `.apply()` gets.
 * @returns The pattern, or nothing when the part has none.
 *
 * @example
 * ```ts
 * rhythmOf(Kick(1).phase(0.25), { bpm: 120, seed: 1 })
 * ```
 */
export const rhythmOf = ({ _pattern, _phase, _repeat, _applyFn }: PartDescriptor, song: SongSettings): PatternInput | undefined => {
  if (_pattern === undefined) return undefined
  const own      = written(_pattern, song.seed)
  const phased   = _phase  === undefined ? own      : startedAt(own, _phase)
  const repeated = _repeat === undefined ? phased   : fast(_repeat, phased)
  return _applyFn === undefined ? repeated : applied(repeated, _applyFn, song)
}

/**
 * The notes of a part in some bar, after `.mapNotes()`.
 *
 * @param part - The part.
 * @param song - Tempo of the song and seed of the part, which `.mapNotes()` gets.
 * @returns A function from the bar to its notes.
 *
 * @example
 * ```ts
 * notesOf(Pad('A3'), { bpm: 120, seed: 1 })(0) // ['A3']
 * ```
 */
export const notesOf = ({ _notes = [], _mapNotesFn }: PartDescriptor, { bpm, seed }: SongSettings): InBar<Pitch> =>
  _mapNotesFn === undefined
    ? () => _notes
    : lastOf(careful<number, ReadonlyArray<Pitch>>('.mapNotes()', 0,
        bar => checked('.mapNotes()', _mapNotesFn([..._notes], { bar, bpm, steps: _notes.length, seed })) as ReadonlyArray<Pitch>,
        () => _notes))

/**
 * Notes one after another, for a part that has no rhythm.
 *
 * @param notesIn - The notes of each bar.
 * @returns The pattern, with rests in a bar without notes.
 *
 * @example
 * ```ts
 * oneByOne(() => ['C3', 'E3'])(3, 0) // 'E3'
 * ```
 */
export const oneByOne = (notesIn: InBar<Pitch>) => (step: number, bar: number): Pitch => {
  const notes = notesIn(bar)
  return notes[(bar * STEPS_PER_BAR + step) % notes.length] ?? 0
}

const isRest = (value: Pitch | undefined): boolean => value === undefined || value === 0

const noteAt = (steps: ReadonlyArray<Pitch>, place: number, notes: ReadonlyArray<Pitch>): Pitch => {
  const value = steps[place]
  if (value === undefined || isRest(value)) return 0
  if (typeof value === 'string') return value
  if (notes.length === 0) return 0
  const hitsBefore = steps.slice(0, place).filter(step => !isRest(step)).length
  return notes[hitsBefore % notes.length] ?? value
}

/**
 * Give each hit of a rhythm its note, taking the notes in turn from the start of the pattern.
 *
 * @param rhythm - Hits and rests.
 * @param notesIn - The notes of each bar.
 * @param isSame - True when every bar has the same notes, so a written pattern stays one.
 * @returns The rhythm with notes for its hits.
 *
 * @example
 * ```ts
 * withNotes([1, 0, 1, 0], () => ['A2', 'C3'], true) // ['A2', 0, 'C3', 0]
 * ```
 */
export const withNotes = (rhythm: PatternInput, notesIn: InBar<Pitch>, isSame: boolean): PatternInput<Pitch> =>
  Array.isArray(rhythm) && isSame
    ? rhythm.map((_, place) => noteAt(rhythm, place, notesIn(0)))
    : (step, bar, seed) => {
        const { steps, place } = around(rhythm, step, bar, seed)
        return noteAt(steps, place, notesIn(bar))
      }
