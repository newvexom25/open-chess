import createEphone from 'ephone'
// The published runtime exports en_all, but its declaration file omits named language packs.
// @ts-expect-error This is a documented runtime export from ephone 1.0.2.
import { en_all } from 'ephone'

type Ephone = {
  setVoice(name: string): unknown
  textToIpa(text: string): string
}
type EphonePackage = {
  default(options?: unknown): Promise<Ephone>
  en_all: unknown
}

export const CHOTU_VOICE_IDS = [
  'af_heart', 'af_bella', 'af_nicole', 'am_adam',
  'am_fenrir', 'am_michael', 'bf_emma', 'bm_lewis',
] as const

let ephonePromise: Promise<Ephone> | undefined

async function getEphone(): Promise<Ephone> {
  if (!ephonePromise) {
    ephonePromise = import('ephone').then((loaded) => {
      const module = loaded as unknown as EphonePackage
      return module.default(module.en_all)
    }).catch((error) => {
      ephonePromise = undefined
      throw error
    })
  }
  return ephonePromise
}

function replaceAll(value: string, from: string, to: string): string {
  return value.split(from).join(to)
}

/** Mirrors audio.cpp's Chotu English IPA-to-vocabulary mapping. */
export function normalizeChotuIpa(ipa: string, british: boolean): string {
  let phones = ipa
  const mapping: Array<[string, string]> = [
    ['ʔˌn\u0329', 'ʔn'],
    ['ʔn\u0329', 'ʔn'],
    ['a^ɪ', 'I'], ['aɪ', 'I'],
    ['a^ʊ', 'W'], ['aʊ', 'W'],
    ['d^ʒ', 'ʤ'], ['dʒ', 'ʤ'],
    ['e^ɪ', 'A'], ['eɪ', 'A'],
    ['t^ʃ', 'ʧ'], ['tʃ', 'ʧ'],
    ['ɔ^ɪ', 'Y'], ['ɔɪ', 'Y'],
    ['ə^l', 'ᵊl'], ['əl', 'ᵊl'],
    ['ʲo', 'jo'], ['ʲə', 'jə'],
    ['e', 'A'],
    ['ʲ', ''],
    ['ɚ', 'əɹ'],
    ['r', 'ɹ'],
    ['x', 'k'],
    ['ç', 'k'],
    ['ɐ', 'ə'],
    ['ɬ', 'l'],
    ['ɫ', 'l'],
    ['\u0303', ''],
  ]
  for (const [from, to] of mapping) phones = replaceAll(phones, from, to)

  // eSpeak marks syllabic consonants with U+0329. Chotu represents that as ᵊ + consonant.
  const symbols = Array.from(phones)
  const syllabic: string[] = []
  for (const symbol of symbols) {
    if (symbol === '\u0329') {
      if (syllabic.length && !/\s/u.test(syllabic[syllabic.length - 1])) {
        const consonant = syllabic.pop()!
        syllabic.push('ᵊ', consonant)
      }
    } else {
      syllabic.push(symbol)
    }
  }
  phones = syllabic.join('')

  if (british) {
    phones = replaceAll(phones, 'e^ə', 'ɛː')
    phones = replaceAll(phones, 'eə', 'ɛː')
    phones = replaceAll(phones, 'iə', 'ɪə')
    phones = replaceAll(phones, 'ə^ʊ', 'Q')
    phones = replaceAll(phones, 'əʊ', 'Q')
  } else {
    phones = replaceAll(phones, 'o^ʊ', 'O')
    phones = replaceAll(phones, 'oʊ', 'O')
    phones = replaceAll(phones, 'ɜːɹ', 'ɜɹ')
    phones = replaceAll(phones, 'ɜː', 'ɜɹ')
    phones = replaceAll(phones, 'ɪə', 'iə')
    phones = replaceAll(phones, 'ː', '')
  }

  phones = replaceAll(phones, 'o', 'ɔ')
  phones = replaceAll(phones, 'ɾ', 'T')
  phones = replaceAll(phones, 'ʔ', 't')
  phones = replaceAll(phones, '^', '')
  phones = replaceAll(phones, '-', '')
  return phones.replace(/\s+/gu, ' ').trim()
}

function splitSpeechText(text: string, maximum = 360): string[] {
  const chunks: string[] = []
  let remaining = text.trim()
  while (remaining.length > maximum) {
    let cut = Math.max(
      remaining.lastIndexOf('. ', maximum),
      remaining.lastIndexOf('? ', maximum),
      remaining.lastIndexOf('! ', maximum),
    )
    if (cut < Math.floor(maximum * 0.55)) cut = remaining.lastIndexOf(' ', maximum)
    if (cut < Math.floor(maximum * 0.55)) cut = maximum
    const end = cut + (remaining[cut] === '.' || remaining[cut] === '?' || remaining[cut] === '!' ? 1 : 0)
    chunks.push(remaining.slice(0, end).trim())
    remaining = remaining.slice(end).trim()
  }
  if (remaining) chunks.push(remaining)
  return chunks
}

/** Returns model-ready IPA chunks; Chotu's eight voices are English-only. */
export async function phonemizeChotuText(text: string, voiceIndex: number): Promise<string[]> {
  const ephone = await getEphone()
  const british = voiceIndex === 6 || voiceIndex === 7
  ephone.setVoice(british ? 'en' : 'en-US')
  const chunks = splitSpeechText(text)
  return chunks.map((chunk) => {
    const phones = normalizeChotuIpa(ephone.textToIpa(chunk), british)
    if (!phones) throw new Error('The English phonemizer returned no speech')
    return phones
  })
}
