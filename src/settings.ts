import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export const PIECE_SETS = ['staunty', 'fresca', 'tatiana', 'maestro', 'california', 'cardinal', 'gioco', 'chessnut', 'cburnett'] as const
export type PieceSet = (typeof PIECE_SETS)[number]

export const SOUND_SETS = ['wood', 'sfx', 'piano', 'nes', 'futuristic'] as const
export type SoundSet = (typeof SOUND_SETS)[number]

export const LANGS = ['es', 'en', 'fr', 'it', 'zh', 'ja', 'pl', 'tr'] as const
export type Lang = (typeof LANGS)[number]

/** Native name of each language, for the picker. */
export const LANG_NAMES: Record<Lang, string> = { es: 'Español', en: 'English', fr: 'Français', it: 'Italiano', zh: '中文', ja: '日本語', pl: 'Polski', tr: 'Türkçe' }

/** The first browser language the app speaks; English for everyone else. */
export function detectLang(prefs: readonly string[] = typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language])): Lang {
  for (const p of prefs) {
    const code = (p ?? '').slice(0, 2).toLowerCase()
    if ((LANGS as readonly string[]).includes(code)) return code as Lang
  }
  return 'en'
}

/** App-wide visual palette, independent of the selected chessboard colours. */
export const APP_SKINS = ['classic', 'premium', 'premium-blue', 'light'] as const
export type AppSkin = (typeof APP_SKINS)[number]

/** The board colours; each one's squares are set in styles.css under [data-board]. */
export const BOARD_THEMES = ['green', 'brown', 'blue', 'gray', 'purple'] as const
export type BoardTheme = (typeof BOARD_THEMES)[number]

/** In-game help against bots */
export interface AssistSettings {
  eval: boolean
  threats: boolean
  suggest: boolean
  feedback: boolean
  engine: boolean
}

export interface Settings {
  lang: Lang
  skin: AppSkin
  board: BoardTheme
  pieces: PieceSet
  sound: boolean
  /** Speak move-review explanations automatically. */
  coachVoice: boolean
  /** Chotu TTS voice index (0-7) used by Android coach narration. */
  coachVoiceId: number
  /** Playback/generation speed for coach narration; 1 is the model's normal rate. */
  coachSpeed: number
  /** Pre-generate the next review narration while the current explanation is playing. */
  coachPreload: boolean
  /** Pre-generate every move's review narration after Stockfish analysis completes. */
  coachPreloadAll: boolean
  soundSet: SoundSet
  coords: boolean
  showDests: boolean
  autoQueen: boolean
  animation: boolean
  /** darker accent and danger colours so white text meets WCAG AA */
  highContrast: boolean
  haptics: boolean
  reviewDepth: number
  /** Local custom engine selected for standard-chess full game reviews; null uses built-in Stockfish. */
  reviewEngineId: string | null
  /** Show detailed move-rating explanations in game reviews. */
  moveRatingExplanation: boolean
  /** Allow a single premove while the opponent is thinking. */
  premoveEnabled: boolean
  /** Allow a queue of multiple premoves. */
  multiplePremoves: boolean
  assist: AssistSettings
  /** Optional display name shown in the player's profile. */
  profileName: string
  /** Public chess.com username used to fetch online rating progress. */
  chessComUsername: string
  /** optional personal token: the Lichess opening explorer requires one */
  lichessToken: string
  set: (patch: Partial<Omit<Settings, 'set'>>) => void
}

// Declared before the store: persist reads localStorage inside create(), so the merge below runs
// while this module is still loading, and a table declared further down would not exist yet.
const CHOICES: Partial<Record<keyof Settings, readonly string[]>> = {
  lang: LANGS,
  skin: APP_SKINS,
  board: BOARD_THEMES,
  pieces: PIECE_SETS,
  soundSet: SOUND_SETS,
}

export const useSettings = create<Settings>()(
  persist(
    (set) => ({
      lang: detectLang(),
      skin: 'classic',
      board: 'green',
      pieces: 'staunty',
      sound: true,
      coachVoice: true,
      coachVoiceId: 0,
      coachSpeed: 1.15,
      coachPreload: false,
      coachPreloadAll: false,
      soundSet: 'wood',
      coords: true,
      showDests: true,
      autoQueen: false,
      animation: true,
      highContrast: false,
      haptics: true,
      reviewDepth: 14,
      reviewEngineId: null,
      moveRatingExplanation: true,
      premoveEnabled: true,
      multiplePremoves: true,
      assist: { eval: false, threats: false, suggest: false, feedback: true, engine: false },
      profileName: '',
      chessComUsername: '',
      lichessToken: '',
      set: (patch) => set(patch),
    }),
    {
      name: 'oc-settings',
      // v4 replaces the separate system/dark/light theme with one app-skin selector; v3 raised the old default coach speed.
      version: 4,
      migrate: (persisted) => {
        const state = persisted as Partial<Settings> | undefined
        return { ...state, coachSpeed: state?.coachSpeed === 1 ? 1.15 : state?.coachSpeed } as Settings
      },
      merge: (persisted, current) => mergeSettings(persisted, current),
    },
  ),
)

