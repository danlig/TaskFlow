import React from 'react';
import {
  Calendar,
  GripVertical,
  Hash,
  ListTree,
  Pencil,
  Repeat,
  Tag,
  Trash2,
} from 'lucide-react';
import type { Label, Project, Task } from '../types/todo';
import { formatDueDateLabel } from '../utils/dateUtils';
import { formatRecurrenceItalian } from '../utils/recurrence';
import { TaskCheckbox } from './TaskCheckbox';

interface TaskItemProps {
  task: Task;
  project?: Project;
  labels: Label[];
  subtaskStats?: { total: number; completed: number };
  showProjectBadge?: boolean;
  draggableHandleProps?: Record<string, unknown>;
  onToggleComplete: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
  onEditInline?: (task: Task) => void;
  onDelete: (task: Task) => void;
}

export const TaskItem: React.FC<TaskItemProps> = ({
  task,
  project,
  labels,
  subtaskStats,
  showProjectBadge = false,
  draggableHandleProps,
  onToggleComplete,
  onOpenDetail,
  onEditInline,
  onDelete,
}) => {
  const dateInfo = formatDueDateLabel(task.dueDate, task.dueTime);
  const dateToneClass =
    dateInfo.tone === 'overdue'
      ? 'text-[#D1453B]'
      : dateInfo.tone === 'today'
      ? 'text-[#058527] dark:text-[#4BB543]'
      : dateInfo.tone === 'tomorrow'
      ? 'text-[#AD6200] dark:text-[#EB8909]'
      : 'text-[#666666] dark:text-[#A0A0A0]';

  const taskLabels = labels.filter((l) => task.labelIds.includes(l.id));

  return (
    <div
      onClick={() => onOpenDetail(task)}
      className="group relative flex cursor-pointer items-start gap-2.5 border-b border-[#F0F0F0] px-2 py-2.5 transition-colors hover:bg-[#FAFAFA] dark:border-[#2A2A2A] dark:hover:bg-[#252525]"
    >
      {draggableHandleProps && (
        <button
          type="button"
          {...draggableHandleProps}
          onClick={(e) => e.stopPropagation()}
          className="mt-0.5 -ml-1 hidden cursor-grab touch-none rounded p-0.5 text-[#AAAAAA] opacity-0 hover:text-[#666666] group-hover:opacity-100 sm:inline-flex dark:hover:text-[#CCCCCC]"
          aria-label="Trascina attività"
        >
          <GripVertical className="h-4 w-4" />
        </button>
      )}

      <div className="mt-0.5">
        <TaskCheckbox
          priority={task.priority}
          checked={task.isCompleted}
          onToggle={() => onToggleComplete(task)}
        />
      </div>

      <div className="min-w-0 flex-1">
        <div
          className={`text-[14px] leading-[20px] break-words ${
            task.isCompleted
              ? 'text-[#888888] line-through dark:text-[#777777]'
              : 'text-[#202020] dark:text-[#EDEDED]'
          }`}
        >
          {task.title}
        </div>

        {task.description && (
          <p className="mt-0.5 line-clamp-1 text-xs text-[#666666] dark:text-[#9A9A9A]">
            {task.description}
          </p>
        )}

        {(task.dueDate ||
          task.recurrence ||
          (subtaskStats && subtaskStats.total > 0) ||
          taskLabels.length > 0 ||
          (showProjectBadge && project)) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            {subtaskStats && subtaskStats.total > 0 && (
              <span className="inline-flex items-center gap-1 text-[#777777] dark:text-[#999999]">
                <ListTree className="h-3.5 w-3.5" />
                {subtaskStats.completed}/{subtaskStats.total}
              </span>
            )}

            {task.dueDate && (
              <span className={`inline-flex items-center gap-1 font-medium ${dateToneClass}`}>
                <Calendar className="h-3.5 w-3.5" />
                {dateInfo.text}
                {task.recurrence && (
                  <span title={formatRecurrenceItalian(task.recurrence)}>
                    <Repeat className="ml-0.5 h-3 w-3 opacity-80" />
                  </span>
                )}
              </span>
            )}

            {!task.dueDate && task.recurrence && (
              <span className="inline-flex items-center gap-1 text-[#666666] dark:text-[#A0A0A0]">
                <Repeat className="h-3 w-3" />
                {formatRecurrenceItalian(task.recurrence)}
              </span>
            )}

            {taskLabels.map((lbl) => (
              <span
                key={lbl.id}
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium"
                style={{
                  color: lbl.color,
                  backgroundColor: `${lbl.color}18`,
                }}
              >
                <Tag className="h-3 w-3" />
                {lbl.name}
              </span>
            ))}

            {showProjectBadge && project && (
              <span className="ml-auto inline-flex items-center gap-1 text-xs text-[#666666] dark:text-[#A0A0A0]">
                <span>{project.name}</span>
                <Hash className="h-3 w-3" style={{ color: project.color }} />
              </span>
            )}
          </div>
        )}
      </div>

      {/* Azioni rapide su hover */}
      <div className="flex shrink-0 items-center gap-1 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100">
        {onEditInline && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEditInline(task);
            }}
            className="rounded p-1.5 text-[#777777] hover:bg-[#EAEAEA] hover:text-[#202020] dark:text-[#999999] dark:hover:bg-[#333333] dark:hover:text-white"
            title="Modifica attività"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onDelete(task);
          }}
          className="rounded p-1.5 text-[#777777] hover:bg-red-50 hover:text-[#D1453B] dark:text-[#999999] dark:hover:bg-red-950/40 dark:hover:text-[#FF7A6E]"
          title="Elimina attività"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};
