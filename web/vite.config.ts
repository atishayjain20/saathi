/// <reference types="vitest/config" />
import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// GitHub Pages cannot send response headers, so the policy ships as a meta tag in the built pages only
// (the dev server needs inline scripts for hot reload). It allows the API (REST and websocket) and photo storage links:
// Cloudflare R2 (Oracle plan) and Backblaze B2 (Render trial). Map tiles for live location come from OpenStreetMap.
function contentSecurityPolicy(apiUrl: string): Plugin {
  const api = new URL(apiUrl).origin
  const storage = 'https://*.r2.cloudflarestorage.com https://*.backblazeb2.com'
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'", // React style attributes (swipe cards) need inline styles
    `img-src 'self' blob: ${storage} https://tile.openstreetmap.org`,
    `connect-src 'self' ${api} ${api.replace(/^http/, 'ws')} ${storage}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ')
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: policy }, injectTo: 'head-prepend' },
    ],
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  // GitHub Pages serves a project site from /<repository>/, so the deploy workflow sets VITE_BASE=/<repository>/.
  // Local dev and the e2e stack keep '/'.
  const base = env.VITE_BASE ?? '/'
  return {
    base,
    plugins: [
      contentSecurityPolicy(env.VITE_API_URL ?? 'http://localhost:3000'),
      react(),
      tailwindcss(),
      VitePWA({
        // The Android app (vite build --mode android) bundles its files, so a service worker would only add stale caches.
        disable: mode === 'android',
        registerType: 'autoUpdate',
        // public/push-sw.js shows push notifications and handles taps; the generated worker loads it next to itself.
        workbox: { importScripts: ['push-sw.js'] },
        includeAssets: ['favicon.svg'],
        manifest: {
          name: 'Saathi',
          short_name: 'Saathi',
          description: 'Find a verified solo travel companion on your route.',
          theme_color: '#0B6B63',
          background_color: '#FBF7F1',
          display: 'standalone',
          start_url: base,
          scope: base,
          icons: [
            { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
      }),
    ],
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.ts'],
    },
  }
})
