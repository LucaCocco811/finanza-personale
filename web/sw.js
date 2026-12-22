// Funzionamento senza rete: tengo una copia dei file dell'app.
// Pagina e script: prima la rete (così gli aggiornamenti arrivano subito), poi la copia se offline.
const CACHE = 'fp-v11';
const SHELL = ['./', 'index.html', 'config.js', 'supabase-shim.js', 'auth.js', 'receipt-ocr.js', 'vendor/supabase-2.119.0.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-180.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // Supabase e font: sempre dalla rete
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); } return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
