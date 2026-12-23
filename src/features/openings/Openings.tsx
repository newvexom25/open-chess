import { useEffect, useMemo, useState } from 'react'
import { Chess } from 'chess.js'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowsDownUp, Plus, MagnifyingGlass, ArrowCounterClockwise, Trash, Brain, Star } from '@phosphor-icons/react'
import { Board } from '../../board/Board'
import { BoardLayout } from '../../board/BoardLayout'
import { useBoardKeys } from '../../board/useBoardKeys'
import { MoveList } from '../../board/MoveList'
import { PieceIcon } from '../../board/PieceIcon'
import { useGame } from '../../chess/useGame'
import { parseUci, START_FEN } from '../../chess/util'
import { ErrorNotice, Panel, Segmented, Sheet, Skeleton, focusPageHeading, toast, useOnline } from '../../ui/kit'
import { useUrlState } from '../../ui/useUrlState'
import { latestOpening, namedContinuations, searchOpenings, type Opening } from '../../chess/openings'
import { OPENING_ACADEMY } from './academy'
import { ExplorerError, cachedExplorer, fetchExplorer, type ExplorerDb, type ExplorerErrorKind, type ExplorerResult } from './explorerApi'
import { addLine, removeLine } from './repertoire'
import { db, kvGet, kvSet, type RepertoireRow } from '../../db/db'
import { stamp } from '../../db/stamp'
import { fmtCompact } from '../../i18n/format'
import { MoveNav } from '../analysis/MoveNav'

const EMPTY_FAVOURITES: string[] = []
type Tab = 'explorer' | 'repertoire' | 'academy'
const TABS: readonly Tab[] = ['explorer', 'repertoire', 'academy']

