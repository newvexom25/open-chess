import { registerPlugin, type PluginListenerHandle } from '@capacitor/core'

export interface NativeEngineInfo {
  id: string
  name: string
  abi: string
}

interface NativeEnginePlugin {
  chooseArchive(): Promise<NativeEngineInfo>
  installOfficialStockfish(): Promise<NativeEngineInfo>
  start(options: { id: string; engineId?: string }): Promise<void>
  send(options: { id: string; command: string }): Promise<void>
  stop(options: { id: string }): Promise<void>
  remove(options: { id: string }): Promise<void>
  addListener(eventName: 'line', listener: (event: { id: string; line?: string; exit?: boolean }) => void): Promise<PluginListenerHandle>
}

/** Android-only bridge for locally installed native UCI engines. */
export const NativeEngine = registerPlugin<NativeEnginePlugin>('NativeEngine')
