import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

interface NativeTtsPlugin {
  speak(options: { text: string; lang: string; voiceId: number }): Promise<void>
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

function speechLocale(lang: string): string {
  const requested = (lang || 'en').replace('_', '-')
  // Keep the spoken English accent consistent with a clear US English voice,
  // regardless of the app's generic "en" interface locale.
  return requested.toLowerCase() === 'en' || requested.toLowerCase().startsWith('en-')
    ? 'en-US'
    : requested
}

function speakInBrowser(text: string, lang: string): () => void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return () => undefined
  try {
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    const locale = speechLocale(lang)
    utterance.lang = locale
    utterance.rate = 0.96
    const language = locale.toLowerCase()
    const voices = window.speechSynthesis.getVoices()
    const voice = voices.find((v) => v.lang.toLowerCase() === language)
      ?? voices.find((v) => v.lang.toLowerCase() === 'en-gb')
      ?? voices.find((v) => v.lang.toLowerCase().startsWith(language.split('-')[0]) && !v.lang.toLowerCase().includes('-in'))
      ?? voices.find((v) => v.lang.toLowerCase().startsWith(language.split('-')[0]))
    if (voice) utterance.voice = voice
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
    try { window.speechSynthesis.cancel() } catch { /* unavailable WebView */ }
  }
}

function speechChunks(text: string, maxLength = 180): string[] {
  const chunks: string[] = []
  let rest = text.trim()
  while (rest.length > maxLength) {
    let cut = rest.lastIndexOf(' ', maxLength)
    if (cut < Math.floor(maxLength * 0.55)) cut = maxLength
    chunks.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) chunks.push(rest)
  return chunks
}

export function stopCoachSpeech(): void {
  speechGeneration++
  if (activeListener) {
    void activeListener.remove()
    activeListener = undefined
  }
  if (Capacitor.getPlatform() === 'android') void NativeTts.stop().catch(() => undefined)
  else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try { window.speechSynthesis.cancel() } catch { /* unavailable WebView */ }
  }
}

/** Android uses its installed TTS service; web uses browser speech synthesis. */
export function speakCoachText(rawText: string, lang: string, voiceId = 0): () => void {
  const text = rawText.replace(/\s+/g, ' ').trim()
  stopCoachSpeech()
  if (!text) return () => undefined
  if (Capacitor.getPlatform() !== 'android') return speakInBrowser(text, lang)

  const request = speechGeneration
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
        for (const chunk of speechChunks(text)) {
          if (!active || request !== speechGeneration) break
          await NativeTts.speak({ text: chunk, lang: speechLocale(lang), voiceId })
        }
      } catch {
        if (active && request === speechGeneration) speakInBrowser(text, lang)
      } finally {
        void handle.remove()
        if (activeListener === handle) activeListener = undefined
      }
    })
    .catch(() => {
      if (active && request === speechGeneration) speakInBrowser(text, lang)
    })

  return () => {
    active = false
    if (request === speechGeneration) stopCoachSpeech()
  }
}
