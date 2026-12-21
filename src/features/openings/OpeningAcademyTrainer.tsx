import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import { Chess } from 'chess.js'
import type { Key } from '@lichess-org/chessground/types'
import { Brain, CheckCircle, ArrowCounterClockwise } from '@phosphor-icons/react'
import { Board } from '../../board/Board'
import { BoardLayout } from '../../board/BoardLayout'
import { Panel } from '../../ui/kit'
import { kvGet, kvSet } from '../../db/db'
import { openingAcademyEntry, type OpeningAcademyEntry } from './academy'

type TrainingPosition = { fen: string; next: number }
const PROGRESS_KEY = 'opening-academy-progress'

function lineToUci(entry: OpeningAcademyEntry): string[] {
  const chess = new Chess()
  return entry.line.split(' ').map((san) => {
    const move = chess.move(san)
    if (!move) throw new Error(`Illegal Academy line: ${entry.name} · ${san}`)
    return `${move.from}${move.to}${move.promotion ?? ''}`
  })
}

function initialPosition(side: 'w' | 'b', moves: string[]): TrainingPosition {
  const chess = new Chess()
  let next = 0
  // When training Black, play the model White move first so the learner is immediately on move.
  while (next < moves.length && chess.turn() !== side) {
    const uci = moves[next++]
    chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
  }
  return { fen: chess.fen(), next }
}

async function markComplete(id: string) {
  const current = await kvGet<string[]>(PROGRESS_KEY, [])
  if (!current.includes(id)) await kvSet(PROGRESS_KEY, [...current, id])
}

