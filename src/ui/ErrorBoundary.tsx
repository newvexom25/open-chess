import { Component, type ErrorInfo, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

const RELOAD_ATTEMPTS = 'oc-recovery-attempts'
const MAX_RELOAD_ATTEMPTS = 5
const HEALTHY_MS = 15_000

function reloadForRecovery(): boolean {
  try {
    const attempts = Number(sessionStorage.getItem(RELOAD_ATTEMPTS) ?? '0')
    if (!Number.isFinite(attempts) || attempts >= MAX_RELOAD_ATTEMPTS) return false
    sessionStorage.setItem(RELOAD_ATTEMPTS, String(attempts + 1))
  } catch {
    return false
  }
  location.reload()
  return true
}

/** Shared with the PWA chunk-load handler in main.tsx. */
export const reloadOnce = reloadForRecovery

function resetRecoveryAttempts() {
  try {
    sessionStorage.removeItem(RELOAD_ATTEMPTS)
  } catch {
    // Storage can be unavailable in restricted WebViews.
  }
}

type Props = { children: ReactNode; resetKey: string }

/** Retries a failed screen up to five times before showing the recovery screen. */
export class ErrorBoundary extends Component<Props, { error: unknown; key: string }> {
  state = { error: null as unknown, key: this.props.resetKey }
  private healthyTimer: number | undefined

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  static getDerivedStateFromProps(props: Props, state: { key: string }) {
    return props.resetKey === state.key ? null : { error: null, key: props.resetKey }
  }

  componentDidMount() {
    this.markHealthyAfterDelay()
  }

  componentDidUpdate(previous: Props) {
    if (previous.resetKey !== this.props.resetKey) this.markHealthyAfterDelay()
  }

  componentWillUnmount() {
    if (this.healthyTimer !== undefined) window.clearTimeout(this.healthyTimer)
  }

  private markHealthyAfterDelay() {
    if (this.healthyTimer !== undefined) window.clearTimeout(this.healthyTimer)
    if (this.state.error) return
    this.healthyTimer = window.setTimeout(() => {
      if (!this.state.error) resetRecoveryAttempts()
    }, HEALTHY_MS)
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error(error, info.componentStack)
    // The count survives reloads; after five unsuccessful reloads the error screen is shown.
    reloadForRecovery()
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
      <button
        className="btn btn-primary mt-2"
        onClick={() => {
          resetRecoveryAttempts()
          location.reload()
        }}
      >
        {t('common.reload')}
      </button>
    </div>
  )
}
