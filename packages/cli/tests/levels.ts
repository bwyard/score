import type { SongDefinition } from '@score/dsl'
import { renderSong } from '../src/renderer.js'

const SAMPLE_RATE = 22050
const LEAD_SECONDS = 0.01

const rms = (samples: Float32Array): number =>
  Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / Math.max(1, samples.length))

/** Render a song and give the loudness (RMS) of each bar on each side. */
export const sidesPerBar = async (song: SongDefinition, bars: number): Promise<ReadonlyArray<readonly [number, number]>> => {
  const rendered = await renderSong(song, { bars, sampleRate: SAMPLE_RATE })
  const length = Math.round((240 / song.bpm) * SAMPLE_RATE)
  const start = Math.round(LEAD_SECONDS * SAMPLE_RATE)
  const level = (side: number, bar: number): number =>
    rms(rendered.getChannelData(side).slice(start + bar * length, start + (bar + 1) * length))
  return Array.from({ length: bars }, (_, bar) => [level(0, bar), level(1, bar)] as const)
}

/** Render a song and give the loudness (RMS) of each bar. */
export const levels = async (song: SongDefinition, bars: number): Promise<ReadonlyArray<number>> =>
  (await sidesPerBar(song, bars)).map(([left]) => left)