export default function OpeningAcademyTrainer() {
  const { id } = useParams()
  const location = useLocation()
  const customOpening = (location.state as { opening?: { name: string; eco: string; line: string } } | null)?.opening
  const [customSide, setCustomSide] = useState<'w' | 'b'>('w')
  const entry = useMemo(() => openingAcademyEntry(id) ?? (customOpening ? {
    id: 'explorer-search', name: customOpening.name, eco: customOpening.eco, side: customSide,
    line: customOpening.line, description: 'Practise this opening from the Explorer search. The opponent replies automatically.',
  } : undefined), [id, customOpening, customSide])
  const moves = useMemo(() => entry ? lineToUci(entry) : [], [entry])
  const initial = useMemo(() => entry ? initialPosition(entry.side, moves) : { fen: new Chess().fen(), next: 0 }, [entry, moves])
  const [fen, setFen] = useState(initial.fen)
  const [nextMove, setNextMove] = useState(initial.next)
  const [feedback, setFeedback] = useState('')
  const [complete, setComplete] = useState(false)
  const [boardRevision, setBoardRevision] = useState(0)

  useEffect(() => {
    setFen(initial.fen)
    setNextMove(initial.next)
    setFeedback('')
    setComplete(false)
  }, [initial])

  const coordinateMoves = useMemo(() => {
    if (!entry) return []
    const chess = new Chess()
    return entry.line.split(' ').map((san, index) => {
      const move = chess.move(san)
      return move ? { index, from: move.from, to: move.to, number: Math.floor(index / 2) + 1, side: index % 2 === 0 ? 'w' : 'b' } : null
    }).filter((move): move is NonNullable<typeof move> => move !== null)
  }, [entry])

  if (!entry) {
    return (
      <div className="mx-auto max-w-2xl p-4">
        <Panel className="p-4">
          <h1 className="text-lg font-extrabold">Opening not found</h1>
          <Link className="btn btn-primary mt-3" to="/openings?tab=academy">Back to Opening Academy</Link>
        </Panel>
      </div>
    )
  }

  const playMove = (from: string, to: string, promotion?: string) => {
    if (complete) return
    const candidate = `${from}${to}${promotion ?? ''}`
    if (candidate !== moves[nextMove]) {
      setFeedback('Not the move in this training line. Try another move.')
      setBoardRevision((revision) => revision + 1)
      return
    }
    const chess = new Chess(fen)
    const played = chess.move({ from, to, promotion })
    if (!played) {
      setFeedback('That move is not legal in this position.')
      setBoardRevision((revision) => revision + 1)
      return
    }
    let index = nextMove + 1
    // Automatically play the opponent's prepared moves up to the learner's next turn.
    while (index < moves.length && chess.turn() !== entry.side) {
      const uci = moves[index++]
      const reply = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] })
      if (!reply) {
        setFeedback('This training line could not be continued.')
        return
      }
    }
    setFen(chess.fen())
    setNextMove(index)
    setFeedback('')
    if (index >= moves.length) {
      setComplete(true)
      void markComplete(entry.id).catch(() => {})
    }
  }

  const restart = () => {
    setFen(initial.fen)
    setNextMove(initial.next)
    setFeedback('')
    setComplete(false)
  }
  const nextUci = moves[nextMove]
  const arrow = nextUci ? [{ orig: nextUci.slice(0, 2) as Key, dest: nextUci.slice(2, 4) as Key }] : []
  const playedCount = nextMove
  const totalMoves = moves.length
  const learnerMoves = Math.ceil(totalMoves / 2)

  return (
    <BoardLayout
      board={
        <Board
          key={boardRevision}
          fen={fen}
          orientation={entry.side}
          movable={!complete ? entry.side : 'none'}
          shapes={arrow}
          onMove={playMove}
        />
      }
      side={
        <Panel className="flex flex-col gap-3 p-4">
          <div className="flex items-start gap-3">
            <Brain size={25} weight="fill" className="text-accent" />
            <div className="min-w-0 flex-1">
              <h1 className="text-lg font-extrabold">{entry.name}</h1>
              <p className="text-sm text-fg-3">{entry.eco} · {entry.side === 'w' ? 'Practise as White' : 'Practise as Black'}</p>
            </div>
          </div>
          <p className="text-sm text-fg-2">{entry.description}</p>
          {customOpening && <div className="grid grid-cols-2 gap-2"><button className={`btn ${customSide === "w" ? "btn-primary" : ""}`} onClick={() => setCustomSide("w")}>Practise as White</button><button className={`btn ${customSide === "b" ? "btn-primary" : ""}`} onClick={() => setCustomSide("b")}>Practise as Black</button></div> }
          <div className="rounded-lg bg-panel-2 p-3">
            <div className="mb-2 text-xs font-bold uppercase tracking-wide text-fg-3">Move coordinates · in order</div>
            <ol className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
              {coordinateMoves.map((move) => (
                <li key={move.index} className={move.index === nextMove ? "font-extrabold text-accent" : "text-fg-2"}>
                  {move.side === "w" ? `${move.number}.` : ""} {move.from}→{move.to}
                </li>
              ))}
            </ol>
            {nextUci && <p className="mt-2 text-sm font-bold text-accent">Next move: {nextUci.slice(0, 2)} → {nextUci.slice(2, 4)}</p>}
          </div>
          <div className="rounded-lg bg-panel-2 p-3">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="font-semibold">Line progress</span>
              <span className="tabular text-fg-3">{Math.min(playedCount, totalMoves)} / {totalMoves} plies</span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-raise">
              <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${Math.min(100, playedCount / Math.max(1, totalMoves) * 100)}%` }} />
            </div>
            <p className="mt-2 text-xs text-fg-3">Your moves: {learnerMoves} · Opponent replies are played automatically.</p>
          </div>
          <p className="text-sm font-semibold" role="status">
            {complete ? <span className="inline-flex items-center gap-2 text-[var(--win-text)]"><CheckCircle size={18} weight="fill" /> Opening completed and saved to your progress.</span> :
              feedback || `Play the next correct move as ${entry.side === 'w' ? 'White' : 'Black'}.`}
          </p>
          {complete ? (
            <div className="grid gap-2">
              <button className="btn btn-primary w-full" onClick={restart}><ArrowCounterClockwise size={18} /> Practise again</button>
              <Link className="btn w-full" to="/openings?tab=academy">Back to Opening Academy</Link>
            </div>
          ) : (
            <button className="btn w-full" onClick={restart}><ArrowCounterClockwise size={18} /> Restart line</button>
          )}
          <p className="text-xs text-fg-3">The trainer checks your moves against this opening line. It is a learning exercise, not a claim that every move is the only good move.</p>
        </Panel>
      }
    />
  )
}
