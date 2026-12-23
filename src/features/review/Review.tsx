import { useCallback, useEffect, useId, useMemo, useReducer, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { CaretLeft, CaretRight, ArrowsDownUp, ChartLineUp, MagnifyingGlass, DotsThreeVertical, Gear } from '@phosphor-icons/react'
import { VideoExport, canExportVideo } from './video/VideoExport'
import type { DrawShape } from '@lichess-org/chessground/draw'
import { Board } from '../../board/Board'
import { useBoardKeys } from '../../board/useBoardKeys'
import { BoardLayout } from '../../board/BoardLayout'
import { PlayerBar, SIDE_HUE, SideAvatar } from '../../board/PlayerBar'
import { MoveList } from '../../board/MoveList'
import { EvalBar, EvalStrip } from '../../board/EvalBar'
import { uciArrow } from '../../board/shapes'
import { EvalGraph } from './EvalGraph'
import { analyzeGame, getGame } from './analyze'
import { BAD_QUALITIES, KEY_QUALITIES, retryAccepted, type MoveReview } from './classify'
import { START_FEN, capturedPieces, moveNumbering } from '../../chess/util'
import { playMoveSound, play } from '../../chess/sounds'
import type { Score } from '../../engine/engine'
import type { GameRow } from '../../db/db'
import { useSettings } from '../../settings'
import { BoardScreenSkeleton, Panel, ProgressBar, Sheet, Toggle, focusPageHeading, previousIsInApp, toast } from '../../ui/kit'
import { NotFound } from '../../ui/NotFound'
import { useBotById } from '../play/useBotById'
import { OpeningRow, useOpeningAt } from '../openings/OpeningRow'
import { BotAvatar } from '../play/BotAvatar'
import { playerName } from '../play/playerName'
import { localDay } from '../../i18n/format'
import { db, put } from '../../db/db'
import { saveTextFile } from '../../ui/files'
import { annotatedPgn } from './pgnExport'
import { bestLineAt, buildCoachExplanation, explainPly, positionScore, type CoachArrow } from './explain'
import { playLine } from './rules'
import { evalBefore } from './retry'
import { SNAP_BACK_DELAY } from '../puzzles/usePuzzle'
import { chessSource, type ReviewSource } from './source'
import { Engine } from '../../engine/engine'
import { customEngineWorker } from '../../engine/customEngines'
import { NO_OVERLAY, overlayReducer, overlayView, type OverlayAction } from './overlay'
import { ReviewActions, Summary } from './Summary'
import { Coach, coachSentence, describeWhy } from './Coach'
import { moveNumberLabel } from './moveNumber'
import { spokenSan } from '../../board/speech'
import { prepareCoachText } from '../../nativeTts'
import { speakableChessText } from './speech'
import { EngineLines } from './EngineLines'
import { MoveNav, NAV_ICON, NavButton } from '../analysis/MoveNav'
import { variantById } from '../variants/catalog'
import { parsePosition } from '../variants/fen'
import { variantMaterial } from '../variants/material'
import { variantSource } from '../variants/review'
import { loadRules, type Rules } from '../variants/rules'
import { pieceNameKey } from '../variants/VariantBoard'
import { VariantPositionBoard } from '../variants/VariantPositionBoard'

type Mode = 'summary' | 'moves'
const NO_FENS: readonly string[] = []
/** analysis progress; `eta` is the estimated time left in ms, once there is a pace to go by */
type Progress = { done: number; total: number; eta: number | null }

interface Loaded {
  game: GameRow
  source: ReviewSource
}

/** The variants' rules library did not load: the one failure that trying again can fix. */
const NO_RULES = 'no-rules'

/**
 * The stored game and what it is reviewed with: chess and Stockfish, or its variant's rules and
 * Fairy-Stockfish. Null when there is no such game, or none that can be read.
 */
async function loadReview(id: string, engineId: string | null): Promise<Loaded | typeof NO_RULES | null> {
  const game = await getGame(id)
  if (!game) return null
  const variant = variantById(game.variant)
  if (game.variant && (!variant || !game.moves)) return null
  let rules: Rules | undefined
  if (variant) {
    try {
      // downloaded on first use
      rules = await loadRules()
    } catch {
      return NO_RULES
    }
  }
  try {
    if (variant && rules) return { game, source: variantSource(game, variant, rules) }
    if (engineId) {
      const custom = await db.customEngines.get(engineId)
      if (custom) {
        const worker = customEngineWorker(custom.source, custom.protocol ?? 'uci', custom.wasm)
        const engine = new Engine(worker.url, custom.name, true)
        return { game, source: chessSource(game.pgn, engine, custom.id, true, worker.revoke) }
      }
    }
    return { game, source: chessSource(game.pgn) }
  } catch {
    // a PGN chess.js can't read, or a start position the variant's rules don't take, is no game to show
    return null
  }
}

/** The review of a saved game, standard or variant: the same screen over whatever the game was played with. */
export default function Review() {
  const { id = '' } = useParams()
  const { t } = useTranslation()
  // undefined while it loads, null when there is no such game
  const [loaded, setLoaded] = useState<Loaded | null | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const reviewEngineId = useSettings((s) => s.reviewEngineId)

  useEffect(() => {
    let alive = true
    let source: ReviewSource | undefined
    setLoaded(undefined)
    setFailed(false)
    loadReview(id, reviewEngineId).then(
      (r) => {
        if (r === NO_RULES) return alive && setFailed(true)
        if (!alive) return r?.source.dispose()
        source = r?.source
        setLoaded(r)
      },
      // the database could not be read: no game to show
      () => alive && setLoaded(null),
    )
    return () => {
      alive = false
      source?.dispose()
    }
  }, [id, attempt, reviewEngineId])

  if (failed)
    return (
      <div className="flex flex-col items-start gap-3 p-6">
        <p className="text-fg-2">{t('variants.loadFailed')}</p>
        <button className="btn" onClick={() => setAttempt((n) => n + 1)}>
          {t('common.retry')}
        </button>
      </div>
    )
  if (loaded === undefined) return <BoardScreenSkeleton />
  if (loaded === null)
    return (
      <NotFound
        title={t('review.notFound')}
        action={
          <Link to="/games" className="btn btn-primary">
            {t('nav.games')}
          </Link>
        }
      />
    )
  return <ReviewScreen key={loaded.game.id} row={loaded.game} source={loaded.source} />
}

function ReviewScreen({ row, source }: { row: GameRow; source: ReviewSource }) {
  const { t, i18n } = useTranslation()
  const nav = useNavigate()
  const depth = useSettings((s) => s.reviewDepth)
  const coachVoice = useSettings((s) => s.coachVoice)
  const coachVoiceId = useSettings((s) => s.coachVoiceId)
  const coachSpeed = useSettings((s) => s.coachSpeed)
  const coachPreloadAll = useSettings((s) => s.coachPreloadAll)
  const setSettings = useSettings((s) => s.set)
  const moveRatingExplanation = useSettings((s) => s.moveRatingExplanation)
  const { parsed, rules } = source
  const variant = source.variant?.variant
  const total = parsed.moves.length
  const [game, setGame] = useState(row)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [engineFailed, setEngineFailed] = useState(false)
  // ?ply=N is the moves view on that move (0 too); without it, the summary. Kept in the URL so a reload stays put
  const [search, setSearch] = useSearchParams()
  const [mode, setMode] = useState<Mode>(search.has('ply') ? 'moves' : 'summary')
  // a ?ply past the end of the game lands on its last move
  const [ply, setPly] = useState(() => Math.min(total, Math.max(0, Math.floor(Number(search.get('ply')) || 0))))
  const [moreOpen, setMoreOpen] = useState(false)
  const [reviewSettingsOpen, setReviewSettingsOpen] = useState(false)
  const headerRef = useRef<HTMLDivElement>(null)
  const keyLabelId = useId()
  const [orientation, setOrientation] = useState<'white' | 'black'>(row.userColor === 'b' ? 'black' : 'white')
  // the best move, a retry or a picked engine line, shown over the viewed move
  const [overlay, dispatch] = useReducer(overlayReducer, NO_OVERLAY)
  const { variation, retry, lineArrow, lineStep } = overlayView(overlay)
  const [autoPlayingLine, setAutoPlayingLine] = useState(false)
  const [videoOpen, setVideoOpen] = useState(false)
  // set each render while a line is picked: the board keys step through it instead of the game
  const lineKeys = useRef<((p: number) => boolean) | null>(null)
  // the position a move has just been played into: its piece slides there (the variant board is told; the standard one sees it)
  const [played, setPlayed] = useState<string | null>(null)

  const retryTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  // bumped whenever the retry is abandoned, so a pending engine check or reset timer is dropped
  const retryGen = useRef(0)
  const cancelRetry = useCallback(() => {
    retryGen.current++
    clearTimeout(retryTimer.current)
  }, [])
  useEffect(() => cancelRetry, [cancelRetry])
  // leaving a mode drops whatever the retry still had pending
  const switchOverlay = useCallback(
    (action: OverlayAction) => {
      cancelRetry()
      setAutoPlayingLine(false)
      dispatch(action)
    },
    [cancelRetry],
  )
  const flip = useCallback(() => setOrientation((o) => (o === 'white' ? 'black' : 'white')), [])

  // analyze when missing
  useEffect(() => {
    if (game.review && game.review.engineId === (source.engineId ?? null) && game.review.depth === depth) return
    const signal = { cancelled: false }
    setProgress({ done: 0, total: 1, eta: null })
    setEngineFailed(false)
    const t0 = performance.now()
    // time left from the pace so far; the first moves include the engine's start-up, so wait for a few
    const onProgress = (done: number, total: number) =>
      setProgress({ done, total, eta: done >= 3 && done < total ? ((performance.now() - t0) / done) * (total - done) : null })
    source
      .analyst(depth)
      .then((analyst) => analyzeGame(game, parsed, depth, analyst, onProgress, signal, source.engineId ?? null))
      .then(
        (review) => {
          if (review && !signal.cancelled) {
            setGame({ ...game, review })
            setProgress(null)
          }
        },
        () => !signal.cancelled && setEngineFailed(true),
      )
    return () => {
      signal.cancelled = true
      source.stop()
    }
  }, [game, depth, source, parsed])
const sans = useMemo(() => parsed.moves.map((m) => m.san), [parsed])
  const qualities = useMemo(() => game.review?.moves.map((m) => m.quality), [game.review])
  const review = game.review
  // the summary shows where the game ended, with the result on the kings
  const at = mode === 'summary' && review ? total : ply
  // the opening reached at the viewed move, as on the analysis board; the book is standard chess
  const openingAt = useOpeningAt(variant ? NO_FENS : parsed.fens, at)
  // the turning points: great finds and errors, the user's own when we know their colour
  const keyMoments = useMemo(
    () =>
      (review?.moves ?? []).filter(
        (m) => KEY_QUALITIES.includes(m.quality) && (!game.userColor || m.color === game.userColor || m.quality === 'blunder'),
      ),
    [review, game.userColor],
  )

  const exportPgn = () => {
    const name = `${game.white}-${game.black}-${localDay(game.date)}`.replace(/[^\w-]+/g, '_')
    void saveTextFile(`${name}.pgn`, annotatedPgn(game, (q) => t(`review.q.${q}`)), 'application/x-chess-pgn').catch(() => {})
  }

  const reanalyze = async () => {
    // dropping the stored review makes the analysis effect run again at the current depth
    const fresh = await put<GameRow>('games', { ...game, review: undefined })
    // a retry still waiting for the engine is about the review that goes
    switchOverlay({ type: 'clear' })
    setMode('summary')
    setGame(fresh)
  }

  // shows move `p`, coming from move `from`; any step from the summary opens the moves view
  const moveTo = useCallback(
    (p: number, from: number) => {
      const next = Math.max(0, Math.min(total, p))
      switchOverlay({ type: 'clear' })
      const forward = next === from + 1 && from < total
      if (forward) playMoveSound(parsed.moves[from])
      setPlayed(forward ? parsed.fens[next] : null)
      if (review) setMode('moves')
      setPly(next)
    },
    [parsed, total, switchOverlay, review],
  )
  const goto = useCallback((p: number) => moveTo(p, at), [moveTo, at])
  const startReview = () => moveTo(1, 0)
  const backToSummary = () => {
    switchOverlay({ type: 'clear' })
    setMode('summary')
    // the back button goes away with the moves view
    focusPageHeading()
  }

  // Prepare every eligible move's explanation before the review is shown. Book moves are deliberately skipped.
  const preparedCoach = useMemo(() => {
    if (!review || variant || !moveRatingExplanation) return []
    return review.moves.map((move, index) => {
      const ply = index + 1
      if (move.quality === 'book') return null
      const why = explainPly(review, parsed.fens, ply)
      const coach = buildCoachExplanation(move, parsed.fens[ply - 1], positionScore(review, ply - 1), bestLineAt(review, ply))
      return { why, coach }
    })
  }, [review, parsed.fens, variant, moveRatingExplanation, t])

  // Coach text is created once Stockfish has completed its review. Prepare each line in
  // order so native synthesis stays bounded and never runs a parallel generation queue.
  useEffect(() => {
    if (!coachPreloadAll || !coachVoice || !review || variant || !/^en(?:-|$)/i.test(i18n.language)) return
    let cancelled = false
    const prepareAll = async () => {
      for (let index = 0; index < review.moves.length && !cancelled; index++) {
        const move = review.moves[index]
        if (move.quality === 'book') continue
        const headline = coachSentence(move, null, move.san, t)
        const explanation = preparedCoach[index]?.coach?.text
        const line = speakableChessText(explanation ? `${headline}. ${explanation}` : headline)
        if (!line) continue
        try { await prepareCoachText(line, coachVoiceId, coachSpeed) } catch { /* continue with remaining moves */ }
      }
    }
    void prepareAll()
    return () => { cancelled = true }
  }, [coachPreloadAll, coachVoice, coachVoiceId, coachSpeed, review, preparedCoach, variant, i18n.language, t])

  const why = at > 0 ? preparedCoach[at - 1]?.why ?? null : null

  const keyGoto = useCallback((p: number) => lineKeys.current?.(p) || goto(p), [goto])
  useBoardKeys({ ply: at, total, goto: keyGoto, flip })

  // the view and the move go to the URL (replacing the entry), so a reload or a shared link opens the same place
  const wantPly = mode === 'moves' ? String(ply) : null
  useEffect(() => {
    if (search.get('ply') === wantPly) return
    setSearch(
      (prev) => {
        const next = new URLSearchParams(prev)
        if (wantPly === null) next.delete('ply')
        else next.set('ply', wantPly)
        return next
      },
      { replace: true },
    )
  }, [wantPly, search, setSearch])

  // on phones the summary leaves the page scrolled down to the panel: bring the whole board back into view
  const prevMode = useRef(mode)
  useEffect(() => {
    const was = prevMode.current
    prevMode.current = mode
    if (was !== 'summary' || mode !== 'moves' || !matchMedia('(max-width: 63.98rem)').matches) return
    headerRef.current?.closest('.board-layout')?.querySelector('.bl-board')?.scrollIntoView({ block: 'start' })
  }, [mode])

  const current: MoveReview | undefined = review && at > 0 ? review.moves[at - 1] : undefined
  const positionLines = mode === 'moves' && !variation && !retry ? review?.lines?.[at] : undefined
  const pickedLine = lineArrow !== null ? positionLines?.[lineArrow] : undefined
  // played once per line and step, not per render: a variant's rules make a board for every move
  const lineFen = parsed.fens[at]
  const lineView = useMemo(
    () => (pickedLine && lineStep > 0 ? playLine(rules, lineFen, pickedLine.pv, lineStep) : null),
    [rules, lineFen, pickedLine, lineStep],
  )
  const lineLength = useMemo(() => (pickedLine ? playLine(rules, lineFen, pickedLine.pv, pickedLine.pv.length).played : 0), [rules, lineFen, pickedLine])
  const stepLine = (d: number) => {
    const next = Math.max(0, Math.min(lineLength, lineStep + d))
    if (next === lineStep || !pickedLine) return
    const m = next > lineStep ? playLine(rules, parsed.fens[at], pickedLine.pv, next).last : null
    if (m) playMoveSound(m)
    setPlayed(m?.fen ?? null)
    dispatch({ type: 'step', step: next })
  }
  const playEngineLine = () => {
    if (!positionLines?.length) return
    switchOverlay({ type: 'clear' })
    dispatch({ type: 'pick', index: 0 })
    setAutoPlayingLine(true)
  }

  // Play the top engine continuation on the board, one actual move per second, capped at six plies.
  useEffect(() => {
    if (!autoPlayingLine) return
    if (!pickedLine || lineStep >= Math.min(6, lineLength)) {
      setAutoPlayingLine(false)
      return
    }
    const timer = setTimeout(() => {
      const next = lineStep + 1
      const m = playLine(rules, parsed.fens[at], pickedLine.pv, next).last
      if (!m) {
        setAutoPlayingLine(false)
        return
      }
      playMoveSound(m)
      setPlayed(m.fen)
      dispatch({ type: 'step', step: next })
    }, 1000)
    return () => clearTimeout(timer)
  }, [autoPlayingLine, pickedLine, lineStep, lineLength, rules, parsed.fens, at])
  lineKeys.current = pickedLine
    ? (p) => {
        // ← → step the line (also at the game's ends, where the target ply is clamped); ← from its start leaves it
        if (p === at + 1 || (p === at && at === total)) stepLine(1)
        else if (p === at - 1 || (p === at && at === 0)) {
          if (lineStep > 0) stepLine(-1)
          else dispatch({ type: 'clear' })
        } else return false
        return true
      }
    : null
  const fen = variation?.fen ?? lineView?.fen ?? (retry ? parsed.fens[at - 1] : parsed.fens[at])
  // the move that led to what the board shows; a retry starts from the position before the game's move
  const led = variation ? variation.lastMove : lineView?.last ? [lineView.last.from, lineView.last.to] : null
  const gameMove = retry ? parsed.moves[at - 2] : parsed.moves[at - 1]
  const lastFrom = led ? led[0] : gameMove?.from
  const lastTo = led ? led[1] : gameMove?.to
  // the boards are memoized: what they are given stays the same object while it says the same
  const lastMove = useMemo<[string, string] | null>(() => (lastFrom && lastTo ? [lastFrom, lastTo] : null), [lastFrom, lastTo])
  const score: Score | undefined = current ? current.scoreAfter : review ? positionScore(review, 0) : undefined

  const coachExplanation = at > 0 ? preparedCoach[at - 1]?.coach ?? null : null

  const pickedUci = pickedLine?.pv[lineStep]
  const [animatedArrows, setAnimatedArrows] = useState<CoachArrow[]>([])
  const coachKey =
    mode === 'moves' && !variation && !retry && pickedUci === undefined && coachExplanation
      ? `${at}:${current?.uci ?? ''}`
      : null

  useEffect(() => {
    if (!coachKey || !coachExplanation) {
      setAnimatedArrows([])
      return
    }
    setAnimatedArrows([])
    // When speech is available, reveal each arrow as the spoken explanation advances.
    // Browsers without speech synthesis retain the timed visual-only sequence.
    if (coachVoice && typeof window !== 'undefined' && ('speechSynthesis' in window || Capacitor.getPlatform() === 'android')) {
      const onProgress = (event: Event) => {
        const progress = (event as CustomEvent<{ progress?: number }>).detail?.progress ?? 0
        const visible = coachExplanation.steps.filter((_, i) => i === 0 || progress >= i / coachExplanation.steps.length)
        setAnimatedArrows(visible.map((step) => step.arrow))
      }
      window.addEventListener('openchess:coach-progress', onProgress)
      return () => window.removeEventListener('openchess:coach-progress', onProgress)
    }
    const timers = coachExplanation.steps.map((step) =>
      setTimeout(() => {
        setAnimatedArrows((prev) =>
          prev.some((a) => a.orig === step.arrow.orig && a.dest === step.arrow.dest && a.brush === step.arrow.brush)
            ? prev
            : [...prev, step.arrow],
        )
      }, step.delayMs),
    )
    return () => {
      for (const id of timers) clearTimeout(id)
    }
  }, [coachKey, coachExplanation, coachVoice])

  const mapCoachBrush = (brush: CoachArrow['brush']): string => {
    switch (brush) {
      case 'red':
        return 'red'
      case 'blue':
        return 'paleBlue'
      case 'yellow':
        return 'yellow'
      case 'green':
      default:
        return 'green'
    }
  }

  const shapes = useMemo<DrawShape[]>(() => {
    if (pickedUci) return [uciArrow(pickedUci, 'paleBlue')]
    if (coachKey && animatedArrows.length > 0) {
      return animatedArrows.map((a) => uciArrow(`${a.orig}${a.dest}`, mapCoachBrush(a.brush)))
    }
    return []
  }, [pickedUci, coachKey, animatedArrows])

const badgeSquare = mode !== 'moves' || retry ? null : variation ? (variation.quality ? variation.lastMove[1] : null) : !lineView && current ? parsed.moves[at - 1].to : null
  const badgeQuality = variation ? variation.quality : current?.quality
  const badge = useMemo(() => (badgeSquare && badgeQuality ? { square: badgeSquare, quality: badgeQuality } : null), [badgeSquare, badgeQuality])
  // a retried move is marked as every trainer marks an answer: its square green or red
  const verdict = retry === 'right' || retry === 'wrong' ? retry : null
  const verdictSquare = verdict && variation ? variation.lastMove[1] : null
  const highlights = useMemo(() => (verdict && verdictSquare ? new Map([[verdictSquare, verdict]]) : undefined), [verdict, verdictSquare])

  const h = parsed.headers
  const result = (h.Result ?? game.result) as '1-0' | '0-1' | '1/2-1/2' | '*'
  // what the last position itself says of the end, asked of the rules once
  const reason = useMemo(() => endReason(h.Termination, rules.isCheckmate(parsed.fens[total])), [h.Termination, rules, parsed, total])
  const ended = at === total && !variation && !retry && !lineView && result !== '*'
  const outcome = useMemo(() => (ended ? { result, reason } : null), [ended, result, reason])

  const position = useMemo(() => (variant ? parsePosition(fen) : null), [variant, fen])
  const cap = useMemo(() => (variant ? variantMaterial(variant, position) : capturedPieces(fen, parsed.startFen)), [variant, position, fen, parsed.startFen])
  // a clone or a league rival keeps the face it had during the game, as the built-in bots do
  const bot = useBotById(game.botId)
  // chess.js fills missing headers with "?": the names stored with the game are better then
  const header = (v: string | undefined) => (v && v !== '?' ? v : undefined)
  const whiteName = playerName(header(h.White) ?? game.white, game.source, t)
  const blackName = playerName(header(h.Black) ?? game.black, game.source, t)
  const bar = (c: 'w' | 'b') => {
    const elo = c === 'w' ? h.WhiteElo || game.whiteElo : h.BlackElo || game.blackElo
    // three-check: each bar counts the checks its side has given, as during the game
    const checks = position?.checksLeft ? t('variants.checksGiven', { n: 3 - position.checksLeft[c === 'w' ? 'b' : 'w'] }) : null
    const isBot = !!bot && !!game.userColor && c !== game.userColor
    return (
      <PlayerBar
        name={c === 'w' ? whiteName : blackName}
        rating={checks ? [elo, checks].filter(Boolean).join(' · ') : elo}
        color={c}
        captured={c === 'w' ? cap.byWhite : cap.byBlack}
        advantage={c === 'w' ? cap.diff : -cap.diff}
        hue={isBot ? bot.hue : SIDE_HUE[c]}
        // two players at one screen keep the avatars they had during the game
        avatar={isBot ? <BotAvatar bot={bot} size={40} /> : game.source === 'local' ? <SideAvatar side={c} /> : undefined}
      />
    )
  }

  const showBest = () => {
    if (!current?.bestUci) return
    const m = rules.play(parsed.fens[at - 1], current.bestUci)
    if (!m) return
    playMoveSound(m)
    setPlayed(m.fen)
    switchOverlay({ type: 'best', variation: { fen: m.fen, lastMove: [m.from, m.to], quality: 'best' } })
  }

  // the button is a switch: pressed while a retry is on, and pressing it again leaves the retry
  const toggleRetry = () => switchOverlay(retry ? { type: 'clear' } : { type: 'retry', phase: 'waiting' })

  const onRetryMove = async (from: string, to: string, promotion?: string) => {
    if (!current || !review) return
    const before = parsed.fens[at - 1]
    const uci = from + to + (promotion ?? '')
    const m = rules.play(before, uci)
    if (!m) return
    playMoveSound(m)
    setPlayed(m.fen)
    cancelRetry()
    const gen = retryGen.current
    const lastMove: [string, string] = [m.from, m.to]
    // the move stays on the board, locked, while the engine looks at it
    dispatch({ type: 'retry', phase: 'checking', variation: { fen: m.fen, lastMove } })
    let good = uci === current.bestUci && uci !== current.uci
    if (!good && uci !== current.uci) {
      let after: Score
      try {
        after = await source.retryScore(at, uci, m.fen)
      } catch {
        if (gen !== retryGen.current) return
        toast(t('review.retryFailed'), 'error')
        dispatch({ type: 'clear' })
        return
      }
      // the user moved on (or moved again) while the engine was thinking
      if (gen !== retryGen.current) return
      good = retryAccepted(evalBefore(review, parsed.fens, at), { fen: m.fen, lines: [], score: after }, uci, current.uci, rules.grade)
    }
    if (good) {
      play('correct')
      dispatch({ type: 'retry', phase: 'right', variation: { fen: m.fen, lastMove } })
    } else {
      play('wrong')
      dispatch({ type: 'retry', phase: 'wrong', variation: { fen: m.fen, lastMove } })
      // back to the position to try again, at the pace of the other trainers
      retryTimer.current = setTimeout(() => dispatch({ type: 'retry', phase: 'waiting' }), SNAP_BACK_DELAY)
    }
  }

  const userColor = game.userColor
  const retryable = current && BAD_QUALITIES.includes(current.quality)
  const inMoves = mode === 'moves' && !!review
  // the video draws a standard board
  const onVideo = !variant && canExportVideo() ? () => setVideoOpen(true) : undefined
  const variantName = variant ? t(`variants.v.${variant.id}.name`) : undefined
  // a retry is one move: none while the one just tried is being looked at
  const movable = retry === 'waiting' && !variation && !!current
  // a variant's letters are read with that variant's names, as during the game ("Ac4" is an archbishop)
  const spokenPiece = variant ? (letter: string) => t(pieceNameKey(letter, variant.fairy)) : undefined
  const announcement = !inMoves
    ? ''
    : current
      ? [
          `${moveNumberLabel(at, parsed.startFen, '...')} ${coachSentence(current, retry, spokenSan(current.san, t, spokenPiece), t)}`,
          coachExplanation && !retry ? coachExplanation.text : why && !retry ? describeWhy(why, t, i18n.language) : '',
        ]
          .filter(Boolean)
          .join(' ')
      : t('review.graphStart')
  // the analysis board takes the game as it is being looked at: every move, the one on screen and the board's side.
  // A position off the game's line (the best move, a retry, an engine line) goes alone
  const toAnalysis = () => {
    const q = new URLSearchParams({ orientation })
    if (variation || retry || lineView) q.set('fen', fen)
    else {
      if (parsed.startFen !== START_FEN) q.set('fen', parsed.startFen)
      q.set('moves', sans.join(' '))
      q.set('ply', String(at))
    }
    nav(`/analysis?${q}`)
  }
  // leaving drops the analysis: the effect's cleanup cancels it and stops the engine
  const cancelAnalysis = () => (previousIsInApp() ? nav(-1) : nav('/games', { replace: true }))

  return (
    <BoardLayout
      above={review ? <EvalStrip score={score} orientation={orientation} /> : undefined}
      top={orientation === 'white' ? bar('b') : bar('w')}
      bottom={orientation === 'white' ? bar('w') : bar('b')}
      evalBar={review ? <EvalBar score={score} orientation={orientation} /> : undefined}
      board={
        source.variant ? (
          <VariantPositionBoard
            rules={source.variant.rules}
            variant={source.variant.variant}
            fen={fen}
            orientation={orientation === 'white' ? 'w' : 'b'}
            lastMove={lastMove}
            slide={played === fen}
            shapes={shapes}
            highlights={highlights}
            badge={badge}
            outcome={outcome}
            movable={movable}
            onMove={onRetryMove}
          />
        ) : (
          <Board
            fen={fen}
            orientation={orientation}
            lastMove={lastMove}
            shapes={shapes}
            highlights={highlights}
            badge={badge}
            outcome={outcome}
            movable={movable ? (current.color === 'w' ? 'white' : 'black') : 'none'}
            onMove={onRetryMove}
          />
        )
      }
      side={
        <Panel className="flex flex-col overflow-hidden lg:h-full">
          <div ref={headerRef} className="flex items-center gap-2 border-b border-line px-4 py-3">
            {inMoves ? (
              <button
                className="btn btn-ghost btn-icon -ml-2"
                onClick={backToSummary}
                aria-label={t('review.backToSummary')}
                title={t('review.backToSummary')}
              >
                <CaretLeft size={20} weight="bold" />
              </button>
            ) : (
              <ChartLineUp size={20} weight="bold" className="text-accent" />
            )}
            <h1 className="text-lg font-extrabold">{t('review.title')}</h1>
            {inMoves && (
              <button
                className="btn btn-ghost btn-icon ml-auto"
                onClick={() => setMoreOpen(true)}
                aria-label={t('review.more')}
                title={t('review.more')}
                aria-haspopup="dialog"
              >
                <DotsThreeVertical size={20} weight="bold" />
              </button>
            )}
            <button
              className={`btn btn-ghost btn-icon ${inMoves ? '' : 'ml-auto'}`}
              onClick={() => setReviewSettingsOpen(true)}
              aria-label="Review settings"
              title="Review settings"
            >
              <Gear size={20} weight="bold" />
            </button>
            <button
              className={`btn btn-ghost btn-icon -mr-2`}
              onClick={flip}
              aria-label={t('common.flip')}
              title={t('common.flip')}
            >
              <ArrowsDownUp size={20} weight="bold" />
            </button>
          </div>

          {!review ? (
            <Analyzing progress={progress} failed={engineFailed} onCancel={cancelAnalysis} />
          ) : mode === 'summary' ? (
            <Summary
              game={game}
              whiteName={whiteName}
              blackName={blackName}
              moves={review.moves}
              accuracy={review.accuracy}
              userColor={userColor}
              onStart={startReview}
              curve={review.curve}
              ply={at}
              onSelect={goto}
              keyMoments={keyMoments}
              startFen={parsed.startFen}
              variant={variantName}
              onExport={exportPgn}
              onReanalyze={reanalyze}
              onVideo={onVideo}
            />
          ) : (
            <>
              <Coach
                move={current}
                why={why}
                coach={coachExplanation}
                retry={retry}
                variation={!!variation && !retry}
                onBest={showBest}
                onPlayLine={playEngineLine}
                canPlayLine={!!positionLines?.length}
                onRetry={retryable ? toggleRetry : undefined}
                opening={game.opening}
                variant={variantName}
                nextSpeech={(() => {
                  const nextMove = review.moves[at]
                  const nextPrepared = preparedCoach[at]
                  if (!nextMove || nextMove.quality === 'book') return undefined
                  const nextHeadline = coachSentence(nextMove, null, nextMove.san, t)
                  const nextWhy = nextPrepared?.coach?.text ?? (nextPrepared?.why ? describeWhy(nextPrepared.why, t, i18n.language) : '')
                  return nextWhy ? `${nextHeadline}. ${nextWhy}` : nextHeadline
                })()}
              />
              {!variation && !retry && (
                <EngineLines
                  rules={rules}
                  fen={parsed.fens[at]}
                  lines={positionLines}
                  missing={!review.lines}
                  picked={lineArrow}
                  step={lineStep}
                  onPick={(i) => switchOverlay({ type: 'pick', index: i })}
                  onStep={stepLine}
                  onReanalyze={reanalyze}
                />
              )}
              {/* the key-moment arrows belong to the graph, whose dots mark those moments; the move list is its own block */}
              <div className="border-b border-line px-3 py-3">
                <EvalGraph curve={review.curve} moves={review.moves} ply={at} onSelect={goto} startFen={parsed.startFen} height={64} />
                {keyMoments.length > 0 && (
                  <div className="mt-2 flex items-center gap-2 text-sm" role="group" aria-labelledby={keyLabelId}>
                    <span id={keyLabelId} className="font-semibold text-fg-3">
                      {t('review.keyMoments')}
                    </span>
                    <button
                      className="btn btn-ghost btn-icon ml-auto"
                      aria-label={t('review.prevKey')}
                      title={t('review.prevKey')}
                      disabled={!keyMoments.some((m) => m.ply < at)}
                      onClick={() => goto([...keyMoments].reverse().find((m) => m.ply < at)!.ply)}
                    >
                      <CaretLeft size={18} weight="bold" />
                    </button>
                    <button
                      className="btn btn-ghost btn-icon -mr-1"
                      aria-label={t('review.nextKey')}
                      title={t('review.nextKey')}
                      disabled={!keyMoments.some((m) => m.ply > at)}
                      onClick={() => goto(keyMoments.find((m) => m.ply > at)!.ply)}
                    >
                      <CaretRight size={18} weight="bold" />
                    </button>
                  </div>
                )}
              </div>
              <OpeningRow opening={openingAt} />
              <MoveList
                sans={sans}
                ply={at}
                onSelect={goto}
                qualities={qualities}
                {...moveNumbering(parsed.startFen)}
                className="min-h-[140px] flex-1 py-2"
              />
            </>
          )}
          {/* the move, its verdict and the coach's reason, read out as the viewed move changes */}
          <div role="status" aria-live="polite" aria-atomic className="sr-only">
            {announcement}
          </div>

          <MoveNav
            ply={at}
            total={total}
            goto={goto}
            next={
              // neutral like its neighbours: "Start review" is the one primary action of the summary
              <NavButton label={t('review.next')} onClick={() => (inMoves ? goto(at + 1) : startReview())} disabled={!review}>
                <CaretRight size={NAV_ICON} weight="bold" />
              </NavButton>
            }
            extra={
              // the analysis board is Stockfish's: it knows standard chess only
              variant ? undefined : (
                <NavButton label={t('nav.analysis')} onClick={toAnalysis}>
                  <MagnifyingGlass size={NAV_ICON} weight="bold" />
                </NavButton>
              )
            }
          />
          {/* a sheet: fixed on screen, so it can live in the panel */}
          {review && !variant && (
            <VideoExport
              open={videoOpen}
              onClose={() => setVideoOpen(false)}
              game={game}
              parsed={parsed}
              whiteName={whiteName}
              blackName={blackName}
              orientation={orientation}
            />
          )}
          {/* the summary's other actions, for the moves view */}
          <Sheet open={reviewSettingsOpen} onClose={() => setReviewSettingsOpen(false)} title="Review settings">
            <div className="divide-y divide-line px-4">
              <Toggle checked={moveRatingExplanation} onChange={(v) => setSettings({ moveRatingExplanation: v })} label="Move-rating explanations" />
              <Toggle checked={coachVoice} onChange={(v) => setSettings({ coachVoice: v })} label="Text-to-speech" />
              <Toggle checked={coachPreloadAll} onChange={(v) => setSettings({ coachPreloadAll: v, ...(v ? { coachPreload: false } : {}) })} label="Preload all review audio (Android, English)" />
            </div>
          </Sheet>
          <Sheet open={moreOpen} onClose={() => setMoreOpen(false)} title={t('review.more')}>
            <ReviewActions
              onExport={() => {
                setMoreOpen(false)
                exportPgn()
              }}
              onReanalyze={() => {
                setMoreOpen(false)
                void reanalyze()
              }}
              onVideo={
                onVideo &&
                (() => {
                  setMoreOpen(false)
                  onVideo()
                })
              }
            />
          </Sheet>
        </Panel>
      }
    />
  )
}

/** Normalises our own, Lichess and chess.com termination headers; `mate` is what the final position itself says. */
function endReason(termination: string | undefined, mate: boolean): string {
  const t = (termination ?? '').toLowerCase()
  if (mate || t.includes('checkmate')) return 'checkmate'
  if (t.includes('resign')) return 'resign'
  if (t.includes('time')) return 'timeout'
  return t || 'other'
}

function Analyzing({ progress, failed, onCancel }: { progress: Progress | null; failed: boolean; onCancel: () => void }) {
  const { t } = useTranslation()
  if (failed) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <p className="text-fg-2">{t('review.engineFailed')}</p>
        <button className="btn btn-primary" onClick={() => location.reload()}>
          {t('review.reload')}
        </button>
      </div>
    )
  }
  const eta = progress?.eta
  // rounded so the figure does not flicker from move to move
  const etaText =
    eta == null ? null : eta < 55_000 ? t('review.etaSeconds', { count: Math.max(5, Math.round(eta / 5000) * 5) }) : t('review.etaMinutes', { count: Math.round(eta / 60_000) })
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
      <div className="text-lg font-bold">{t('review.analyzing')}</div>
      <ProgressBar value={progress?.done ?? 0} max={Math.max(1, progress?.total ?? 1)} label={t('review.analyzing')} className="w-full max-w-[260px]" />
      {progress && (
        <div className="tabular text-sm text-fg-3">
          <p>{t('review.progress', { n: progress.done, total: progress.total })}</p>
          {etaText && <p>{etaText}</p>}
        </div>
      )}
      <button className="btn" onClick={onCancel}>
        {t('common.cancel')}
      </button>
    </div>
  )
}
