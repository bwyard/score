import { resolve } from 'node:path'
import { existsSync, watch as fsWatch } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { ScoreError } from '@score/core'
import type { SongDefinition } from '@score/dsl'
import { createLiveSession } from '../live.js'
import { validateSongFile } from '../validator/SongValidator.js'
import { validateSongExport } from '../validator/SongExportValidator.js'
import { parseFlags } from '../flags.js'

const GREEN  = '\x1b[32m'
const YELLOW = '\x1b[33m'
const RED    = '\x1b[31m'
const CYAN   = '\x1b[36m'
const RESET  = '\x1b[0m'

const SAVE_SETTLE_MS = 50

const log   = (msg: string): void => { console.log(`${GREEN}Score:${RESET} ${msg}`) }
const warn  = (msg: string): void => { console.log(`${YELLOW}Score:${RESET} ${msg}`) }
const error = (msg: string): void => { console.error(`${RED}Score:${RESET} ${msg}`) }

const loadSong = async (resolved: string, version: number, trust: boolean): Promise<SongDefinition> => {
  if (!trust) {
    validateSongFile(resolved)
  }

  const url = version === 0
    ? pathToFileURL(resolved).href
    : pathToFileURL(resolved).href + '?edit=' + String(version)
  const mod = await import(url) as Record<string, unknown>
  const raw: unknown = mod['default']
  if (!raw || typeof raw !== 'object') {
    throw ScoreError('Song file must have a default export', {
      received: typeof raw,
      fix: 'Add: export default Song({ bpm: 140, tracks: [...] })',
      docs: 'https://score.dev/docs/dsl/song',
    })
  }

  validateSongExport(raw)

  const song = raw as SongDefinition
  if (!song.bpm || song.bpm <= 0) {
    throw ScoreError('Song must have a valid bpm', {
      received: song.bpm,
      fix: 'Song({ bpm: 140, ... }) — bpm must be a positive number',
      docs: 'https://score.dev/docs/dsl/song',
    })
  }
  return song
}

const logSong = (song: SongDefinition): void => {
  const keyStr   = song.key   ? ` — ${song.key}`   : ''
  const genreStr = song.genre ? ` — ${song.genre}` : ''
  log(`Playing — ${CYAN}${String(song.bpm)} BPM${RESET}${keyStr}${genreStr}`)
  if (song.arrangement.length > 0) {
    const sections = song.arrangement
      .map((s) => `${s.sectionType}(${String(s.bars)}b)`)
      .join(' → ')
    log(`Arrangement — ${sections}`)
  }
  log(`${String(song.tracks.length)} track(s) loaded`)
}

const printUsage = (): void => {
  console.log('Score play — play a song file\n')
  console.log('Usage:')
  console.log('  score play <song.js> [options]\n')
  console.log('Options:')
  console.log('  -w, --watch   Hot-reload on every file save')
  console.log('  -t, --trust   Skip AST security scan (faster for trusted files)')
  console.log('  -h, --help    Show this help')
}

export const play = async (args: string[]): Promise<void> => {
  const { values, positionals } = parseFlags(args, {
    watch: { type: 'boolean', short: 'w', default: false },
    trust: { type: 'boolean', short: 't', default: false },
  }, printUsage)

  const watch = values['watch'] === true
  const trust = values['trust'] === true
  const filePath = positionals[0]

  if (!filePath) {
    throw ScoreError('No song file specified', {
      received: undefined,
      fix: 'Usage: score play <song.js>',
      docs: 'https://score.dev/docs/cli/play',
    })
  }

  const resolved = resolve(process.cwd(), filePath.replace(/\\/g, '/'))
  if (!existsSync(resolved)) {
    throw ScoreError(`Song file not found: ${filePath}`, {
      received: resolved,
      fix: 'Check the file path and try again',
      docs: 'https://score.dev/docs/cli/play',
    })
  }

  const song = await loadSong(resolved, 0, trust)
  logSong(song)

  const session = createLiveSession({
    onPending: pending => { if (pending) log('Edit ready — plays from the next bar') },
    onSeed: seed => { log(`Seed ${String(seed)} — add seed: ${String(seed)} to the song to hear it like this again`) },
  })
  await session.load(song)
  session.play()
  log(`Audio running — ${CYAN}${String(song.bpm)} BPM${RESET} — Press Ctrl+C to stop${watch ? ` ${YELLOW}(watch mode)${RESET}` : ''}`)

  const keepAlive = setInterval(() => {}, 1000)

  const cleanup = (): void => {
    clearInterval(keepAlive)
    session.dispose()
    log('Stopped')
    process.exit(0)
  }

  if (watch) {
    const reload: { version: number; timer: ReturnType<typeof setTimeout> | undefined } = { version: 0, timer: undefined }

    const reloadSong = async (): Promise<void> => {
      reload.version += 1
      try {
        await session.load(await loadSong(resolved, reload.version, trust))
      } catch (err: unknown) {
        error(`Reload failed — ${err instanceof Error ? err.message : String(err)}`)
        warn('Keeping last good version')
      }
    }

    // Editors often write a file in several steps, so wait for the last one.
    fsWatch(resolved, () => {
      clearTimeout(reload.timer)
      reload.timer = setTimeout(() => { void reloadSong() }, SAVE_SETTLE_MS)
    })
  }

  process.once('SIGINT', cleanup)
  process.once('SIGTERM', cleanup)
}
