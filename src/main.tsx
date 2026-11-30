import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { initAudioUnlock } from './utils/soundEffects';
import './index.css';

const SW_RELOAD_GUARD_KEY = 'taskflow_sw_reloaded_at';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller);
  let isReloading = false;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || isReloading) return;
    try {
      const lastReload = Number(sessionStorage.getItem(SW_RELOAD_GUARD_KEY) ?? '0');
      if (Date.now() - lastReload < 10_000) return;
      sessionStorage.setItem(SW_RELOAD_GUARD_KEY, String(Date.now()));
    } catch {
      // Ignore storage failures
    }
    isReloading = true;
    window.location.reload();
  });
}

const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    void updateSW(true);
  },
  onRegisteredSW(_swUrl, registration) {
    if (!registration) return;

    if (registration.waiting) {
      registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    }

    let lastCheckAt = 0;
    const checkForUpdate = () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const now = Date.now();
      if (now - lastCheckAt < 30_000) return;
      lastCheckAt = now;
      void registration.update().catch(() => {});
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          checkForUpdate();
        }
      });
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pageshow', checkForUpdate);
      window.addEventListener('online', checkForUpdate);
      window.setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          checkForUpdate();
        }
      }, 15 * 60 * 1000);
    }
  },
});
initAudioUnlock();

if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
  void navigator.storage.persist().catch(() => {});
}

if (typeof window !== 'undefined') {
  window.addEventListener('contextmenu', (e) => {
    const target = e.target;
    if (
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable ||
        Boolean(target.closest('.selectable-text')))
    ) {
      return;
    }
    const isTouchEnv =
      ('ontouchstart' in window && window.innerWidth < 768) ||
      (e as PointerEvent).pointerType === 'touch';
    if (isTouchEnv) {
      e.preventDefault();
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
