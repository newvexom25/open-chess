import { afterEach, describe, expect, it, vi } from 'vitest'
import { backupSettings, detectLang, mergeSettings, settingsPatch, useSettings } from './settings'

describe('settings in backups', () => {
  const current = { ...useSettings.getState(), lichessToken: 'lip_secret' }

  it('leaves the Lichess token out of a backup', () => {
    const b = backupSettings(current) as unknown as Record<string, unknown>
    expect(b.lichessToken).toBeUndefined()
    expect(b.set).toBeUndefined()
    expect(b.board).toBe(current.board)
    expect(b.skin).toBe(current.skin)
  })

  it('restores only known, well-typed values and never the token', () => {
    const patch = settingsPatch(
      { board: 'blue', pieces: 'no-such-set', sound: 'yes', reviewDepth: 18, lichessToken: 'evil', extra: 1, assist: { eval: true, bogus: true, threats: 1 } },
      current,
    )
    expect(patch).toEqual({ board: 'blue', reviewDepth: 18, assist: { ...current.assist, eval: true } })
  })

  it('accepts only whole-hour Chess.com refresh intervals from one hour to one month', () => {
    expect(settingsPatch({ chessComCheckIntervalHours: 1 }, current).chessComCheckIntervalHours).toBe(1)
    expect(settingsPatch({ chessComCheckIntervalHours: 720 }, current).chessComCheckIntervalHours).toBe(720)
    expect(settingsPatch({ chessComCheckIntervalHours: 0 }, current).chessComCheckIntervalHours).toBeUndefined()
    expect(settingsPatch({ chessComCheckIntervalHours: 721 }, current).chessComCheckIntervalHours).toBeUndefined()
    expect(settingsPatch({ chessComCheckIntervalHours: 1.5 }, current).chessComCheckIntervalHours).toBeUndefined()
  })

  it('validates sound volume and haptic strength in backups', () => {
    expect(settingsPatch({ soundVolume: 0, hapticIntensity: 'light' }, current)).toEqual({ soundVolume: 0, hapticIntensity: 'light' })
    expect(settingsPatch({ soundVolume: 100, hapticIntensity: 'strong' }, current)).toEqual({ soundVolume: 100, hapticIntensity: 'strong' })
    expect(settingsPatch({ soundVolume: -1, hapticIntensity: 'extreme' }, current)).toEqual({})
    expect(settingsPatch({ soundVolume: 101 }, current)).toEqual({})
  })

  it('ignores a backup without settings', () => {
    expect(settingsPatch(undefined, current)).toEqual({})
  })
})

describe('saved settings on load', () => {
  const defaults = useSettings.getState()

  it('uses a daily Chess.com refresh interval by default for older saves', () => {
    expect(mergeSettings({}, defaults).chessComCheckIntervalHours).toBe(24)
  })

  it('supplies safe defaults for the new sound controls on older saves', () => {
    const merged = mergeSettings({}, defaults)
    expect(merged.soundVolume).toBe(90)
    expect(merged.hapticIntensity).toBe('medium')
  })

  it('keeps new assist flags at their default when an old save lacks them', () => {
    const merged = mergeSettings({ assist: { eval: true }, board: 'brown' }, defaults)
    expect(merged.assist).toEqual({ ...defaults.assist, eval: true })
    expect(merged.board).toBe('brown')
  })

  it('drops values this version does not know, keeping the token and the setter', () => {
    const merged = mergeSettings({ pieces: 'gone-set', soundSet: 42, theme: 'sepia', lang: 'de', lichessToken: 'lip_x' }, defaults)
    expect(merged.pieces).toBe(defaults.pieces)
    expect(merged.soundSet).toBe(defaults.soundSet)
        expect(merged.skin).toBe(defaults.skin)
    expect(merged.lang).toBe(defaults.lang)
    expect(merged.lichessToken).toBe('lip_x')
    expect(merged.set).toBe(defaults.set)
  })

  it('survives a missing or corrupt save', () => {
    expect(mergeSettings(undefined, defaults)).toEqual(defaults)
    expect(mergeSettings('garbage', defaults)).toEqual(defaults)
    expect(mergeSettings({ assist: null, board: 'blue' }, defaults)).toEqual({ ...defaults, board: 'blue' })
  })

  it('uses the app skin as the only theme selector', () => {
    expect(mergeSettings({ theme: 'dark' }, defaults).skin).toBe('classic')
    expect(mergeSettings({ skin: 'light' }, defaults).skin).toBe('light')
    expect(mergeSettings({ skin: 'premium' }, defaults).skin).toBe('premium')
    expect(mergeSettings({ skin: 'premium-blue' }, defaults).skin).toBe('premium-blue')
    expect(mergeSettings({ skin: 'classic' }, defaults).skin).toBe('classic')
  })
})

describe('settings kept in the browser', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  // the store reads localStorage while the module is still being evaluated
  it('are back after a reload', async () => {
    const saved = new Map([['oc-settings', JSON.stringify({ state: { board: 'blue', sound: false, assist: { eval: true } }, version: 1 })]])
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (k: string) => saved.get(k) ?? null,
        setItem: (k: string, v: string) => void saved.set(k, v),
        removeItem: (k: string) => void saved.delete(k),
      },
    })
    vi.resetModules()
    const fresh = (await import('./settings')).useSettings.getState()
    expect(fresh.board).toBe('blue')
    expect(fresh.sound).toBe(false)
    expect(fresh.coachVoice).toBe(true)
    expect(fresh.assist.eval).toBe(true)
    expect(fresh.assist.feedback).toBe(true)
  })
})

describe('browser language', () => {
  it('always selects English, regardless of device language', () => {
    expect(detectLang(['en-US'])).toBe('en')
    expect(detectLang(['es-ES', 'fr-FR'])).toBe('en')
    expect(detectLang(['ja'])).toBe('en')
    expect(detectLang([])).toBe('en')
  })
})
