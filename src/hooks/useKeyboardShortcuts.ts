import { useEffect } from 'react';

interface ShortcutHandlers {
  onQuickAdd: () => void;
  onSearch: () => void;
  onModeSwitcher: () => void;
  onHelp?: () => void;
  onEscape: () => void;
}

function isEditableElement(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
}

export function useKeyboardShortcuts({
  onQuickAdd,
  onSearch,
  onModeSwitcher,
  onHelp,
  onEscape,
}: ShortcutHandlers) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onEscape();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        onSearch();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        onModeSwitcher();
        return;
      }

      if (isEditableElement(e.target) || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        onHelp?.();
        return;
      }

      if (e.key.toLowerCase() === 'q') {
        e.preventDefault();
        onQuickAdd();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onQuickAdd, onSearch, onModeSwitcher, onHelp, onEscape]);
}
