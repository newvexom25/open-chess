import { db, type CustomEngineRow } from '../db/db'
import { xboardWorkerSource } from './xboardAdapter'
import { NativeEngine } from './nativeEngine'

const MAX_ENGINE_BYTES = 12 * 1024 * 1024
const ENGINE_ID_PREFIX = 'custom-'
const NATIVE_ENGINE_PREFIX = 'native-engine://'

export type CustomEngineProtocol = 'uci' | 'xboard'
export type CustomEngineInput = { name: string; source: string; protocol?: CustomEngineProtocol }

function cleanName(name: string): string {
  const value = name.trim().slice(0, 48)
  if (!value) throw new Error('Give this engine a name.')
  return value
}

function validateSource(source: string, protocol: CustomEngineProtocol = 'uci'): string {
  const value = source.replace(/^\uFEFF/, '')
  if (!value.trim()) throw new Error('The engine file is empty.')
  if (new TextEncoder().encode(value).byteLength > MAX_ENGINE_BYTES) throw new Error('This engine is larger than the 12 MB single-file limit.')
  const looksCompatible = protocol === 'xboard'
    ? /\b(?:xboard|protover|feature)\b/i.test(value)
    : /\buci\b/i.test(value)
  if (!looksCompatible) throw new Error(protocol === 'xboard' ? 'This file does not look like an XBoard/CECP engine worker.' : 'This file does not look like a UCI engine worker.')
  return value
}

export async function addCustomEngine(input: CustomEngineInput): Promise<CustomEngineRow> {
  const row: CustomEngineRow = {
    id: crypto.randomUUID(),
    name: cleanName(input.name),
    source: validateSource(input.source, input.protocol),
    protocol: input.protocol === 'xboard' ? 'xboard' : 'uci',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  await db.customEngines.add(row)
  return row
}

async function saveNativeEngine(installed: { id: string; name: string }): Promise<CustomEngineRow> {
  const row: CustomEngineRow = {
    id: installed.id,
    name: cleanName(installed.name),
    source: NATIVE_ENGINE_PREFIX + installed.id,
    protocol: 'uci',
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
  try {
    await db.customEngines.add(row)
    return row
  } catch (error) {
    await NativeEngine.remove({ id: installed.id }).catch(() => undefined)
    throw error
  }
}

/** Native archive selection happens in Android so large files never cross the WebView bridge. */
export async function importNativeEngineArchive(): Promise<CustomEngineRow> {
  return saveNativeEngine(await NativeEngine.chooseArchive())
}

/** Download and install the official Stockfish 19 ARM64 package directly on the device. */
export async function installOfficialStockfish(): Promise<CustomEngineRow> {
  return saveNativeEngine(await NativeEngine.installOfficialStockfish())
}

export function isNativeEngine(engine: Pick<CustomEngineRow, 'source'>): boolean {
  return engine.source.startsWith(NATIVE_ENGINE_PREFIX)
}

export async function importCustomEngineFile(file: File, name = file.name.replace(/\.js$/i, ''), protocol: CustomEngineProtocol = 'uci') {
  if (!/\.js$/i.test(file.name)) throw new Error('Choose a self-contained JavaScript Worker engine (.js).')
  if (file.size > MAX_ENGINE_BYTES) throw new Error('This engine is larger than the 12 MB single-file limit.')
  return addCustomEngine({ name, source: await file.text(), protocol })
}

export async function importCustomEngineUrl(url: string, name: string, protocol: CustomEngineProtocol = 'uci') {
  let parsed: URL
  try { parsed = new URL(url) } catch { throw new Error('Enter a valid direct-download URL.') }
  if (parsed.protocol !== 'https:') throw new Error('Engine downloads must use HTTPS.')
  let response: Response
  try { response = await fetch(parsed.href) } catch { throw new Error('Download failed. The host must allow browser CORS requests.') }
  if (!response.ok) throw new Error(`Download failed (HTTP ${response.status}).`)
  const length = Number(response.headers.get('content-length') || 0)
  if (length > MAX_ENGINE_BYTES) throw new Error('This engine is larger than the 12 MB single-file limit.')
  return addCustomEngine({ name, source: await response.text(), protocol })
}

export async function saveCustomEngineAvatar(id: string, avatarImage: string | undefined) {
  if (avatarImage && (!/^data:image\/(png|jpeg|webp);base64,/i.test(avatarImage) || avatarImage.length > 900_000)) {
    throw new Error('Choose a PNG, JPEG or WebP image smaller than 650 KB.')
  }
  await db.customEngines.update(id, { avatarImage, updatedAt: Date.now() })
}

export async function renameCustomEngine(id: string, name: string) {
  await db.customEngines.update(id, { name: cleanName(name), updatedAt: Date.now() })
}

export async function removeCustomEngine(id: string) {
  const engine = await db.customEngines.get(id)
  if (engine && isNativeEngine(engine)) await NativeEngine.remove({ id })
  await db.customEngines.delete(id)
}

export function customEngineBotId(id: string) { return ENGINE_ID_PREFIX + id }
export function customEngineIdFromBotId(id: string) { return id.startsWith(ENGINE_ID_PREFIX) ? id.slice(ENGINE_ID_PREFIX.length) : null }

/** Each game gets its own Worker URL; native engine records use a private protocol URL instead. */
export function customEngineWorker(source: string, protocol: CustomEngineProtocol = 'uci'): { url: string; revoke: () => void } {
  if (source.startsWith(NATIVE_ENGINE_PREFIX)) return { url: source, revoke: () => undefined }
  const workerSource = protocol === 'xboard' ? xboardWorkerSource(source) : source
  const url = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }))
  return { url, revoke: () => URL.revokeObjectURL(url) }
}
