import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';

interface TaskSelectionContextValue {
  selectedIds: Set<string>;
  selectionCount: number;
  isSelected: (id: string) => boolean;
  toggleSelect: (id: string) => void;
  selectRange: (id: string, additive?: boolean) => void;
  handleItemClick: (e: React.MouseEvent, id: string) => boolean;
  selectOnly: (id: string) => void;
  clearSelection: () => void;
}

const TaskSelectionContext = createContext<TaskSelectionContextValue | null>(null);

function getOrderedRenderedTaskIds(): string[] {
  if (typeof document === 'undefined') return [];
  const elements = document.querySelectorAll<HTMLElement>('[data-task-id]');
  const ids: string[] = [];
  for (const el of elements) {
    const id = el.dataset.taskId;
    if (id) ids.push(id);
  }
  return ids;
}

export const TaskSelectionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const anchorIdRef = useRef<string | null>(null);

  const isSelected = useCallback((id: string) => selectedIds.has(id), [selectedIds]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        if (anchorIdRef.current === id) {
          anchorIdRef.current = next.size > 0 ? Array.from(next).pop() ?? null : null;
        }
      } else {
        next.add(id);
        anchorIdRef.current = id;
      }
      return next;
    });
  }, []);

  const selectRange = useCallback((id: string, additive = false) => {
    const orderedIds = getOrderedRenderedTaskIds();
    const anchorId = anchorIdRef.current;
    const anchorIdx = anchorId ? orderedIds.indexOf(anchorId) : -1;
    const targetIdx = orderedIds.indexOf(id);

    if (anchorId && anchorIdx !== -1 && targetIdx !== -1) {
      const start = Math.min(anchorIdx, targetIdx);
      const end = Math.max(anchorIdx, targetIdx);
      const rangeIds = orderedIds.slice(start, end + 1);
      setSelectedIds((prev) => {
        const next = additive ? new Set(prev) : new Set<string>();
        for (const rangeId of rangeIds) {
          next.add(rangeId);
        }
        return next;
      });
      return;
    }

    anchorIdRef.current = id;
    setSelectedIds((prev) => {
      const next = additive ? new Set(prev) : new Set<string>();
      next.add(id);
      return next;
    });
  }, []);

  const handleItemClick = useCallback(
    (e: React.MouseEvent, id: string): boolean => {
      if (!(e.ctrlKey || e.metaKey || e.shiftKey || selectedIds.size > 0)) {
        return false;
      }
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) {
        if (typeof window !== 'undefined') {
          window.getSelection()?.removeAllRanges();
        }
        selectRange(id, e.ctrlKey || e.metaKey);
      } else {
        toggleSelect(id);
      }
      return true;
    },
    [selectRange, selectedIds.size, toggleSelect]
  );

  const selectOnly = useCallback((id: string) => {
    anchorIdRef.current = id;
    setSelectedIds(new Set([id]));
  }, []);

  const clearSelection = useCallback(() => {
    anchorIdRef.current = null;
    setSelectedIds(new Set());
  }, []);

  const value = useMemo(
    () => ({
      selectedIds,
      selectionCount: selectedIds.size,
      isSelected,
      toggleSelect,
      selectRange,
      handleItemClick,
      selectOnly,
      clearSelection,
    }),
    [clearSelection, handleItemClick, isSelected, selectOnly, selectRange, selectedIds, toggleSelect]
  );

  return <TaskSelectionContext.Provider value={value}>{children}</TaskSelectionContext.Provider>;
};

export function useTaskSelection(): TaskSelectionContextValue {
  const ctx = useContext(TaskSelectionContext);
  if (!ctx) {
    throw new Error('useTaskSelection must be used inside TaskSelectionProvider');
  }
  return ctx;
}
