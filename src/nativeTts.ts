import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'

interface NativeTtsPlugin {
  speak(options: { text: string; lang: string; voiceName?: string }): Promise<void>
  stop(): Promise<void>
  addListener(
    eventName: 'progress',
    listenerFunc: (event: { progress: number }) => void,
  ): Promise<PluginListenerHandle>
}

const NativeTts = registerPlugin<NativeTtsPlugin>('NativeTts')
let activeListener: PluginListenerHandle | undefined

function reportProgress(progress: number) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('openchess:coach-progress', { detail: { progress } }))
  }
}

function speakInBrowser(text: string, lang: string, voiceName?: string): () => void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return () => undefined
  try {
    window.speechSynthesis.cancel()
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = lang || 'en'
    utterance.rate = 1
    const language = (lang || 'en').toLowerCase()
    const voices = window.speechSynthesis.getVoices()
    const preferredVoice = voiceName ? voices.find((v) => v.name.toLowerCase().includes(voiceName.toLowerCase())) : undefined
    const voice = preferredVoice ?? voices.find((v) => v.lang.toLowerCase() === language)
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

/** Stop speech on the active platform. */
export function stopCoachSpeech(): void {
  if (activeListener) {
    void activeListener.remove()
    activeListener = undefined
  }
  if (Capacitor.getPlatform() === 'android') void NativeTts.stop().catch(() => undefined)
  else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try { window.speechSynthesis.cancel() } catch { /* unavailable WebView */ }
  }
}

/** Speak with Android's selected system TTS engine, falling back to browser speech on web. */
export function speakCoachText(rawText: string, lang: string, voiceName?: string): () => void {
  const text = rawText.replace(/\s+/g, ' ').trim()
  stopCoachSpeech()
  if (!text) return () => undefined
  if (Capacitor.getPlatform() !== 'android') return speakInBrowser(text, lang, voiceName)

  let active = true
  void NativeTts.addListener('progress', ({ progress }) => reportProgress(progress))
    .then((handle) => {
      activeListener = handle
      if (!active) {
        void handle.remove()
        if (activeListener === handle) activeListener = undefined
        return
      }
      void NativeTts.speak({ text, lang: lang || 'en', voiceName }).catch(() => {
        if (active) speakInBrowser(text, lang, voiceName)
      })
    })
    .catch(() => {
      if (active) speakInBrowser(text, lang, voiceName)
    })

  return () => {
    active = false
    if (activeListener) {
      void activeListener.remove()
      activeListener = undefined
    }
    void NativeTts.stop().catch(() => undefined)
  }
}
