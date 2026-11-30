/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
  type PrecacheEntry,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { NetworkFirst } from 'workbox-strategies';

declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<PrecacheEntry | string>;
};

interface PushPayload {
  title?: string;
  body?: string;
  icon?: string;
  badge?: string;
  tag?: string;
  renotify?: boolean;
  url?: string;
  data?: Record<string, unknown>;
}

interface ExtendedNotificationOptions extends NotificationOptions {
  renotify?: boolean;
  vibrate?: number[];
}

interface PushSubscriptionChangeLikeEvent extends ExtendableEvent {
  oldSubscription?: PushSubscription;
  newSubscription?: PushSubscription;
}

self.skipWaiting();
clientsClaim();

self.addEventListener('install', () => {
  void self.skipWaiting();
});

self.addEventListener('message', (event) => {
  if (event.data && (event.data as { type?: string }).type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: [/^\/api\//],
  })
);

registerRoute(
  /^.*\/api\/public\/projects\/.*/,
  new NetworkFirst({
    cacheName: 'taskflow-public-shares',
    networkTimeoutSeconds: 5,
  })
);

self.addEventListener('push', (event) => {
  let payload: PushPayload = {};
  if (event.data) {
    try {
      payload = event.data.json() as PushPayload;
    } catch {
      try {
        payload = { body: event.data.text() };
      } catch {
        payload = {};
      }
    }
  }

  const title = payload.title?.trim() || 'TaskFlow';
  const targetUrl =
    typeof payload.url === 'string' && payload.url.trim()
      ? payload.url.trim()
      : typeof payload.data?.url === 'string' && payload.data.url.trim()
        ? payload.data.url.trim()
        : '/?view=today';

  const options: ExtendedNotificationOptions = {
    body: payload.body ?? 'Hai un nuovo promemoria.',
    icon: payload.icon || '/pwa-192x192.png',
    badge: payload.badge || '/pwa-192x192.png',
    tag: payload.tag || 'taskflow-push',
    renotify: payload.renotify ?? true,
    vibrate: [150, 60, 150],
    data: {
      ...(payload.data ?? {}),
      url: targetUrl,
    },
  };

  // Always show a visible notification on push (required on iOS Safari PWA and Chrome)
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const rawUrl =
    typeof event.notification.data?.url === 'string' && event.notification.data.url.trim()
      ? event.notification.data.url.trim()
      : '/?view=today';
  const targetUrl = new URL(rawUrl, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin)) {
          try {
            await client.focus();
          } catch {
            // Ignore focus failures on restricted platforms
          }
          client.postMessage({
            type: 'TASKFLOW_NAVIGATE',
            url: targetUrl,
          });
          return;
        }
      }

      await self.clients.openWindow(targetUrl);
    })()
  );
});

self.addEventListener('pushsubscriptionchange', (rawEvent) => {
  const event = rawEvent as PushSubscriptionChangeLikeEvent;

  event.waitUntil(
    (async () => {
      try {
        let subscription = event.newSubscription ?? null;
        if (!subscription && event.oldSubscription?.options) {
          subscription = await self.registration.pushManager.subscribe(
            event.oldSubscription.options
          );
        }
        if (!subscription) return;

        const json = subscription.toJSON();
        if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return;

        const timezone =
          Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome';

        await fetch('/api/push/subscribe', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-TaskFlow-Request': '1',
          },
          body: JSON.stringify({
            endpoint: json.endpoint,
            keys: {
              p256dh: json.keys.p256dh,
              auth: json.keys.auth,
            },
            timezone,
          }),
        });
      } catch {
        // Best-effort re-subscription; app will re-sync on next open
      }
    })()
  );
});
