import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  showLocalNotification,
  urlBase64ToUint8Array,
} from '../notifications';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('notifications utility', () => {
  it('decodes base64url VAPID public keys into Uint8Array', () => {
    // 3 bytes: [0x04, 0xFB, 0xFF] -> base64url "BPv_"
    const bytes = urlBase64ToUint8Array('BPv_');
    expect(Array.from(bytes)).toEqual([0x04, 0xfb, 0xff]);
  });

  it('uses ServiceWorkerRegistration.showNotification with PWA defaults on mobile/desktop', async () => {
    const showNotification = vi.fn().mockResolvedValue(undefined);
    const activeReg = { active: {}, showNotification } as unknown as ServiceWorkerRegistration;
    const notif = { permission: 'granted' };

    vi.stubGlobal('window', { Notification: notif });
    vi.stubGlobal('Notification', notif);
    vi.stubGlobal('navigator', {
      serviceWorker: {
        getRegistration: vi.fn().mockResolvedValue(activeReg),
        ready: Promise.resolve(activeReg),
      },
    });

    const shown = await showLocalNotification('Promemoria', {
      body: 'Pagare bolletta',
      renotify: true,
      data: { url: '/?view=today', taskId: 't-1' },
    });

    expect(shown).toBe(true);
    expect(showNotification).toHaveBeenCalledTimes(1);
    expect(showNotification).toHaveBeenCalledWith('Promemoria', {
      body: 'Pagare bolletta',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      renotify: true,
      data: { url: '/?view=today', taskId: 't-1' },
    });
  });

  it('falls back to window Notification when no Service Worker registration exists', async () => {
    const ctorCalls: Array<{ title: string; options?: NotificationOptions }> = [];
    class MockNotification {
      static permission = 'granted';
      constructor(title: string, options?: NotificationOptions) {
        ctorCalls.push({ title, options });
      }
    }

    vi.stubGlobal('window', { Notification: MockNotification });
    vi.stubGlobal('Notification', MockNotification);
    vi.stubGlobal('navigator', {});

    const shown = await showLocalNotification('Test fallback', {
      body: 'Funziona',
    });

    expect(shown).toBe(true);
    expect(ctorCalls).toHaveLength(1);
    expect(ctorCalls[0]).toEqual({
      title: 'Test fallback',
      options: {
        body: 'Funziona',
        icon: '/pwa-192x192.png',
        badge: '/pwa-192x192.png',
        data: { url: '/?view=today' },
      },
    });
  });

  it('returns false when notification permission is not granted', async () => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('Notification', { permission: 'denied' });
    vi.stubGlobal('navigator', {});

    const shown = await showLocalNotification('Bloccata');
    expect(shown).toBe(false);
  });
});
