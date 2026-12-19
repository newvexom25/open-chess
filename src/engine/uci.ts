/**
 * A UCI engine in a Web Worker, line by line: what Stockfish (engine.ts) and Fairy-Stockfish
 * (variants/fairyEngine.ts) have in common. Once the worker crashes, fails to load or is
 * terminated, everything waiting on it rejects and every later wait rejects at once.
 */
/** UCI engines may legally pad output lines with whitespace; normalize before matching protocol tokens. */
export function normalizeUciLine(data: unknown): string {
  return (typeof data === 'string' ? data : String(data)).trim()
}

export class UciWorker {
  private worker: Worker
  private listeners = new Set<(line: string) => void>()
  /** rejecters of every promise waiting on the worker, failed together if it dies */
  private pending = new Set<(err: Error) => void>()
  private error: Error | null = null

  /**
   * `name` goes into the load error; `onFail` hears of a crash even when nothing is waiting
   * (it is not called for `terminate`).
   */
  constructor(
    url: string,
    name: string,
    private readonly onFail?: (err: Error) => void,
  ) {
    this.worker = new Worker(url)
    this.worker.onmessage = (e: MessageEvent) => {
      const line = normalizeUciLine(e.data)
      for (const l of this.listeners) l(line)
    }
    this.worker.onerror = (e: ErrorEvent) => {
      e.preventDefault()
      const err = new Error(e.message || `${name} failed to load`)
      if (this.fail(err)) this.onFail?.(err)
    }
    this.worker.onmessageerror = () => {
      const err = new Error(`${name} sent a message the app could not read`)
      if (this.fail(err)) this.onFail?.(err)
    }
  }

  /** Set once the worker has crashed, failed to load or been terminated. */
  get failed(): Error | null {
    return this.error
  }

  /** Rejects everything waiting; false when it had already failed. */
  fail(err: Error): boolean {
    if (this.error) return false
    this.error = err
    this.listeners.clear()
    for (const reject of this.pending) reject(err)
    this.pending.clear()
    return true
  }

  /** A command, or any other message the engine build understands. */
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

  /**
   * Hands every line to `onLine` until it returns true, then resolves with that line; rejects
   * if the worker dies first, or after `timeoutMs` when given.
   */
  waitFor(onLine: (line: string) => boolean, timeoutMs?: number, timeoutMessage = 'Engine did not answer'): Promise<string> {
    return new Promise((resolve, reject) => {
      if (this.error) return reject(this.error)
      let timer: ReturnType<typeof setTimeout> | undefined
      const done = () => {
        clearTimeout(timer)
        this.listeners.delete(fn)
        this.pending.delete(rejectAndClear)
      }
      const fn = (l: string) => {
        if (!onLine(l)) return
        done()
        resolve(l)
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

  /** Terminates the worker; anything still waiting on it rejects with `err` instead of hanging. */
  terminate(err: Error = new Error('Engine destroyed')) {
    this.fail(err)
    this.worker.terminate()
  }
}