export default function Openings() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  // the tab lives in the URL, so a reload or coming back from the trainer opens the same one (as in Play and Import)
  const [tab, setTab] = useUrlState<Tab>('tab', 'explorer', TABS)
  const game = useGame()
  const [orientation, setOrientation] = useState<'w' | 'b'>('w')
  const [source, setSource] = useState<ExplorerDb | 'local'>('local')
  // results and errors carry the position they belong to, so a new one never shows the last one's
  const [statsFor, setStatsFor] = useState<{ key: string; data: ExplorerResult } | null>(null)
  const [errorFor, setErrorFor] = useState<{ key: string; kind: ExplorerErrorKind } | null>(null)
  // bumped by Retry, to ask again for the position on screen
  const [attempt, setAttempt] = useState(0)
  const [named, setNamed] = useState<{ san: string; uci: string; opening: Opening }[]>([])
  const [opening, setOpening] = useState<Opening | undefined>()
  const [search, setSearch] = useState(false)
  const [saving, setSaving] = useState(false)
  const online = useOnline()

  useEffect(() => {
    // the latest named position up to the viewed ply; stale lookups are dropped
    let alive = true
    void latestOpening(game.fens.slice(0, game.ply + 1)).then((o) => alive && setOpening(o))
    void namedContinuations(game.fen).then((n) => alive && setNamed(n))
    return () => {
      alive = false
    }
  }, [game.fen, game.fens, game.ply])

  const statsKey = `${source}|${game.fen}`
  const remote = source !== 'local' && online
  const cached = source !== 'local' ? cachedExplorer(game.fen, source) : undefined
  const stats = cached ?? (statsFor?.key === statsKey ? statsFor.data : null)
  const statsError = errorFor?.key === statsKey ? errorFor.kind : null

  useEffect(() => {
    if (source === 'local' || !online || cachedExplorer(game.fen, source)) return
    // stepping through a line fires one request for where it stops, not one per move
    const ctrl = new AbortController()
    const key = `${source}|${game.fen}`
    const timer = setTimeout(() => {
      fetchExplorer(game.fen, source, ctrl.signal)
        .then((data) => !ctrl.signal.aborted && setStatsFor({ key, data }))
        .catch((e: unknown) => {
          if (ctrl.signal.aborted) return
          setErrorFor({ key, kind: e instanceof ExplorerError ? e.kind : 'other' })
        })
    }, 300)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [game.fen, source, online, attempt])

  const retryStats = () => {
    setErrorFor(null)
    setAttempt((n) => n + 1)
  }
  // a token is fixed in Settings and a lost connection comes back alone: only these two can be repeated
  const retryable = online && (statsError === 'rate-limited' || statsError === 'other')

  const flip = () => setOrientation((o) => (o === 'w' ? 'b' : 'w'))
  useBoardKeys({ ply: game.ply, total: game.sans.length, goto: game.goto, flip })

  const play = (uci: string) => {
    const { from, to, promotion } = parseUci(uci)
    game.move(from, to, promotion, true, true)
  }

  const addToRepertoire = async () => {
    if (saving) return
    setSaving(true)
    try {
      const n = await addLine(game.sans.slice(0, game.ply), orientation)
      toast(`${t('openings.added')} (+${n})`, 'success')
    } catch {
      toast(t('common.error'), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <h1 tabIndex={-1} className="sr-only">
        {t('openings.title')}
      </h1>
      <BoardLayout
        board={
          <Board
            fen={tab === 'academy' ? START_FEN : game.fen}
            orientation={orientation}
            movable={tab === 'explorer' ? 'both' : 'none'}
            lastMove={tab === 'academy' ? null : game.lastMove}
            onMove={(f, to, p) => game.move(f, to, p, true, true)}
          />
        }
        side={
          <Panel className="flex flex-col overflow-hidden lg:h-full">
            <div className="border-b border-line p-3">
              <Segmented
                value={tab}
                onChange={setTab}
                label={t('openings.title')}
                options={[
                  { value: 'explorer', label: t('openings.explorer') },
                  { value: 'repertoire', label: t('openings.trainer') },
                  { value: 'academy', label: 'Opening Academy' },
                ]}
              />
            </div>
            {tab === 'explorer' ? (
              <>
                <div className="flex items-center gap-2 border-b border-line px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    {opening ? (
                      <div className="flex min-w-0 items-center gap-2">
                        <div className="min-w-0 flex-1 truncate font-bold">
                          <span className="tabular text-fg-3">{opening.eco}</span> {opening.name}
                        </div>
                        <button className="btn btn-primary min-h-9 shrink-0 px-3 text-xs" onClick={() => navigate('/openings/practice', { state: { opening } })}>Practise</button>
                      </div>
                    ) : (
                      <div className="font-bold text-fg-3">{t('openings.title')}</div>
                    )}
                  </div>
                  <button className="btn btn-ghost btn-icon" onClick={() => setSearch(true)} aria-label={t('openings.search')} title={t('openings.search')}>
                    <MagnifyingGlass size={20} weight="bold" />
                  </button>
                  {/* where Review and Analysis have it: the top corner of the panel */}
                  <button className="btn btn-ghost btn-icon -mr-2" onClick={flip} aria-label={t('common.flip')} title={t('common.flip')}>
                    <ArrowsDownUp size={20} weight="bold" />
                  </button>
                </div>
                <div className="border-b border-line px-3 py-2">
                  <Segmented
                    value={source}
                    onChange={setSource}
                    label={t('openings.source')}
                    options={[
                      { value: 'local', label: <span className="text-center leading-tight">{t('openings.known')}</span> },
                      { value: 'masters', label: t('openings.masters') },
                      { value: 'lichess', label: t('openings.lichess') },
                    ]}
                  />
                </div>
                <div className="min-h-[160px] flex-1 overflow-y-auto">
                  {remote && stats ? (
                    <StatsTable stats={stats} onPlay={play} />
                  ) : remote && !statsError ? (
                    <div className="grid gap-2 p-3" aria-busy>
                      <Skeleton className="h-5 rounded-sm" />
                      <Skeleton className="h-5 rounded-sm" />
                      <Skeleton className="h-5 rounded-sm" />
                    </div>
                  ) : (
                    <>
                      {source !== 'local' && retryable && (
                        <ErrorNotice
                          className="px-4 pt-3"
                          text={t(statsError === 'rate-limited' ? 'openings.rateLimited' : 'openings.explorerError')}
                          onRetry={retryStats}
                        />
                      )}
                      {source !== 'local' && !retryable && (statsError || !online) && (
                        <p className="px-4 pt-3 text-sm text-fg-3">
                          {!online
                            ? t('openings.offlineStats')
                            : statsError === 'no-token'
                              ? t('openings.needToken')
                              : t('openings.badToken')}{' '}
                          {online && (statsError === 'no-token' || statsError === 'unauthorized') && (
                            <Link to="/settings" className="font-semibold text-accent underline underline-offset-2">
                              {t('nav.settings')}
                            </Link>
                          )}
                        </p>
                      )}
                      {named.length === 0 ? (
                        <p className="px-4 py-3 text-ui text-fg-3">{t('openings.noStats')}</p>
                      ) : (
                        <ul className="py-1">
                          {named.map((n) => (
                            <li key={n.uci}>
                              <button
                                onClick={() => play(n.uci)}
                                className="flex w-full items-baseline gap-3 px-4 py-2 text-left hover:bg-raise"
                              >
                                <span className="w-14 shrink-0 font-bold">{n.san}</span>
                                <span className="truncate text-sm text-fg-2">
                                  <span className="tabular text-fg-3">{n.opening.eco}</span> {n.opening.name}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </>
                  )}
                </div>
                <MoveList sans={game.sans} ply={game.ply} onSelect={game.goto} className="max-h-28 border-t border-line py-1" />
              </>
            ) : tab === 'repertoire' ? (
              <RepertoirePanel
                onShow={(line, color) => {
                  game.replay(line.split(' '))
                  setOrientation(color)
                  setTab('explorer')
                }}
              />
            ) : (
              <AcademyPanel />
            )}
            {tab !== 'academy' && <MoveNav ply={game.ply} total={game.sans.length} goto={game.goto} />}
            {tab === 'explorer' && (
              <div className="grid grid-cols-[auto_1fr] gap-1.5 border-t border-line p-2.5">
                <button className="btn btn-icon" onClick={() => game.reset()} aria-label={t('analysis.reset')} title={t('analysis.reset')}>
                  <ArrowCounterClockwise size={20} weight="bold" />
                </button>
                <button className="btn btn-primary px-3 text-ui" onClick={addToRepertoire} disabled={game.ply === 0 || saving}>
                  <Plus size={18} weight="bold" /> {t('openings.addToRepertoire')}
                </button>
              </div>
            )}
          </Panel>
        }
      />
      <SearchSheet
        open={search}
        onClose={() => setSearch(false)}
        onPick={(o) => {
          setSearch(false)
          game.replay(o.line.split(' '))
        }}
        onPractice={(o) => {
          setSearch(false)
          navigate('/openings/practice', { state: { opening: o } })
        }}
      />
    </>
  )
}

function StatsTable({ stats, onPlay }: { stats: ExplorerResult; onPlay: (uci: string) => void }) {
  const { t } = useTranslation()
  const total = (m: { white: number; draws: number; black: number }) => m.white + m.draws + m.black
  const fmt = (n: number) => fmtCompact(n)
  if (!stats.moves.length) return <p className="px-4 py-3 text-ui text-fg-3">{t('openings.noStats')}</p>
  return (
    <table className="w-full text-sm">
      <thead className="sticky top-0 z-(--z-sticky) bg-panel">
        <tr className="text-left text-xs text-fg-3">
          <th className="px-3 py-1.5 font-semibold">{t('openings.moves')}</th>
          <th className="px-2 py-1.5 text-right font-semibold">{t('openings.games')}</th>
          <th className="px-3 py-1.5 font-semibold" />
        </tr>
      </thead>
      <tbody>
        {stats.moves.map((m) => {
          const n = total(m)
          const w = (m.white / n) * 100
          const d = (m.draws / n) * 100
          const b = 100 - w - d
          return (
            // the row is a pointer shortcut; the SAN button is what keyboards and screen readers use
            <tr key={m.uci} onClick={() => onPlay(m.uci)} className="cursor-pointer hover:bg-raise">
              <td className="px-1 py-0.5 font-bold">
                <button
                  className="min-h-9 min-w-14 rounded-ui px-2 text-left font-bold"
                  onClick={(e) => {
                    e.stopPropagation()
                    onPlay(m.uci)
                  }}
                >
                  {m.san}
                </button>
              </td>
              <td className="tabular px-2 py-1.5 text-right text-fg-2">{fmt(n)}</td>
              <td className="w-[55%] px-3 py-1.5">
                <div className="tabular flex h-5 overflow-hidden rounded-sm text-xs font-bold leading-5" title={`${w.toFixed(0)}% / ${d.toFixed(0)}% / ${b.toFixed(0)}%`}>
                  <span className="bg-side-white text-center text-side-white-fg" style={{ width: `${w}%` }}>
                    {w >= 14 ? `${w.toFixed(0)}%` : ''}
                  </span>
                  <span className="bg-side-draw text-center text-white" style={{ width: `${d}%` }}>
                    {d >= 14 ? `${d.toFixed(0)}%` : ''}
                  </span>
                  <span className="bg-side-black text-center text-side-black-fg" style={{ width: `${b}%` }}>
                    {b >= 14 ? `${b.toFixed(0)}%` : ''}
                  </span>
                </div>
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function RepertoirePanel({ onShow }: { onShow: (line: string, color: 'w' | 'b') => void }) {
  const { t } = useTranslation()
  const rows = useLiveQuery(() => db.repertoire.filter((r) => !r.deleted).toArray(), [])
  const now = Date.now()
  const lines = useMemo(() => {
    const m = new Map<string, { line: string; color: 'w' | 'b' }>()
    for (const r of rows ?? []) m.set(`${r.color}|${r.line}`, { line: r.line, color: r.color })
    return [...m.values()]
  }, [rows])

  if (!rows)
    return (
      <div className="grid gap-2 p-3" aria-busy>
        <Skeleton className="h-[62px] rounded-lg" />
        <Skeleton className="h-[62px] rounded-lg" />
      </div>
    )
  return (
    <div className="flex-1 overflow-y-auto p-3">
      <div className="grid gap-2">
        {(['w', 'b'] as const).map((c) => {
          const all = rows.filter((r) => r.color === c)
          const due = all.filter((r) => r.due <= now).length
          return (
            <div key={c} className="flex items-center gap-3 rounded-lg bg-panel-2 p-3">
              <PieceIcon piece="k" color={c} size={34} />
              <div className="min-w-0 flex-1">
                <div className="font-bold">{c === 'w' ? t('openings.repertoireWhite') : t('openings.repertoireBlack')}</div>
                <div className="tabular text-sm text-fg-3">
                  {t('openings.positions', { count: all.length })} · {t('openings.dueCount', { count: due })}
                </div>
              </div>
              {all.length ? (
                <Link to={`/openings/trainer/${c}`} className={`btn ${due ? 'btn-primary' : ''}`}>
                  <Brain size={18} weight="bold" /> {t('openings.train')}
                </Link>
              ) : (
                // nothing to train: a real disabled button, so it cannot be followed
                <button className="btn" disabled title={t('openings.trainNeedsLine')}>
                  <Brain size={18} weight="bold" /> {t('openings.train')}
                </button>
              )}
            </div>
          )
        })}
      </div>
      {lines.length === 0 ? (
        <p className="mt-4 text-ui text-fg-2">{t('openings.emptyRepertoire')}</p>
      ) : (
        <ul className="mt-3 divide-y divide-line">
          {lines.map((l) => (
            <li key={`${l.color}${l.line}`} className="flex items-center gap-2 py-2">
              <PieceIcon piece="k" color={l.color} size={18} />
              <button className="min-w-0 flex-1 truncate text-left text-sm text-fg-2 hover:text-fg" onClick={() => onShow(l.line, l.color)}>
                {l.line}
              </button>
              <button
                className="btn btn-ghost btn-icon"
                aria-label={t('openings.remove')}
                onClick={() => void removeWithUndo(l.line, l.color, t('openings.removed'))}
              >
                <Trash size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Removes a line at once and offers Undo, which puts back every card the removal deleted or changed. */
async function removeWithUndo(line: string, color: 'w' | 'b', message: string) {
  const before = await db.repertoire.where('color').equals(color).filter((r) => !r.deleted).toArray()
  // the row and its button are about to go
  focusPageHeading()
  await removeLine(line, color)
  toast(message, 'info', { undo: () => void restoreCards(before) })
}

async function restoreCards(before: RepertoireRow[]) {
  await db.transaction('rw', db.repertoire, async () => {
    const now = await db.repertoire.bulkGet(before.map((r) => r.id))
    const changed = before.filter((r, i) => !now[i] || now[i]!.deleted || now[i]!.updatedAt !== r.updatedAt)
    // a newer stamp so the restored cards also win over the tombstones already synced
    const time = stamp()
    await db.repertoire.bulkPut(changed.map((r) => ({ ...r, updatedAt: time })))
  })
}

function SearchSheet({ open, onClose, onPick, onPractice }: { open: boolean; onClose: () => void; onPick: (o: Opening) => void; onPractice: (o: Opening) => void }) {
  const { t } = useTranslation()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<Opening[]>([])
  useEffect(() => {
    // wait for a pause in typing, and drop an answer that arrives after a newer question
    let alive = true
    const timer = setTimeout(() => void searchOpenings(q).then((r) => alive && setResults(r)), 200)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [q])
  return (
    <Sheet open={open} onClose={onClose} title={t('openings.search')}>
      <label className="mb-1.5 block text-sm font-bold text-fg-2" htmlFor="opening-q">
        {t('openings.searchLabel')}
      </label>
      <input id="opening-q" data-autofocus className="field mb-3" placeholder={t('openings.searchExample')} value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="max-h-[50dvh] overflow-y-auto">
        {results.map((o) => (
          <li key={o.epd} className="flex items-center gap-2 rounded-ui px-2 py-2 hover:bg-raise">
            <button className="min-w-0 flex-1 text-left" onClick={() => onPick(o)}>
              <div className="text-ui font-semibold">
                <span className="tabular text-fg-3">{o.eco}</span> {o.name}
              </div>
              <div className="truncate text-xs text-fg-3">{o.line}</div>
            </button>
            <button className="btn btn-primary min-h-9 shrink-0 px-3 text-xs" onClick={() => onPractice(o)}>Practise</button>
          </li>
        ))}
      </ul>
    </Sheet>
  )
}


const ACADEMY_FAVOURITES_KEY = 'opening-academy-favourites'
const ACADEMY_PROGRESS_KEY = 'opening-academy-progress'
type AcademyFilter = 'all' | 'w' | 'b' | 'favorites'

/** Searchable set of 40 curated attacking openings, independent of the live opening explorer. */
function AcademyPanel() {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<AcademyFilter>('all')
  const favourites = useLiveQuery(() => kvGet<string[]>(ACADEMY_FAVOURITES_KEY, []), []) ?? EMPTY_FAVOURITES
  const completed = useLiveQuery(() => kvGet<string[]>(ACADEMY_PROGRESS_KEY, []), []) ?? []
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return OPENING_ACADEMY.filter((entry) => {
      if (filter === 'w' && entry.side !== 'w') return false
      if (filter === 'b' && entry.side !== 'b') return false
      if (filter === 'favorites' && !favourites.includes(entry.id)) return false
      return !q || [entry.name, entry.eco, entry.description, entry.id].some((v) => v.toLowerCase().includes(q))
    })
  }, [query, filter, favourites])

  const toggleFavourite = async (id: string) => {
    const next = favourites.includes(id) ? favourites.filter((x) => x !== id) : [...favourites, id]
    try {
      await kvSet(ACADEMY_FAVOURITES_KEY, next)
    } catch {
      toast('Could not save this favourite.', 'error')
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
      <div className="mb-3">
        <h2 className="text-lg font-extrabold">Opening Academy</h2>
        <p className="mt-1 text-sm text-fg-3">60 sharp, attacking openings to explore and practise: 30 for White and 30 for Black.</p>
      </div>
      <label className="mb-2 block text-sm font-semibold text-fg-2" htmlFor="academy-search">Search openings</label>
      <input
        id="academy-search"
        className="field mb-3"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search by name or ECO code"
        autoComplete="off"
      />
      <Segmented
        label="Filter opening list"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: 'All 60' },
          { value: 'w', label: 'White' },
          { value: 'b', label: 'Black' },
          { value: 'favorites', label: 'Favorites' },
        ]}
      />
      <div className="mt-3 flex items-center justify-between text-xs text-fg-3">
        <span>{visible.length} openings</span>
        <span>{completed.length} practised</span>
      </div>
      {visible.length === 0 ? (
        <p className="py-6 text-center text-sm text-fg-3">
          {filter === 'favorites' && favourites.length === 0 ? 'Your favorites will appear here. Tap the star on an opening to save it.' : 'No openings match this search.'}
        </p>
      ) : (
        <ul className="mt-2 grid gap-2">
          {visible.map((entry) => {
            const saved = favourites.includes(entry.id)
            const done = completed.includes(entry.id)
            return (
              <li key={entry.id}>
                <Panel className="p-3">
                  <div className="flex min-w-0 items-start gap-2">
                    <PieceIcon piece="n" color={entry.side} size={30} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-bold">{entry.name}</span>
                        <span className="tabular text-xs text-fg-3">{entry.eco}</span>
                        {done && <span className="rounded bg-raise px-1.5 py-0.5 text-[11px] font-semibold text-fg-2">Practised</span>}
                      </div>
                      <p className="mt-0.5 text-xs text-fg-3">{entry.side === 'w' ? 'White repertoire' : 'Black repertoire'} · {entry.description}</p>
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-icon shrink-0"
                      aria-label={saved ? 'Remove from favorites' : 'Add to favorites'}
                      aria-pressed={saved}
                      title={saved ? 'Remove favorite' : 'Save favorite'}
                      onClick={() => void toggleFavourite(entry.id)}
                    >
                      <Star size={19} weight={saved ? 'fill' : 'regular'} className={saved ? 'text-accent' : 'text-fg-3'} />
                    </button>
                  </div>
                  <div className="mt-2">
                    <OpeningWinEstimate entry={entry} />
                  </div>
                  <Link className="btn btn-primary mt-2 w-full" to={`/openings/academy/${entry.id}`}>
                    <Brain size={17} weight="bold" /> Practise this opening
                  </Link>
                </Panel>
              </li>
            )
          })}
        </ul>
      )}
      <p className="mt-3 text-xs text-fg-3">
        Win rates use recorded results from the Lichess Masters database for the position at the end of each sample line. They describe historical master-game results, not a guarantee or personal prediction.
      </p>
    </div>
  )
}

type OpeningEstimate = { wins: number; draws: number; losses: number; total: number }
let mastersEstimateQueue: Promise<void> = Promise.resolve()

/** Lichess asks clients not to overlap Explorer calls; keep Academy estimate requests serial. */
function queuedMastersEstimate(fen: string) {
  const request = mastersEstimateQueue.then(() => fetchExplorer(fen, 'masters'))
  mastersEstimateQueue = request.then(() => undefined, () => undefined)
  return request
}

function OpeningWinEstimate({ entry }: { entry: (typeof OPENING_ACADEMY)[number] }) {
  const [estimate, setEstimate] = useState<OpeningEstimate | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<ExplorerErrorKind | 'empty' | null>(null)

  const load = async () => {
    if (loading || estimate) return
    setLoading(true)
    setError(null)
    try {
      const chess = new Chess()
      for (const san of entry.line.split(' ')) chess.move(san)
      const result = await queuedMastersEstimate(chess.fen())
      const total = result.white + result.draws + result.black
      if (!total) {
        setError('empty')
        return
      }
      setEstimate({
        wins: entry.side === 'w' ? result.white : result.black,
        draws: result.draws,
        losses: entry.side === 'w' ? result.black : result.white,
        total,
      })
    } catch (reason) {
      setError(reason instanceof ExplorerError ? reason.kind : 'other')
    } finally {
      setLoading(false)
    }
  }

  if (estimate) {
    const winRate = (estimate.wins / estimate.total) * 100
    const drawRate = (estimate.draws / estimate.total) * 100
    const lossRate = (estimate.losses / estimate.total) * 100
    return (
      <div className="rounded-lg bg-panel-2 px-2.5 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-bold text-fg">Masters DB · {entry.side === 'w' ? 'White' : 'Black'} win rate</span>
          <span className="tabular font-extrabold text-accent">{winRate.toFixed(1)}%</span>
          <span className="ml-auto tabular text-fg-3">{estimate.total.toLocaleString()} games</span>
        </div>
        <p className="mt-1 tabular text-fg-3">Draws {drawRate.toFixed(1)}% · Losses {lossRate.toFixed(1)}%</p>
      </div>
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className="btn btn-sm" onClick={() => void load()} disabled={loading}>
        {loading ? 'Loading master-game results…' : 'Load estimated win %'}
      </button>
      {error && (
        <span className="text-xs text-fg-3">
          {error === 'no-token' ? <>Add a Lichess token in <Link className="underline" to="/settings">Settings</Link> to load results.</> :
            error === 'unauthorized' ? 'The saved Lichess token was not accepted.' :
              error === 'rate-limited' ? 'Explorer is rate-limited; try again in about a minute.' :
                error === 'empty' ? 'No master-game results found for this position.' : 'Could not load master-game results. Check your connection.'}
        </span>
      )}
    </div>
  )
}
