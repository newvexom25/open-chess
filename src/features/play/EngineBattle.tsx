import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Chess } from 'chess.js'
import { Cpu, Play, Stop } from '@phosphor-icons/react'
import { Board } from '../../board/Board'
import { BoardLayout } from '../../board/BoardLayout'
import { EvalBar, EvalStrip, ScoreChip } from '../../board/EvalBar'
import { MoveList } from '../../board/MoveList'
import { PlayerBar } from '../../board/PlayerBar'
import { QualityIcon } from '../../board/QualityIcon'
import { Engine, type Score } from '../../engine/engine'
import { customEngineWorker } from '../../engine/customEngines'
import { db, type CloneRow, type CustomBotRow, type CustomEngineRow } from '../../db/db'
import { BOTS, playAtElo } from '../play/bots'
import { cloneMove } from '../clone/clone'
import { START_FEN, parseUci } from '../../chess/util'
import { PageHeader, Panel, Picker } from '../../ui/kit'
import {
  classifyMoves,
  countQualities,
  estimateRating,
  gameAccuracy,
  repetitionDraws,
  terminalScore,
  winPercent,
  type MoveReview,
  type PositionEval,
  type Quality,
} from '../review/classify'
import { toPositionEval } from '../review/positionEval'
import { bookChecker } from '../../chess/openings'

type PlayerChoice = { id: string; label: string; kind: 'stockfish' | 'bot' | 'clone' | 'custom'; elo?: number; clone?: CloneRow; custom?: CustomEngineRow }
type RunningEngine = { engine: Engine; revoke?: () => void }
type BattleMove = { san: string; uci: string; from: string; to: string; afterFen: string }
type BattleReview = { positions: PositionEval[]; moves: MoveReview[]; accuracy: { white: number; black: number } }

const REVIEW_MOVETIME = 180
const REVIEW_QUALITIES: { quality: Quality; label: string }[] = [
  { quality: 'brilliant', label: 'Brilliant moves' },
  { quality: 'great', label: 'Great moves' },
  { quality: 'tricky', label: 'Tricky moves' },
  { quality: 'inaccuracy', label: 'Inaccuracies' },
  { quality: 'mistake', label: 'Mistakes' },
  { quality: 'miss', label: 'Missed wins' },
  { quality: 'blunder', label: 'Blunders' },
]

function makeChoices(clones: CloneRow[], custom: CustomEngineRow[], customBots: CustomBotRow[]): PlayerChoice[] {
  return [
    { id: 'stockfish', label: 'Stockfish', kind: 'stockfish' },
    ...BOTS.filter((bot) => !bot.challenge && bot.id !== 'stockfish').map((bot) => ({ id: 'bot:' + bot.id, label: bot.name, kind: 'bot' as const, elo: bot.elo })),
    ...customBots.map((bot) => ({ id: 'userbot:' + bot.id, label: bot.name, kind: 'bot' as const, elo: bot.elo })),
    ...clones.map((clone) => ({ id: 'clone:' + clone.id, label: 'Clone: ' + clone.name, kind: 'clone' as const, elo: clone.customElo ?? clone.elo, clone })),
    ...custom.map((engine) => ({ id: 'custom:' + engine.id, label: engine.name, kind: 'custom' as const, custom: engine })),
  ]
}

/** Review every position of the finished battle with the same local Stockfish grader used by Game Review. */
async function analyseBattle(
  startFen: string,
  moves: BattleMove[],
  engine: Engine,
  onProgress: (done: number, total: number) => void,
  isCancelled: () => boolean,
): Promise<BattleReview> {
  await engine.newGame()
  const fens = [startFen, ...moves.map((move) => move.afterFen)]
  const repeated = repetitionDraws(fens)
  const isBook = await bookChecker()
  const positions: PositionEval[] = []

  for (let i = 0; i < fens.length; i++) {
    if (isCancelled()) throw new Error('Review cancelled.')
    const terminal = terminalScore(fens[i]) ?? (repeated[i] && i === fens.length - 1 ? { cp: 0 } : null)
    let position: PositionEval
    if (terminal) {
      position = { fen: fens[i], lines: [], score: terminal }
    } else {
      const result = await engine.search(fens[i], {
        movetime: REVIEW_MOVETIME,
        multipv: 2,
        history: { startFen, moves: moves.slice(0, i).map((move) => move.uci) },
      })
      if (isCancelled()) throw new Error('Review cancelled.')
      if (result.stopped || !result.lines.length) throw new Error('The review search was interrupted.')
      position = toPositionEval(fens[i], result)
    }
    positions.push(position)
    onProgress(i + 1, fens.length)
  }

  const graded = classifyMoves(
    positions,
    moves.map((move) => ({ san: move.san, uci: move.uci })),
    (fen, ply) => ply <= 30 && isBook(fen),
  )
  const firstMover = new Chess(startFen).turn()
  return {
    positions,
    moves: graded,
    accuracy: gameAccuracy(positions.map((position) => winPercent(position.score)), firstMover),
  }
}

