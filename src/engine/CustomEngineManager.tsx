import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Plus, Cpu, Trash, PencilSimple, ImageSquare } from '@phosphor-icons/react'
import { db } from '../db/db'
import { addBundledStockfish, customEngineWorker, importCustomEngineBundle, importCustomEngineFile, importCustomEngineUrl, isNativeEngine, removeCustomEngine, renameCustomEngine, saveCustomEngineAvatar, type CustomEngineProtocol } from './customEngines'
import { ConfirmSheet, Panel, Picker, Sheet } from '../ui/kit'
import { Chess } from 'chess.js'
import { Engine } from './engine'
import { START_FEN, parseUci } from '../chess/util'

/** Local-only manager for JavaScript Worker and WebAssembly UCI engines. */
export function CustomEngineManager() {
  const engines = useLiveQuery(() => db.customEngines.orderBy('createdAt').toArray(), [])
  const [addOpen, setAddOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [removeOpen, setRemoveOpen] = useState(false)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [protocol, setProtocol] = useState<CustomEngineProtocol>('uci')
  const [rename, setRename] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const selected = engines?.find((engine) => engine.id === selectedId)

  async function run(action: () => Promise<unknown>) {
    setBusy(true)
    setMessage('')
    try {
      const result = await action()
      setMessage(typeof result === 'string' ? result : 'Saved successfully.')
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  async function testEngine(engine: NonNullable<typeof selected>) {
    const worker = customEngineWorker(engine.source, engine.protocol ?? 'uci', engine.wasm)
    const test = new Engine(worker.url, engine.name, true)
    try {
      await test.newGame()
      const result = await test.search(START_FEN, { depth: 1 })
      if (!result.bestmove) throw new Error('The engine completed its protocol handshake but returned no move.')
      const move = parseUci(result.bestmove)
      const legal = new Chess(START_FEN).moves({ verbose: true }).some((m) => m.from === move.from && m.to === move.to && (m.promotion ?? undefined) === move.promotion)
      if (!legal) throw new Error('The engine returned an illegal move.')
      return `${engine.name} passed: ${engine.protocol === 'xboard' ? 'XBoard-to-UCI' : 'UCI'} handshake and legal move confirmed.`
    } finally {
      test.destroy()
      worker.revoke()
    }
  }

  async function savePicture(engineId: string, file: File) {
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Choose a PNG, JPEG or WebP image.')
    if (file.size > 650 * 1024) throw new Error('Choose an image smaller than 650 KB.')
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read this picture.'))
      reader.onerror = () => reject(new Error('Could not read this picture.'))
      reader.readAsDataURL(file)
    })
    await saveCustomEngineAvatar(engineId, data)
  }

  return (
    <div className="grid gap-4">
      <Panel className="flex items-center gap-3 p-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-raise text-accent"><Cpu size={26} weight="duotone" /></span>
        <div className="min-w-0 flex-1">
          <h2 className="font-bold">Your engines</h2>
          <p className="text-sm text-fg-3">{engines?.length ?? 0} installed · Stored on this device</p>
        </div>
        <button className="btn btn-primary" onClick={() => { setMessage(''); setAddOpen(true) }}><Plus size={18} weight="bold" /> Add</button>
      </Panel>

      <div className="grid gap-2">
        {engines?.length ? engines.map((engine) => (
          <button key={engine.id} type="button" onClick={() => { setSelectedId(engine.id); setRename(engine.name); setMessage('') }} className="flex w-full items-center gap-3 rounded-xl border border-line bg-panel p-3 text-left transition-colors hover:bg-raise">
            {engine.avatarImage ? <img src={engine.avatarImage} alt="" className="h-14 w-14 rounded-xl object-cover" /> : <span className="grid h-14 w-14 place-items-center rounded-xl bg-raise text-xl font-extrabold text-fg-2">{engine.name.slice(0, 1).toUpperCase()}</span>}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-bold">{engine.name}</span>
              <span className="block text-sm text-fg-3">{isNativeEngine(engine) ? 'Legacy native Android UCI engine' : engine.wasm ? `JavaScript + WebAssembly ${engine.protocol === 'xboard' ? 'XBoard / CECP' : 'UCI'} engine` : engine.source.startsWith('bundled-stockfish://') ? 'Bundled WebAssembly UCI engine' : `JavaScript ${engine.protocol === 'xboard' ? 'XBoard / CECP' : 'UCI'} engine`} · Tap to manage</span>
            </span>
            <span className="text-fg-3">›</span>
          </button>
        )) : <Panel className="p-6 text-center"><Cpu size={30} className="mx-auto mb-2 text-fg-3" /><p className="font-semibold">No engines installed yet</p><p className="mt-1 text-sm text-fg-3">Install the bundled Stockfish 19 WebAssembly engine or import a JavaScript UCI/XBoard engine.</p><button className="btn btn-primary mt-4" onClick={() => setAddOpen(true)}><Plus size={18} /> Add engine</button></Panel>}
      </div>

      <Sheet open={addOpen} onClose={() => setAddOpen(false)} title="Add an engine">
        <div className="grid min-w-0 gap-3">
          <p className="min-w-0 break-words text-sm text-fg-3">OpenChess runs JavaScript Worker engines and compatible single-threaded WebAssembly UCI engines. Import a self-contained .js file, or select a matching .js + .wasm pair. Only install engines from sources you trust.</p>
          <Picker label="Engine protocol" value={protocol} onChange={setProtocol} options={[{ value: 'uci', label: 'UCI' }, { value: 'xboard', label: 'XBoard / CECP' }]} />
          <label className="grid min-w-0 gap-1 text-sm font-semibold">Engine name<input className="field w-full min-w-0" value={name} onChange={(e) => setName(e.target.value)} placeholder="My chess engine" /></label>
          <label className="grid min-w-0 gap-1 text-sm font-semibold">Direct HTTPS download URL<input className="field w-full min-w-0" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/engine.js" inputMode="url" /></label>
          <button className="btn btn-primary w-full whitespace-normal break-words text-center leading-tight" disabled={busy || !url.trim() || !name.trim()} onClick={() => void run(async () => { await importCustomEngineUrl(url, name, protocol); setName(''); setUrl(''); setAddOpen(false) })}>Download and install</button>
          <button className="btn btn-primary w-full whitespace-normal break-words text-center leading-tight" disabled={busy} onClick={() => void run(async () => { const engine = await addBundledStockfish(); setAddOpen(false); return `${engine.name} installed. Use Test engine to verify it.` })}>Install Stockfish 19 · WebAssembly</button>
          <div className="text-center text-xs font-semibold text-fg-3">OR IMPORT A JAVASCRIPT FILE</div>
          <label className="btn w-full cursor-pointer whitespace-normal break-words text-center leading-tight">Choose engine files (.js + optional .wasm)<input type="file" multiple accept=".js,.wasm,text/javascript,application/javascript,application/wasm" className="sr-only" disabled={busy} onChange={(e) => { const input=e.currentTarget; const files=Array.from(input.files ?? []); if(files.length) void run(async()=>{ if(files.some((file)=>file.name.toLowerCase().endsWith('.wasm'))) await importCustomEngineBundle(files,name,protocol); else if(files.length===1) await importCustomEngineFile(files[0],name || files[0].name.replace(/\.js$/i,''),protocol); else throw new Error('Choose one .js file, or one matching .js + .wasm pair.'); setName(''); input.value=''; setAddOpen(false)}) }} /></label>
          {message && <p role="status" className="text-sm text-fg-2">{message}</p>}
        </div>
      </Sheet>

      <Sheet open={!!selected} onClose={() => setSelectedId(null)} title={selected?.name ?? 'Engine details'}>
        {selected && <div className="grid gap-4">
          <div className="flex items-center gap-3">
            {selected.avatarImage ? <img src={selected.avatarImage} alt="" className="h-16 w-16 rounded-xl object-cover" /> : <span className="grid h-16 w-16 place-items-center rounded-xl bg-raise text-2xl font-extrabold">{selected.name.slice(0,1).toUpperCase()}</span>}
            <div><p className="font-bold">{selected.name}</p><p className="text-sm text-fg-3">{isNativeEngine(selected) ? 'Legacy native Android ARM64 UCI process' : selected.wasm || selected.source.startsWith('bundled-stockfish://') ? 'Local JavaScript + WebAssembly UCI worker' : `Local JavaScript ${selected.protocol === 'xboard' ? 'XBoard / CECP' : 'UCI'} worker`}</p></div>
          </div>
          <label className="grid gap-1 text-sm font-semibold">Engine name<input className="field" value={rename} onChange={(e) => setRename(e.target.value)} /></label>
          <button className="btn w-full" disabled={busy || !rename.trim()} onClick={() => void run(() => renameCustomEngine(selected.id, rename))}><PencilSimple size={18} /> Save name</button>
          <label className="btn w-full cursor-pointer"><ImageSquare size={18} /> {selected.avatarImage ? 'Change picture' : 'Add picture'}<input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={busy} onChange={(e) => { const file=e.currentTarget.files?.[0]; if(file) void run(()=>savePicture(selected.id,file)) }} /></label>
          {selected.avatarImage && <button className="btn btn-ghost w-full" disabled={busy} onClick={() => void run(() => saveCustomEngineAvatar(selected.id, undefined))}>Remove picture</button>}
          <button className="btn btn-primary w-full" disabled={busy} onClick={() => void run(() => testEngine(selected))}>Test engine</button>
          {message && <p role="status" className="rounded-lg bg-raise p-3 text-sm text-fg-2">{message}</p>}
          <button className="btn btn-danger w-full" disabled={busy} onClick={() => setRemoveOpen(true)}><Trash size={18} /> Remove engine</button>
        </div>}
      </Sheet>
      <ConfirmSheet open={removeOpen} title="Remove engine?" body={`Remove ${selected?.name ?? 'this engine'} from this device?`} confirmLabel="Remove" onCancel={() => setRemoveOpen(false)} onConfirm={() => { if(selected) void run(async()=>{await removeCustomEngine(selected.id); setSelectedId(null); setRemoveOpen(false)}) }} />
    </div>
  )
}
