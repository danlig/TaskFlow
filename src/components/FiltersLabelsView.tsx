import React, { useMemo, useState } from 'react';
import { ExternalLink, Filter, Pencil, Plus, Star, Tag, Trash2 } from 'lucide-react';
import { useContextMenu, useLongPress } from '../context/ContextMenuContext';
import {
  createLabel,
  createSavedFilter,
  deleteLabel,
  deleteSavedFilter,
  updateLabel,
  updateSavedFilter,
} from '../db/database';
import {
  TODOIST_COLORS,
  type Label,
  type Project,
  type SavedFilter,
  type Task,
  type ViewSelection,
} from '../types/todo';
import { evaluateFilterQuery } from '../utils/filterQuery';
import { TaskItem } from './TaskItem';

interface FiltersLabelsViewProps {
  mode: 'overview' | 'filter' | 'label';
  selectedFilterId?: string;
  selectedLabelId?: string;
  tasks: Task[];
  projects: Project[];
  labels: Label[];
  filters: SavedFilter[];
  subtaskStatsByParent: Map<string, { total: number; completed: number }>;
  onSelectView: (view: ViewSelection) => void;
  onToggleComplete: (task: Task) => void;
  onOpenDetail: (task: Task) => void;
  onDeleteTask: (task: Task) => void;
}

const OverviewFilterRow: React.FC<{
  flt: SavedFilter;
  count: number;
  isEditing: boolean;
  editingName: string;
  onEditingNameChange: (val: string) => void;
  onStartRename: () => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onOpen: () => void;
}> = ({
  flt,
  count,
  isEditing,
  editingName,
  onEditingNameChange,
  onStartRename,
  onCommitRename,
  onCancelRename,
  onOpen,
}) => {
  const { openContextMenu } = useContextMenu();

  const openMenu = (x: number, y: number) => {
    openContextMenu(
      x,
      y,
      [
        {
          type: 'action',
          id: 'open',
          label: 'Apri filtro',
          icon: <ExternalLink className="h-3.5 w-3.5" />,
          onSelect: onOpen,
        },
        {
          type: 'action',
          id: 'rename',
          label: 'Rinomina filtro',
          icon: <Pencil className="h-3.5 w-3.5" />,
          onSelect: onStartRename,
        },
        {
          type: 'action',
          id: 'fav',
          label: flt.isFavorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti',
          icon: <Star className="h-3.5 w-3.5 text-[#EB8909]" />,
          onSelect: () => void updateSavedFilter(flt.id, { isFavorite: !flt.isFavorite }),
        },
        { type: 'divider', id: 'div-flt' },
        {
          type: 'action',
          id: 'delete',
          label: 'Elimina filtro',
          icon: <Trash2 className="h-3.5 w-3.5" />,
          danger: true,
          onSelect: () => void deleteSavedFilter(flt.id),
        },
      ],
      flt.name
    );
  };

  const longPress = useLongPress(openMenu, false, 500);

  return (
    <div
      onClick={() => {
        if (isEditing || longPress.shouldSuppressClick()) return;
        onOpen();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        openMenu(e.clientX, e.clientY);
      }}
      onTouchStart={longPress.onTouchStart}
      onTouchMove={longPress.onTouchMove}
      onTouchEnd={longPress.onTouchEnd}
      onTouchCancel={longPress.onTouchCancel}
      className="group flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 hover:bg-[#F5F5F5] dark:hover:bg-[#262626]"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <Filter className="h-4 w-4 shrink-0" style={{ color: flt.color }} />
        {isEditing ? (
          <input
            type="text"
            autoFocus
            value={editingName}
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => onEditingNameChange(e.target.value)}
            onBlur={onCommitRename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                onCommitRename();
              } else if (e.key === 'Escape') {
                e.stopPropagation();
                onCancelRename();
              }
            }}
            className="rounded border border-[#DC4C3E] bg-white px-2 py-0.5 text-sm font-medium outline-none dark:bg-[#1E1E1E]"
          />
        ) : (
          <button
            type="button"
            title="Clicca per rinominare il filtro"
            onClick={(e) => {
              e.stopPropagation();
              onStartRename();
            }}
            className="truncate rounded px-1 py-0.5 text-left text-sm font-medium hover:bg-black/5 dark:hover:bg-white/10"
          >
            {flt.name}
          </button>
        )}
        <code className="hidden rounded bg-black/5 px-1.5 py-0.5 text-[11px] text-[#777777] sm:inline dark:bg-white/10">
          {flt.query}
        </code>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <span className="text-xs text-[#888888]">{count}</span>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void updateSavedFilter(flt.id, { isFavorite: !flt.isFavorite });
          }}
          className="rounded p-1 text-[#999999] hover:text-[#EB8909]"
          title="Preferito"
        >
          <Star className={`h-3.5 w-3.5 ${flt.isFavorite ? 'fill-[#EB8909] text-[#EB8909]' : ''}`} />
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            void deleteSavedFilter(flt.id);
          }}
          className="rounded p-2 text-[#999999] opacity-100 hover:text-[#D1453B] md:p-1 md:opacity-0 md:group-hover:opacity-100"
          title="Elimina filtro"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};

