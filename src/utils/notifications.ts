/**
 * Local notifications helper compatible with both desktop browsers and mobile PWAs
 * (Android Chrome requires ServiceWorkerRegistration.showNotification instead of new Notification()).
 */
export async function showLocalNotification(
  title: string,
  options?: NotificationOptions
): Promise<void> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') {
    return;
  }

  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, options);
        return;
      }
    }
  } catch {
    // Fallback to window Notification below
  }

  try {
    new Notification(title, options);
  } catch {
    // Ignore notification errors in restricted contexts
  }
}
