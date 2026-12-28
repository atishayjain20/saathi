/// <reference types="vite-plugin-pwa/client" />
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { AuthProvider } from './auth'
import { AppRoutes } from './App'
import './index.css'
import { applyTheme, readThemeChoice } from './theme'
import { registerSW } from 'virtual:pwa-register'
import { Capacitor } from '@capacitor/core'
import { App } from '@capacitor/app'

applyTheme(readThemeChoice()) // before the first render, so a saved Light or Dark choice is on screen from the start

// After a deploy the new service worker takes over and this reloads the page once, so nobody keeps running old code.
registerSW({ immediate: true })

// Android back button: go back in the app's history, and leave the app when there is nothing to go back to.
if (Capacitor.isNativePlatform()) {
  void App.addListener('backButton', ({ canGoBack }) => (canGoBack ? window.history.back() : App.exitApp()))
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
