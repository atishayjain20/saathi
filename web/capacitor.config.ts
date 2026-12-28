import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.saathi.app',
  appName: 'Saathi',
  webDir: 'dist',
  backgroundColor: '#FBF7F1',
  server: {
    // The API allows exactly one origin (WEB_ORIGIN=https://atishayjain20.github.io), so the app's WebView
    // pretends to be that origin. Requests to the API then pass CORS with no API change.
    androidScheme: 'https',
    hostname: 'atishayjain20.github.io',
  },
}

export default config
