import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { normalizeSpeechText } from './features/review/speech'

interface NativeTtsPlugin {
  speak(options: { text: string; sid: number; speed: number }): Promise<void>
  prepare(options: { text: string; sid: number; speed: number }): Promise<void>
  stop(): Promise<void>
  addListener(
    eventName: 'progress',
    listenerFunc: (event: { progress: number }) => void,
  ): Promise<PluginListenerHandle>
}

const NativeTts = registerPlugin<NativeTtsPlugin>('NativeTts')
let activeListener: PluginListenerHandle | undefined
let speechGeneration = 0

function reportProgress(progress: number) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('openchess:coach-progress', { detail: { progress } }))
  }
}

function speakInBrowser(text: string, lang: string, speed: number): () => void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return () => undefined
  try {
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = (lang || 'en').replace('_', '-')
    utterance.rate = speed
    utterance.onstart = () => reportProgress(0)
    utterance.onboundary = (event) => reportProgress(Math.min(1, (event.charIndex + (event.charLength || 1)) / text.length))
    utterance.onend = () => reportProgress(1)
    utterance.onerror = () => reportProgress(1)
    window.speechSynthesis.resume()
    window.speechSynthesis.speak(utterance)
    window.setTimeout(() => reportProgress(0), 0)
  } catch {
    reportProgress(1)
  }
  return () => {
    try { window.speechSynthesis.cancel() } catch { /* unavailable browser speech */ }
  }
}

export function prepareCoachText(rawText: string, voiceId = 0, speed = 1): void {
  if (Capacitor.getPlatform() !== 'android') return
  const text = normalizeSpeechText(rawText)
  if (!text || text.length > 4000) return
  const sid = Math.max(0, Math.min(7, Math.trunc(voiceId)))
  const request = speechGeneration
  // Let the current utterance enter native synthesis first. The native cache can then
  // generate this upcoming line while the current audio is playing.
  window.setTimeout(() => {
    if (request !== speechGeneration) return
    void NativeTts.prepare({ text, sid, speed: Math.max(0.75, Math.min(1.5, speed)) }).catch(() => undefined)
  }, 250)
}

export function stopCoachSpeech(): void {
  speechGeneration++
  if (activeListener) {
    void activeListener.remove()
    activeListener = undefined
  }
  if (Capacitor.getPlatform() === 'android') void NativeTts.stop().catch(() => undefined)
  else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try { window.speechSynthesis.cancel() } catch { /* unavailable browser speech */ }
  }
}

/** Android uses the bundled Kitten Nano model through Sherpa-ONNX; browser builds retain browser speech. */
export function speakCoachText(rawText: string, lang: string, voiceId = 0, speed = 1): () => void {
  const text = normalizeSpeechText(rawText)
  stopCoachSpeech()
  if (!text) return () => undefined
  if (Capacitor.getPlatform() !== 'android') return speakInBrowser(text, lang, Math.max(0.75, Math.min(1.5, speed)))
  if (!/^en(?:-|$)/i.test(lang || 'en')) {
    reportProgress(1)
    window.dispatchEvent(new CustomEvent('openchess:coach-error', {
      detail: { message: 'Kitten Nano voice currently supports English only.' },
    }))
    return () => undefined
  }

  const request = speechGeneration
  const sid = Math.max(0, Math.min(7, Math.trunc(voiceId)))
  let active = true

  void NativeTts.addListener('progress', ({ progress }) => {
    if (active && request === speechGeneration) reportProgress(progress)
  })
    .then(async (handle) => {
      if (!active || request !== speechGeneration) {
        void handle.remove()
        return
      }
      activeListener = handle
      try {
        await NativeTts.speak({ text, sid, speed: Math.max(0.75, Math.min(1.5, speed)) })
      } catch (error) {
        if (active && request === speechGeneration) {
          reportProgress(1)
          const message = error instanceof Error ? error.message : 'Offline voice generation failed'
          window.dispatchEvent(new CustomEvent('openchess:coach-error', { detail: { message } }))
        }
      } finally {
        void handle.remove()
        if (activeListener === handle) activeListener = undefined
      }
    })
    .catch((error) => {
      if (active && request === speechGeneration) {
        reportProgress(1)
        const message = error instanceof Error ? error.message : 'Offline voice engine is unavailable'
        window.dispatchEvent(new CustomEvent('openchess:coach-error', { detail: { message } }))
      }
    })

  return () => {
    active = false
    if (request === speechGeneration) stopCoachSpeech()
  }
}
