// What a part plays in each bar. Everything here is a function of the step, the bar and the seed.

import type { PartDescriptor } from '@score/dsl'
import { fast } from '@score/pattern'
import type { PatternInput } from '@score/sequencer'

const STEPS_PER_BAR = 16

type Pitch = string | number
type SongSettings = { readonly bpm: number; readonly seed: number }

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

const applied = (pattern: PatternInput, change: NonNullable<PartDescriptor['_applyFn']>, song: SongSettings): PatternInput =>
  (step, bar, seed) => {
    const { steps, place } = around(pattern, step, bar, seed)
    const changed = change(steps, { bar, bpm: song.bpm, steps: steps.length, seed: song.seed })
    return changed[place % changed.length] ?? 0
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
  const phased   = _phase  === undefined ? _pattern : startedAt(_pattern, _phase)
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
export const notesOf = ({ _notes = [], _mapNotesFn }: PartDescriptor, song: SongSettings) => (bar: number): ReadonlyArray<Pitch> =>
  _mapNotesFn === undefined
    ? _notes
    : _mapNotesFn([..._notes], { bar, bpm: song.bpm, steps: _notes.length, seed: song.seed })

const isRest = (value: Pitch | undefined): boolean => value === undefined || value === 0

const noteAt = (steps: ReadonlyArray<Pitch>, place: number, notes: ReadonlyArray<Pitch>): Pitch => {
  const value = steps[place]
  if (value === undefined || isRest(value)) return 0
  if (typeof value === 'string') return value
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
export const withNotes = (rhythm: PatternInput, notesIn: (bar: number) => ReadonlyArray<Pitch>, isSame: boolean): PatternInput<Pitch> =>
  Array.isArray(rhythm) && isSame
    ? rhythm.map((_, place) => noteAt(rhythm, place, notesIn(0)))
    : (step, bar, seed) => {
        const { steps, place } = around(rhythm, step, bar, seed)
        return noteAt(steps, place, notesIn(bar))
      }