/** Local engine-vs-engine runner with a board, analysis bar, move navigation and a full move-quality review. */
export default function EngineBattle() {
  const clones = useLiveQuery(() => db.clones.toArray(), []) ?? []
  const custom = useLiveQuery(() => db.customEngines.toArray(), []) ?? []
  const customBots = useLiveQuery(() => db.customBots.toArray(), []) ?? []
  const choices = makeChoices(clones, custom, customBots)
  const [white, setWhite] = useState('stockfish')
  const [black, setBlack] = useState('bot:ivan')
  const [positionHistory, setPositionHistory] = useState([START_FEN])
  const [moves, setMoves] = useState<BattleMove[]>([])
  const [viewPly, setViewPly] = useState(0)
  const [running, setRunning] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [thinkingTime, setThinkingTime] = useState('1000')
  const [hashMb, setHashMb] = useState('64')
  const [randomizeOpening, setRandomizeOpening] = useState(false)
  const [uciLogs, setUciLogs] = useState<Record<string, string[]>>({})
  const [message, setMessage] = useState('Choose two opponents and start a match.')
  const [reviewProgress, setReviewProgress] = useState<{ done: number; total: number } | null>(null)
  const [review, setReview] = useState<BattleReview | null>(null)
  const [liveScore, setLiveScore] = useState<Score | undefined>()
  const cancel = useRef(false)
  const engines = useRef<RunningEngine[]>([])
  const reviewEngine = useRef<Engine | null>(null)

  useEffect(() => () => {
    cancel.current = true
    engines.current.forEach(({ engine, revoke }) => { engine.destroy(); revoke?.() })
    engines.current = []
    reviewEngine.current?.destroy()
    reviewEngine.current = null
  }, [])

  const choiceFor = (id: string) => choices.find((choice) => choice.id === id) ?? choices[0]
  const whiteChoice = choiceFor(white)
  const blackChoice = choiceFor(black)
  const shownFen = positionHistory[Math.min(viewPly, positionHistory.length - 1)] ?? START_FEN
  const shownMove = viewPly > 0 ? moves[viewPly - 1] : undefined
  const shownScore = review ? review.positions[Math.min(viewPly, review.positions.length - 1)]?.score : liveScore
  const whiteStats = review ? countQualities(review.moves, 'w') : null
  const blackStats = review ? countQualities(review.moves, 'b') : null
  const sans = moves.map((move) => move.san)
  const qualities = review?.moves.map((move) => move.quality)

  async function start() {
    if (running) return
    cancel.current = false
    setRunning(true)
    setReviewing(false)
    setReview(null)
    setLiveScore(undefined)
    setUciLogs({})
    setReviewProgress(null)
    setMoves([])
    setPositionHistory([START_FEN])
    setViewPly(0)
    setMessage('Preparing engines…')

    const selected = [choiceFor(white), choiceFor(black)]
    const players: RunningEngine[] = []
    const recorded: BattleMove[] = []
    const fens = [START_FEN]
    let finalMessage = 'Match finished.'

    try {
      for (let index = 0; index < selected.length; index++) {
        const choice = selected[index]
        const logKey = index === 0 ? 'white' : 'black'
        const runtime = {
          threads: 1,
          hashMb: Number(hashMb),
          onLog: (line: string) => setUciLogs((previous) => ({
            ...previous,
            [logKey]: [...(previous[logKey] ?? []), line].slice(-50),
          })),
        }
        if (choice.kind === 'custom' && choice.custom) {
          const worker = customEngineWorker(choice.custom.source, choice.custom.protocol ?? 'uci', choice.custom.wasm)
          players.push({ engine: new Engine(worker.url, choice.custom.name, true, runtime), revoke: worker.revoke })
        } else {
          players.push({ engine: new Engine(undefined, choice.label, false, runtime) })
        }
      }
      engines.current = players
      await Promise.all(players.map(({ engine }) => engine.newGame()))
      if (cancel.current) return

      const game = new Chess()
      let ply = 0
      while (!cancel.current && !game.isGameOver() && ply < 300) {
        const side = game.turn() === 'w' ? 0 : 1
        const choice = selected[side]
        const engine = players[side].engine
        setMessage((side === 0 ? 'White' : 'Black') + ' thinking · ' + choice.label)
        const turnStarted = performance.now()
        const thinkMs = Number(thinkingTime)
        let uci: string | null = null

        if (choice.kind === 'clone' && choice.clone) {
          uci = await cloneMove(
            choice.clone,
            engine,
            game.fen(),
            { startFen: START_FEN, moves: game.history({ verbose: true }) },
            undefined,
            Math.random,
            thinkMs,
          )
        } else if (choice.kind === 'bot') {
          uci = await playAtElo(
            engine,
            game.fen(),
            choice.elo ?? 1000,
            { startFen: START_FEN, moves: game.history({ verbose: true }) },
            undefined,
            'balanced',
            thinkMs,
          )
        } else {
          const history = game.history({ verbose: true }).map((move) => move.from + move.to + (move.promotion ?? ''))
          const result = await engine.search(game.fen(), {
            movetime: thinkMs,
            multipv: randomizeOpening && ply < 8 ? 3 : 1,
            history: { startFen: START_FEN, moves: history },
          })
          const openingCandidates = randomizeOpening && ply < 8
            ? [...new Set(result.lines.map((line) => line.pv[0]).filter((move): move is string => Boolean(move)))]
            : []
          uci = openingCandidates.length
            ? openingCandidates[Math.floor(Math.random() * openingCandidates.length)]
            : result.bestmove
        }

        while (!cancel.current && performance.now() - turnStarted < thinkMs) {
          await new Promise((resolve) => setTimeout(resolve, Math.min(40, thinkMs - (performance.now() - turnStarted))))
        }
        if (cancel.current) break
        if (!uci) break

        const parsed = parseUci(uci)
        const played = game.move({ from: parsed.from, to: parsed.to, promotion: parsed.promotion })
        if (!played) throw new Error(choice.label + ' returned an illegal move.')
        ply++
        recorded.push({ san: played.san, uci, from: parsed.from, to: parsed.to, afterFen: game.fen() })
        fens.push(game.fen())
        setMoves(recorded.slice())
        setPositionHistory(fens.slice())
        setViewPly(ply)
        setLiveScore(undefined)
        // No background evaluator runs during live play: the two players get the CPU.
      }

      if (cancel.current) finalMessage = 'Match stopped.'
      else if (game.isCheckmate()) finalMessage = (game.turn() === 'w' ? 'Black' : 'White') + ' wins by checkmate.'
      else if (game.isDraw()) finalMessage = 'The match ended in a draw.'
      else finalMessage = 'Match stopped at the 300-ply safety limit.'

      if (recorded.length && !cancel.current) {
        setReviewing(true)
        setReviewProgress({ done: 0, total: fens.length })
        setMessage(finalMessage + ' Preparing game review…')
        const reviewer = new Engine()
        reviewEngine.current = reviewer
        try {
          const report = await analyseBattle(
            START_FEN,
            recorded,
            reviewer,
            (done, total) => setReviewProgress({ done, total }),
            () => cancel.current,
          )
          if (!cancel.current) {
            setReview(report)
            setReviewProgress({ done: fens.length, total: fens.length })
            setMessage(finalMessage + ' Game review is ready.')
          }
        } finally {
          reviewer.destroy()
          if (reviewEngine.current === reviewer) reviewEngine.current = null
        }
      } else {
        setMessage(finalMessage)
      }
    } catch (error) {
      if (!cancel.current) setMessage(error instanceof Error ? error.message : 'The match could not run.')
    } finally {
      players.forEach(({ engine, revoke }) => { engine.destroy(); revoke?.() })
      if (engines.current === players) engines.current = []
      setReviewing(false)
      setRunning(false)
    }
  }

  function stop() {
    cancel.current = true
    engines.current.forEach(({ engine }) => engine.stop())
    reviewEngine.current?.stop()
    setMessage('Stopping the match…')
  }

  const ratingLabel = (choice: PlayerChoice) => choice.kind === 'custom' ? 'Unrated' : choice.kind === 'stockfish' ? 'Full strength' : choice.elo ? String(choice.elo) : '—'

  return (
    <div className="mx-auto max-w-6xl pb-8">
      <PageHeader title="Engine battles" back="/play" />
      <div className="grid gap-4 px-4 lg:px-6">
        <Panel className="grid gap-3 p-4">
          <p className="text-sm text-fg-3">
            Watch Stockfish, built-in bots, saved clones and imported engines play automatically. Each completed match can be reviewed locally with Stockfish.
          </p>
          <div className={running ? 'pointer-events-none opacity-50' : ''}>
            <Picker label="White" value={white} onChange={setWhite} options={choices.map((choice) => ({ value: choice.id, label: choice.label }))} />
          </div>
          <div className={running ? 'pointer-events-none opacity-50' : ''}>
            <Picker label="Black" value={black} onChange={setBlack} options={choices.map((choice) => ({ value: choice.id, label: choice.label }))} />
          </div>
          <div className={running ? 'pointer-events-none opacity-50' : ''}>
            <Picker label="Hash per engine" value={hashMb} onChange={setHashMb} options={[
              { value: '32', label: '32 MB' },
              { value: '64', label: '64 MB (recommended)' },
              { value: '128', label: '128 MB' },
            ]} />
          </div>
          <label className="flex items-center gap-2 text-sm text-fg-2">
            <input type="checkbox" checked={randomizeOpening} onChange={(event) => setRandomizeOpening(event.target.checked)} />
            Randomize opening choices (MultiPV, first 8 plies)
          </label>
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
          <button className="btn btn-primary w-full" onClick={() => void start()} disabled={running || !choices.length}>
            {reviewing ? <><Cpu size={18} className="animate-pulse" /> Reviewing match…</> : running ? <><Cpu size={18} className="animate-pulse" /> Match running</> : <><Play size={18} weight="fill" /> Start engine battle</>}
          </button>
          {running && <button className="btn w-full" onClick={stop}><Stop size={18} weight="fill" /> Stop match</button>}
          <p role="status" className="rounded-lg bg-panel-2 p-3 text-sm text-fg-2">{message}</p>
          <details className="rounded-lg bg-panel-2 p-3">
            <summary className="cursor-pointer text-sm font-semibold">UCI debug log · last 50 lines per engine</summary>
            <div className="mt-3 grid gap-3">
              {(['white', 'black'] as const).map((side) => (
                <section key={side}>
                  <h3 className="mb-1 text-xs font-bold uppercase text-fg-3">{side} · {side === 'white' ? whiteChoice.label : blackChoice.label}</h3>
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md bg-black/30 p-2 text-[10px] leading-relaxed">{(uciLogs[side] ?? []).join('\n') || 'No UCI output yet.'}</pre>
                </section>
              ))}
            </div>
          </details>
        </Panel>

        <BoardLayout
          top={<PlayerBar name={blackChoice.label} rating={ratingLabel(blackChoice)} color="b" captured={[]} turn={running && viewPly % 2 === 1 ? 'Thinking' : undefined} />}
          bottom={<PlayerBar name={whiteChoice.label} rating={ratingLabel(whiteChoice)} color="w" captured={[]} turn={running && viewPly % 2 === 0 ? 'Thinking' : undefined} />}
          board={<Board fen={shownFen} orientation="w" movable="none" lastMove={shownMove ? [shownMove.from, shownMove.to] : null} />}
          evalBar={<EvalBar score={shownScore} />}
          above={<EvalStrip score={shownScore} />}
          side={
            <Panel className="flex min-h-0 flex-col gap-3 p-3 lg:h-full">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-bold">Game review</h2>
                <ScoreChip score={shownScore} />
              </div>
              {reviewing && reviewProgress && (
                <p className="text-xs text-fg-3">Analysing position {reviewProgress.done} of {reviewProgress.total}…</p>
              )}
              {review && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg bg-panel-2 p-2">
                      <p className="text-xs font-semibold text-fg-3">White accuracy</p>
                      <p className="text-xl font-extrabold tabular">{review.accuracy.white.toFixed(1)}%</p>
                      <p className="text-xs text-fg-3">Performance estimate: ~{estimateRating(review.accuracy.white)}</p>
                    </div>
                    <div className="rounded-lg bg-panel-2 p-2">
                      <p className="text-xs font-semibold text-fg-3">Black accuracy</p>
                      <p className="text-xl font-extrabold tabular">{review.accuracy.black.toFixed(1)}%</p>
                      <p className="text-xs text-fg-3">Performance estimate: ~{estimateRating(review.accuracy.black)}</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1 text-sm">
                    {REVIEW_QUALITIES.map((item) => (
                      <div key={item.quality} className="contents">
                        <QualityIcon quality={item.quality} size={16} />
                        <span className="text-fg-2">{item.label}</span>
                        <span className="tabular font-semibold">{whiteStats?.[item.quality] ?? 0} – {blackStats?.[item.quality] ?? 0}</span>
                      </div>
                    ))}
                    <p className="col-span-3 text-xs text-fg-3">Move counts are White – Black. Performance estimates come from accuracy, not official ratings.</p>
                  </div>
                </>
              )}
              {!review && !reviewing && <p className="text-sm text-fg-3">The evaluation and move-quality review will appear here after the match.</p>}
              <div className="min-h-0 flex-1">
                <h3 className="mb-2 text-sm font-bold text-fg-3">Moves</h3>
                {moves.length ? (
                  <MoveList sans={sans} ply={viewPly} onSelect={running ? undefined : setViewPly} qualities={qualities} className="max-h-[48vh] rounded-lg bg-panel-2 py-1 lg:max-h-none" />
                ) : (
                  <p className="rounded-lg bg-panel-2 p-3 text-sm text-fg-3">Moves will appear here.</p>
                )}
              </div>
              {!running && moves.length > 0 && (
                <button className="btn w-full" onClick={() => setViewPly(moves.length)}>Go to latest position</button>
              )}
            </Panel>
          }
        />
      </div>
    </div>
  )
}
