import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { triggerHaptic } from '../utils/soundEffects';

export type ContextMenuItem =
  | {
      type: 'action';
      id: string;
      label: string;
      icon?: React.ReactNode;
      danger?: boolean;
      disabled?: boolean;
      onSelect: () => void;
    }
  | {
      type: 'divider';
      id: string;
    }
  | {
      type: 'row';
      id: string;
      label: string;
      actions: Array<{
        id: string;
        label: string;
        color?: string;
        active?: boolean;
        onSelect: () => void;
      }>;
    };

interface MenuState {
  x: number;
  y: number;
  title?: string;
  items: ContextMenuItem[];
}

interface ContextMenuContextValue {
  isOpen: boolean;
  openContextMenu: (x: number, y: number, items: ContextMenuItem[], title?: string) => void;
  closeContextMenu: () => void;
}

const ContextMenuContext = createContext<ContextMenuContextValue | null>(null);

export const ContextMenuProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const [isMobileSheet, setIsMobileSheet] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const menuRef = useRef<HTMLDivElement>(null);

  const closeContextMenu = useCallback(() => {
    setMenu(null);
  }, []);

  const openContextMenu = useCallback(
    (x: number, y: number, items: ContextMenuItem[], title?: string) => {
      if (items.length === 0) return;
      const mobile = typeof window !== 'undefined' && window.innerWidth < 768;
      setIsMobileSheet(mobile);
      setPos({ left: x, top: y });
      setMenu({ x, y, title, items });
    },
    []
  );

  useLayoutEffect(() => {
    if (!menu || !menuRef.current || isMobileSheet) return;
    const rect = menuRef.current.getBoundingClientRect();
    const pad = 10;
    const left = Math.max(pad, Math.min(menu.x, window.innerWidth - rect.width - pad));
    const top = Math.max(pad, Math.min(menu.y, window.innerHeight - rect.height - pad));
    setPos({ left, top });
  }, [isMobileSheet, menu]);

  useEffect(() => {
    if (!menu) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        setMenu(null);
      }
    };
    const handleScrollOrResize = () => {
      setMenu(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleScrollOrResize);
    if (!isMobileSheet) {
      window.addEventListener('scroll', handleScrollOrResize, true);
    }
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('scroll', handleScrollOrResize, true);
    };
  }, [isMobileSheet, menu]);

  return (
    <ContextMenuContext.Provider value={{ isOpen: Boolean(menu), openContextMenu, closeContextMenu }}>
      {children}
      {menu && (
        <div
          className={`fixed inset-0 z-50 ${isMobileSheet ? 'bg-black/45' : ''}`}
          onClick={closeContextMenu}
          onContextMenu={(e) => {
            e.preventDefault();
            closeContextMenu();
          }}
        >
          <div
            ref={menuRef}
            onClick={(e) => e.stopPropagation()}
            style={isMobileSheet ? undefined : { left: pos.left, top: pos.top }}
            className={
              isMobileSheet
                ? 'fixed inset-x-0 bottom-0 max-h-[80dvh] overflow-y-auto overscroll-contain rounded-t-2xl border-t border-[#E5E5E5] bg-white px-3 pt-2 pb-[calc(16px+env(safe-area-inset-bottom))] text-sm shadow-2xl animate-sheet-up dark:border-[#3A3A3A] dark:bg-[#262626] dark:text-[#EDEDED]'
                : 'fixed w-60 rounded-2xl border border-[#E5E5E5] bg-white p-1.5 text-xs shadow-2xl dark:border-[#3A3A3A] dark:bg-[#262626] dark:text-[#EDEDED]'
            }
          >
            {isMobileSheet && (
              <div className="mb-1.5 flex justify-center">
                <span className="h-1 w-10 rounded-full bg-[#D0D0D0] dark:bg-[#555555]" />
              </div>
            )}
            {menu.title && (
              <div className="truncate border-b border-[#F0F0F0] px-2.5 py-2 text-xs font-semibold text-[#777777] md:py-1.5 md:text-[11px] dark:border-[#333333] dark:text-[#999999]">
                {menu.title}
              </div>
            )}

            <div className="mt-1 space-y-0.5 md:mt-0.5">
              {menu.items.map((item) => {
                if (item.type === 'divider') {
                  return (
                    <div
                      key={item.id}
                      className="my-1.5 border-t border-[#F0F0F0] md:my-1 dark:border-[#333333]"
                    />
                  );
                }

                if (item.type === 'row') {
                  return (
                    <div key={item.id} className="px-2 py-2 md:py-1.5">
                      <div className="mb-1.5 text-[11px] font-semibold tracking-wide text-[#888888] uppercase md:mb-1 md:text-[10px]">
                        {item.label}
                      </div>
                      <div className="flex flex-wrap gap-1.5 md:gap-1">
                        {item.actions.map((act) => (
                          <button
                            key={act.id}
                            type="button"
                            onClick={() => {
                              closeContextMenu();
                              act.onSelect();
                            }}
                            style={
                              act.color && act.active
                                ? { color: act.color, backgroundColor: `${act.color}20` }
                                : act.color
                                  ? { color: act.color }
                                  : undefined
                            }
                            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors md:px-2 md:py-1 md:text-[11px] ${
                              act.active
                                ? 'border-current bg-[#DC4C3E]/10 text-[#DC4C3E]'
                                : 'border-[#E5E5E5] hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:hover:bg-[#333333]'
                            }`}
                          >
                            {act.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                }

                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={item.disabled}
                    onClick={() => {
                      closeContextMenu();
                      item.onSelect();
                    }}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left font-medium transition-colors disabled:opacity-40 md:gap-2.5 md:px-2.5 md:py-2 ${
                      item.danger
                        ? 'text-[#D1453B] hover:bg-red-50 dark:text-[#FF7A6E] dark:hover:bg-red-950/30'
                        : 'hover:bg-[#F4F3F0] dark:hover:bg-[#333333]'
                    }`}
                  >
                    {item.icon && <span className="shrink-0">{item.icon}</span>}
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </ContextMenuContext.Provider>
  );
};

export function useContextMenu(): ContextMenuContextValue {
  const ctx = useContext(ContextMenuContext);
  if (!ctx) {
    throw new Error('useContextMenu must be used inside ContextMenuProvider');
  }
  return ctx;
}

export function useLongPress(
  onTrigger: (x: number, y: number) => void,
  disabled = false,
  delayMs = 500
) {
  const timerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickUntilRef = useRef(0);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const onTouchStart = useCallback(
    (e: React.TouchEvent) => {
      if (disabled || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const x = touch.clientX;
      const y = touch.clientY;
      startPosRef.current = { x, y };
      clearTimer();
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        suppressClickUntilRef.current = Date.now() + 500;
        triggerHaptic(15);
        onTrigger(x, y);
      }, delayMs);
    },
    [clearTimer, delayMs, disabled, onTrigger]
  );

  const onTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (!startPosRef.current || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const dx = Math.abs(touch.clientX - startPosRef.current.x);
      const dy = Math.abs(touch.clientY - startPosRef.current.y);
      if (dx > 10 || dy > 10) {
        clearTimer();
      }
    },
    [clearTimer]
  );

  const onTouchEnd = useCallback(() => {
    clearTimer();
    startPosRef.current = null;
  }, [clearTimer]);

  const shouldSuppressClick = useCallback(() => Date.now() < suppressClickUntilRef.current, []);

  return {
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    onTouchCancel: onTouchEnd,
    shouldSuppressClick,
  };
}
