import type { BackendRenderContext, ScoreAudioContext, ScoreAudioNode } from '@score/core'
import { uid } from '@score/core'
import type { PercussionComponent } from './kick808.js'

/** A percussion voice that can be triggered and routed. */
export type PercussionVoice = Pick<PercussionComponent, 'type' | 'trigger'> & {
  readonly connect: (destination: ScoreAudioNode) => unknown
}

/** Options for {@link prerenderPercussion}. */
export type PrerenderOptions = {
  /** Longest tail to capture, in seconds. Trailing silence is trimmed. */
  readonly maxSeconds: number
  /** Number of renders to cycle through, so noise-based hits do not repeat exactly. Default `1`. */
  readonly variations?: number
  /** Seed for noise in the renders. Default `0`. */
  readonly seed?: number
}

/**
 * Render a percussion voice once and play it back from a buffer on every hit.
 *
 * A live voice builds a new node graph for each hit. This plays a single buffer
 * source per hit instead, which keeps high track counts within the audio budget.
 *
 * @param context - Backend audio context that plays the hits.
 * @param createVoice - Factory for the live voice. Called once per variation.
 * @param options - Tail length, number of variations and noise seed.
 * @returns A percussion component that sounds like the live voice.
 * @throws \{ScoreError\} If the voice cannot be created or rendered.
 *
 * @example
 * ```ts
 * const clap = await prerenderPercussion(context, target => createClap909(target), {
 *   maxSeconds: 1,
 *   variations: 4,
 * })
 * clap.connect(context.destination)
 * clap.trigger(context.currentTime)
 * ```
 */
export const prerenderPercussion = async (
  context: ScoreAudioContext,
  createVoice: (context: BackendRenderContext) => PercussionVoice,
  options: PrerenderOptions,
): Promise<PercussionComponent> => {
  const seed = options.seed ?? 0
  const variations = Math.max(1, Math.floor(options.variations ?? 1))

  const buffers = await Promise.all(
    Array.from({ length: variations }, (_, index) =>
      context.renderOffline({
        duration: options.maxSeconds,
        seed: seed + index,
        render: target => {
          const voice = createVoice(target)
          voice.connect(target.destination)
          voice.trigger(0)
        },
      }),
    ),
  )

  const output = context.createGain({ gain: 1 })
  // HARDWARE BOUNDARY: hit counter selects the next variation.
  const hits = { count: 0 }

  const trigger = (time?: number): void => {
    const buffer = buffers[hits.count % buffers.length]
    hits.count += 1
    if (!buffer) return
    const source = context.createBufferSource(buffer)
    source.connect(output)
    source.onended = () => {
      try { source.disconnect() } catch { /* already disconnected */ }
    }
    source.start(time ?? context.currentTime)
  }

  const disconnect = (): void => {
    try { output.disconnect() } catch { /* already disconnected */ }
  }

  const component: PercussionComponent = {
    id: uid('prerendered'),
    type: 'prerendered',
    trigger,
    connect: (destination: ScoreAudioNode) => {
      output.connect(destination)
      return component
    },
    disconnect: () => {
      disconnect()
      return component
    },
    dispose: disconnect,
  }

  return component
}
