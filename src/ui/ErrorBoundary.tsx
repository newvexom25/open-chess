import { Component, type ErrorInfo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

const RELOADED = 'oc-chunk-reload'
const RELOAD_EVERY_MS = 5 * 60 * 1000

/**
 * A failed lazy chunk after a deploy or an uncaught screen render error can leave the app unusable.
 * Try one online reload; the session timestamp prevents a persistent bug from creating a reload loop.
 */
export function reloadOnce(): boolean {
  try {
    // offline a reload cannot recover missing assets: show the error screen instead
    if (!navigator.onLine) return false
    // at most one automatic recovery every few minutes, so a persistent failure cannot loop
    if (Date.now() - Number(sessionStorage.getItem(RELOADED) ?? 0) < RELOAD_EVERY_MS) return false
    sessionStorage.setItem(RELOADED, String(Date.now()))
  } catch {
    return false
  }
  location.reload()
  return true
}

const isChunkError = (e: unknown) =>
  e instanceof Error && /dynamically imported module|Importing a module script failed|Unable to preload|Loading chunk/i.test(e.message)

type Props = { children: ReactNode; resetKey: string }

/** Keeps a crash in one screen from blanking the whole app; navigating elsewhere (resetKey) clears it. */
export class ErrorBoundary extends Component<Props, { error: unknown; key: string }> {
  state = { error: null as unknown, key: this.props.resetKey }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  static getDerivedStateFromProps(props: Props, state: { key: string }) {
    return props.resetKey === state.key ? null : { error: null, key: props.resetKey }
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    // Chunk-load failures and ordinary uncaught screen errors both get one automatic recovery attempt.
    // If the same problem persists, reloadOnce's guard leaves the readable error screen in place.
    if (reloadOnce()) return
    console.error(error, info.componentStack)
  }

  render() {
    return this.state.error ? <ErrorScreen /> : this.props.children
  }
}

function ErrorScreen() {
  const { t } = useTranslation()
  return (
    <div role="alert" className="mx-auto grid max-w-md justify-items-center gap-3 px-6 py-16 text-center">
      <h1 tabIndex={-1} className="text-xl font-extrabold tracking-tight">
        {t('common.errorTitle')}
      </h1>
      <p className="text-base text-fg-2">{t('common.errorBody')}</p>
      <button className="btn btn-primary mt-2" onClick={() => location.reload()}>
        {t('common.reload')}
      </button>
    </div>
  )
}
