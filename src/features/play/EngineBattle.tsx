import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Chess } from 'chess.js'
import { Cpu, Play, Stop } from '@phosphor-icons/react'
import { Board } from '../../board/Board'
import { Engine } from '../../engine/engine'
import { customEngineWorker } from '../../engine/customEngines'
import { db, type CloneRow, type CustomBotRow, type CustomEngineRow } from '../../db/db'
import { BOTS, playAtElo } from '../play/bots'
import { cloneMove } from '../clone/clone'
import { START_FEN, parseUci } from '../../chess/util'
import { PageHeader, Panel, Picker } from '../../ui/kit'

type PlayerChoice = { id: string; label: string; kind: 'stockfish' | 'bot' | 'clone' | 'custom'; elo?: number; clone?: CloneRow; custom?: CustomEngineRow }
type RunningEngine = { engine: Engine; revoke?: () => void }

function makeChoices(clones: CloneRow[], custom: CustomEngineRow[], customBots: CustomBotRow[]): PlayerChoice[] {
  return [
    { id: 'stockfish', label: 'Stockfish (full strength)', kind: 'stockfish' },
    ...BOTS.filter((b) => !b.challenge).map((b) => ({ id: `bot:${b.id}`, label: `${b.name} · ${b.elo}`, kind: 'bot' as const, elo: b.elo })),
    ...customBots.map((bot) => ({ id: `userbot:${bot.id}`, label: `${bot.name} · ${bot.elo} (custom bot)`, kind: 'bot' as const, elo: bot.elo })),
    ...clones.map((clone) => ({ id: `clone:${clone.id}`, label: `Clone: ${clone.name}`, kind: 'clone' as const, elo: clone.customElo ?? clone.elo, clone })),
    ...custom.map((engine) => ({ id: `custom:${engine.id}`, label: `Engine: ${engine.name}`, kind: 'custom' as const, custom: engine })),
  ]
}

