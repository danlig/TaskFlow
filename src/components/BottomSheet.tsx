import React, { useEffect, useRef, useState } from 'react';

interface BottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  maxWidthClass?: string;
  desktopAlign?: 'center' | 'top';
  panelClassName?: string;
  children: React.ReactNode;
}

export const BottomSheet: React.FC<BottomSheetProps> = ({
  isOpen,
  onClose,
  maxWidthClass = 'md:max-w-lg',
  desktopAlign = 'center',
  panelClassName = '',
  children,
}) => {
  const [dragY, setDragY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const startYRef = useRef<number | null>(null);

  useEffect(() => {
    setDragY(0);
    setIsDragging(false);
    startYRef.current = null;
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const alignClass =
    desktopAlign === 'top'
      ? 'md:items-start md:px-4 md:pt-24'
      : 'md:items-center md:p-6';

  return (
    <div
      className={`fixed inset-0 z-40 flex items-end justify-center bg-black/45 p-0 ${alignClass}`}
      onClick={onClose}
    >
      <div
        className={`flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl animate-sheet-up md:max-h-[90vh] md:rounded-2xl md:animate-none dark:bg-[#252525] ${maxWidthClass} ${panelClassName}`}
        style={
          dragY > 0
            ? {
                transform: `translateY(${dragY}px)`,
                transition: isDragging ? 'none' : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
              }
            : undefined
        }
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex shrink-0 cursor-grab touch-none justify-center pt-2.5 pb-1.5 md:hidden"
          onTouchStart={(e) => {
            if (e.touches.length !== 1) return;
            startYRef.current = e.touches[0].clientY;
            setIsDragging(true);
          }}
          onTouchMove={(e) => {
            if (startYRef.current === null || e.touches.length !== 1) return;
            const delta = Math.max(0, e.touches[0].clientY - startYRef.current);
            setDragY(delta);
          }}
          onTouchEnd={() => {
            setIsDragging(false);
            if (dragY > 70) {
              setDragY(0);
              onClose();
            } else {
              setDragY(0);
            }
            startYRef.current = null;
          }}
          onTouchCancel={() => {
            setIsDragging(false);
            setDragY(0);
            startYRef.current = null;
          }}
        >
          <span className="h-1 w-10 rounded-full bg-[#D0D0D0] dark:bg-[#555555]" />
        </div>
        {children}
        <div className="h-[env(safe-area-inset-bottom)] shrink-0 md:hidden" />
      </div>
    </div>
  );
};
