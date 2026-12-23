/**
 * A UCI engine transport shared by browser Workers and native Android processes.
 * Once a transport crashes or is terminated, every pending wait rejects.
 */
import { NativeEngine } from './nativeEngine'

export function normalizeUciLine(data: unknown): string {
  return (typeof data === 'string' ? data : String(data)).trim()
}

type WorkerTransport = {
  onmessage: ((event: MessageEvent) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  onmessageerror: (() => void) | null
  postMessage(message: unknown): void
  terminate(): void
}

/** Worker-compatible facade over the Capacitor native-process plugin. */
class NativeEngineWorker implements WorkerTransport {
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: ErrorEvent) => void) | null = null
  onmessageerror: (() => void) | null = null
  private closed = false
  private listener?: { remove: () => Promise<void> }
  private ready: Promise<void>
  private readonly sessionId = crypto.randomUUID()

  constructor(private readonly id: string, name: string) {
    this.ready = (async () => {
      this.listener = await NativeEngine.addListener('line', (event) => {
        if (event.id !== this.sessionId || this.closed) return
        if (event.line !== undefined) this.onmessage?.({ data: event.line } as MessageEvent)
        if (event.exit && !this.closed) this.onerror?.({ message: `${name} process exited unexpectedly`, preventDefault() {} } as ErrorEvent)
      })
      await NativeEngine.start({ id: this.sessionId, engineId: this.id })
    })().catch((cause: unknown) => {
      if (this.closed) return
      const message = cause instanceof Error ? cause.message : String(cause)
      this.onerror?.({ message, preventDefault() {} } as ErrorEvent)
    })
  }

  postMessage(message: unknown) {
    if (this.closed) throw new Error('Native engine has stopped')
    void this.ready.then(() => NativeEngine.send({ id: this.sessionId, command: String(message) })).catch((cause: unknown) => {
      if (this.closed) return
      const message = cause instanceof Error ? cause.message : String(cause)
      this.onerror?.({ message, preventDefault() {} } as ErrorEvent)
    })
  }

  terminate() {
    if (this.closed) return
    this.closed = true
    void NativeEngine.stop({ id: this.sessionId }).catch(() => undefined)
    void this.listener?.remove()
  }
}

export class UciWorker {
  private worker: WorkerTransport
  private listeners = new Set<(line: string) => void>()
  private pending = new Set<(err: Error) => void>()
  private error: Error | null = null

  constructor(url: string, name: string, private readonly onFail?: (err: Error) => void, private readonly onLog?: (line: string) => void) {
    this.worker = url.startsWith('native-engine://')
      ? new NativeEngineWorker(url.slice('native-engine://'.length), name)
      : new Worker(url) as unknown as WorkerTransport
    this.worker.onmessage = (e: MessageEvent) => {
      const line = normalizeUciLine(e.data)
      this.onLog?.(line)
      for (const listener of this.listeners) listener(line)
    }
    this.worker.onerror = (e: ErrorEvent) => {
      e.preventDefault()
      const err = new Error(e.message || `${name} failed to load`)
      this.onLog?.(`ERROR: ${err.message}`)
      if (this.fail(err)) this.onFail?.(err)
    }
    this.worker.onmessageerror = () => {
      const err = new Error(`${name} sent a message the app could not read`)
      this.onLog?.(`ERROR: ${err.message}`)
      if (this.fail(err)) this.onFail?.(err)
    }
  }

  get failed(): Error | null { return this.error }

  fail(err: Error): boolean {
    if (this.error) return false
    this.error = err
    this.listeners.clear()
    for (const reject of this.pending) reject(err)
    this.pending.clear()
    return true
  }

  post(msg: unknown) {
    if (this.error) throw this.error
    try {
      this.worker.postMessage(msg)
    } catch (cause) {
      const err = cause instanceof Error ? cause : new Error(String(cause))
      if (this.fail(err)) this.onFail?.(err)
      throw err
    }
  }

  waitFor(onLine: (line: string) => boolean, timeoutMs?: number, timeoutMessage = 'Engine did not answer'): Promise<string> {
    return new Promise((resolve, reject) => {
      if (this.error) return reject(this.error)
      let timer: ReturnType<typeof setTimeout> | undefined
      const done = () => {
        clearTimeout(timer)
        this.listeners.delete(fn)
        this.pending.delete(rejectAndClear)
      }
      const fn = (line: string) => {
        if (!onLine(line)) return
        done()
        resolve(line)
      }
      const rejectAndClear = (err: Error) => {
        clearTimeout(timer)
        reject(err)
      }
      this.listeners.add(fn)
      this.pending.add(rejectAndClear)
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => {
          done()
          reject(new Error(timeoutMessage))
        }, timeoutMs)
      }
    })
  }

  terminate(err: Error = new Error('Engine destroyed')) {
    this.fail(err)
    this.worker.terminate()
  }
}
