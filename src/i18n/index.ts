import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from './en.json'
import { useSettings, type Lang } from '../settings'

const initial = useSettings.getState().lang

/** Resolves once the saved language is loaded; render after it to avoid a flash of English. */
export const i18nReady = i18n
  .use(initReactI18next)
  .init({
    resources: { en: { translation: en } },
    lng: initial,
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
  })
  .then(() => i18n.changeLanguage('en'))
  .catch(() => undefined)

// English is the sole bundled language; stale saved language preferences are migrated to English.
useSettings.subscribe((state) => {
  if (state.lang !== 'en') state.set({ lang: 'en' })
})

export default i18n
