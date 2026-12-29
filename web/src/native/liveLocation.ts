import { registerPlugin, type PermissionState } from '@capacitor/core'

export interface NativeShare { id: string; key: string; expiresAt: string } // ISO time
export interface LiveLocationPermissions { location: PermissionState; notifications: PermissionState }

export interface LiveLocationPlugin {
  checkPermissions(): Promise<LiveLocationPermissions>
  requestPermissions(): Promise<LiveLocationPermissions> // only after the in-app disclosure screen
  /** Replaces the list of shares the service posts to, and starts the foreground service if needed. Call only while the app is visible. */
  start(options: { apiUrl: string; shares: NativeShare[]; notificationTitle: string; notificationText: string }): Promise<void>
  /** Stops one share, or every share when id is omitted. */
  stop(options?: { id?: string }): Promise<void>
  /** Ids the service is still posting to (it may have stopped some after a 410 or at expiry). */
  status(): Promise<{ shareIds: string[] }>
}

export const LiveLocation = registerPlugin<LiveLocationPlugin>('LiveLocation')