export const FiltersLabelsView: React.FC<FiltersLabelsViewProps> = ({
  mode,
  selectedFilterId,
  selectedLabelId,
  tasks,
  projects,
  labels,
  filters,
  subtaskStatsByParent,
  onSelectView,
  onToggleComplete,
  onOpenDetail,
  onDeleteTask,
}) => {
  const { openContextMenu } = useContextMenu();
  const [showNewFilter, setShowNewFilter] = useState(false);
  const [fltName, setFltName] = useState('');
  const [fltQuery, setFltQuery] = useState('');
  const [fltColor, setFltColor] = useState(TODOIST_COLORS[0].hex);

  const [renamingFilterId, setRenamingFilterId] = useState<string | null>(null);
  const [renamingFilterValue, setRenamingFilterValue] = useState('');

  const [showNewLabel, setShowNewLabel] = useState(false);
  const [lblName, setLblName] = useState('');
  const [lblColor, setLblColor] = useState(TODOIST_COLORS[5].hex);

  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const labelsById = useMemo(() => new Map(labels.map((l) => [l.id, l])), [labels]);

  const activeTasks = useMemo(
    () => tasks.filter((t) => !t.isCompleted && t.parentId === null),
    [tasks]
  );

  const startRenamingFilter = (flt: SavedFilter) => {
    setRenamingFilterId(flt.id);
    setRenamingFilterValue(flt.name);
  };

  const commitRenamingFilter = async (flt: SavedFilter) => {
    const trimmed = renamingFilterValue.trim();
    setRenamingFilterId(null);
    if (trimmed && trimmed !== flt.name) {
      await updateSavedFilter(flt.id, { name: trimmed });
    }
  };

  // Filtered detail view
  if (mode === 'filter' && selectedFilterId) {
    const flt = filters.find((f) => f.id === selectedFilterId);
    if (!flt) {
      return (
        <div className="mx-auto max-w-3xl px-6 py-10 text-sm text-[#777777]">
          Filtro non trovato.
        </div>
      );
    }
    const matching = activeTasks.filter((t) =>
      evaluateFilterQuery(flt.query, t, projectsById, labelsById)
    );
    const openDetailFilterMenu = (x: number, y: number) => {
      openContextMenu(
        x,
        y,
        [
          {
            type: 'action',
            id: 'rename',
            label: 'Rinomina filtro',
            icon: <Pencil className="h-3.5 w-3.5" />,
            onSelect: () => startRenamingFilter(flt),
          },
          {
            type: 'action',
            id: 'fav',
            label: flt.isFavorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti',
            icon: <Star className="h-3.5 w-3.5 text-[#EB8909]" />,
            onSelect: () => void updateSavedFilter(flt.id, { isFavorite: !flt.isFavorite }),
          },
          { type: 'divider', id: 'div-f' },
          {
            type: 'action',
            id: 'del',
            label: 'Elimina filtro',
            icon: <Trash2 className="h-3.5 w-3.5" />,
            danger: true,
            onSelect: () => {
              void deleteSavedFilter(flt.id);
              onSelectView({ type: 'filters-labels' });
            },
          },
        ],
        flt.name
      );
    };

    const isEditingDetail = renamingFilterId === flt.id;

    return (
      <div className="mx-auto w-full max-w-3xl px-4 pt-3 pb-6 sm:px-8 sm:py-6">
        <div
          onContextMenu={(e) => {
            e.preventDefault();
            openDetailFilterMenu(e.clientX, e.clientY);
          }}
          className="mb-5 flex flex-wrap items-center justify-between gap-2"
        >
          <div>
            <div className="flex items-center gap-2">
              <Filter className="h-5 w-5" style={{ color: flt.color }} />
              {isEditingDetail ? (
                <input
                  type="text"
                  autoFocus
                  value={renamingFilterValue}
                  onChange={(e) => setRenamingFilterValue(e.target.value)}
                  onBlur={() => void commitRenamingFilter(flt)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void commitRenamingFilter(flt);
                    } else if (e.key === 'Escape') {
                      e.stopPropagation();
                      setRenamingFilterId(null);
                    }
                  }}
                  className="rounded-lg border border-[#DC4C3E] bg-white px-2.5 py-0.5 text-xl font-bold outline-none dark:bg-[#1E1E1E]"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => startRenamingFilter(flt)}
                  title="Clicca per rinominare il filtro"
                  className="group flex items-center gap-1.5 rounded-lg px-1 py-0.5 text-left hover:bg-black/5 dark:hover:bg-white/5"
                >
                  <h1 className="text-xl font-bold md:text-2xl">{flt.name}</h1>
                  <Pencil className="h-3.5 w-3.5 text-[#999999] opacity-0 transition-opacity group-hover:opacity-100" />
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-[#777777]">
              Query: <code className="rounded bg-black/5 px-1.5 py-0.5 dark:bg-white/10">{flt.query}</code>
            </p>
          </div>
          <button
            type="button"
            onClick={() => onSelectView({ type: 'filters-labels' })}
            className="rounded-lg px-3 py-1.5 text-xs font-medium text-[#666666] hover:bg-[#F2F2F2] dark:text-[#AAAAAA] dark:hover:bg-[#2C2C2C]"
          >
            Tutti i filtri
          </button>
        </div>

        {matching.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#E5E5E5] py-12 text-center text-sm text-[#888888] dark:border-[#333333]">
            Nessuna attività corrisponde a questo filtro.
          </div>
        ) : (
          <div>
            {matching.map((task) => (
              <TaskItem
                key={task.id}
                task={task}
                project={projectsById.get(task.projectId)}
                labels={labels}
                subtaskStats={subtaskStatsByParent.get(task.id)}
                showProjectBadge
                onToggleComplete={onToggleComplete}
                onOpenDetail={onOpenDetail}
                onDelete={onDeleteTask}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  // Label detail view
  if (mode === 'label' && selectedLabelId) {
    const lbl = labels.find((l) => l.id === selectedLabelId);
    if (!lbl) {
      return (
        <div className="mx-auto max-w-3xl px-6 py-10 text-sm text-[#777777]">
          Etichetta non trovata.
        </div>
      );
    }
    const matching = activeTasks.filter((t) => t.labelIds.includes(lbl.id));
    return (
      <div className="mx-auto w-full max-w-3xl px-4 pt-3 pb-6 sm:px-8 sm:py-6">
        <div className="mb-5 hidden items-center justify-between md:flex">
          <div className="flex items-center gap-2">
            <Tag className="h-5 w-5" style={{ color: lbl.color }} />
            <h1 className="text-2xl font-bold">@{lbl.name}</h1>
          </div>
          <button
            type="button"
            onClick={() => onSelectView({ type: 'filters-labels' })}
            className="rounded-lg px-3 py-1.5 text-xs font-medium text-[#666666] hover:bg-[#F2F2F2] dark:text-[#AAAAAA] dark:hover:bg-[#2C2C2C]"
          >
            Tutte le etichette
          </button>
        </div>

        {matching.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#E5E5E5] py-12 text-center text-sm text-[#888888] dark:border-[#333333]">
            Nessuna attività con l’etichetta @{lbl.name}.
          </div>
        ) : (
          <div>
            {matching.map((task) => (
              <TaskItem
                key={task.id}
                task={task}
                project={projectsById.get(task.projectId)}
                labels={labels}
                subtaskStats={subtaskStatsByParent.get(task.id)}
                showProjectBadge
                onToggleComplete={onToggleComplete}
                onOpenDetail={onOpenDetail}
                onDelete={onDeleteTask}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  // Overview: CRUD Filtri ed Etichette
  return (
    <div className="mx-auto w-full max-w-3xl space-y-8 px-4 pt-3 pb-6 sm:px-8 sm:py-6">
      <h1 className="hidden text-2xl font-bold tracking-tight md:block">Filtri ed etichette</h1>

      {/* Sezione Filtri */}
      <section>
        <div className="mb-3 flex items-center justify-between border-b border-[#EEEEEE] pb-2 dark:border-[#2F2F2F]">
          <h2 className="text-sm font-bold">Filtri</h2>
          <button
            type="button"
            onClick={() => setShowNewFilter((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[#DC4C3E] hover:bg-[#FFF0EE] dark:hover:bg-[#382725]"
          >
            <Plus className="h-3.5 w-3.5" /> Aggiungi filtro
          </button>
        </div>

        {showNewFilter && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!fltName.trim() || !fltQuery.trim()) return;
              await createSavedFilter({ name: fltName, query: fltQuery, color: fltColor });
              setFltName('');
              setFltQuery('');
              setShowNewFilter(false);
            }}
            className="mb-4 space-y-2.5 rounded-xl border border-[#E5E5E5] bg-[#FCFAF8] p-3 text-xs dark:border-[#3A3A3A] dark:bg-[#252525]"
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                placeholder="Nome filtro (es. Urgenti oggi)"
                value={fltName}
                onChange={(e) => setFltName(e.target.value)}
                className="rounded-lg border border-[#DDDDDD] bg-white px-2.5 py-2 text-base outline-none sm:py-1.5 sm:text-xs dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
              />
              <input
                type="text"
                placeholder="Query (es. p1 & oggi, #Lavoro | @veloce)"
                value={fltQuery}
                onChange={(e) => setFltQuery(e.target.value)}
                className="rounded-lg border border-[#DDDDDD] bg-white px-2.5 py-2 text-base outline-none sm:py-1.5 sm:text-xs dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {TODOIST_COLORS.slice(0, 7).map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => setFltColor(c.hex)}
                    className={`h-5 w-5 rounded-full ${fltColor === c.hex ? 'ring-2 ring-black dark:ring-white' : ''}`}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowNewFilter(false)}
                  className="rounded-lg px-2.5 py-1 text-[#666666] hover:bg-black/5"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-[#DC4C3E] px-3 py-1 font-semibold text-white hover:bg-[#C53727]"
                >
                  Salva filtro
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="space-y-1">
          {filters.map((flt) => {
            const count = activeTasks.filter((t) =>
              evaluateFilterQuery(flt.query, t, projectsById, labelsById)
            ).length;
            return (
              <OverviewFilterRow
                key={flt.id}
                flt={flt}
                count={count}
                isEditing={renamingFilterId === flt.id}
                editingName={renamingFilterValue}
                onEditingNameChange={setRenamingFilterValue}
                onStartRename={() => startRenamingFilter(flt)}
                onCommitRename={() => void commitRenamingFilter(flt)}
                onCancelRename={() => setRenamingFilterId(null)}
                onOpen={() => onSelectView({ type: 'filter', filterId: flt.id })}
              />
            );
          })}
        </div>
      </section>

      {/* Sezione Etichette */}
      <section>
        <div className="mb-3 flex items-center justify-between border-b border-[#EEEEEE] pb-2 dark:border-[#2F2F2F]">
          <h2 className="text-sm font-bold">Etichette</h2>
          <button
            type="button"
            onClick={() => setShowNewLabel((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-[#DC4C3E] hover:bg-[#FFF0EE] dark:hover:bg-[#382725]"
          >
            <Plus className="h-3.5 w-3.5" /> Aggiungi etichetta
          </button>
        </div>

        {showNewLabel && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!lblName.trim()) return;
              await createLabel(lblName, lblColor);
              setLblName('');
              setShowNewLabel(false);
            }}
            className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-[#E5E5E5] bg-[#FCFAF8] p-3 text-xs dark:border-[#3A3A3A] dark:bg-[#252525]"
          >
            <input
              type="text"
              placeholder="Nome etichetta (es. urgente)"
              value={lblName}
              onChange={(e) => setLblName(e.target.value)}
              className="flex-1 rounded-lg border border-[#DDDDDD] bg-white px-2.5 py-2 text-base outline-none sm:py-1.5 sm:text-xs dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
            />
            <div className="flex items-center gap-1">
              {TODOIST_COLORS.slice(0, 6).map((c) => (
                <button
                  key={c.hex}
                  type="button"
                  onClick={() => setLblColor(c.hex)}
                  className={`h-5 w-5 rounded-full ${lblColor === c.hex ? 'ring-2 ring-black dark:ring-white' : ''}`}
                  style={{ backgroundColor: c.hex }}
                />
              ))}
            </div>
            <button
              type="submit"
              className="rounded-lg bg-[#DC4C3E] px-3 py-1.5 font-semibold text-white hover:bg-[#C53727]"
            >
              Salva
            </button>
          </form>
        )}

        <div className="space-y-1">
          {labels.map((lbl) => {
            const count = activeTasks.filter((t) => t.labelIds.includes(lbl.id)).length;
            return (
              <div
                key={lbl.id}
                onClick={() => onSelectView({ type: 'label', labelId: lbl.id })}
                className="group flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 hover:bg-[#F5F5F5] dark:hover:bg-[#262626]"
              >
                <div className="flex items-center gap-2.5">
                  <Tag className="h-4 w-4" style={{ color: lbl.color }} />
                  <span className="text-sm font-medium">{lbl.name}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-[#888888]">{count}</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void updateLabel(lbl.id, { isFavorite: !lbl.isFavorite });
                    }}
                    className="rounded p-1 text-[#999999] hover:text-[#EB8909]"
                    title="Preferito"
                  >
                    <Star className={`h-3.5 w-3.5 ${lbl.isFavorite ? 'fill-[#EB8909] text-[#EB8909]' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void deleteLabel(lbl.id);
                    }}
                    className="rounded p-2 text-[#999999] opacity-100 hover:text-[#D1453B] md:p-1 md:opacity-0 md:group-hover:opacity-100"
                    title="Elimina etichetta"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
