import { Capacitor, registerPlugin } from '@capacitor/core'

export interface ShareImagePlugin {
  /** Opens the Android share sheet with one JPEG. `data` is the file as base64 (no "data:" prefix). */
  share(options: { data: string; title: string }): Promise<void>
}

export const ShareImage = registerPlugin<ShareImagePlugin>('ShareImage')

/** The Android WebView supports neither Web Share with files nor downloads of blob links, so the app shares through this plugin. */
export const nativeShareAvailable = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('ShareImage')
