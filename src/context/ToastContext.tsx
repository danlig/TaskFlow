import React, { createContext, useCallback, useContext, useRef, useState } from 'react';
import { X, RotateCcw } from 'lucide-react';

export interface ToastOptions {
  message: string;
  undoLabel?: string;
  onUndo?: () => void | Promise<void>;
  durationMs?: number;
}

interface ToastItem extends ToastOptions {
  id: number;
}

interface ToastContextValue {
  showToast: (options: ToastOptions) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (options: ToastOptions) => {
      const id = nextId.current++;
      setToasts((prev) => [...prev.slice(-2), { ...options, id }]);
      const duration = options.durationMs ?? (options.onUndo ? 5500 : 3500);
      window.setTimeout(() => {
        dismiss(id);
      }, duration);
    },
    [dismiss]
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2 px-4"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className="pointer-events-auto flex items-center gap-3 rounded-lg bg-[#202020] px-4 py-2.5 text-sm text-white shadow-lg ring-1 ring-black/10 dark:bg-[#333333] dark:ring-white/10"
          >
            <span>{toast.message}</span>
            {toast.onUndo && (
              <button
                type="button"
                onClick={async () => {
                  dismiss(toast.id);
                  await toast.onUndo?.();
                }}
                className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-semibold text-[#FF7A6E] hover:bg-white/10"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {toast.undoLabel ?? 'Annulla'}
              </button>
            )}
            <button
              type="button"
              onClick={() => dismiss(toast.id)}
              className="rounded p-0.5 text-white/60 hover:bg-white/10 hover:text-white"
              aria-label="Chiudi notifica"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
