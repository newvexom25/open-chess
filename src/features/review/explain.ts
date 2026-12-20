import { Chess, type PieceSymbol, type Square } from 'chess.js'
import type { Score } from '../../engine/engine'
import type { GameRow } from '../../db/db'
import type { THEMES } from '../puzzles/puzzlesData'
import { playUci } from '../../chess/util'
import { backRankMate, forkAfter, pinAfter, trappedAfter, tradeIntoEndgame, type Target } from '../../chess/tactics'
import { BAD_QUALITIES, isSacrifice, scoreFromWin, winPercent, type MoveReview } from './classify'

export type Explanation =
  | { key: 'allowsMate'; n: number }
  | { key: 'backRank'; n: number }
  | { key: 'missedMate'; n: number; best: string }
  | { key: 'hangs'; piece: PieceSymbol; square: string }
  | { key: 'allowsFork' | 'missedFork'; san: string; targets: Target[] }
  | { key: 'allowsPin' | 'missedPin'; san: string; pinned: Target; behind: Target }
  | { key: 'trapped'; san: string; piece: Target }
  | { key: 'losingTrade' }

export type Theme = (typeof THEMES)[number]

export type StoredReview = NonNullable<GameRow['review']>

/** Score of the game's position `i`; the first one comes from its stored lines, or older reviews' win%. */
export function positionScore(review: StoredReview, i: number): Score {
  if (i > 0) return review.moves[i - 1].scoreAfter
  return review.lines?.[0]?.[0]?.score ?? scoreFromWin(review.curve[0] ?? 50)
}

/** The engine's best line from position `i`, or just its best move for reviews made before lines were kept. */
export function bestLineAt(review: StoredReview, i: number): string[] | undefined {
  const stored = review.lines?.[i]?.[0]?.pv
  if (stored?.length) return stored
  const best = review.moves[i]?.bestUci
  return best ? [best] : undefined
}

/** explainMove for the move that led to position `ply` of a reviewed game; `fens` are the game's positions. */
export function explainPly(review: StoredReview, fens: string[], ply: number): Explanation | null {
  const move = review.moves[ply - 1]
  return move ? explainMove(move, fens[ply - 1], positionScore(review, ply - 1), bestLineAt(review, ply)) : null
}

function sanOf(fen: string, uci: string): string | null {
  return playUci(new Chess(fen), uci)?.san ?? null
}

/**
 * A concrete reason for a bad move, when one can be read off the review. In order: it allows
 * mate (on the back rank, if so), misses a mate, leaves the moved piece en prise, allows a fork,
 * gets a piece trapped, allows a pin, trades into a lost-looking ending, or missed a fork or pin.
 * `before` is the score of the position before the move (the previous move's scoreAfter);
 * `line` is the engine's best line after the move, starting with the opponent's reply.
 */
export function explainMove(move: MoveReview, fenBefore: string, before?: Score, line?: string[]): Explanation | null {
  if (!BAD_QUALITIES.includes(move.quality)) return null
  const sign = move.color === 'w' ? 1 : -1
  const after = move.scoreAfter
  const fenAfter = (() => {
    const c = new Chess(fenBefore)
    return playUci(c, move.uci) ? c.fen() : null
  })()
  const reply = line?.[0]

  // scores are from White's view: a negative mate for the mover's side means the opponent mates
  if (after.mate !== undefined && after.mate * sign < 0) {
    const n = Math.abs(after.mate)
    return fenAfter && line && backRankMate(fenAfter, line) ? { key: 'backRank', n } : { key: 'allowsMate', n }
  }
  if (before?.mate !== undefined && before.mate * sign > 0 && (after.mate === undefined || after.mate * sign <= 0) && move.bestSan)
    return { key: 'missedMate', n: before.mate * sign, best: move.bestSan }
  if (isSacrifice(fenBefore, move.uci)) {
    const piece = new Chess(fenBefore).get(move.uci.slice(0, 2) as Square)
    if (piece) return { key: 'hangs', piece: piece.type, square: move.uci.slice(2, 4) }
  }

  if (fenAfter && reply) {
    const san = sanOf(fenAfter, reply)
    if (san) {
      const fork = forkAfter(fenAfter, reply)
      if (fork) return { key: 'allowsFork', san, targets: fork.targets }
      const trapped = trappedAfter(fenAfter, reply)
      if (trapped) return { key: 'trapped', san, piece: trapped }
      const pin = pinAfter(fenAfter, reply)
      if (pin) return { key: 'allowsPin', san, ...pin }
    }
  }

  if (before && reply && tradeIntoEndgame(fenBefore, move.uci, reply)) {
    const pov = (s: Score) => (move.color === 'w' ? winPercent(s) : 100 - winPercent(s))
    if (pov(before) >= 80 && pov(after) <= 60) return { key: 'losingTrade' }
  }

  if (move.bestUci && move.bestSan && move.bestUci !== move.uci) {
    const fork = forkAfter(fenBefore, move.bestUci)
    if (fork) return { key: 'missedFork', san: move.bestSan, targets: fork.targets }
    const pin = pinAfter(fenBefore, move.bestUci)
    if (pin) return { key: 'missedPin', san: move.bestSan, ...pin }
  }
  return null
}

