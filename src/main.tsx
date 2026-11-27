import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { initAudioUnlock } from './utils/soundEffects';
import './index.css';

registerSW({ immediate: true });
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
