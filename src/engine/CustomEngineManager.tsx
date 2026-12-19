import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/db'
import { customEngineWorker, importCustomEngineFile, importCustomEngineUrl, removeCustomEngine, renameCustomEngine, saveCustomEngineAvatar } from './customEngines'
import { Panel } from '../ui/kit'
import { Chess } from 'chess.js'
import { Engine } from './engine'
import { START_FEN, parseUci } from '../chess/util'

/** Local-only manager for single-file browser UCI workers. Imported scripts execute in a Worker. */
export function CustomEngineManager() {
  const engines = useLiveQuery(() => db.customEngines.orderBy('createdAt').toArray(), [])
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [renames, setRenames] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    setMessage('')
    try {
      const result = await action()
      setMessage(typeof result === 'string' ? result : 'Saved.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not install this engine.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Panel className="grid gap-3 p-4">
      <div>
        <h2 className="font-bold">Custom UCI engines</h2>
        <p className="mt-1 text-sm text-fg-3">
          Install a browser-compatible, single-file JavaScript UCI Worker. Native engine binaries and multi-file JS/WASM bundles are not supported by this importer.
        </p>
        <p className="mt-1 text-xs text-fg-3">
          Only install engine scripts from sources you trust. Imported code runs locally in a Web Worker.
        </p>
      </div>
      <label className="grid gap-1 text-sm font-semibold">
        Engine name
        <input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="My chess engine" />
      </label>
      <label className="grid gap-1 text-sm font-semibold">
        Direct HTTPS download URL
        <input className="field" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/engine.js" inputMode="url" />
      </label>
      <button className="btn btn-primary" disabled={busy || !url.trim() || !name.trim()} onClick={() => void run(async () => {
        await importCustomEngineUrl(url, name)
        setUrl('')
        setName('')
      })}>
        Download and install
      </button>
      <label className="grid gap-1 text-sm font-semibold">
        Or import a .js file
        <input
          type="file"
          accept=".js,text/javascript,application/javascript"
          disabled={busy}
          onChange={(e) => {
            const input = e.currentTarget
            const file = input.files?.[0]
            if (file) void run(async () => {
              await importCustomEngineFile(file, name || file.name.replace(/\.js$/i, ''))
              setName('')
              input.value = ''
            })
          }}
          className="field text-sm"
        />
      </label>
      {message && <p role="status" className="text-sm text-fg-2">{message}</p>}
      <div className="grid gap-2">
        <h3 className="text-sm font-bold text-fg-3">Installed engines ({engines?.length ?? 0})</h3>
        {engines?.length ? engines.map((engine) => (
          <div key={engine.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-panel-2 p-2">
            <div className="flex items-center gap-2">
              {engine.avatarImage ? (
                <img src={engine.avatarImage} alt={engine.name + ' profile'} className="h-12 w-12 rounded-lg object-cover" />
              ) : (
                <span className="grid h-12 w-12 place-items-center rounded-lg bg-panel text-xl font-bold text-fg-3">{engine.name.slice(0, 1).toUpperCase()}</span>
              )}
              <label className="btn cursor-pointer">
                {engine.avatarImage ? 'Change picture' : 'Add picture'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="sr-only"
                  disabled={busy}
                  onChange={(e) => {
                    const input = e.currentTarget
                    const file = input.files?.[0]
                    if (!file) return
                    void run(async () => {
                      if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Choose a PNG, JPEG or WebP image.')
                      if (file.size > 650 * 1024) throw new Error('Choose an image smaller than 650 KB.')
                      const avatarImage = await new Promise<string>((resolve, reject) => {
                        const reader = new FileReader()
                        reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read this picture.'))
                        reader.onerror = () => reject(new Error('Could not read this picture.'))
                        reader.readAsDataURL(file)
                      })
                      await saveCustomEngineAvatar(engine.id, avatarImage)
                      input.value = ''
                    })
                  }}
                />
              </label>
              {engine.avatarImage && <button className="btn btn-ghost" disabled={busy} onClick={() => void run(() => saveCustomEngineAvatar(engine.id, undefined))}>Remove picture</button>}
            </div>
            <input
              aria-label="Engine name"
              className="field min-w-0 flex-1"
              value={renames[engine.id] ?? engine.name}
              onChange={(e) => setRenames((old) => ({ ...old, [engine.id]: e.target.value }))}
            />
            <button className="btn" disabled={busy} onClick={() => void run(async () => {
              const worker = customEngineWorker(engine.source)
              const testEngine = new Engine(worker.url, engine.name, true)
              try {
                await testEngine.newGame()
                const result = await testEngine.search(START_FEN, { depth: 1 })
                if (!result.bestmove) throw new Error('The engine completed its UCI handshake but returned no move.')
                const move = parseUci(result.bestmove)
                const legal = new Chess(START_FEN).moves({ verbose: true }).some((m) => m.from === move.from && m.to === move.to && (m.promotion ?? undefined) === move.promotion)
                if (!legal) throw new Error('The engine returned an illegal move.')
                return `${engine.name} passed: UCI handshake and legal move confirmed.`
              } finally {
                testEngine.destroy()
                worker.revoke()
              }
            })}>Test</button>
            <button className="btn" disabled={busy || !(renames[engine.id] ?? engine.name).trim()} onClick={() => void run(async () => {
              await renameCustomEngine(engine.id, renames[engine.id] ?? engine.name)
              setRenames((old) => { const next = { ...old }; delete next[engine.id]; return next })
            })}>Rename</button>
            <button className="btn btn-ghost" disabled={busy} onClick={() => {
              if (window.confirm(`Remove ${engine.name}?`)) void run(() => removeCustomEngine(engine.id))
            }}>Remove</button>
          </div>
        )) : <p className="text-sm text-fg-3">No custom engines installed yet.</p>}
      </div>
    </Panel>
  )
}