/** The explanation is about the opponent's reply, which is worth drawing on the board. */
export function aboutReply(e: Explanation): boolean {
  switch (e.key) {
    case 'allowsFork':
    case 'allowsPin':
    case 'trapped':
    case 'backRank':
      return true
    default:
      return false
  }
}

/** The puzzle theme an explanation belongs to, for training what went wrong. */
export function explanationTheme(e: Explanation): Theme {
  switch (e.key) {
    case 'allowsMate':
    case 'missedMate':
      return e.n <= 4 ? (`mateIn${e.n}` as Theme) : 'mate'
    case 'backRank':
      return 'backRankMate'
    case 'hangs':
      return 'hangingPiece'
    case 'allowsFork':
    case 'missedFork':
      return 'fork'
    case 'allowsPin':
    case 'missedPin':
      return 'pin'
    case 'trapped':
      return 'trappedPiece'
    case 'losingTrade':
      return 'endgame'
  }
}
export type CoachBrush = 'green' | 'blue' | 'yellow' | 'red'

export interface CoachArrow {
  orig: Square
  dest: Square
  brush: CoachBrush
}

export interface ArrowStep {
  arrow: CoachArrow
  /** Delay in ms before this arrow appears when stepping through a move */
  delayMs: number
}

export interface CoachExplanation {
  text: string
  steps: ArrowStep[]
}

const PIECE_WORD: Record<PieceSymbol, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
}

function uciArrow(uci: string | null | undefined, brush: CoachBrush): CoachArrow | null {
  if (!uci || uci.length < 4) return null
  const orig = uci.slice(0, 2) as Square
  const dest = uci.slice(2, 4) as Square
  if (!/^[a-h][1-8]$/.test(orig) || !/^[a-h][1-8]$/.test(dest)) return null
  if (orig === dest) return null
  return { orig, dest, brush }
}

/** Deterministic variant selector so a move keeps the same phrasing on revisit while varying across moves. */
function pickVariant<T>(variants: readonly T[], seed: number): T {
  const idx = Math.abs(seed) % variants.length
  return variants[idx]
}

function formatTacticalReason(exp: Explanation | null, line?: string[]): string {
  const replySan = line?.[0] ? sanOf(
    (() => {
      const c = new Chess()
      return c.fen()
    })(),
    line[0],
  ) : null
  void replySan

  if (!exp) return ''
  switch (exp.key) {
    case 'allowsMate':
      return `because this allows checkmate in ${exp.n}`
    case 'backRank':
      return `because this walks into a back-rank mate in ${exp.n}`
    case 'missedMate':
      return `because ${exp.best} had a forced mate in ${exp.n}`
    case 'hangs':
      return `because your ${PIECE_WORD[exp.piece]} on ${exp.square} is left undefended`
    case 'allowsFork':
      return `because ${exp.san} can fork your pieces`
    case 'missedFork':
      return `because ${exp.san} was a fork right there`
    case 'allowsPin':
      return `because ${exp.san} pins your ${PIECE_WORD[exp.pinned.piece]} against your ${PIECE_WORD[exp.behind.piece]}`
    case 'missedPin':
      return `because ${exp.san} pins the ${PIECE_WORD[exp.pinned.piece]} in front of the ${PIECE_WORD[exp.behind.piece]}`
    case 'trapped':
      return `because ${exp.san} traps your ${PIECE_WORD[exp.piece.piece]}`
    case 'losingTrade':
      return `because trading down here drops you into a lost endgame`
  }
}

