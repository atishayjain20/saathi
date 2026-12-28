// Loaded into the generated service worker by vite.config.ts (workbox.importScripts); resolves next to sw.js.
self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    // An unreadable payload still shows a plain notice: Chrome and Safari require every push to show one.
  }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Saathi', {
      body: data.body,
      tag: data.tag,
      icon: new URL('icon-192.png', self.registration.scope).href,
      data: { url: data.url || '' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  // `url` is relative to the app base, so the same worker works at / and under /saathi/.
  let target = new URL((event.notification.data && event.notification.data.url) || '', self.registration.scope).href
  if (!target.startsWith(self.registration.scope)) target = self.registration.scope // never open another site
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => client.url.startsWith(self.registration.scope))
      if (!open) return self.clients.openWindow(target)
      return open.focus().then(() => open.navigate(target)).catch(() => self.clients.openWindow(target))
    }),
  )
})
