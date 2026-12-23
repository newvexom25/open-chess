import { useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { useTranslation } from 'react-i18next'
import { DownloadSimple, Eye, EyeSlash } from '@phosphor-icons/react'
import { LinkRow, PageHeader, Panel, Picker, Segmented, Toggle } from '../../ui/kit'
import { useSettings, BOARD_THEMES, PIECE_SETS, SOUND_SETS } from '../../settings'
import { play, preloadSounds } from '../../chess/sounds'
import { REPO_URL } from '../../ui/links'
import { db } from '../../db/db'
import { speakCoachText } from '../../nativeTts'

const KNIGHTS = import.meta.glob('../../assets/pieces/*/wN.svg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const KINGS = import.meta.glob('../../assets/pieces/*/bK.svg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>
const pieceUrl = (all: Record<string, string>, set: string) => Object.entries(all).find(([k]) => k.includes(`/${set}/`))?.[1]

const COACH_VOICES = [
  { id: 0, name: 'Voice 1', detail: 'Male · English' },
  { id: 1, name: 'Voice 2', detail: 'Female · English' },
  { id: 2, name: 'Voice 3', detail: 'Male · English' },
  { id: 3, name: 'Voice 4', detail: 'Female · English' },
  { id: 4, name: 'Voice 5', detail: 'Male · English' },
  { id: 5, name: 'Voice 6', detail: 'Female · English' },
  { id: 6, name: 'Voice 7', detail: 'Male · English' },
  { id: 7, name: 'Voice 8', detail: 'Female · English' },
] as const

export default function SettingsPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const customEngines = useLiveQuery(() => db.customEngines.orderBy('createdAt').toArray(), [])
  const s = useSettings()
  const chessComIntervalLabel = s.chessComCheckIntervalHours === 720 ? '1 month' : s.chessComCheckIntervalHours % 24 === 0 ? `${s.chessComCheckIntervalHours / 24} days` : `${s.chessComCheckIntervalHours} hours`
  // the token is pasted from another page: showing it lets the player check what was pasted
  const [showToken, setShowToken] = useState(false)
  return (
    <div className="mx-auto max-w-2xl pb-8">
      <PageHeader title={t('settings.title')} />
      <div className="grid gap-4 px-4 lg:px-6">
        <Panel className="grid gap-4 p-4">
          <div>
            <div className="mb-1.5 text-sm font-bold text-fg-3">App appearance</div>
            <Segmented
              value={s.skin}
              onChange={(skin) => s.set({ skin })}
              options={[
                { value: 'classic', label: 'Classic' },
                { value: 'premium', label: 'Premium · Black' },
                { value: 'premium-blue', label: 'Premium Blue' },
                { value: 'light', label: 'Premium · Ivory & Black' },
              ]}
            />
            <p className="mt-1 text-xs text-fg-3">Choose the complete app palette. Premium Ivory uses warm porcelain surfaces, layered stone greys, and black accents. Board-square and piece choices stay independent.</p>
          </div>
          <div>
            <div className="mb-1.5 text-sm font-bold text-fg-3">{t('settings.board')}</div>
            <div className="grid grid-cols-5 gap-2">
              {BOARD_THEMES.map((b) => (
                // data-board gives the swatch that theme's square colours, the same ones the board uses
                <button
                  key={b}
                  data-board={b}
                  onClick={() => s.set({ board: b })}
                  className={`grid aspect-square grid-cols-2 overflow-hidden rounded-md transition-transform duration-150 active:scale-[0.97] ${
                    s.board === b ? 'ring-3 ring-accent ring-offset-2 ring-offset-panel' : ''
                  }`}
                  aria-label={t(`settings.boardColors.${b}`)}
                  aria-pressed={s.board === b}
                >
                  <span style={{ background: 'var(--sq-light)' }} />
                  <span style={{ background: 'var(--sq-dark)' }} />
                  <span style={{ background: 'var(--sq-dark)' }} />
                  <span style={{ background: 'var(--sq-light)' }} />
                </button>
              ))}
            </div>
          </div>
          <div>
            <div className="mb-1.5 text-sm font-bold text-fg-3">{t('settings.pieces')}</div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {PIECE_SETS.map((p) => (
                <button
                  key={p}
                  onClick={() => s.set({ pieces: p })}
                  aria-pressed={s.pieces === p}
                  className={`flex flex-col items-center gap-1 rounded-lg p-2 transition-[background-color,transform] duration-150 active:scale-[0.97] ${
                    s.pieces === p ? 'bg-raise-2 ring-2 ring-accent' : 'bg-panel-2 hover:bg-raise'
                  }`}
                >
                  <span className="flex">
                    <img src={pieceUrl(KNIGHTS, p)} width={38} height={38} alt="" />
                    <img src={pieceUrl(KINGS, p)} width={38} height={38} alt="" />
                  </span>
                  <span className="text-xs font-semibold capitalize text-fg-2">{p}</span>
                </button>
              ))}
            </div>
          </div>
        </Panel>

        <Panel className="divide-y divide-line px-4">
          <Toggle checked={s.sound} onChange={(v) => s.set({ sound: v })} label={t('settings.sound')} />
          {s.sound && (
            <div className="grid gap-3 py-3">
              <div>
                <label htmlFor="sound-volume" className="flex items-center justify-between text-sm font-semibold text-fg-3">
                  <span>Move sound volume</span><span className="tabular">{s.soundVolume}%</span>
                </label>
                <input id="sound-volume" type="range" min={0} max={100} step={5} value={s.soundVolume} onChange={(e) => s.set({ soundVolume: Number(e.target.value) })} className="mt-2 w-full accent-[var(--accent)]" />
              </div>
              <div>
                <div className="mb-1.5 text-sm font-bold text-fg-3">{t('settings.soundSet')}</div>
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                {SOUND_SETS.map((set) => (
                  <button
                    key={set}
                    onClick={() => {
                      s.set({ soundSet: set })
                      preloadSounds(set)
                      // let the user hear it: a move, then a capture
                      play('move')
                      setTimeout(() => play('capture'), 380)
                    }}
                    aria-pressed={s.soundSet === set}
                    className={`min-h-11 rounded-md text-ui font-bold ${
                      s.soundSet === set ? 'bg-raise-2 text-fg ring-2 ring-accent' : 'bg-panel-2 text-fg-2 hover:bg-raise'
                    }`}
                  >
                    {t(`settings.soundSets.${set}`)}
                  </button>
                ))}
              </div>
              </div>
            </div>
          )}
          <Toggle checked={s.coachVoice} onChange={(v) => s.set({ coachVoice: v })} label={t('settings.coachVoice')} />
          {s.coachVoice && (
            <div className="grid gap-2 py-3">
              <label htmlFor="coach-voice" className="text-sm font-bold text-fg-3">Coach voice</label>
              <Picker
                label="Coach voice"
                value={String(s.coachVoiceId)}
                onChange={(value) => s.set({ coachVoiceId: Number(value) })}
                options={COACH_VOICES.map((voice) => ({ value: String(voice.id), label: voice.name, description: voice.detail }))}
              />
              <button
                type="button"
                className="btn w-full"
                onClick={() => speakCoachText('Hello! I will explain your chess moves clearly, one idea at a time.', s.lang, s.coachVoiceId, s.coachSpeed)}
              >
                Preview selected voice
              </button>
              <label htmlFor="coach-speed" className="flex items-center justify-between text-sm font-semibold text-fg-3">Speech speed <span className="tabular">{s.coachSpeed.toFixed(2)}×</span></label>
              <input id="coach-speed" type="range" min="0.75" max="1.5" step="0.05" value={s.coachSpeed} onChange={(e) => s.set({ coachSpeed: Number(e.target.value) })} className="w-full accent-[var(--accent)]" />
              <p className="text-xs text-fg-3">1.00× is normal speed. Increase it if the voice sounds too slow.</p>
              <Toggle checked={s.coachPreload} onChange={(v) => s.set({ coachPreload: v, ...(v ? { coachPreloadAll: false } : {}) })} label="Prepare next voice explanation" hint="Generate only the next move's audio in advance to reduce waiting." />
              {Capacitor.getPlatform() === 'android' && /^en(?:-|$)/i.test(s.lang) && (
                <Toggle
                  checked={s.coachPreloadAll}
                  onChange={(v) => s.set({ coachPreloadAll: v, ...(v ? { coachPreload: false } : {}) })}
                  label="Preload all review audio"
                  hint="After Stockfish finishes reviewing, generate audio for every eligible move in order. Uses additional memory; older audio may be evicted in very long games."
                />
              )}
              <p className="text-xs text-fg-3">Kitten Nano runs offline on your device and includes eight English voices (four male and four female). Speech is currently English-only; it does not use Android's installed Text-to-speech service.</p>
            </div>
          )}
          <Toggle checked={s.haptics} onChange={(v) => s.set({ haptics: v })} label={t('settings.haptics')} />
          {s.haptics && (
            <div className="grid gap-1 py-3">
              <div className="text-sm font-bold text-fg-3">Haptic strength</div>
              <Picker label="Haptic strength" value={s.hapticIntensity} onChange={(value) => s.set({ hapticIntensity: value as 'light' | 'medium' | 'strong' })} options={[{ value: 'light', label: 'Light' }, { value: 'medium', label: 'Medium' }, { value: 'strong', label: 'Strong' }]} />
            </div>
          )}
          <Toggle checked={s.coords} onChange={(v) => s.set({ coords: v })} label={t('settings.coords')} />
          <Toggle checked={s.showDests} onChange={(v) => s.set({ showDests: v })} label={t('settings.showDests')} />
          <Toggle checked={s.animation} onChange={(v) => s.set({ animation: v })} label={t('settings.animation')} />
          <Toggle checked={s.highContrast} onChange={(v) => s.set({ highContrast: v })} label={t('settings.highContrast')} hint={t('settings.highContrastHint')} />
          <Toggle checked={s.autoQueen} onChange={(v) => s.set({ autoQueen: v })} label={t('settings.autoQueen')} />
        </Panel>

        <Panel className="grid gap-4 p-4">
          <div>
            <label htmlFor="review-engine" className="font-semibold">Full game review engine</label>
            <div className="mt-2">
              <Picker
                label="Analysis engine"
                value={s.reviewEngineId ?? ''}
                onChange={(value) => s.set({ reviewEngineId: value || null })}
                options={[{ value: '', label: 'Built-in Stockfish' }, ...(customEngines ?? []).map((engine) => ({ value: engine.id, label: engine.name, description: 'Custom UCI engine' }))]}
              />
            </div>
            <p className="mt-1 text-sm text-fg-3">Choose which installed engine analyses every position in standard chess game reviews. Variant reviews continue to use their compatible variant engine.</p>
          </div>
          <div>
            <label htmlFor="depth" className="flex items-center justify-between font-semibold">
              {t('settings.reviewDepth')} <span className="tabular text-fg-2">{s.reviewDepth}</span>
            </label>
            <input
              id="depth"
              type="range"
              min={10}
              max={20}
              value={s.reviewDepth}
              onChange={(e) => s.set({ reviewDepth: Number(e.target.value) })}
              className="mt-2 w-full accent-[var(--accent)]"
            />
            <p className="text-sm text-fg-3">{t('settings.reviewDepthHelp')}</p>
          </div>
          <div>
            <label htmlFor="chesscom-check-interval" className="flex items-center justify-between gap-3 font-semibold">
              <span>Chess.com progression check</span>
              <span className="tabular text-fg-2">{chessComIntervalLabel}</span>
            </label>
            <input
              id="chesscom-check-interval"
              type="range"
              min={1}
              max={720}
              step={1}
              value={s.chessComCheckIntervalHours}
              onChange={(e) => s.set({ chessComCheckIntervalHours: Number(e.target.value) })}
              className="mt-2 w-full accent-[var(--accent)]"
            />
            <div className="flex justify-between gap-2 text-xs text-fg-3"><span>Every hour</span><span>Every month</span></div>
            <p className="mt-1 text-sm text-fg-3">Refreshes public Chess.com ratings while the Profile screen is open. OpenChess does not run scheduled checks after the app is closed.</p>
          </div>
          <div>
            <label htmlFor="lichess-token" className="font-semibold">
              {t('settings.lichessToken')}
            </label>
            <div className="mt-2 flex gap-2">
              <input
                id="lichess-token"
                type={showToken ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                className="field min-w-0 flex-1 font-mono text-sm"
                value={s.lichessToken}
                onChange={(e) => s.set({ lichessToken: e.target.value })}
                placeholder="lip_…"
              />
              <button
                type="button"
                className="btn btn-icon"
                onClick={() => setShowToken((v) => !v)}
                aria-label={t(showToken ? 'settings.hideToken' : 'settings.showToken')}
                title={t(showToken ? 'settings.hideToken' : 'settings.showToken')}
                aria-controls="lichess-token"
              >
                {showToken ? <EyeSlash size={20} weight="bold" /> : <Eye size={20} weight="bold" />}
              </button>
            </div>
            <p className="mt-1 text-sm text-fg-3">
              {t('settings.lichessTokenHelp')}{' '}
              <a href="https://lichess.org/account/oauth/token" target="_blank" rel="noreferrer" className="font-semibold text-accent underline underline-offset-2">
                lichess.org/account/oauth/token
              </a>
            </p>
          </div>
        </Panel>

        {/* the backup lives on the profile; this is the way to it from where people look for data tasks */}
        <LinkRow
          to="/profile#backup"
          size="compact"
          icon={<DownloadSimple size={20} weight="bold" className="shrink-0 text-fg-3" aria-hidden />}
          title={t('profile.backup')}
          sub={t('settings.backupSub')}
        />

        <p className="px-1 text-sm text-fg-3">
          {t('settings.about')}{' '}
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="font-semibold text-accent underline underline-offset-2">
            {t('settings.source')}
          </a>
        </p>
        <button type="button" className="btn btn-primary w-full" onClick={() => navigate('/settings/engines')}>
          ADD ENGINE
        </button>
      </div>
    </div>
  )
}
