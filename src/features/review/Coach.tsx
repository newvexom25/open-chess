import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Crown, ArrowCounterClockwise, SpeakerHigh, SpeakerSlash, Eye } from '@phosphor-icons/react'
import { QualityIcon } from '../../board/QualityIcon'
import { formatScore } from '../../engine/engine'
import { isBestLike, type MoveReview } from './classify'
import type { CoachExplanation, Explanation } from './explain'
import type { RetryPhase } from './overlay'
import { qualityText } from './qualityText'
import { useSettings } from '../../settings'
import { prepareCoachText, speakCoachText, stopCoachSpeech } from '../../nativeTts'
import { speakableChessText } from './speech'

/** The viewed move: its quality, why, and the best move or a retry. */
export function Coach({
  move,
  why,
  coach,
  retry,
  variation,
  onBest,
  onRetry,
  onPlayLine,
  canPlayLine,
  opening,
  variant,
  nextSpeech,
}: {
  move?: MoveReview
  /** named at the start position, where there is no move to judge yet */
  opening?: string
  /** the variant's name, in the opening's place for a variant game */
  variant?: string
  /** Prepared narration for the next move, when review preloading is enabled. */
  nextSpeech?: string
  why: Explanation | null
  /** Rich per-move explanation with varied sentences and step-by-step arrows */
  coach?: CoachExplanation | null
  retry: RetryPhase | null
  variation: boolean
  onBest: () => void
  onRetry?: () => void
  onPlayLine?: () => void
  canPlayLine?: boolean
}) {
  const { t, i18n } = useTranslation()
  const speechEnabled = useSettings((s) => s.coachVoice)
  const speechVoiceId = useSettings((s) => s.coachVoiceId)
  const speechSpeed = useSettings((s) => s.coachSpeed)
  const speechPreload = useSettings((s) => s.coachPreload)
  const speechPreloadAll = useSettings((s) => s.coachPreloadAll)
  const setSettings = useSettings((s) => s.set)

  const headline = move ? coachSentence(move, retry, move.san, t) : ''
  const whyText = !move ? null : coach && !retry ? coach.text : why && !retry ? describeWhy(why, t, i18n.language) : null
  const spokenLine = move ? (move.quality === 'book' ? '' : retry ? headline : (whyText ? `${headline}. ${whyText}` : headline)) : ''
  const naturalSpokenLine = speakableChessText(spokenLine)
  const movePly = move?.ply

  useEffect(() => {
    if (movePly === undefined || !speechEnabled) {
      stopCoachSpeech()
      return
    }
    return speakCoachText(naturalSpokenLine, i18n.language, speechVoiceId, speechSpeed)
  }, [movePly, retry, naturalSpokenLine, speechEnabled, speechVoiceId, speechSpeed, i18n.language])

  useEffect(() => {
    if (!speechEnabled || !speechPreload || speechPreloadAll || !nextSpeech) return
    void prepareCoachText(speakableChessText(nextSpeech), speechVoiceId, speechSpeed).catch(() => undefined)
  }, [speechEnabled, speechPreload, speechPreloadAll, nextSpeech, speechVoiceId, speechSpeed])

  if (!move)
    return (
      <div className="border-b border-line p-4">
        <p className="font-bold">{t('review.graphStart')}</p>
        {(variant || opening) && (
          <p className="mt-0.5 text-ui text-fg-2">
            {variant ? `${t('review.variant')}: ${variant}` : `${t('review.opening')}: ${opening}`}
          </p>
        )}
      </div>
    )

  // Keep both escape routes visible throughout a retry, including the brief wrong-answer snap-back.
  // A retry is an active training state, so the best-move action must not disappear mid-attempt.
  const offerBest = !!move.bestSan && (!isBestLike(move.quality) || !!retry)
  return (
    // keyed by the move alone: the buttons below outlive the phases of a retry, focus included
    <div key={move.ply} className="enter border-b border-line p-4">
      <div className={`flex items-start gap-3 ${retry ? 'enter' : ''}`}>
        <QualityIcon quality={retry === 'right' ? 'best' : retry === 'wrong' ? 'mistake' : move.quality} size={30} />
        <div className="min-w-0 flex-1">
          <p className="text-base font-bold leading-snug" style={{ color: retry ? undefined : qualityText(move.quality) }}>
            {headline}
          </p>
          {whyText && <p className="mt-0.5 text-ui text-fg">{whyText}</p>}
          {/* naming the best move would give a retry away */}
          {offerBest && !retry && <p className="mt-0.5 text-ui text-fg-2">{t('review.bestWas', { san: move.bestSan })}</p>}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="btn px-2 py-1"
            disabled={!canPlayLine}
            aria-label="Play up to six engine moves"
            title="Play up to six engine moves"
            onClick={onPlayLine}
          >
            <Eye size={16} weight="bold" />
          </button>
          <button
            type="button"
            className="btn px-2 py-1"
            aria-pressed={speechEnabled}
            aria-label={speechEnabled ? 'Mute voice' : 'Speak explanation'}
            title={speechEnabled ? 'Mute voice' : 'Speak explanation'}
            onClick={() => setSettings({ coachVoice: !speechEnabled })}
          >
            {speechEnabled ? <SpeakerHigh size={16} weight="bold" /> : <SpeakerSlash size={16} weight="bold" />}
          </button>
          <span className="tabular rounded bg-panel-2 px-2 py-1 font-mono text-sm font-bold">{formatScore(move.scoreAfter)}</span>
        </div>
      </div>
      {/* the two ways on stay through a retry, as Hint and Solution do in a puzzle */}
      {offerBest && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button className={`btn ${variation ? 'ring-2 ring-accent' : ''}`} onClick={onBest}>
            <Crown size={18} weight="fill" style={{ color: 'var(--q-best)' }} /> {t('review.showBest')}
          </button>
          {onRetry && (
            <button className={`btn ${retry ? 'ring-2 ring-accent' : ''}`} onClick={onRetry} aria-pressed={!!retry}>
              <ArrowCounterClockwise size={18} weight="bold" /> {t('review.retry')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/** The coach's headline for a move, or the retry prompt; `san` is how the move is written (or spoken). */
export function coachSentence(move: MoveReview, retry: RetryPhase | null, san: string, t: TFunction): string {
  if (retry === 'waiting') return t('review.retryPrompt')
  if (retry === 'checking') return t('puzzles.checking')
  if (retry === 'wrong') return t('review.retryWrong')
  if (retry === 'right') return move.bestSan ? t('review.explain.best', { san: move.bestSan }) : t('review.retryRight')
  return t(`review.explain.${move.quality}`, { san })
}

/** The coach's sentence for an explanation, with pieces named as "the knight on c6" in each language. */
export function describeWhy(why: Explanation, t: TFunction, lang: string): string {
  const on = (x: { piece: string; square: string }) => t(`review.pieceOn.${x.piece}`, { square: x.square })
  switch (why.key) {
    case 'hangs':
      return t('review.why.hangs', { piece: on(why) })
    case 'allowsMate':
    case 'backRank':
      return t(`review.why.${why.key}`, { count: why.n })
    case 'missedMate':
      return t('review.why.missedMate', { count: why.n, san: why.best })
    case 'allowsFork':
    case 'missedFork':
      return t(`review.why.${why.key}`, { san: why.san, targets: new Intl.ListFormat(lang, { type: 'conjunction' }).format(why.targets.map(on)) })
    case 'allowsPin':
    case 'missedPin':
      return t(`review.why.${why.key}`, { san: why.san, pinned: on(why.pinned), behind: on(why.behind) })
    case 'trapped':
      return t('review.why.trapped', { san: why.san, piece: on(why.piece) })
    case 'losingTrade':
      return t('review.why.losingTrade')
  }
}
