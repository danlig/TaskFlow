import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';

interface TaskSelectionContextValue {
  selectedIds: Set<string>;
  selectionCount: number;
  isSelected: (id: string) => boolean;
  toggleSelect: (id: string) => void;
  selectOnly: (id: string) => void;
  clearSelection: () => void;
}

const TaskSelectionContext = createContext<TaskSelectionContextValue | null>(null);

export const TaskSelectionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());

  const isSelected = useCallback((id: string) => selectedIds.has(id), [selectedIds]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const selectOnly = useCallback((id: string) => {
    setSelectedIds(new Set([id]));
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const value = useMemo(
    () => ({
      selectedIds,
      selectionCount: selectedIds.size,
      isSelected,
      toggleSelect,
      selectOnly,
      clearSelection,
    }),
    [clearSelection, isSelected, selectOnly, selectedIds, toggleSelect]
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
