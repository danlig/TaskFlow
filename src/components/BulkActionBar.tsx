import React, { useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ClipboardCopy,
  ExternalLink,
  Flag,
  FolderKanban,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import { usePomodoro } from '../context/PomodoroContext';
import { useTaskSelection } from '../context/TaskSelectionContext';
import { useToast } from '../context/ToastContext';
import {
  bulkCompleteTasks,
  bulkDeleteTasks,
  bulkUpdateTasks,
  restoreTasks,
  undoToggleCompletion,
} from '../db/database';
import { PRIORITY_CONFIG, type Priority, type Project, type Task } from '../types/todo';
import { copyTextToClipboard, formatTasksForClipboard } from '../utils/clipboard';
import { addDaysISO, getTodayISO } from '../utils/dateUtils';

interface BulkActionBarProps {
  tasks: Task[];
  projects: Project[];
  onOpenDetail?: (task: Task) => void;
}

export const BulkActionBar: React.FC<BulkActionBarProps> = ({
  tasks,
  projects,
  onOpenDetail,
}) => {
  const { selectedIds, selectionCount, clearSelection } = useTaskSelection();
  const { startForTask } = usePomodoro();
  const { showToast } = useToast();
  const [openPopover, setOpenPopover] = useState<'priority' | 'due' | 'project' | null>(null);

  const selectedTasks = useMemo(
    () => tasks.filter((t) => selectedIds.has(t.id)),
    [selectedIds, tasks]
  );

  if (selectionCount === 0) return null;

  const ids = Array.from(selectedIds);
  const editableProjects = projects.filter((p) => p.shareRole !== 'viewer');
  const todayISO = getTodayISO();
  const tomorrowISO = addDaysISO(todayISO, 1);

  const handleComplete = async () => {
    setOpenPopover(null);
    const results = await bulkCompleteTasks(ids);
    clearSelection();
    if (results.length > 0) {
      showToast({
        message: `${results.length} attività completate`,
        onUndo: async () => {
          for (const res of results) {
            await undoToggleCompletion(res);
          }
        },
      });
    }
  };

  const handleDelete = async () => {
    setOpenPopover(null);
    const deleted = await bulkDeleteTasks(ids);
    clearSelection();
    if (deleted.length > 0) {
      showToast({
        message: `${deleted.length} attività eliminate`,
        onUndo: () => restoreTasks(deleted),
      });
    }
  };

  const handleCopy = async () => {
    setOpenPopover(null);
    const text = formatTasksForClipboard(`Attività selezionate`, selectedTasks);
    const ok = await copyTextToClipboard(text);
    showToast({
      message: ok
        ? `${selectedTasks.length} attività copiate negli appunti`
        : 'Impossibile copiare negli appunti',
    });
  };

  return (
    <div className="fixed bottom-[calc(76px+env(safe-area-inset-bottom))] left-1/2 z-40 w-[calc(100vw-24px)] max-w-2xl -translate-x-1/2 md:bottom-5">
      <div className="relative flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#E0E0E0] bg-white/95 px-3 py-2 text-xs shadow-2xl backdrop-blur-md dark:border-[#3A3A3A] dark:bg-[#252525]/95">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-[#DC4C3E] px-2 text-[11px] font-bold text-white">
            {selectionCount}
          </span>
          <span className="font-semibold text-[#202020] dark:text-[#EDEDED]">
            selezionate
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {selectionCount === 1 && selectedTasks[0] && (
            <>
              {onOpenDetail && (
                <button
                  type="button"
                  onClick={() => {
                    const target = selectedTasks[0];
                    clearSelection();
                    onOpenDetail(target);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-medium text-[#444444] hover:bg-[#F3F3F3] dark:text-[#DDDDDD] dark:hover:bg-[#333333]"
                  title="Apri dettagli"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Apri</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const target = selectedTasks[0];
                  clearSelection();
                  startForTask(target.id);
                }}
                className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-medium text-[#DC4C3E] hover:bg-[#FFF0EE] dark:hover:bg-[#382725]"
                title="Avvia Pomodoro"
              >
                <Timer className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Pomodoro</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => void handleComplete()}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-medium text-[#058527] hover:bg-[#058527]/10 dark:text-[#4BB543]"
            title="Completa selezionate"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Completa</span>
          </button>

          <button
            type="button"
            onClick={() => setOpenPopover((p) => (p === 'priority' ? null : 'priority'))}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-medium text-[#444444] hover:bg-[#F3F3F3] dark:text-[#DDDDDD] dark:hover:bg-[#333333]"
            title="Cambia priorità"
          >
            <Flag className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Priorità</span>
          </button>

          <button
            type="button"
            onClick={() => setOpenPopover((p) => (p === 'due' ? null : 'due'))}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-medium text-[#444444] hover:bg-[#F3F3F3] dark:text-[#DDDDDD] dark:hover:bg-[#333333]"
            title="Cambia scadenza"
          >
            <Calendar className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Scadenza</span>
          </button>

          <button
            type="button"
            onClick={() => setOpenPopover((p) => (p === 'project' ? null : 'project'))}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-medium text-[#444444] hover:bg-[#F3F3F3] dark:text-[#DDDDDD] dark:hover:bg-[#333333]"
            title="Sposta in progetto"
          >
            <FolderKanban className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Sposta</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-medium text-[#444444] hover:bg-[#F3F3F3] dark:text-[#DDDDDD] dark:hover:bg-[#333333]"
            title="Copia negli appunti"
          >
            <ClipboardCopy className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Copia</span>
          </button>

          <button
            type="button"
            onClick={() => void handleDelete()}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-medium text-[#D1453B] hover:bg-red-50 dark:text-[#FF7A6E] dark:hover:bg-red-950/30"
            title="Elimina selezionate"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Elimina</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setOpenPopover(null);
              clearSelection();
            }}
            className="ml-1 rounded-lg p-1.5 text-[#777777] hover:bg-[#F3F3F3] dark:text-[#AAAAAA] dark:hover:bg-[#333333]"
            title="Deseleziona tutto"
            aria-label="Deseleziona tutto"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Popover Priorità */}
        {openPopover === 'priority' && (
          <div className="absolute bottom-14 left-1/2 w-48 -translate-x-1/2 rounded-xl border border-[#E5E5E5] bg-white p-1.5 shadow-xl dark:border-[#3A3A3A] dark:bg-[#2A2A2A]">
            {([1, 2, 3, 4] as Priority[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={async () => {
                  setOpenPopover(null);
                  const count = await bulkUpdateTasks(ids, { priority: p });
                  clearSelection();
                  showToast({ message: `Priorità ${PRIORITY_CONFIG[p].shortLabel} applicata a ${count} attività` });
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[#F5F5F5] dark:hover:bg-[#333333]"
              >
                <Flag className="h-3.5 w-3.5" style={{ color: PRIORITY_CONFIG[p].color }} />
                <span>{PRIORITY_CONFIG[p].label}</span>
              </button>
            ))}
          </div>
        )}

        {/* Popover Scadenza */}
        {openPopover === 'due' && (
          <div className="absolute bottom-14 left-1/2 w-48 -translate-x-1/2 rounded-xl border border-[#E5E5E5] bg-white p-1.5 shadow-xl dark:border-[#3A3A3A] dark:bg-[#2A2A2A]">
            <button
              type="button"
              onClick={async () => {
                setOpenPopover(null);
                const count = await bulkUpdateTasks(ids, { dueDate: todayISO });
                clearSelection();
                showToast({ message: `${count} attività impostate per oggi` });
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[#F5F5F5] dark:hover:bg-[#333333]"
            >
              Oggi
            </button>
            <button
              type="button"
              onClick={async () => {
                setOpenPopover(null);
                const count = await bulkUpdateTasks(ids, { dueDate: tomorrowISO });
                clearSelection();
                showToast({ message: `${count} attività impostate per domani` });
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[#F5F5F5] dark:hover:bg-[#333333]"
            >
              Domani
            </button>
            <button
              type="button"
              onClick={async () => {
                setOpenPopover(null);
                const count = await bulkUpdateTasks(ids, { dueDate: null, dueTime: null });
                clearSelection();
                showToast({ message: `Scadenza rimossa da ${count} attività` });
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[#777777] hover:bg-[#F5F5F5] dark:hover:bg-[#333333]"
            >
              Nessuna data
            </button>
          </div>
        )}

        {/* Popover Sposta in progetto */}
        {openPopover === 'project' && (
          <div className="absolute right-4 bottom-14 max-h-60 w-56 overflow-y-auto rounded-xl border border-[#E5E5E5] bg-white p-1.5 shadow-xl dark:border-[#3A3A3A] dark:bg-[#2A2A2A]">
            {editableProjects.map((proj) => (
              <button
                key={proj.id}
                type="button"
                onClick={async () => {
                  setOpenPopover(null);
                  const count = await bulkUpdateTasks(ids, { projectId: proj.id });
                  clearSelection();
                  showToast({ message: `${count} attività spostate in "${proj.name}"` });
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-[#F5F5F5] dark:hover:bg-[#333333]"
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: proj.color }}
                />
                <span className="truncate">{proj.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