/**
 * Produces a varied, natural sentence and timed arrow steps for ANY move in Game Review.
 */
function buildCoachExplanationBase(
  move: MoveReview,
  fenBefore: string,
  before?: Score,
  line?: string[],
): CoachExplanation {
  const seed = move.ply * 7 + move.uci.charCodeAt(0) + move.uci.charCodeAt(2)
  const played = uciArrow(move.uci, BAD_QUALITIES.includes(move.quality) ? 'red' : move.quality === 'brilliant' ? 'blue' : 'green')
  const replyArrow = uciArrow(line?.[0], 'yellow')
  const followArrow = uciArrow(line?.[1], 'green')
  const bestArrow = move.bestUci && move.bestUci !== move.uci ? uciArrow(move.bestUci, 'green') : null

  const c = new Chess(fenBefore)
  const playedMove = playUci(c, move.uci)
  const pieceWord = playedMove ? PIECE_WORD[playedMove.piece] : 'piece'
  const destSq = move.uci.slice(2, 4)

  const steps: ArrowStep[] = []
  if (played) steps.push({ arrow: played, delayMs: 0 })

  // 1. Bad / missed moves (uses existing tactical detection + creative variations)
  if (BAD_QUALITIES.includes(move.quality)) {
    const tac = explainMove(move, fenBefore, before, line)
    const reason = formatTacticalReason(tac, line)

    if (replyArrow) steps.push({ arrow: replyArrow, delayMs: 650 })
    if (bestArrow) steps.push({ arrow: bestArrow, delayMs: 1300 })

    if (move.quality === 'blunder') {
      const text = reason
        ? pickVariant(
            [
              `You blundered with ${move.san} ${reason}.`,
              `Big slip here—${move.san} hurts ${reason}.`,
              `Rough moment: ${move.san} backfires ${reason}.`,
            ],
            seed,
          )
        : pickVariant(
            [
              `You blundered with ${move.san}, swinging the evaluation sharply against you.`,
              `That ${pieceWord} move to ${destSq} is a blunder that gives up too much ground.`,
              `A major slip with ${move.san}—let the reply arrow show the danger.`,
            ],
            seed,
          )
      return { text, steps }
    }

    if (move.quality === 'miss') {
      const text = reason
        ? pickVariant(
            [
              `You let a golden chance slip with ${move.san} ${reason}.`,
              `Missed opportunity here—${move.san} passed up a better shot ${reason}.`,
              `${move.san} misses the sharpest continuation ${reason}.`,
            ],
            seed,
          )
        : pickVariant(
            [
              `You missed a strong chance after ${move.san}${move.bestSan ? `—${move.bestSan} was stronger` : ''}.`,
              `A better opportunity was there before playing ${move.san}.`,
              `${move.san} lets your opponent off the hook.`,
            ],
            seed,
          )
      return { text, steps }
    }

    if (move.quality === 'mistake') {
      const text = reason
        ? pickVariant(
            [
              `That is a mistake with ${move.san} ${reason}.`,
              `${move.san} is a mistake ${reason}.`,
              `Careful: ${move.san} runs into trouble ${reason}.`,
            ],
            seed,
          )
        : pickVariant(
            [
              `A mistake with ${move.san}${move.bestSan ? `—${move.bestSan} keeps better control` : ''}.`,
              `Moving the ${pieceWord} to ${destSq} is a mistake that hands over initiative.`,
              `${move.san} weakens your position a bit too much.`,
            ],
            seed,
          )
      return { text, steps }
    }

    // inaccuracy
    const text = reason
      ? pickVariant(
          [
            `Slightly inaccurate with ${move.san} ${reason}.`,
            `A small inaccuracy—${move.san} isn't quite as clean ${reason}.`,
            `${move.san} is a minor slip ${reason}.`,
          ],
          seed,
        )
      : pickVariant(
          [
            `Slightly inaccurate with ${move.san}${move.bestSan ? `—${move.bestSan} is a touch cleaner` : ''}.`,
            `A small inaccuracy on ${destSq}, though the game is still playable.`,
            `Not quite ideal with ${move.san}—there's a slightly smoother option.`,
          ],
          seed,
        )
    return { text, steps }
  }

  // 2. Brilliant / Great / Best / Forced / Book / Excellent / Good
  if (replyArrow) steps.push({ arrow: replyArrow, delayMs: 650 })
  if (followArrow) steps.push({ arrow: followArrow, delayMs: 1300 })

  if (move.quality === 'brilliant') {
    const text = pickVariant(
      [
        `Brilliant! ${move.san} finds a hidden tactical spark—watch how the follow-up unfolds.`,
        `Spark of genius with ${move.san}! It creates serious problems if met naturally.`,
        `Brilliant shot—${move.san} flips the dynamics with sharp tactics.`,
      ],
      seed,
    )
    return { text, steps }
  }

  if (move.quality === 'great') {
    const text = pickVariant(
      [
        `Great find! ${move.san} keeps the pressure on when other moves fall short.`,
        `Sharp move with ${move.san}—it holds your edge cleanly.`,
        `Great move! ${move.san} stays right on top of the position.`,
      ],
      seed,
    )
    return { text, steps }
  }

  if (move.quality === 'book') {
    const text = pickVariant(
      [
        `Book move: ${move.san} follows well-known opening theory.`,
        `Straight from opening theory with ${move.san}.`,
        `Standard book play with ${move.san} to ${destSq}.`,
      ],
      seed,
    )
    return { text, steps }
  }

  if (move.quality === 'forced') {
    return {
      text: `Forced move: ${move.san} is the only legal move here.`,
      steps,
    }
  }

  // Simple, varied sentences for best / excellent / good (including fallback when no special rule applies)
  if (playedMove?.captured) {
    const capWord = PIECE_WORD[playedMove.captured]
    return {
      text: pickVariant(
        [
          `${move.san} takes the ${capWord} on ${destSq} cleanly.`,
          `Captures the ${capWord} on ${destSq} with ${move.san}.`,
          `Wins the ${capWord} on ${destSq}—simple and effective.`,
        ],
        seed,
      ),
      steps,
    }
  }

  if (playedMove && c.inCheck()) {
    return {
      text: pickVariant(
        [
          `${move.san} checks the king and keeps the initiative.`,
          `Delivers check with ${move.san} on ${destSq}.`,
          `Presses the king with ${move.san}.`,
        ],
        seed,
      ),
      steps,
    }
  }

  if (move.quality === 'best') {
    return {
      text: pickVariant(
        [
          `Top engine choice: ${move.san} improves your ${pieceWord} on ${destSq}.`,
          `Best move—${move.san} activates the ${pieceWord} nicely.`,
          `Right on the money with ${move.san} to ${destSq}.`,
        ],
        seed,
      ),
      steps,
    }
  }

  if (move.quality === 'excellent') {
    return {
      text: pickVariant(
        [
          `Clean move with ${move.san}, keeping your pieces coordinated.`,
          `Solid choice—${move.san} places the ${pieceWord} on ${destSq}.`,
          `Smooth move with ${move.san}.`,
        ],
        seed,
      ),
      steps,
    }
  }

  // Fallback for 'good' or any other classification
  return {
    text: pickVariant(
      [
        `A sensible move with ${move.san} to ${destSq}.`,
        `Steady play—${move.san} keeps things moving forward.`,
        `${move.san} is a reasonable move here.`,
      ],
      seed,
    ),
    steps,
  }
}
  


