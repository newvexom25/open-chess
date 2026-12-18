import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Crown, ArrowCounterClockwise, SpeakerHigh, SpeakerSlash } from '@phosphor-icons/react'
import { QualityIcon } from '../../board/QualityIcon'
import { formatScore } from '../../engine/engine'
import { isBestLike, type MoveReview } from './classify'
import type { CoachExplanation, Explanation } from './explain'
import type { RetryPhase } from './overlay'
import { qualityText } from './qualityText'
import { useSettings } from '../../settings'

function speakCoachText(text: string, lang: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
  try {
    window.speechSynthesis.cancel()
    const clean = text.replace(/\s+/g, ' ').trim()
    if (!clean) return
    const utterance = new SpeechSynthesisUtterance(clean)
    utterance.lang = lang || 'en'
    utterance.rate = 1
    const voices = window.speechSynthesis.getVoices()
    const language = (lang || 'en').toLowerCase()
    const voice = voices.find((v) => v.lang.toLowerCase() === language) ?? voices.find((v) => v.lang.toLowerCase().startsWith(language.split('-')[0]))
    if (voice) utterance.voice = voice
    const reportProgress = (progress: number) => window.dispatchEvent(new CustomEvent('openchess:coach-progress', { detail: { progress } }))
    utterance.onstart = () => reportProgress(0)
    utterance.onboundary = (event) => reportProgress(Math.min(1, (event.charIndex + (event.charLength || 1)) / clean.length))
    utterance.onend = () => reportProgress(1)
    utterance.onerror = () => reportProgress(1)
    window.speechSynthesis.resume()
    window.speechSynthesis.speak(utterance)
    // Let the parent board effect attach its listener before the first progress signal.
    window.setTimeout(() => reportProgress(0), 0)
  } catch {
    // Ignore speech synthesis errors on restricted WebViews
  }
}

/** The viewed move: its quality, why, and the best move or a retry. */
export function Coach({
  move,
  why,
  coach,
  retry,
  variation,
  onBest,
  onRetry,
  opening,
  variant,
  preparedSpeech,
}: {
  move?: MoveReview
  /** named at the start position, where there is no move to judge yet */
  opening?: string
  /** the variant's name, in the opening's place for a variant game */
  variant?: string
  why: Explanation | null
  /** Rich per-move explanation with varied sentences and step-by-step arrows */
  coach?: CoachExplanation | null
  /** Speech text prepared with the full game's explanations before the move view opens. */
  preparedSpeech?: string
  retry: RetryPhase | null
  variation: boolean
  onBest: () => void
  onRetry?: () => void
}) {
  const { t, i18n } = useTranslation()
  const speechEnabled = useSettings((s) => s.coachVoice)
  const setSettings = useSettings((s) => s.set)

  const headline = move ? coachSentence(move, retry, move.san, t) : ''
  const whyText = !move ? null : coach && !retry ? coach.text : why && !retry ? describeWhy(why, t, i18n.language) : null
  const spokenLine = move ? (move.quality === 'book' ? '' : retry ? headline : preparedSpeech ?? (whyText ? `${headline}. ${whyText}` : headline)) : ''

  useEffect(() => {
    if (!move || !speechEnabled) {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel()
        } catch {
          // ignore
        }
      }
      return
    }
    speakCoachText(spokenLine, i18n.language)
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel()
        } catch {
          // ignore
        }
      }
    }
  }, [move?.ply, retry, spokenLine, speechEnabled, i18n.language])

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
      <div key={retry ?? 'move'} className={`flex items-start gap-3 ${retry ? 'enter' : ''}`}>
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
            aria-pressed={speechEnabled}
            aria-label="Speak explanation"
            title="Speak explanation"
            onClick={() => { if (!speechEnabled) setSettings({ coachVoice: true }); speakCoachText(spokenLine, i18n.language) }}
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
