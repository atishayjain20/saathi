/// <reference types="vite-plugin-pwa/client" />
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { AuthProvider } from './auth'
import { AppRoutes } from './App'
import './index.css'
import { applyTheme, readThemeChoice } from './theme'
import { registerSW } from 'virtual:pwa-register'

applyTheme(readThemeChoice()) // before the first render, so a saved Light or Dark choice is on screen from the start

// After a deploy the new service worker takes over and this reloads the page once, so nobody keeps running old code.
registerSW({ immediate: true })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
)