/** Settings that go into a backup: everything but the Lichess token, a personal credential. */
export type BackupSettings = Omit<Settings, 'set' | 'lichessToken'>

export function backupSettings(s: Settings = useSettings.getState()): BackupSettings {
  const out: Record<string, unknown> = { ...s }
  delete out.set
  delete out.lichessToken
  return out as unknown as BackupSettings
}

/** The valid part of backed-up settings, as a patch over `current`; unknown or mistyped values are dropped. */
export function settingsPatch(raw: unknown, current: Settings): Partial<BackupSettings> {
  const patch: Record<string, unknown> = {}
  if (!raw || typeof raw !== 'object') return patch
  for (const [k, v] of Object.entries(raw)) {
    const key = k as keyof Settings
    const now = current[key]
    if (key === 'set' || key === 'lichessToken' || !(key in current) || (key === 'reviewEngineId' ? !(v === null || typeof v === 'string') : typeof v !== typeof now)) continue
    if (key === 'coachVoiceId' && (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 7)) continue
    if (key === 'coachSpeed' && (!Number.isFinite(v) || (v as number) < 0.75 || (v as number) > 1.5)) continue
    if (CHOICES[key] && !CHOICES[key].includes(v as string)) continue
    if (typeof now === 'object' && now) {
      // nested flags (assist): only known keys of the same type; typeof null is 'object' too
      if (!v) continue
      const sub = Object.fromEntries(Object.entries(v as object).filter(([sk, sv]) => sk in now && typeof sv === typeof (now as unknown as Record<string, unknown>)[sk]))
      patch[key] = { ...now, ...sub }
    } else patch[key] = v
  }
  return patch as Partial<BackupSettings>
}

/**
 * Saved settings over the defaults: nested flags (assist) merge key by key so a new flag gets its default,
 * and values a newer or older version doesn't know are dropped instead of breaking the UI.
 */
export function mergeSettings(persisted: unknown, current: Settings): Settings {
  const token = (persisted as { lichessToken?: unknown } | null)?.lichessToken
  return { ...current, ...settingsPatch(persisted, current), ...(typeof token === 'string' ? { lichessToken: token } : {}) }
}

/** App skin determines the complete app palette; there is no separate system/dark/light theme. */
export function themeForSkin(skin: AppSkin): 'dark' | 'light' {
  return skin === 'light' ? 'light' : 'dark'
}

/** Puts the stored settings on <html> before the first render. */
export function applyInitialDocumentSettings() {
  const s = useSettings.getState()
  applyDocumentSettings({ ...s, theme: themeForSkin(s.skin) })
}

export function applyDocumentSettings(s: Pick<Settings, 'board' | 'lang' | 'pieces' | 'highContrast' | 'skin'> & { theme: 'dark' | 'light' }) {
  const root = document.documentElement
  root.dataset.theme = s.theme
  root.dataset.skin = s.skin
  root.dataset.contrast = s.highContrast ? 'high' : 'normal'
  root.dataset.board = s.board
  root.dataset.pieces = s.pieces
  root.lang = s.lang
  // browser chrome follows the rail colour of the selected app skin
  const meta = document.querySelector('meta[name="theme-color"]')
  const rail = meta && getComputedStyle(root).getPropertyValue('--bg-rail').trim()
  if (rail) meta.setAttribute('content', rail)
}

const reducedMotionQuery = () => (typeof matchMedia === 'undefined' ? null : matchMedia('(prefers-reduced-motion: reduce)'))

/** The device asks for less motion right now. */
export const prefersReducedMotion = () => !!reducedMotionQuery()?.matches

function subscribeMotion(cb: () => void) {
  const q = reducedMotionQuery()
  q?.addEventListener('change', cb)
  return () => q?.removeEventListener('change', cb)
}

/** The device's reduced-motion preference, followed live (it can change with a game open). */
export function usePrefersReducedMotion(): boolean {
  return useSyncExternalStore(subscribeMotion, prefersReducedMotion, () => false)
}

/** Puts the stored settings on <html> before the first render, so a light theme never flashes dark. */
export function applyInitialDocumentSettings() {
  const s = useSettings.getState()
  const theme = s.skin === 'premium-blue' || s.skin === 'premium' ? 'dark' : s.theme === 'system' ? (lightQuery()?.matches ? 'light' : 'dark') : s.theme
  applyDocumentSettings({ ...s, theme })
}

export function applyDocumentSettings(s: Pick<Settings, 'board' | 'lang' | 'pieces' | 'highContrast' | 'skin'> & { theme: 'dark' | 'light' }) {
  const root = document.documentElement
  root.dataset.theme = s.theme
  root.dataset.skin = s.skin
  root.dataset.contrast = s.highContrast ? 'high' : 'normal'
  root.dataset.board = s.board
  root.dataset.pieces = s.pieces
  root.lang = s.lang
  // browser chrome (address bar, PWA title bar) follows the rail colour of the theme, read from styles.css
  const meta = document.querySelector('meta[name="theme-color"]')
  const rail = meta && getComputedStyle(root).getPropertyValue('--bg-rail').trim()
  if (rail) meta.setAttribute('content', rail)
}