/** Local automated match runner: either side can be Stockfish, a built-in bot, a clone or an imported UCI engine. */
export default function EngineBattle() {
  const clones = useLiveQuery(() => db.clones.toArray(), []) ?? []
  const custom = useLiveQuery(() => db.customEngines.toArray(), []) ?? []
  const customBots = useLiveQuery(() => db.customBots.toArray(), []) ?? []
  const choices = makeChoices(clones, custom, customBots)
  const [white, setWhite] = useState('stockfish')
  const [black, setBlack] = useState('bot:ivan')
  const [fen, setFen] = useState(START_FEN)
  const [moves, setMoves] = useState<string[]>([])
  const [running, setRunning] = useState(false)
  const [thinkingTime, setThinkingTime] = useState('1000')
  const [message, setMessage] = useState('Choose two opponents and start a match.')
  const cancel = useRef(false)
  const engines = useRef<RunningEngine[]>([])

  useEffect(() => () => {
    cancel.current = true
    engines.current.forEach(({ engine, revoke }) => { engine.destroy(); revoke?.() })
    engines.current = []
  }, [])

  const choiceFor = (id: string) => choices.find((choice) => choice.id === id) ?? choices[0]

  async function start() {
    if (running) return
    cancel.current = false
    setRunning(true)
    setMoves([])
    setFen(START_FEN)
    setMessage('Preparing engines…')
    const selected = [choiceFor(white), choiceFor(black)]
    const players: RunningEngine[] = []
    try {
      for (const choice of selected) {
        if (choice.kind === 'custom' && choice.custom) {
          const worker = customEngineWorker(choice.custom.source, choice.custom.protocol ?? 'uci', choice.custom.wasm)
          players.push({ engine: new Engine(worker.url, choice.custom.name, true), revoke: worker.revoke })
        } else {
          players.push({ engine: new Engine(), })
        }
      }
      engines.current = players
      await Promise.all(players.map(({ engine }) => engine.newGame()))
      if (cancel.current) return
      const game = new Chess()
      const history: string[] = []
      let ply = 0
      while (!cancel.current && !game.isGameOver() && ply < 300) {
        const side = game.turn() === 'w' ? 0 : 1
        const choice = selected[side]
        const engine = players[side].engine
        setMessage(`${side === 0 ? 'White' : 'Black'} thinking · ${choice.label}`)
        const turnStarted = performance.now()
        const thinkMs = Number(thinkingTime)
        let uci: string | null = null
        if (choice.kind === 'clone' && choice.clone) {
          uci = await cloneMove(choice.clone, engine, game.fen(), { startFen: START_FEN, moves: game.history({ verbose: true }) }, undefined, Math.random, thinkMs)
        } else if (choice.kind === 'bot') {
          uci = await playAtElo(engine, game.fen(), choice.elo ?? 1000, { startFen: START_FEN, moves: game.history({ verbose: true }) }, undefined, 'balanced', thinkMs)
        } else {
          const history = game.history({ verbose: true }).map((move) => `${move.from}${move.to}${move.promotion ?? ''}`)
          const result = await engine.search(game.fen(), {
            movetime: thinkMs,
            history: { startFen: START_FEN, moves: history },
          })
          uci = result.bestmove
        }
        // Keep the board still until the selected minimum thinking time has elapsed.
        while (!cancel.current && performance.now() - turnStarted < thinkMs) {
          await new Promise((resolve) => setTimeout(resolve, Math.min(40, thinkMs - (performance.now() - turnStarted))))
        }
        if (cancel.current) break
        if (!uci) break
        const parsed = parseUci(uci)
        const played = game.move({ from: parsed.from, to: parsed.to, promotion: parsed.promotion })
        if (!played) throw new Error(`${choice.label} returned an illegal move.`)
        history.push(played.san)
        ply++
        setFen(game.fen())
        setMoves([...history])
      }
      if (!cancel.current) {
        const result = game.isCheckmate() ? `${game.turn() === 'w' ? 'Black' : 'White'} wins by checkmate.` : game.isDraw() ? 'Draw.' : 'Match stopped after 300 plies.'
        setMessage(result)
      }
    } catch (error) {
      if (!cancel.current) setMessage(error instanceof Error ? error.message : 'The match could not run.')
    } finally {
      players.forEach(({ engine, revoke }) => { engine.destroy(); revoke?.() })
      if (engines.current === players) engines.current = []
      setRunning(false)
    }
  }

  function stop() {
    cancel.current = true
    engines.current.forEach(({ engine }) => engine.stop())
    setMessage('Stopping match…')
  }

  return (
    <div className="mx-auto max-w-4xl pb-8">
      <PageHeader title="Engine battles" back="/play" />
      <div className="grid gap-4 px-4 lg:px-6">
        <Panel className="grid gap-3 p-4">
          <p className="text-sm text-fg-3">Watch Stockfish, built-in bots, your saved clones and imported UCI or XBoard/CECP engines play each other automatically.</p>
          <div className={running ? 'pointer-events-none opacity-50' : ''}>
            <Picker
              label="White"
              value={white}
              onChange={setWhite}
              options={choices.map((choice) => ({ value: choice.id, label: choice.label }))}
            />
          </div>
          <div className={running ? 'pointer-events-none opacity-50' : ''}>
            <Picker
              label="Black"
              value={black}
              onChange={setBlack}
              options={choices.map((choice) => ({ value: choice.id, label: choice.label }))}
            />
          </div>
          <div className={running ? 'pointer-events-none opacity-50' : ''}>
            <Picker
              label="Thinking time per move"
              value={thinkingTime}
              onChange={setThinkingTime}
              options={[
                { value: '250', label: '0.25 seconds' },
                { value: '500', label: '0.5 seconds' },
                { value: '1000', label: '1 second (default)' },
                { value: '2000', label: '2 seconds' },
                { value: '3000', label: '3 seconds' },
                { value: '5000', label: '5 seconds' },
                { value: '10000', label: '10 seconds' },
              ]}
            />
          </div>
          <button className="btn btn-primary w-full" onClick={() => void start()} disabled={running || !clones || !custom}>
            {running ? <><Cpu size={18} className="animate-pulse" /> Match running</> : <><Play size={18} weight="fill" /> Start engine battle</>}
          </button>
          {running && <button className="btn w-full" onClick={stop}><Stop size={18} weight="fill" /> Stop match</button>}
          <p role="status" className="rounded-lg bg-panel-2 p-3 text-sm text-fg-2">{message}</p>
        </Panel>
        <Panel className="grid gap-3 p-3 sm:p-4">
          <Board fen={fen} orientation="w" movable="none" />
          <div className="max-h-48 overflow-y-auto rounded-lg bg-panel-2 p-3 font-mono text-sm leading-7">
            {moves.length ? moves.reduce<string[]>((rows, san, index) => {
              if (index % 2 === 0) rows.push(`${Math.floor(index / 2) + 1}. ${san}`)
              else rows[rows.length - 1] += `   ${san}`
              return rows
            }, []).map((row) => <div key={row}>{row}</div>) : <span className="text-fg-3">Moves will appear here.</span>}
          </div>
        </Panel>
      </div>
    </div>
  )
}
