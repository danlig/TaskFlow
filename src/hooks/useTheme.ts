import { useEffect } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, updateSettings } from '../db/database';
import type { AppSettings } from '../types/todo';

export function useTheme() {
  const settings = useLiveQuery(() => db.settings.get('default'), []);
  const theme: AppSettings['theme'] = settings?.theme ?? 'system';

  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia('(prefers-color-scheme: dark)');

    const apply = () => {
      const isDark = theme === 'dark' || (theme === 'system' && media.matches);
      root.classList.toggle('dark', isDark);
      const metaTheme = document.querySelector('meta[name="theme-color"]');
      if (metaTheme) {
        metaTheme.setAttribute('content', isDark ? '#1E1E1E' : '#FFFFFF');
      }
      const metaStatusStyle = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]');
      if (metaStatusStyle) {
        metaStatusStyle.setAttribute('content', isDark ? 'black-translucent' : 'default');
      }
    };

    apply();
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  const setTheme = async (next: AppSettings['theme']) => {
    await updateSettings({ theme: next });
  };

  const cycleTheme = async () => {
    const order: AppSettings['theme'][] = ['light', 'dark', 'system'];
    const idx = order.indexOf(theme);
    await setTheme(order[(idx + 1) % order.length]);
  };

  return { theme, setTheme, cycleTheme };
}
