import { afterEach, describe, expect, it } from 'vitest'
import { customEngineWorker } from './customEngines'

describe('customEngineWorker WebAssembly bundles', () => {
  let worker: ReturnType<typeof customEngineWorker> | undefined

  afterEach(() => worker?.revoke())

  it('points Stockfish-style workers at their paired WASM blob without nested blob imports', async () => {
    const wasm = new Blob([new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])], { type: 'application/wasm' })
    worker = customEngineWorker('self.location.href; self.onmessage = () => {};', 'uci', wasm)

    const source = await fetch(worker.url).then((response) => response.text())
    expect(source).toContain('locateFile')
    expect(source).toContain('blob:')
    expect(source).not.toContain('self.location.href')
    expect(source).not.toContain('importScripts(')
  })

  it('resolves the bundled Stockfish 19 worker from the app asset base', () => {
    worker = customEngineWorker('bundled-stockfish://19-lite-single')
    expect(worker.url).toContain('stockfish/stockfish-19-lite-single.js')
  })
})
