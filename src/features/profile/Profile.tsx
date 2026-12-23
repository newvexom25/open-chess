import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Trans, useTranslation } from 'react-i18next'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  ArrowsClockwise,
  CircleNotch,
  DownloadSimple,
  EnvelopeSimple,
  Fire,
  GoogleLogo,
  SignOut,
  Trophy,
  UploadSimple,
  WarningCircle,
} from '@phosphor-icons/react'
import { EmptyState, LinkRow, PageHeader, Panel, RowChevron, SectionTitle, Skeleton, SkeletonText, TimeAgo, toast, timeAgo } from '../../ui/kit'
import { db, kvGet } from '../../db/db'
import { Engine, sharedEngine } from '../../engine/engine'
import { customEngineWorker } from '../../engine/customEngines'
import { chesscomArchives, chesscomMonth, importRemote } from '../import/sources'
import { analyzeGame, chessAnalyst, parseGame } from '../review/analyze'
import { botGameDays } from '../../db/games'
import { getPuzzleRating } from '../puzzles/puzzlesData'
import { BOTS, botName, resolveBot, type Bot } from '../play/bots'
import { BotAvatar } from '../play/BotAvatar'
import { Avatar } from '../../board/PlayerBar'
import { botFromRef } from '../play/botRef'
import { useLeague } from '../league/store'
import { isProvisional } from '../league/league'
import { goalProgress } from '../goals/progress'
import { RatingChart } from './RatingChart'
import { useSettings } from '../../settings'
import { exportBackup, importBackup, signInWithEmail, signInWithGoogle, signOut, syncConfigured, syncNow, useSync } from '../../sync/sync'
import { saveTextFile } from '../../ui/files'
import { fmtDecimal, localDay } from '../../i18n/format'
import { PieceIcon } from '../../board/PieceIcon'
import { addOutcome, emptyWdl, gameOutcome, gameSpeed, outcomeScore, SPEEDS, userAccuracy, wdlGames, type Wdl } from './gameFilter'
import { QUALITIES, type Quality } from '../../chess/quality'

/** The one sign for "no figure yet", everywhere on the page. */
const NONE = '–'

/** A row of "Against bots": a built-in bot, a clone, or every league rival together. */
type VsRow = Wdl & { key: string; kind: 'bot' | 'clone' | 'custom' | 'league'; bot?: Bot; name: string; rank: number }

/** Locale-aware integers and percentages (ratings are written without a thousands separator). */
function useNumbers(lang: string) {
  return useMemo(() => {
    const int = new Intl.NumberFormat(lang, { maximumFractionDigits: 0, useGrouping: false })
    const pct = new Intl.NumberFormat(lang, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 })
    return { int: (n: number) => int.format(n), pct: (n: number) => pct.format(n / 100) }
  }, [lang])
}

