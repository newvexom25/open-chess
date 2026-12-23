import type { Lang } from '../settings'

/** Lesson and bot content is English-only to keep the installed app smaller. */
export function localize(v: { es: string; en: string }, _lang: Lang, _path: string): string {
  return v.en
}

export function localizeList(v: { es: string[]; en: string[] }, _lang: Lang, _path: string): string[] {
  return v.en
}