/**
 * Ten deterministic sentence patterns for every review grade. The same move always receives
 * the same wording, while different plies naturally rotate through the library.
 * Tactical reasons are only included when the position detector found a concrete motif.
 */
const COACH_SENTENCE_PATTERNS = [
  '{san}: {detail}',
  'Move {san} — {detail}',
  'Review note for {san}: {detail}',
  'The key point on {san}: {detail}',
  'Here is the verdict on {san}: {detail}',
  'In this position, {detail}',
  'The engine review says: {detail}',
  'What matters about {san}: {detail}',
  'For this turn: {detail}',
  'Position review: {detail}',
] as const

/** Grounded positional context from the move itself and Stockfish's principal reply. */
function positionContext(move: MoveReview, fenBefore: string, before?: Score, line?: string[]): string {
  const board = new Chess(fenBefore)
  const played = playUci(board, move.uci)
  if (!played) return ''
  const facts: string[] = []
  const to = played.to
  const fromRank = Number(played.from[1])
  const toRank = Number(to[1])

  if (played.flags.includes('k') || played.flags.includes('q')) {
    facts.push('Castling moves your king away from the centre and brings a rook closer to the action, improving king safety')
  } else if ((played.piece === 'n' || played.piece === 'b') && (fromRank === 1 || fromRank === 8) && toRank >= 3 && toRank <= 6) {
    facts.push('This develops a minor piece from its starting square, helping it influence more of the board')
  } else if (played.piece === 'p' && ['c', 'd', 'e', 'f'].includes(to[0])) {
    facts.push('This pawn move helps claim space in the centre and supports your pieces')
  } else if (['c4', 'd4', 'e4', 'f4', 'c5', 'd5', 'e5', 'f5'].includes(to)) {
    facts.push('Placing a piece on this central square helps it influence important central and nearby squares')
  }

  // The PV is searched from the position after the played move. Describe only concrete captures in its first reply.
  const replyUci = line?.[0]
  if (replyUci) {
    const replyBoard = new Chess(board.fen())
    const reply = playUci(replyBoard, replyUci)
    if (reply?.captured) {
      facts.push(`Stockfish's main reply is ${reply.san}, which captures your ${PIECE_WORD[reply.captured]} on ${reply.to}`)
    }
  }

  if (before) {
    const previous = winPercent(before)
    const next = winPercent(move.scoreAfter)
    const previousForMover = move.color === 'w' ? previous : 100 - previous
    const nextForMover = move.color === 'w' ? next : 100 - next
    const change = nextForMover - previousForMover
    if (nextForMover >= 70 && previousForMover >= 60 && change >= -2) {
      facts.push('The evaluation also shows that you keep a clear advantage after this move')
    } else if (change >= 5) {
      facts.push('The engine evaluation improves from your perspective, so your position becomes more promising')
    } else if (change <= -5) {
      facts.push('The engine evaluation drops from your perspective, meaning the opponent has gained a more comfortable position')
    } else if (nextForMover >= 55 && previousForMover >= 50) {
      facts.push('The evaluation keeps you slightly better, with an edge worth preserving')
    }
  }
  return facts.length ? facts.join('. ') + '.' : ''
}