export default function Profile() {
  const { t } = useTranslation()
  const lang = useSettings((s) => s.lang)
  const profileName = useSettings((s) => s.profileName)
  const chessComUsername = useSettings((s) => s.chessComUsername)
  const chessComCheckIntervalHours = useSettings((s) => s.chessComCheckIntervalHours)
  const reviewDepth = useSettings((s) => s.reviewDepth)
  const reviewEngineId = useSettings((s) => s.reviewEngineId)
  const setSettings = useSettings((s) => s.set)
  const [onlineRatings, setOnlineRatings] = useState<{ rapid?: number; blitz?: number; bullet?: number } | null>(null)
  const [onlineStatus, setOnlineStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [gameTask, setGameTask] = useState<{ kind: 'import' | 'analysis'; done: number; total: number; current?: string } | null>(null)
  const [gameTaskError, setGameTaskError] = useState<string | null>(null)
  const taskCancelled = useRef(false)
  const importController = useRef<AbortController | null>(null)
  const activeAnalysis = useRef<{ cancelled: boolean } | null>(null)
  const activeReviewEngine = useRef<Engine | null>(null)
  const activeReviewCleanup = useRef<(() => void) | null>(null)
  const fmt = useNumbers(lang)
  const league = useLeague()
  const streak = useLiveQuery(async () => goalProgress(await db.puzzleAttempts.toArray(), await botGameDays()).streak, [])
  const data = useLiveQuery(async () => {
    // rows are streamed with each() and reduced to a few numbers, so the PGNs and
    // reviews of every game are never held in memory at once
    // distinct puzzles, as in the puzzles hub
    const solvedIds = new Set<string>()
    const history: { date: number; rating: number }[] = []
    const chessComEvaluation: { date: number; rating: number }[] = []
    const chessComRatingHistory: { date: number; rating: number }[] = []
    let chessComUserMoves = 0
    const chessComQualityCounts = Object.fromEntries(QUALITIES.map((quality) => [quality, 0])) as Record<Quality, number>
    const attemptsDone = db.puzzleAttempts.orderBy('date').each((a) => {
      if (a.deleted) return
      if (a.solved) solvedIds.add(a.puzzleId)
      if (a.ratingAfter !== undefined) history.push({ date: a.date, rating: a.ratingAfter })
    })
    let gamesPlayed = 0
    let accSum = 0
    let accN = 0
    const botResults = new Map<string, Wdl>()
    // the opponent's name as the game recorded it, for clones deleted since
    const botNames = new Map<string, string>()
    // the user's results overall, by colour and by speed
    const results = { all: emptyWdl(), w: emptyWdl(), b: emptyWdl(), ...Object.fromEntries(SPEEDS.map((sp) => [sp, emptyWdl()])) } as Record<string, Wdl>
    // results by opening (family name before the colon), for games where we know the user's side
    const byOpening = new Map<string, { n: number; points: number; accSum: number; accN: number; color: 'w' | 'b' }>()
    const gamesDone = db.games.each((g) => {
      if (g.deleted) return
      const uc = g.userColor
      if (g.source === 'chesscom' && uc && !g.variant) {
        const playerRating = uc === 'w' ? g.whiteElo : g.blackElo
        if (typeof playerRating === 'number' && Number.isFinite(playerRating)) chessComRatingHistory.push({ date: g.date, rating: playerRating })
        if (g.review?.curve.length) {
          const points = uc === 'w' ? g.review.curve : g.review.curve.map((value) => 100 - value)
          chessComEvaluation.push({ date: g.date, rating: points.reduce((sum, value) => sum + value, 0) / points.length })
        }
        if (g.review?.moves.length) {
          // Match clone statistics: count graded moves, excluding opening-book and forced moves.
          const userMoves = g.review.moves.filter((move) => move.color === uc && move.quality !== 'book' && move.quality !== 'forced')
          chessComUserMoves += userMoves.length
          for (const move of userMoves) chessComQualityCounts[move.quality]++
        }
      }
      // imported games of other players have no side and are not the user's; two-player games on this device are
      if (uc || g.source === 'local') gamesPlayed++
      if (!uc) return
      // the average is of standard chess, like the tables below: a variant's review is graded by another engine
      const acc = g.variant ? null : userAccuracy(g)
      if (acc !== null) {
        accSum += acc
        accN++
      }
      const outcome = gameOutcome(g)
      if (!outcome) return
      addOutcome(results.all, outcome)
      addOutcome(results[uc], outcome)
      // the per-speed and per-bot tables are about standard chess; variant games count only in the totals
      if (g.variant) return
      const speed = gameSpeed(g.timeControl)
      if (speed) addOutcome(results[speed], outcome)
      if (g.botId) {
        botResults.set(g.botId, addOutcome(botResults.get(g.botId) ?? emptyWdl(), outcome))
        botNames.set(g.botId, uc === 'w' ? g.black : g.white)
      }
      if (!g.opening) return
      // "B20 Sicilian Defense: …" and "B27 Sicilian Defense" are one family: the ECO code goes too
      const key = `${uc}|${g.opening.split(':')[0].replace(/^[A-E]\d\d\s+/, '').trim()}`
      const row = byOpening.get(key) ?? { n: 0, points: 0, accSum: 0, accN: 0, color: uc }
      row.n++
      row.points += outcomeScore(outcome)
      if (acc !== null) {
        row.accSum += acc
        row.accN++
      }
      byOpening.set(key, row)
    })
    const [rating, rush, , , cloneRows, customBotRows] = await Promise.all([
      getPuzzleRating(),
      kvGet<Record<string, number>>('rushBest', {}),
      attemptsDone,
      gamesDone,
      db.clones.toArray(),
      db.customBots.toArray(),
    ])
    // every opponent with a botId, resolved as the game screen does: built-in bots in their usual order,
    // then clones, then the league's rivals in one row (each rival is met a few times at most)
    const clones = new Map(cloneRows.map((c) => [c.id, c]))
    const customBots = new Map(customBotRows.map((bot) => [bot.id, bot]))
    const order = new Map(BOTS.map((b, i) => [b.id, i]))
    const rivals = emptyWdl()
    const vsBots: VsRow[] = []
    for (const [id, r] of botResults) {
      const ref = resolveBot(id)
      if (ref?.kind === 'rival') {
        rivals.w += r.w
        rivals.d += r.d
        rivals.l += r.l
      } else if (ref?.kind === 'builtin') {
        vsBots.push({ ...r, key: id, kind: 'bot', bot: ref.bot, name: ref.bot.name, rank: order.get(id) ?? BOTS.length })
      } else if (ref?.kind === 'customBot') {
        const bot = botFromRef(ref, undefined, '', undefined, customBots.get(ref.customBotId))
        vsBots.push({ ...r, key: id, kind: 'custom', bot, name: bot?.name ?? botNames.get(id) ?? id, rank: BOTS.length })
      } else {
        const bot = botFromRef(ref, ref?.kind === 'clone' ? clones.get(ref.cloneId) : undefined)
        vsBots.push({ ...r, key: id, kind: 'clone', bot, name: bot?.name ?? botNames.get(id) ?? id, rank: BOTS.length })
      }
    }
    vsBots.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
    if (wdlGames(rivals)) vsBots.push({ ...rivals, key: 'league', kind: 'league', name: '', rank: BOTS.length + 1 })
    const openings = [...byOpening.entries()]
      .map(([key, r]) => ({ name: key.slice(2), n: r.n, color: r.color, score: (r.points / r.n) * 100, avgAcc: r.accN ? r.accSum / r.accN : null }))
      .sort((a, b) => b.n - a.n)
      .slice(0, 10)
    return {
      rating: rating.rating,
      solved: solvedIds.size,
      gamesPlayed,
      avgAcc: accN ? accSum / accN : null,
      reviewed: accN,
      // the Puzzle Streak record shares the rushBest row but isn't a Rush score
      rushBest: Math.max(0, ...Object.entries(rush).flatMap(([k, v]) => (k === 'streak' ? [] : [v]))),
      history,
      chessComEvaluation: chessComEvaluation.sort((a, b) => a.date - b.date),
      chessComRatingHistory: chessComRatingHistory.sort((a, b) => a.date - b.date),
      chessComUserMoves,
      chessComQualityCounts,
      chessComBlunders: chessComQualityCounts.blunder,
      chessComBlundersPer100: chessComUserMoves ? (chessComQualityCounts.blunder / chessComUserMoves) * 100 : null,
      vsBots,
      openings,
      results,
    }
  }, [])

  // Settings links here to the backup panel: bring it into view once the stats above it are laid out
  const { hash } = useLocation()
  const loaded = data !== undefined
  useEffect(() => {
    if (hash !== '#backup' || !loaded) return
    const el = document.getElementById('backup')
    el?.scrollIntoView({ block: 'start' })
    el?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true })
  }, [hash, loaded])

  const leagueValue =
    league === undefined ? undefined : league ? `${fmt.int(league.rating.rating)}${isProvisional(league.rating) ? '?' : ''}` : NONE
  const leagueSub = league === null ? t('profile.leagueNone') : league && isProvisional(league.rating) ? t('league.provisional') : undefined
  const hasResults = !!data && wdlGames(data.results.all) > 0

  async function importAllChessComGames() {
    const username = chessComUsername.trim()
    if (!username || gameTask) return
    const controller = new AbortController()
    importController.current = controller
    taskCancelled.current = false
    setGameTaskError(null)
    setGameTask({ kind: 'import', done: 0, total: 50 })
    try {
      const archives = await chesscomArchives(username, controller.signal)
      let imported = 0
      let processed = 0
      // Archives are newest-first and each month is newest-first. Stop after the 50 newest
      // eligible standard games, rather than mistaking the number of monthly archive URLs for games.
      for (let i = 0; i < archives.length && processed < 50; i++) {
        if (taskCancelled.current) break
        const monthGames = await chesscomMonth(archives[i], controller.signal)
        for (const remote of monthGames) {
          if (taskCancelled.current || processed >= 50) break
          const existing = await db.games.where('externalId').equals(remote.externalId).filter((row) => !row.deleted).first()
          await importRemote(remote, username)
          if (!existing) imported++
          processed++
          setGameTask({ kind: 'import', done: processed, total: 50, current: archives[i].slice(-7) })
        }
      }
      if (!taskCancelled.current) toast('Imported ' + imported + ' new games from ' + processed + ' recent Chess.com games.', 'success')
    } catch (error) {
      if (!taskCancelled.current) {
        const message = error instanceof Error ? error.message : 'Chess.com games could not be imported.'
        setGameTaskError(message.includes('429') ? 'Chess.com asked the app to slow down. Try again later.' : message)
      }
    } finally {
      importController.current = null
      setGameTask(null)
    }
  }

  async function analyzeChessComGames() {
    if (gameTask) return
    taskCancelled.current = false
    setGameTaskError(null)
    const signal = { cancelled: false }
    activeAnalysis.current = signal
    let engine: Engine | null = null
    let effectiveEngineId: string | null = null
    try {
      const selected = reviewEngineId ? await db.customEngines.get(reviewEngineId) : undefined
      if (selected) {
        const worker = customEngineWorker(selected.source, selected.protocol ?? 'uci', selected.wasm)
        engine = new Engine(worker.url, selected.name, true)
        effectiveEngineId = selected.id
        activeReviewCleanup.current = () => { engine?.destroy(); worker.revoke() }
      } else {
        engine = sharedEngine()
        activeReviewCleanup.current = null
      }
      activeReviewEngine.current = engine
      const all = await db.games.where('source').equals('chesscom').filter((game) => !game.deleted && !game.variant && !!game.userColor).toArray()
      const sample = all.sort((a, b) => b.date - a.date)
      const pending = sample.filter((game) => !(game.review && game.review.depth === reviewDepth && game.review.engineId === effectiveEngineId))
      setGameTask({ kind: 'analysis', done: 0, total: pending.length })
      let failed = 0
      for (let i = 0; i < pending.length; i++) {
        if (taskCancelled.current) break
        const game = pending[i]
        setGameTask({ kind: 'analysis', done: i, total: pending.length, current: game.white + ' — ' + game.black })
        try {
          const parsed = parseGame(game.pgn)
          const analyst = await chessAnalyst(parsed, reviewDepth, engine!, effectiveEngineId)
          await analyzeGame(game, parsed, reviewDepth, analyst, () => undefined, signal, effectiveEngineId)
        } catch {
          // A malformed or unsupported PGN should not prevent later games from being reviewed.
          failed++
        }
        if (taskCancelled.current) break
        setGameTask({ kind: 'analysis', done: i + 1, total: pending.length })
      }
      if (!taskCancelled.current) {
        toast('Finished analysing ' + (pending.length - failed) + ' of ' + pending.length + ' Chess.com games.', failed ? 'error' : 'success')
        if (failed) setGameTaskError(failed + ' games could not be analysed. The remaining games were processed.')
      }
    } catch (error) {
      if (!taskCancelled.current) setGameTaskError(error instanceof Error ? error.message : 'Game analysis failed.')
    } finally {
      engine?.stop()
      activeReviewCleanup.current?.()
      activeReviewCleanup.current = null
      activeReviewEngine.current = null
      activeAnalysis.current = null
      setGameTask(null)
    }
  }

  function cancelGameTask() {
    taskCancelled.current = true
    importController.current?.abort()
    if (activeAnalysis.current) activeAnalysis.current.cancelled = true
    activeReviewEngine.current?.stop()
  }

  useEffect(() => () => {
    taskCancelled.current = true
    importController.current?.abort()
    if (activeAnalysis.current) {
      activeAnalysis.current.cancelled = true
      activeReviewEngine.current?.stop()
    }
  }, [])

  useEffect(() => {
    const username = chessComUsername.trim()
    if (!username) {
      setOnlineRatings(null)
      setOnlineStatus('idle')
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let controller: AbortController | undefined
    let stopped = false
    const storageKey = `oc-chesscom-last-check:${username.toLocaleLowerCase()}`
    const intervalMs = chessComCheckIntervalHours * 60 * 60 * 1000
    const check = () => {
      controller = new AbortController()
      setOnlineStatus('loading')
      fetch(`https://api.chess.com/pub/player/${encodeURIComponent(username)}/stats`, { signal: controller.signal })
        .then((response) => {
          if (!response.ok) throw new Error('Chess.com profile unavailable')
          return response.json() as Promise<Record<string, { last?: { rating?: number } }>>
        })
        .then((stats) => {
          if (stopped || controller?.signal.aborted) return
          const rating = (key: string) => {
            const value = stats[key]?.last?.rating
            return typeof value === 'number' && Number.isFinite(value) ? value : undefined
          }
          setOnlineRatings({ rapid: rating('chess_rapid'), blitz: rating('chess_blitz'), bullet: rating('chess_bullet') })
          setOnlineStatus('ready')
        })
        .catch(() => {
          if (!stopped && !controller?.signal.aborted) setOnlineStatus('error')
        })
        .finally(() => {
          if (!stopped) {
            try {
              localStorage.setItem(storageKey, String(Date.now()))
            } catch {
              // Storage may be disabled in a restricted WebView; the in-memory timer still works.
            }
            schedule(intervalMs)
          }
        })
    }
    let lastCheck = 0
    try {
      const saved = Number(localStorage.getItem(storageKey))
      if (Number.isFinite(saved) && saved > 0) lastCheck = saved
    } catch {
      // Storage may be disabled in a restricted WebView; perform the first check immediately.
    }
    const schedule = (delayMs: number) => {
      if (stopped) return
      // setTimeout overflows above 2^31-1 ms; chunk month-long waits safely.
      const chunk = Math.min(Math.max(0, delayMs), 2_000_000_000)
      timer = setTimeout(() => {
        if (delayMs > chunk) schedule(delayMs - chunk)
        else check()
      }, chunk)
    }
    const delay = Math.max(0, intervalMs - Math.max(0, Date.now() - lastCheck))
    schedule(delay)
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
      controller?.abort()
    }
  }, [chessComUsername, chessComCheckIntervalHours])

  return (
    <div className="mx-auto max-w-4xl pb-8">
      <PageHeader title={profileName.trim() || t('profile.title')} />
      <div className="grid gap-4 px-4 lg:px-6">
        <Panel className="grid gap-3 p-4">
          <SectionTitle>Player profile</SectionTitle>
          <label className="grid gap-1 text-sm font-semibold text-fg-3">Name
            <input className="field" maxLength={48} value={profileName} onChange={(e) => setSettings({ profileName: e.target.value.slice(0, 48) })} placeholder="Your name" />
          </label>
          <label className="grid gap-1 text-sm font-semibold text-fg-3">Chess.com username
            <input className="field" maxLength={32} autoCapitalize="off" autoCorrect="off" spellCheck={false} value={chessComUsername} onChange={(e) => setSettings({ chessComUsername: e.target.value.trim().replace(/^@/, '') })} placeholder="username" />
          </label>
          {chessComUsername.trim() && <div className="rounded-lg bg-panel-2 p-3">
            <p className="mb-2 text-sm font-bold">Chess.com online ratings</p>
            {onlineStatus === 'loading' ? <p className="text-sm text-fg-3">Loading public profile…</p> : onlineStatus === 'error' ? <p className="text-sm text-fg-3">Could not load public stats. Check the username or connection.</p> : onlineStatus === 'ready' ? <div className="grid grid-cols-3 gap-2 text-center">
              {(['rapid', 'blitz', 'bullet'] as const).map((mode) => <div key={mode}><p className="text-xs capitalize text-fg-3">{mode}</p><p className="tabular font-bold">{onlineRatings?.[mode] ?? '–'}</p></div>)}
            </div> : null}
            <a className="mt-2 inline-block text-xs text-fg-3 underline" href={`https://www.chess.com/member/${encodeURIComponent(chessComUsername.trim())}`} target="_blank" rel="noreferrer">Open public Chess.com profile</a>
          </div>}
          <p className="text-xs text-fg-3">Your name stays on this device. Only the public Chess.com username is used to request publicly available ratings.</p>
        </Panel>
        <Panel className="grid gap-3 p-4">
          <SectionTitle>Chess.com game history</SectionTitle>
          <p className="text-sm text-fg-3">Import the 50 newest eligible public Chess.com games, then analyse all imported games locally with OpenChess's Stockfish engine. Monthly archives are fetched sequentially.</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button className="btn btn-primary w-full" disabled={!chessComUsername.trim() || !!gameTask} onClick={() => void importAllChessComGames()}>
              <DownloadSimple size={18} weight="bold" /> Import latest 50 games
            </button>
            <button className="btn w-full" disabled={!chessComUsername.trim() || !!gameTask || !data} onClick={() => void analyzeChessComGames()}>
              <ArrowsClockwise size={18} weight="bold" /> Analyse all imported games
            </button>
          </div>
          {gameTask && (
            <div className="grid gap-2 rounded-lg bg-panel-2 p-3">
              <div className="flex items-center justify-between gap-3 text-sm font-semibold">
                <span>{gameTask.kind === 'import' ? 'Importing recent games' : 'Analysing games locally'}</span>
                <span className="tabular">{gameTask.done}/{gameTask.total}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-raise">
                <div className="h-full rounded-full bg-accent" style={{ width: (gameTask.total ? (gameTask.done / gameTask.total) * 100 : 0) + '%' }} />
              </div>
              {gameTask.current && <p className="truncate text-xs text-fg-3">{gameTask.current}</p>}
              <button className="btn w-full" onClick={cancelGameTask}>Cancel</button>
            </div>
          )}
          {gameTaskError && <p role="alert" className="text-sm text-danger">{gameTaskError}</p>}
          {data && <p className="text-xs text-fg-3">{data.chessComEvaluation.length} imported games have a stored local evaluation. Analysis depth: {reviewDepth}.</p>}
        </Panel>
        <Panel className="p-4">
          <SectionTitle className="mb-3">Chess.com rating progression</SectionTitle>
          {!data ? (
            <Skeleton className="h-40 rounded-ui" />
          ) : data.chessComRatingHistory.length > 1 ? (
            <RatingChart points={data.chessComRatingHistory} lang={lang} label="Chess.com rating" />
          ) : (
            <EmptyState className="p-0" text="Import public Chess.com games with player ratings to build this progression graph." />
          )}
          <p className="mt-2 text-xs text-fg-3">This chart follows the rating recorded on each imported game. The evaluation graph below remains available separately.</p>
        </Panel>
        <Panel className="p-4">
          <SectionTitle className="mb-3">Chess.com evaluation history</SectionTitle>
          {!data ? (
            <Skeleton className="h-40 rounded-ui" />
          ) : data.chessComEvaluation.length > 1 ? (
            <>
              <RatingChart points={data.chessComEvaluation} lang={lang} label="Average win chance" valueSuffix="%" />
              <p className="mt-2 text-xs text-fg-3">Each point is one game's average Stockfish win-percentage estimate from your side's perspective, dated by the game end time. This is not Chess.com's internal review accuracy score.</p>
            </>
          ) : (
            <EmptyState className="p-0" text="Import and analyse at least two public games to build this chart." />
          )}
        </Panel>
        <Panel className="grid grid-cols-2 divide-x divide-line overflow-hidden">
          <RatingBlock to="/puzzles" label={t('profile.puzzleRating')} value={data ? fmt.int(data.rating) : undefined} />
          <RatingBlock to="/league" label={t('profile.leagueRating')} value={leagueValue} sub={leagueSub} />
        </Panel>

        <Panel className="p-4">
          <SectionTitle className="mb-3">Chess.com move quality</SectionTitle>
          <dl className="mb-4 grid grid-cols-2 gap-x-4 gap-y-4">
            <Stat label="Blunders per 100 moves" value={data && (data.chessComBlundersPer100 !== null ? fmtDecimal(data.chessComBlundersPer100) : NONE)} sub={data && data.chessComUserMoves ? `Based on ${fmt.int(data.chessComUserMoves)} reviewed moves` : 'Analyse imported games to calculate this rate.'} />
            <Stat label="Graded moves" value={data && fmt.int(data.chessComUserMoves)} />
          </dl>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            {([
              ['Brilliant', 'brilliant'],
              ['Great', 'great'],
              ['Best', 'best'],
              ['Excellent', 'excellent'],
              ['Good', 'good'],
              ['Tricky', 'tricky'],
              ['Inaccuracy', 'inaccuracy'],
              ['Mistake', 'mistake'],
              ['Missed win', 'miss'],
              ['Blunder', 'blunder'],
            ] as const).map(([label, quality]) => (
              <Stat
                key={quality}
                label={label}
                value={data && fmt.int(data.chessComQualityCounts[quality])}
                sub={data && data.chessComUserMoves ? `${fmtDecimal((data.chessComQualityCounts[quality] / data.chessComUserMoves) * 100)}% of graded moves` : undefined}
              />
            ))}
          </div>
          <p className="mt-3 text-xs text-fg-3">Counts use your reviewed moves only. Opening-book and forced moves are excluded, matching clone statistics.</p>
        </Panel>

        <Panel className="p-4">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
            <Stat label={t('profile.puzzlesSolved')} value={data && fmt.int(data.solved)} />
            <Stat label={t('profile.gamesPlayed')} value={data && fmt.int(data.gamesPlayed)} />
            <Stat
              label={t('profile.avgAccuracy')}
              value={data && (data.avgAcc != null ? fmt.pct(data.avgAcc) : NONE)}
              sub={data && data.reviewed > 0 ? t('profile.accuracyBasis', { count: data.reviewed }) : undefined}
            />
            <Stat label={t('profile.rushBest')} value={data && fmt.int(data.rushBest)} />
          </dl>
        </Panel>

        <LinkRow
          to="/goals"
          size="compact"
          icon={<Fire size={20} weight="fill" className="shrink-0 text-fg-3" aria-hidden />}
          title={t('goals.title')}
          sub={streak === undefined ? undefined : t('goals.streak', { count: streak })}
        />

        <Panel className="p-4">
          <SectionTitle className="mb-3">{t('profile.puzzleRatingHistory')}</SectionTitle>
          {!data ? (
            <Skeleton className="h-40 rounded-ui" />
          ) : data.history.length > 1 ? (
            <RatingChart points={data.history} lang={lang} label={t('profile.puzzleRating')} />
          ) : (
            <EmptyState className="p-0" text={t('profile.chartEmpty')}>
              <Link to="/puzzles/rated" className="btn">
                {t('profile.chartEmptyAction')}
              </Link>
            </EmptyState>
          )}
        </Panel>

        {data && !hasResults && (
          <Panel>
            <EmptyState text={t('profile.noGames')}>
              <Link to="/play" className="btn btn-primary">
                {t('home.playBot')}
              </Link>
            </EmptyState>
          </Panel>
        )}

        {data && hasResults && (
          <Panel className="overflow-hidden">
            <SectionTitle className="border-b border-line px-4 py-3">{t('profile.results')}</SectionTitle>
            <table className="w-full text-ui">
              <thead>
                <tr className="text-left text-xs font-bold text-fg-3">
                  <td className="w-full py-2 pl-4 sm:w-auto" />
                  <ColHead>{t('profile.colGames')}</ColHead>
                  <td className="hidden w-full sm:table-cell" aria-hidden />
                  <WdlHeads />
                </tr>
              </thead>
              <tbody>
                {(['all', 'w', 'b', ...SPEEDS] as const).map((k) => (
                  <ResultRow
                    key={k}
                    label={k === 'all' ? t('profile.overall') : k === 'w' ? t('profile.withWhite') : k === 'b' ? t('profile.withBlack') : t(`games.${k}`)}
                    r={data.results[k]}
                    int={fmt.int}
                  />
                ))}
              </tbody>
            </table>
          </Panel>
        )}

        {data && data.vsBots.length > 0 && (
          <Panel className="overflow-hidden">
            <SectionTitle className="border-b border-line px-4 py-3">{t('profile.vsBots')}</SectionTitle>
            <table className="w-full text-ui">
              <thead>
                <tr className="text-left text-xs font-bold text-fg-3">
                  <td className="w-full py-2 pl-4" />
                  <WdlHeads />
                </tr>
              </thead>
              <tbody>
                {data.vsBots.map((r) => (
                  <tr key={r.key} className="border-t border-line">
                    <th scope="row" className="py-2 pl-4 text-left font-semibold">
                      <span className="flex items-center gap-3">
                        <VsAvatar row={r} />
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          {r.kind === 'league' ? t('profile.leagueRivals') : r.bot && r.kind === 'bot' ? botName(r.bot, lang) : r.name}
                          {r.bot && <span className="tabular ml-1.5 font-normal text-fg-3">{fmt.int(r.bot.elo)}</span>}
                        </span>
                      </span>
                    </th>
                    <WdlCells r={r} int={fmt.int} />
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )}

        {data && data.openings.length > 0 && (
          <Panel className="overflow-hidden">
            <SectionTitle className="border-b border-line px-4 py-3">{t('profile.byOpening')}</SectionTitle>
            <table className="w-full text-ui">
              <thead>
                <tr className="text-left text-xs font-bold text-fg-3">
                  <td className="w-full py-2 pl-4" />
                  <ColHead>{t('profile.colGames')}</ColHead>
                  <ColHead>{t('profile.colScore')}</ColHead>
                  <ColHead last>{t('profile.colAccuracy')}</ColHead>
                </tr>
              </thead>
              <tbody>
                {data.openings.map((o) => (
                  <tr key={o.color + o.name} className="border-t border-line">
                    <th scope="row" className="py-2.5 pl-4 text-left font-semibold">
                      <span className="flex items-center gap-3">
                        <PieceIcon piece="k" color={o.color} size={22} />
                        <span className="min-w-0 [overflow-wrap:anywhere]">{o.name}</span>
                      </span>
                    </th>
                    <td className="tabular px-2 text-right text-fg-2">{fmt.int(o.n)}</td>
                    <td className="tabular px-2 text-right font-bold">{fmt.int(o.score)}</td>
                    <td className="tabular pr-4 pl-2 text-right text-fg-2">{o.avgAcc !== null ? fmtDecimal(o.avgAcc) : NONE}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        )}

        {/* without a Supabase project there is nothing the player can set up here, so the panel is left out */}
        {syncConfigured && <SyncPanel lang={lang} />}
        <BackupPanel />
      </div>
    </div>
  )
}

/** One of the two ratings: the big number, its name, and the screen where it moves. */
function RatingBlock({ to, label, value, sub }: { to: string; label: string; value: string | undefined; sub?: string }) {
  return (
    <Link to={to} className="row-link group relative block p-4 hover:bg-raise">
      <span className="flex items-center justify-between gap-2 text-sm font-bold text-fg-3">
        {label}
        <RowChevron />
      </span>
      <span className="tabular mt-1 block text-display leading-none font-extrabold">{value ?? <SkeletonText width="3ch" />}</span>
      {sub && <span className="mt-2 block text-sm text-fg-2 text-pretty">{sub}</span>}
    </Link>
  )
}

function Stat({ label, value, sub }: { label: string; value: string | undefined; sub?: string }) {
  return (
    <div>
      <dt className="text-sm text-fg-3">{label}</dt>
      <dd className="tabular mt-0.5 text-xl leading-tight font-bold">{value ?? <SkeletonText width="2.5ch" />}</dd>
      {sub && <dd className="text-xs text-fg-3">{sub}</dd>}
    </div>
  )
}

function ColHead({ children, last = false }: { children: ReactNode; last?: boolean }) {
  return (
    <th scope="col" className={`py-2 text-right align-bottom whitespace-nowrap ${last ? 'pr-4 pl-2' : 'px-2'}`}>
      {children}
    </th>
  )
}

/** Won, drawn and lost headings; the swatch ties each word to its segment of the result bars. */
function WdlHeads() {
  const { t } = useTranslation()
  return (
    <>
      <ColHead>
        <Swatch className="bg-win-text" /> {t('profile.won')}
      </ColHead>
      <ColHead>
        <Swatch className="bg-side-draw" /> {t('profile.drawn')}
      </ColHead>
      <ColHead last>
        <Swatch className="bg-loss-text" /> {t('profile.lost')}
      </ColHead>
    </>
  )
}

const Swatch = ({ className }: { className: string }) => <span className={`inline-block h-2 w-2 rounded-full align-middle ${className}`} aria-hidden />

function WdlCells({ r, int }: { r: Wdl; int: (n: number) => string }) {
  return (
    <>
      <td className="tabular px-2 text-right font-bold text-win-text">{int(r.w)}</td>
      <td className="tabular px-2 text-right text-fg-2">{int(r.d)}</td>
      <td className="tabular pr-4 pl-2 text-right font-bold text-loss-text">{int(r.l)}</td>
    </>
  )
}

/** Won, drawn and lost as one bar, with a gap between segments so they part without colour. The table gives the figures. */
function WdlBar({ r }: { r: Wdl }) {
  return (
    <span className="flex h-2 w-full gap-0.5" aria-hidden>
      {r.w > 0 && <span className="rounded-full bg-win-text" style={{ flex: `${r.w} 0 0` }} />}
      {r.d > 0 && <span className="rounded-full bg-side-draw" style={{ flex: `${r.d} 0 0` }} />}
      {r.l > 0 && <span className="rounded-full bg-loss-text" style={{ flex: `${r.l} 0 0` }} />}
    </span>
  )
}

/** One line of the results table. On a phone the bar takes a line of its own, at full width. Empty speeds are skipped. */
function ResultRow({ label, r, int }: { label: string; r: Wdl; int: (n: number) => string }) {
  const n = wdlGames(r)
  if (!n) return null
  return (
    <>
      <tr className="border-t border-line">
        <th scope="row" className="pt-2.5 pb-1 pl-4 text-left font-semibold whitespace-nowrap sm:pb-2.5">
          {label}
        </th>
        <td className="tabular px-2 text-right text-fg-2">{int(n)}</td>
        <td className="hidden px-2 sm:table-cell">
          <WdlBar r={r} />
        </td>
        <WdlCells r={r} int={int} />
      </tr>
      <tr className="sm:hidden" aria-hidden>
        <td colSpan={5} className="px-4 pb-2.5">
          <WdlBar r={r} />
        </td>
      </tr>
    </>
  )
}

function VsAvatar({ row }: { row: VsRow }) {
  if (row.bot) return <BotAvatar bot={row.bot} size={32} />
  if (row.kind === 'league')
    return (
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-ui bg-raise text-fg-2" aria-hidden>
        <Trophy size={18} weight="bold" />
      </span>
    )
  return <Avatar label={row.name} size={32} />
}

function SyncPanel({ lang }: { lang: string }) {
  const { t } = useTranslation()
  const { user, syncing, lastSync, error } = useSync()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [sending, setSending] = useState(false)

  return (
    <Panel className="p-4">
      <SectionTitle className="mb-2">{t('profile.sync')}</SectionTitle>
      {user ? (
        <div className="grid gap-3">
          <p className="text-ui text-fg-2 [overflow-wrap:anywhere]">{t('profile.signedAs', { email: user.email })}</p>
          <p className="text-sm text-fg-3">
            <Trans i18nKey="profile.lastSync" values={{ when: lastSync ? timeAgo(lastSync, lang) : t('profile.never') }} components={{ time: lastSync ? <TimeAgo ts={lastSync} lang={lang} /> : <span /> }} />
          </p>
          {error && <p className="text-sm font-semibold text-danger">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" onClick={() => void syncNow()} disabled={syncing}>
              <ArrowsClockwise size={18} weight="bold" className={syncing ? 'animate-spin motion-reduce:animate-none' : ''} /> {t('profile.syncNow')}
            </button>
            <button className="btn" onClick={() => void signOut()}>
              <SignOut size={18} weight="bold" /> {t('profile.signOut')}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid gap-3">
          <form
            className="grid gap-2"
            onSubmit={async (e) => {
              e.preventDefault()
              // one request per tap: a second tap while the first is on its way would send a second email
              if (sending) return
              setSending(true)
              try {
                await signInWithEmail(email)
                setSent(true)
              } catch (err) {
                toast(err instanceof Error ? err.message : t('common.error'), 'error')
              } finally {
                setSending(false)
              }
            }}
          >
            <label htmlFor="sync-email" className="text-sm font-bold text-fg-3">
              {t('profile.email')}
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id="sync-email"
                type="email"
                autoComplete="email"
                inputMode="email"
                required
                className="field min-w-0 flex-1 basis-56"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <button className="btn btn-primary" disabled={sending} aria-busy={sending}>
                {sending ? (
                  <CircleNotch size={18} weight="bold" className="animate-spin motion-reduce:animate-none" />
                ) : (
                  <EnvelopeSimple size={18} weight="bold" />
                )}{' '}
                {sending ? t('profile.sending') : t('profile.sendLink')}
              </button>
            </div>
            {sent && (
              <p className="text-sm text-fg-2" role="status">
                {t('profile.linkSent')}
              </p>
            )}
          </form>
          <button className="btn" onClick={() => void signInWithGoogle().catch((e) => toast(String(e.message ?? e), 'error'))}>
            <GoogleLogo size={18} weight="bold" /> {t('profile.google')}
          </button>
        </div>
      )}
    </Panel>
  )
}

function BackupPanel() {
  const { t } = useTranslation()
  const file = useRef<HTMLInputElement>(null)
  // a failed export or restore stays on screen, with its cause, until the next attempt
  const [error, setError] = useState<string | null>(null)
  const download = async () => {
    setError(null)
    try {
      await saveTextFile(`open-chess-${localDay()}.json`, await exportBackup(), 'application/json')
    } catch {
      // saveTextFile already ignores the share sheet being closed
      setError(t('profile.exportError'))
    }
  }
  const restore = async (f: File) => {
    setError(null)
    try {
      await importBackup(await f.text())
      toast(t('profile.restored'), 'success')
    } catch (e) {
      // importBackup checks the whole file before writing, so a bad file leaves everything as it was
      const msg = e instanceof Error ? e.message : ''
      setError(
        e instanceof SyntaxError || msg === 'not an Open Chess backup'
          ? t('profile.backupNotOurs')
          : msg.startsWith('bad ')
            ? t('profile.backupDamaged')
            : t('profile.backupReadError'),
      )
    }
  }
  return (
    <Panel className="p-4">
      <div id="backup" className="scroll-mt-4">
        <SectionTitle className="mb-3 outline-none" tabIndex={-1}>
          {t('profile.backup')}
        </SectionTitle>
        <div className="flex flex-wrap gap-2">
          <button className="btn" onClick={() => void download()}>
            <DownloadSimple size={18} weight="bold" /> {t('profile.export')}
          </button>
          {/* a real button, so the focus ring shows; it opens the hidden file input */}
          <button className="btn" onClick={() => file.current?.click()}>
            <UploadSimple size={18} weight="bold" /> {t('profile.importBackup')}
          </button>
          <input
            ref={file}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void restore(f)
            }}
          />
        </div>
        {error && (
          <p role="alert" className="mt-3 flex items-start gap-2 text-sm font-semibold text-danger">
            <WarningCircle size={18} weight="bold" className="mt-px shrink-0" aria-hidden />
            {error}
          </p>
        )}
      </div>
    </Panel>
  )
}
