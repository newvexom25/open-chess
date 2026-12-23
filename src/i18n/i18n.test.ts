import { describe, expect, it } from 'vitest'
import en from './en.json'
import { detectLang } from '../settings'
import { localize, localizeList } from './content'

describe('English-only app language', () => {
  it('ships English UI strings and falls back to English for every device language', () => {
    expect(en.settings.language).toBeDefined()
    expect(detectLang(['fr-FR', 'ja-JP'])).toBe('en')
    expect(detectLang([])).toBe('en')
  })

  it('uses English lesson and bot content', () => {
    expect(localize({ es: 'Texto', en: 'Text' }, 'en', 'example')).toBe('Text')
    expect(localizeList({ es: ['Texto'], en: ['Text'] }, 'en', 'example')).toEqual(['Text'])
  })
})
