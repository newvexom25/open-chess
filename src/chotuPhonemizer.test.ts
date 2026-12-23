import { describe, expect, it } from 'vitest'
import { normalizeChotuIpa } from './chotuPhonemizer'

describe('Chotu English IPA normalization', () => {
  it('maps American English diphthongs and affricates to model tokens', () => {
    expect(normalizeChotuIpa('dʒeɪtʃ aɪ aʊ ɔɪ', false)).toBe('ʤAʧ I W Y')
  })

  it('converts syllabic consonants and removes unsupported combining marks', () => {
    expect(normalizeChotuIpa('n\u0329 l\u0329 ɫ ɬ', false)).toBe('ᵊn ᵊl l l')
  })

  it('uses American rhotic vowels and strips long-vowel marks', () => {
    expect(normalizeChotuIpa('oʊ ɜːɹ ɪə', false)).toBe('O ɜɹ iə')
  })

  it('uses British vowel mappings for the two British voices', () => {
    expect(normalizeChotuIpa('əʊ eə iə', true)).toBe('Q ɛː ɪə')
  })

  it('normalizes the common hello example into Chotu vocabulary', () => {
    expect(normalizeChotuIpa('həlˈoʊ!', false)).toBe('hᵊlˈO!')
  })
})
