export interface PwaNotificationOptions extends NotificationOptions {
  renotify?: boolean;
  vibrate?: number[];
  data?: {
    url?: string;
    [key: string]: unknown;
  };
}

export interface SerializedPushSubscription {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.('(display-mode: standalone)')?.matches === true ||
    nav.standalone === true
  );
}

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function isPushSupported(): boolean {
  return (
    isNotificationSupported() &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isNotificationSupported()) return 'unsupported';
  return Notification.permission;
}

export function getLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome';
  } catch {
    return 'Europe/Rome';
  }
}

export async function getActiveServiceWorkerRegistration(
  timeoutMs = 2500
): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }

  try {
    const existing = await navigator.serviceWorker.getRegistration();
    if (existing?.active) {
      return existing;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const readyOrTimeout = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    return readyOrTimeout ?? existing ?? null;
  } catch {
    return null;
  }
}

/**
 * Local notifications helper compatible with both desktop browsers and mobile PWAs
 * (Android Chrome & iOS 16.4+ Home Screen PWAs require ServiceWorkerRegistration.showNotification).
 */
export async function showLocalNotification(
  title: string,
  options?: PwaNotificationOptions
): Promise<boolean> {
  if (!isNotificationSupported() || Notification.permission !== 'granted') {
    return false;
  }

  const mergedOptions: PwaNotificationOptions = {
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    ...options,
    data: {
      url: '/?view=today',
      ...(options?.data ?? {}),
    },
  };

  try {
    const reg = await getActiveServiceWorkerRegistration();
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(title, mergedOptions);
      return true;
    }
  } catch {
    // Fallback to window Notification below
  }

  try {
    new Notification(title, mergedOptions);
    return true;
  } catch {
    return false;
  }
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function serializePushSubscription(
  sub: PushSubscription
): SerializedPushSubscription | null {
  const json = typeof sub.toJSON === 'function' ? sub.toJSON() : {};
  const endpoint = json.endpoint || sub.endpoint;
  let p256dh = json.keys?.p256dh;
  let auth = json.keys?.auth;

  if ((!p256dh || !auth) && typeof sub.getKey === 'function') {
    const p256dhBuf = sub.getKey('p256dh');
    const authBuf = sub.getKey('auth');
    if (p256dhBuf) p256dh = arrayBufferToBase64Url(p256dhBuf);
    if (authBuf) auth = arrayBufferToBase64Url(authBuf);
  }

  if (!endpoint || !p256dh || !auth) {
    return null;
  }

  return {
    endpoint,
    keys: { p256dh, auth },
  };
}

export async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  const reg = await getActiveServiceWorkerRegistration();
  if (!reg?.pushManager) return null;
  try {
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

export async function subscribeToWebPush(
  vapidPublicKey: string
): Promise<SerializedPushSubscription | null> {
  if (!isPushSupported() || Notification.permission !== 'granted') {
    return null;
  }

  const reg = await getActiveServiceWorkerRegistration();
  if (!reg?.pushManager) return null;

  const existing = await reg.pushManager.getSubscription();
  if (existing) {
    const serialized = serializePushSubscription(existing);
    if (serialized) return serialized;
  }

  const subscription = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidPublicKey),
  });

  return serializePushSubscription(subscription);
}

export async function unsubscribeFromWebPush(): Promise<string | null> {
  const existing = await getExistingPushSubscription();
  if (!existing) return null;
  const endpoint = existing.endpoint;
  try {
    await existing.unsubscribe();
  } catch {
    // Return endpoint anyway so backend can clean up
  }
  return endpoint;
}
