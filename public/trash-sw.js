self.addEventListener('push', e => {
  let d = { title: 'Trash can', body: '' }
  try { d = e.data.json() } catch {}
  e.waitUntil(self.registration.showNotification(d.title, { body: d.body, icon: '/trash-icon.svg', badge: '/trash-icon.svg', tag: 'trash' }))
})
self.addEventListener('notificationclick', e => {
  e.notification.close()
  e.waitUntil(clients.matchAll({ type: 'window' }).then(c => c.length ? c[0].focus() : clients.openWindow('/trash')))
})
