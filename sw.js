const CACHE_NAME = 'ensayos-app-v32';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './pad.js',
  './manifest.json',
  './logo.jpg',
  './assets/icons/archive.svg',
  './assets/icons/bell-ring.svg',
  './assets/icons/bookmark-plus.svg',
  './assets/icons/circle-check.svg',
  './assets/icons/chevron-left.svg',
  './assets/icons/chevron-down.svg',
  './assets/icons/chevron-right.svg',
  './assets/icons/chevron-up.svg',
  './assets/icons/circle-plus.svg',
  './assets/icons/copy.svg',
  './assets/icons/disc-3.svg',
  './assets/icons/download.svg',
  './assets/icons/external-link.svg',
  './assets/icons/list-music.svg',
  './assets/icons/maximize.svg',
  './assets/icons/mic.svg',
  './assets/icons/pause.svg',
  './assets/icons/pencil.svg',
  './assets/icons/piano.svg',
  './assets/icons/play.svg',
  './assets/icons/refresh-cw.svg',
  './assets/icons/save.svg',
  './assets/icons/search.svg',
  './assets/icons/share-2.svg',
  './assets/icons/sliders-horizontal.svg',
  './assets/icons/square.svg',
  './assets/icons/sticky-note.svg',
  './assets/icons/trash.svg',
  './assets/icons/turtle.svg',
  './assets/icons/upload.svg',
  './assets/icons/users-round.svg',
  './assets/icons/video.svg',
  './assets/icons/wand-sparkles.svg',
  './assets/icons/x.svg',
  './assets/icons/zap.svg',
  './pads/Pads_Venda_Heavens_Pad_Heavens_Pad_C.m4a',
  './pads/Pads_Venda_Agape_EFX_Pad_Agape_EFX_Pad_C.m4a',
  './pads/Pads_Venda_Atmospheric_Pad_EFX_Atmospheric_Pad_EFX_C.m4a',
  './pads/Pads_Venda_Worship_pad_Worship_Pad_C.m4a'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(ASSETS_TO_CACHE).catch((error) => {
        console.error('No se pudieron precargar los recursos offline:', error);
        throw error;
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    })
  );
  self.clients.claim();
});

// Los samples del pad usan caché primero; el resto mantiene Network-First.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin === self.location.origin && requestUrl.pathname.includes('/pads/')) {
    event.respondWith((async () => {
      const cachedResponse = await caches.match(new Request(event.request.url));
      if (cachedResponse) {
        const rangeHeader = event.request.headers.get('range');
        return rangeHeader
          ? cachedRangeResponse(event.request, rangeHeader, cachedResponse)
          : cachedResponse;
      }

      const networkResponse = await fetch(event.request);
      if (networkResponse && networkResponse.status === 200) {
        caches.open(CACHE_NAME)
          .then((cache) => cache.put(new Request(event.request.url), networkResponse.clone()))
          .catch((error) => console.error('No se pudo guardar el audio en caché:', error));
      }
      return networkResponse;
    })().catch(() => new Response('Audio no disponible sin conexión.', {
      status: 503,
      statusText: 'Offline'
    })));
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200) {
          const responseClone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseClone);
          });
        }
        return networkResponse;
      })
      .catch(async () => {
        const rangeHeader = event.request.headers.get('range');
        if (rangeHeader) {
          return cachedRangeResponse(event.request, rangeHeader);
        }
        return (await caches.match(event.request)) ||
          new Response('Recurso no disponible sin conexión.', {
            status: 503,
            statusText: 'Offline'
          });
      })
  );
});

async function cachedRangeResponse(request, rangeHeader, cachedResponse = null) {
  const fullAudioResponse = cachedResponse || await caches.match(new Request(request.url));
  if (!fullAudioResponse || !fullAudioResponse.ok) {
    return new Response('Audio no disponible sin conexión.', {
      status: 503,
      statusText: 'Offline'
    });
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
  if (!match) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': 'bytes */*' }
    });
  }

  const audio = await fullAudioResponse.arrayBuffer();
  const size = audio.byteLength;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start >= size || start > end) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${size}` }
    });
  }

  const headers = new Headers(fullAudioResponse.headers);
  headers.set('Accept-Ranges', 'bytes');
  headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(audio.slice(start, end + 1), {
    status: 206,
    statusText: 'Partial Content',
    headers
  });
}

// Manejador para mostrar notificaciones del sistema
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SHOW_NOTIFICATION') {
    self.registration.showNotification(event.data.title, {
      body: event.data.body,
      icon: 'logo.jpg',
      badge: 'logo.jpg',
      vibrate: [200, 100, 200],
      data: { url: './index.html' }
    });
  }
});

// Al pulsar la notificación, enfocar o abrir la aplicación
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url && 'focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow('./index.html');
      }
    })
  );
});