/** Keep each algebraic square coordinate readable at most once in an explanation. */
function oncePerSquare(text: string): string {
  const seen = new Set<string>()
  return text.replace(/(^|[^A-Za-z0-9])([a-h][1-8])(?=$|[^A-Za-z0-9])/gi, (match, lead: string, square: string) => {
    const key = square.toLowerCase()
    if (seen.has(key)) return lead + 'that square'
    seen.add(key)
    return match
  }).replace(/\\s{2,}/g, ' ').replace(/\\s+([,.;!?])/g, '$1').trim()
}

/** Public coach builder: keeps the tactical arrows and uses the expanded, grade-specific phrase rotation. */
export function buildCoachExplanation(move: MoveReview, fenBefore: string, before?: Score, line?: string[]): CoachExplanation {
  const base = buildCoachExplanationBase(move, fenBefore, before, line)
  const seed = move.ply * 7 + move.uci.charCodeAt(0) + move.uci.charCodeAt(2)
  // Keep the base explanation's concrete tactical, capture, check, or positional detail.
  const detail = base.text
  const pattern = pickVariant(COACH_SENTENCE_PATTERNS, seed)
  const text = pattern
    .replace('{san}', move.san)
    .replace('{detail}', detail)
  const context = positionContext(move, fenBefore, before, line)
  return { ...base, text: oncePerSquare([text, context].filter(Boolean).join(' ')) }
}
