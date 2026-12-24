// Offline renderer — plays a song into a buffer instead of a device.
// It runs the same engine as live playback, so an export sounds like what was heard.

import { createOfflineContext } from '@score/core'
import type { SongDefinition } from '@score/dsl'
import { createScoreEngine } from './engine.js'

const STEPS_PER_BAR = 16
const LEAD_TIME     = 0.01  // small offset so first event doesn't clip at t=0
const TAIL_SEC      = 0.5   // render a little past the last note for release tails

// ── WAV encoder ───────────────────────────────────────────────────────────────

/**
 * Encode a rendered audio buffer as a 16-bit PCM WAV binary.
 *
 * @param rendered    - Rendered buffer from `startRendering`.
 * @returns `Buffer` containing a valid WAV file.
 */
export const encodeWav = (rendered: {
  length: number
  sampleRate: number
  numberOfChannels: number
  getChannelData: (channel: number) => Float32Array
}): Buffer => {
  const channels    = rendered.numberOfChannels
  const sampleRate  = rendered.sampleRate
  const numSamples  = rendered.length
  const bitsPerSample = 16
  const blockAlign  = channels * Math.ceil(bitsPerSample / 8)
  const byteRate    = sampleRate * blockAlign
  const dataSize    = numSamples * blockAlign

  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + dataSize, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)          // PCM format
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(byteRate, 28)
  header.writeUInt16LE(blockAlign, 32)
  header.writeUInt16LE(bitsPerSample, 34)
  header.write('data', 36)
  header.writeUInt32LE(dataSize, 40)

  const pcm = Buffer.alloc(dataSize)
  const channelData = Array.from({ length: channels }, (_: unknown, c: number) =>
    rendered.getChannelData(c),
  )
  for (let i = 0; i < numSamples; i++) {
    for (let c = 0; c < channels; c++) {
      const sample   = Math.max(-1, Math.min(1, channelData[c]?.[i] ?? 0))
      const intSample = Math.round(sample * 32767)
      pcm.writeInt16LE(intSample, (i * channels + c) * 2)
    }
  }

  return Buffer.concat([header, pcm])
}

// ── Render ────────────────────────────────────────────────────────────────────

export type RenderOptions = {
  /** Override total bars to render. Default: arrangement length, or 8 if no arrangement. */
  readonly bars?: number
  /** Output sample rate. Default: 44100. */
  readonly sampleRate?: number
  /** Output channel count. Default: 2. */
  readonly channels?: number
}

/**
 * Render a {@link SongDefinition} to an audio buffer using offline processing.
 *
 * Every step is scheduled up front by the engine that plays songs live, then rendered.
 *
 * @param song    - Compiled song descriptor.
 * @param options - Render configuration.
 * @returns Rendered audio buffer ready for WAV encoding via {@link encodeWav}.
 *
 * @example
 * ```ts
 * const song = await loadSong('./my-track.js')
 * const buffer = await renderSong(song, { bars: 8 })
 * const wav = encodeWav(buffer)
 * writeFileSync('./my-track.wav', wav)
 * ```
 */
export const renderSong = async (
  song: SongDefinition,
  options: RenderOptions = {},
): Promise<{
  length: number
  sampleRate: number
  numberOfChannels: number
  getChannelData: (channel: number) => Float32Array
}> => {
  const sampleRate = options.sampleRate ?? 44100
  const channels   = options.channels   ?? 2

  const arrangementBars = song.arrangement.reduce((sum, s) => sum + s.bars, 0)
  const totalBars  = options.bars ?? (arrangementBars > 0 ? arrangementBars : 8)
  const stepSec    = 60 / song.bpm / 4  // 16th note duration
  const totalSteps = totalBars * STEPS_PER_BAR
  const durationSec = totalSteps * stepSec + TAIL_SEC
  const length     = Math.ceil(durationSec * sampleRate)

  const context = createOfflineContext({ length, sampleRate, numberOfChannels: channels })
  const end     = LEAD_TIME + totalSteps * stepSec
  // Half a step short of the end: the step after the last bar is not part of the song.
  const engine  = await createScoreEngine(song, { context, aheadSeconds: end - stepSec / 2 })

  engine.start({ time: LEAD_TIME, bar: 0 })
  engine.stop(end)
  const rendered = await context.startRendering()
  engine.dispose()
  return rendered
}
