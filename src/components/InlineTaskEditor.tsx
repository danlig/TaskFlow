import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Clock,
  Flag,
  FolderKanban,
  Repeat,
  Sparkles,
  Tag,
  UserCheck,
  X,
} from 'lucide-react';
import {
  INBOX_PROJECT_ID,
  isCollaborativeProject,
  PRIORITY_CONFIG,
  type KanbanStatus,
  type Label,
  type Priority,
  type Project,
  type RecurrenceRule,
  type RecurrenceType,
  type Section,
  type Task,
} from '../types/todo';
import { addDaysISO, formatDueDateLabel, getTodayISO } from '../utils/dateUtils';
import { parseTaskInput } from '../utils/nlpParser';
import { formatRecurrenceItalian } from '../utils/recurrence';
import {
  applyAutocompleteSuggestion,
  getAutocompleteMatch,
  getAutocompleteSuggestions,
  type AutocompleteSuggestion,
} from '../utils/taskAutocomplete';

export interface TaskComposerValues {
  title: string;
  description: string;
  projectId: string;
  sectionId: string | null;
  priority: Priority;
  dueDate: string | null;
  dueTime: string | null;
  recurrence: RecurrenceRule | null;
  labelIds: string[];
  kanbanStatus?: KanbanStatus | null;
  assignedToUserId?: string | null;
  assignedToUsername?: string | null;
}

interface InlineTaskEditorProps {
  projects: Project[];
  sections: Section[];
  labels: Label[];
  initialTask?: Task;
  defaultProjectId?: string;
  defaultSectionId?: string | null;
  defaultDueDate?: string | null;
  defaultDueTime?: string | null;
  defaultKanbanStatus?: KanbanStatus | null;
  enableNlp?: boolean;
  submitLabel?: string;
  autoFocus?: boolean;
  onSubmit: (values: TaskComposerValues) => Promise<void> | void;
  onCancel: () => void;
}

export const InlineTaskEditor: React.FC<InlineTaskEditorProps> = ({
  projects,
  sections,
  labels,
  initialTask,
  defaultProjectId = INBOX_PROJECT_ID,
  defaultSectionId = null,
  defaultDueDate = null,
  defaultDueTime = null,
  defaultKanbanStatus,
  enableNlp = true,
  submitLabel = 'Aggiungi attività',
  autoFocus = true,
  onSubmit,
  onCancel,
}) => {
  const [rawTitle, setRawTitle] = useState(initialTask?.title ?? '');
  const [description, setDescription] = useState(initialTask?.description ?? '');
  const [manualProjectId, setManualProjectId] = useState<string | null>(
    initialTask ? initialTask.projectId : null
  );
  const [sectionId, setSectionId] = useState<string | null>(
    initialTask ? initialTask.sectionId : defaultSectionId
  );
  const [manualPriority, setManualPriority] = useState<Priority | null>(
    initialTask ? initialTask.priority : null
  );
  const [manualDueDate, setManualDueDate] = useState<string | null | undefined>(
    initialTask ? initialTask.dueDate : undefined
  );
  const [manualDueTime, setManualDueTime] = useState<string | null | undefined>(
    initialTask ? initialTask.dueTime : undefined
  );
  const [manualRecurrence, setManualRecurrence] = useState<RecurrenceRule | null | undefined>(
    initialTask ? initialTask.recurrence : undefined
  );
  const [manualLabelIds, setManualLabelIds] = useState<string[]>(initialTask?.labelIds ?? []);
  const [assignedToUserId, setAssignedToUserId] = useState<string | null>(
    initialTask?.assignedToUserId ?? null
  );
  const [assignedToUsername, setAssignedToUsername] = useState<string | null>(
    initialTask?.assignedToUsername ?? null
  );
  const [touched, setTouched] = useState<{
    project?: boolean;
    priority?: boolean;
    dueDate?: boolean;
    dueTime?: boolean;
    recurrence?: boolean;
    assignee?: boolean;
  }>({});

  const [openMenu, setOpenMenu] = useState<'date' | 'priority' | 'project' | 'labels' | 'assignee' | null>(null);
  const [saving, setSaving] = useState(false);
  const [cursorPos, setCursorPos] = useState(0);
  const [autocompleteIndex, setAutocompleteIndex] = useState(0);
  const [dismissedAutocompleteKey, setDismissedAutocompleteKey] = useState<string | null>(null);

  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus) {
      titleInputRef.current?.focus();
    }
  }, [autoFocus]);

  const baseProjectMembers = useMemo(() => {
    const targetProjectId = manualProjectId ?? defaultProjectId;
    return projects.find((p) => p.id === targetProjectId)?.members ?? [];
  }, [projects, manualProjectId, defaultProjectId]);

  const parsed = useMemo(() => {
    if (!enableNlp) {
      return {
        cleanTitle: rawTitle.trim(),
        dueDate: null,
        dueTime: null,
        recurrence: null,
        priority: null,
        projectId: null,
        labelIds: [],
        assignedToUserId: null,
        assignedToUsername: null,
        tokens: [],
      };
    }
    // When editing an existing task, only parse NLP if the user actually changed the title text
    if (initialTask && rawTitle.trim() === initialTask.title.trim()) {
      return {
        cleanTitle: rawTitle.trim(),
        dueDate: null,
        dueTime: null,
        recurrence: null,
        priority: null,
        projectId: null,
        labelIds: [],
        assignedToUserId: null,
        assignedToUsername: null,
        tokens: [],
      };
    }
    return parseTaskInput(rawTitle, projects, labels, new Date(), baseProjectMembers);
  }, [enableNlp, initialTask, rawTitle, projects, labels, baseProjectMembers]);

  const effectiveProjectId = touched.project
    ? (manualProjectId ?? defaultProjectId)
    : (parsed.projectId ?? manualProjectId ?? defaultProjectId);
  const effectivePriority: Priority = touched.priority
    ? (manualPriority ?? 4)
    : (parsed.priority ?? manualPriority ?? 4);
  const effectiveDueDate = touched.dueDate
    ? (manualDueDate ?? null)
    : (parsed.dueDate ?? (manualDueDate !== undefined ? manualDueDate : defaultDueDate));
  const effectiveDueTime = touched.dueTime
    ? (manualDueTime ?? null)
    : (parsed.dueTime ?? (manualDueTime !== undefined ? manualDueTime : defaultDueTime));
  const effectiveRecurrence = touched.recurrence
    ? (manualRecurrence ?? null)
    : (parsed.recurrence ?? (manualRecurrence !== undefined ? manualRecurrence : null));
  const effectiveLabelIds = useMemo(() => {
    const set = new Set([...manualLabelIds, ...parsed.labelIds]);
    return [...set];
  }, [manualLabelIds, parsed.labelIds]);

  const projectSections = useMemo(
    () =>
      sections
        .filter((s) => s.projectId === effectiveProjectId)
        .sort((a, b) => a.order - b.order),
    [sections, effectiveProjectId]
  );

  // Reset sectionId if project changed and section doesn't belong to it
  useEffect(() => {
    if (sectionId && !projectSections.some((s) => s.id === sectionId)) {
      setSectionId(null);
    }
  }, [effectiveProjectId, projectSections, sectionId]);

  const currentProject = projects.find((p) => p.id === effectiveProjectId);
  const isCurrentCollaborative = isCollaborativeProject(currentProject);
  const currentProjectMembers = currentProject?.members ?? [];
  const todayISO = getTodayISO();

  const effectiveAssignedToUserId = touched.assignee
    ? assignedToUserId
    : (parsed.assignedToUserId ?? assignedToUserId);
  const effectiveAssignedToUsername = touched.assignee
    ? assignedToUsername
    : (parsed.assignedToUsername ?? assignedToUsername);

  useEffect(() => {
    if (assignedToUserId && !currentProjectMembers.some((m) => m.userId === assignedToUserId)) {
      setAssignedToUserId(null);
      setAssignedToUsername(null);
    }
  }, [assignedToUserId, currentProjectMembers]);

  const autocompleteMatch = useMemo(
    () => (enableNlp ? getAutocompleteMatch(rawTitle, cursorPos) : null),
    [enableNlp, rawTitle, cursorPos]
  );
  const autocompleteKey = autocompleteMatch
    ? `${autocompleteMatch.start}:${autocompleteMatch.trigger}:${autocompleteMatch.query}`
    : null;
  const autocompleteSuggestions = useMemo(
    () =>
      getAutocompleteSuggestions(autocompleteMatch, {
        projects,
        labels,
        members: currentProjectMembers,
      }),
    [autocompleteMatch, projects, labels, currentProjectMembers]
  );
  const isAutocompleteOpen =
    Boolean(autocompleteMatch) &&
    autocompleteSuggestions.length > 0 &&
    dismissedAutocompleteKey !== autocompleteKey;

  useEffect(() => {
    setAutocompleteIndex(0);
  }, [autocompleteKey]);

  const applySuggestion = (suggestion: AutocompleteSuggestion) => {
    if (!autocompleteMatch) return;
    const next = applyAutocompleteSuggestion(rawTitle, autocompleteMatch, suggestion);
    setRawTitle(next.value);
    setCursorPos(next.cursorPos);
    setDismissedAutocompleteKey(null);
    setAutocompleteIndex(0);

    if (suggestion.kind === 'project') {
      setTouched((t) => ({ ...t, project: false }));
    } else if (suggestion.kind === 'assignee') {
      setTouched((t) => ({ ...t, assignee: false }));
    } else if (suggestion.kind === 'priority') {
      setTouched((t) => ({ ...t, priority: false }));
    } else if (suggestion.kind === 'date' || suggestion.kind === 'recurrence') {
      setTouched((t) => ({ ...t, dueDate: false, recurrence: false }));
    }

    requestAnimationFrame(() => {
      const el = titleInputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(next.cursorPos, next.cursorPos);
      }
    });
  };

  const submitValues = async () => {
    const finalTitle = (enableNlp ? parsed.cleanTitle : rawTitle.trim()) || rawTitle.trim();
    if (!finalTitle || saving) return;

    setSaving(true);
    try {
      await onSubmit({
        title: finalTitle,
        description: description.trim(),
        projectId: effectiveProjectId,
        sectionId,
        priority: effectivePriority,
        dueDate: effectiveDueDate,
        dueTime: effectiveDueTime,
        recurrence: effectiveRecurrence,
        labelIds: effectiveLabelIds,
        kanbanStatus: defaultKanbanStatus,
        assignedToUserId: effectiveAssignedToUserId,
        assignedToUsername: effectiveAssignedToUsername,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitValues();
  };

  const dateBadge = formatDueDateLabel(effectiveDueDate, effectiveDueTime);

  return (
    <form
      onSubmit={handleSubmit}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          void submitValues();
        }
      }}
      className="rounded-xl border border-[#DDDDDD] bg-white p-3 shadow-sm dark:border-[#3A3A3A] dark:bg-[#252525]"
    >
      <div className="relative">
        <input
          ref={titleInputRef}
          type="text"
          value={rawTitle}
          onChange={(e) => {
            setRawTitle(e.target.value);
            setCursorPos(e.target.selectionStart ?? e.target.value.length);
            setDismissedAutocompleteKey(null);
          }}
          onClick={(e) => {
            setCursorPos(e.currentTarget.selectionStart ?? rawTitle.length);
          }}
          onKeyUp={(e) => {
            if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) {
              setCursorPos(e.currentTarget.selectionStart ?? rawTitle.length);
            }
          }}
          onKeyDown={(e) => {
            if (isAutocompleteOpen) {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setAutocompleteIndex((prev) => (prev + 1) % autocompleteSuggestions.length);
                return;
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault();
                setAutocompleteIndex(
                  (prev) => (prev - 1 + autocompleteSuggestions.length) % autocompleteSuggestions.length
                );
                return;
              }
              if (e.key === 'Enter' || e.key === 'Tab') {
                const chosen = autocompleteSuggestions[autocompleteIndex] ?? autocompleteSuggestions[0];
                if (chosen) {
                  e.preventDefault();
                  e.stopPropagation();
                  applySuggestion(chosen);
                  return;
                }
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setDismissedAutocompleteKey(autocompleteKey);
                return;
              }
            }
            if (e.key === 'Escape') {
              e.stopPropagation();
              onCancel();
            }
          }}
          placeholder="Nome attività (es. Riunione #Lavoro @persona /domani !1)"
          className="w-full bg-transparent text-base font-medium text-[#202020] placeholder-[#999999] outline-none sm:text-[14px] dark:text-[#EDEDED] dark:placeholder-[#777777]"
        />

        {/* Autocomplete dropdown */}
        {isAutocompleteOpen && (
          <div
            role="listbox"
            aria-label="Suggerimenti rapidi"
            className="absolute top-full right-0 left-0 z-40 mt-1.5 max-h-64 overflow-y-auto rounded-xl border border-[#E5E5E5] bg-white p-1.5 shadow-xl dark:border-[#3A3A3A] dark:bg-[#2A2A2A]"
          >
            {autocompleteSuggestions.map((item, idx) => {
              const active = idx === autocompleteIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySuggestion(item);
                  }}
                  onMouseEnter={() => setAutocompleteIndex(idx)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors sm:py-1.5 ${
                    active
                      ? 'bg-[#DC4C3E]/10 text-[#202020] dark:bg-[#DE4C4A]/20 dark:text-[#EDEDED]'
                      : 'text-[#333333] hover:bg-[#F5F5F5] dark:text-[#DDDDDD] dark:hover:bg-[#333333]'
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {item.kind === 'project' &&
                      (item.emoji ? (
                        <span className="text-sm leading-none">{item.emoji}</span>
                      ) : (
                        <FolderKanban
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: item.color ?? '#246FE0' }}
                        />
                      ))}
                    {item.kind === 'assignee' && (
                      <UserCheck className="h-3.5 w-3.5 shrink-0 text-[#246FE0] dark:text-[#68A2FF]" />
                    )}
                    {item.kind === 'label' && (
                      <Tag className="h-3.5 w-3.5 shrink-0" style={{ color: item.color }} />
                    )}
                    {item.kind === 'priority' && (
                      <Flag className="h-3.5 w-3.5 shrink-0" style={{ color: item.color }} />
                    )}
                    {item.kind === 'date' && (
                      <Calendar className="h-3.5 w-3.5 shrink-0 text-[#058527] dark:text-[#4BB543]" />
                    )}
                    {item.kind === 'recurrence' && (
                      <Repeat className="h-3.5 w-3.5 shrink-0 text-[#DC4C3E] dark:text-[#FF8A80]" />
                    )}
                    <span className="truncate font-medium">{item.label}</span>
                  </span>
                  {item.sublabel && (
                    <span className="shrink-0 text-[11px] text-[#888888] dark:text-[#999999]">
                      {item.sublabel}
                    </span>
                  )}
                </button>
              );
            })}
            <div className="mt-1 hidden items-center justify-between border-t border-[#EEEEEE] px-2 pt-1 text-[10px] text-[#999999] sm:flex dark:border-[#3A3A3A] dark:text-[#777777]">
              <span>↑↓ naviga · Invio/Tab inserisci</span>
              <span>Esc chiudi</span>
            </div>
          </div>
        )}
      </div>

      <textarea
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="Descrizione"
        rows={2}
        className="mt-1.5 w-full resize-none bg-transparent text-base text-[#555555] placeholder-[#AAAAAA] outline-none sm:text-[13px] dark:text-[#BBBBBB] dark:placeholder-[#666666]"
      />

      {/* Anteprima NLP live */}
      {enableNlp && parsed.tokens.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-md bg-[#FCFAF8] px-2 py-1.5 text-[11px] text-[#666666] dark:bg-[#1E1E1E] dark:text-[#AAAAAA]">
          <Sparkles className="h-3 w-3 text-[#DC4C3E]" />
          <span>Riconosciuto:</span>
          {parsed.tokens.map((tok, i) => (
            <span
              key={`${tok.kind}-${i}`}
              className="rounded bg-[#DC4C3E]/10 px-1.5 py-0.5 font-medium text-[#DC4C3E] dark:bg-[#DE4C4A]/20 dark:text-[#FF8A80]"
            >
              {tok.display}
            </span>
          ))}
        </div>
      )}

      {/* Barra bottoni proprietà */}
      <div className="relative mt-2 flex flex-wrap items-center gap-1.5">
        {/* Data + Ora + Ricorrenza */}
        <button
          type="button"
          onClick={() => setOpenMenu(openMenu === 'date' ? null : 'date')}
          className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors sm:px-2.5 sm:py-1 ${
            effectiveDueDate
              ? 'border-[#058527]/30 bg-[#058527]/10 text-[#058527] dark:border-[#4BB543]/30 dark:text-[#4BB543]'
              : 'border-[#E0E0E0] text-[#555555] hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:text-[#BBBBBB] dark:hover:bg-[#303030]'
          }`}
        >
          <Calendar className="h-3.5 w-3.5" />
          <span>{effectiveDueDate ? dateBadge.text : 'Scadenza'}</span>
          {effectiveRecurrence && (
            <span title={formatRecurrenceItalian(effectiveRecurrence)}>
              <Repeat className="h-3 w-3" />
            </span>
          )}
          {effectiveDueDate && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => {
                e.stopPropagation();
                setManualDueDate(null);
                setManualDueTime(null);
                setManualRecurrence(null);
                setTouched((t) => ({ ...t, dueDate: true, dueTime: true, recurrence: true }));
              }}
              className="ml-0.5 rounded-full hover:bg-black/10 dark:hover:bg-white/10"
            >
              <X className="h-3 w-3" />
            </span>
          )}
        </button>

        {/* Priorità */}
        <button
          type="button"
          onClick={() => setOpenMenu(openMenu === 'priority' ? null : 'priority')}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#E0E0E0] px-3 py-1.5 text-xs font-medium text-[#555555] transition-colors hover:bg-[#F5F5F5] sm:px-2.5 sm:py-1 dark:border-[#3A3A3A] dark:text-[#BBBBBB] dark:hover:bg-[#303030]"
          style={
            effectivePriority < 4
              ? {
                  color: PRIORITY_CONFIG[effectivePriority].color,
                  borderColor: `${PRIORITY_CONFIG[effectivePriority].color}55`,
                  backgroundColor: PRIORITY_CONFIG[effectivePriority].bgTint,
                }
              : undefined
          }
        >
          <Flag className="h-3.5 w-3.5" />
          <span>{PRIORITY_CONFIG[effectivePriority].shortLabel}</span>
        </button>

        {/* Etichette */}
        <button
          type="button"
          onClick={() => setOpenMenu(openMenu === 'labels' ? null : 'labels')}
          className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors sm:px-2.5 sm:py-1 ${
            effectiveLabelIds.length > 0
              ? 'border-[#246FE0]/40 bg-[#246FE0]/10 text-[#246FE0] dark:text-[#68A2FF]'
              : 'border-[#E0E0E0] text-[#555555] hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:text-[#BBBBBB] dark:hover:bg-[#303030]'
          }`}
        >
          <Tag className="h-3.5 w-3.5" />
          <span>
            {effectiveLabelIds.length > 0
              ? `${effectiveLabelIds.length} etichette`
              : 'Etichette'}
          </span>
        </button>

        {/* Assegnatario (progetti condivisi) */}
        {isCurrentCollaborative && currentProjectMembers.length > 0 && (
          <button
            type="button"
            onClick={() => setOpenMenu(openMenu === 'assignee' ? null : 'assignee')}
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors sm:px-2.5 sm:py-1 ${
              effectiveAssignedToUsername
                ? 'border-[#246FE0]/40 bg-[#246FE0]/10 text-[#246FE0] dark:text-[#68A2FF]'
                : 'border-[#E0E0E0] text-[#555555] hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:text-[#BBBBBB] dark:hover:bg-[#303030]'
            }`}
          >
            <UserCheck className="h-3.5 w-3.5" />
            <span>{effectiveAssignedToUsername ? `@${effectiveAssignedToUsername}` : 'Assegna'}</span>
          </button>
        )}

        {/* Popover Data / Ora / Ricorrenza */}
        {openMenu === 'date' && (
          <div className="mt-2 w-full rounded-xl border border-[#E5E5E5] bg-white p-3 shadow-lg sm:absolute sm:top-9 sm:left-0 sm:z-30 sm:mt-0 sm:w-72 sm:shadow-xl dark:border-[#3A3A3A] dark:bg-[#2A2A2A]">
            <div className="mb-2 grid grid-cols-2 gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setManualDueDate(todayISO);
                  setTouched((t) => ({ ...t, dueDate: true }));
                }}
                className="rounded-md bg-[#F5F5F5] px-2.5 py-2.5 text-left font-medium hover:bg-[#EAEAEA] sm:py-1.5 dark:bg-[#333333] dark:hover:bg-[#3D3D3D]"
              >
                Oggi
              </button>
              <button
                type="button"
                onClick={() => {
                  setManualDueDate(addDaysISO(todayISO, 1));
                  setTouched((t) => ({ ...t, dueDate: true }));
                }}
                className="rounded-md bg-[#F5F5F5] px-2.5 py-2.5 text-left font-medium hover:bg-[#EAEAEA] sm:py-1.5 dark:bg-[#333333] dark:hover:bg-[#3D3D3D]"
              >
                Domani
              </button>
              <button
                type="button"
                onClick={() => {
                  setManualDueDate(addDaysISO(todayISO, 7));
                  setTouched((t) => ({ ...t, dueDate: true }));
                }}
                className="rounded-md bg-[#F5F5F5] px-2.5 py-2.5 text-left font-medium hover:bg-[#EAEAEA] sm:py-1.5 dark:bg-[#333333] dark:hover:bg-[#3D3D3D]"
              >
                Tra 7 giorni
              </button>
              <button
                type="button"
                onClick={() => {
                  setManualDueDate(null);
                  setManualDueTime(null);
                  setManualRecurrence(null);
                  setTouched((t) => ({ ...t, dueDate: true, dueTime: true, recurrence: true }));
                }}
                className="rounded-md bg-[#F5F5F5] px-2.5 py-2.5 text-left text-[#666666] hover:bg-[#EAEAEA] sm:py-1.5 dark:bg-[#333333] dark:text-[#AAAAAA] dark:hover:bg-[#3D3D3D]"
              >
                Nessuna data
              </button>
            </div>

            <div className="space-y-2 border-t border-[#EEEEEE] pt-2 text-xs dark:border-[#3A3A3A]">
              <label className="flex items-center justify-between gap-2">
                <span className="text-[#666666] dark:text-[#AAAAAA]">Data:</span>
                <input
                  type="date"
                  value={effectiveDueDate ?? ''}
                  onChange={(e) => {
                    setManualDueDate(e.target.value || null);
                    setTouched((t) => ({ ...t, dueDate: true }));
                  }}
                  className="rounded border border-[#DDDDDD] bg-transparent px-2 py-1.5 text-base outline-none sm:py-1 sm:text-xs dark:border-[#444444]"
                />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[#666666] dark:text-[#AAAAAA]">
                  <Clock className="h-3.5 w-3.5" /> Ora:
                </span>
                <input
                  type="time"
                  value={effectiveDueTime ?? ''}
                  onChange={(e) => {
                    const val = e.target.value || null;
                    setManualDueTime(val);
                    setTouched((t) => ({ ...t, dueTime: true }));
                    if (val && !effectiveDueDate) {
                      setManualDueDate(todayISO);
                      setTouched((t) => ({ ...t, dueDate: true, dueTime: true }));
                    }
                  }}
                  className="rounded border border-[#DDDDDD] bg-transparent px-2 py-1.5 text-base outline-none sm:py-1 sm:text-xs dark:border-[#444444]"
                />
              </label>
              <label className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1 text-[#666666] dark:text-[#AAAAAA]">
                  <Repeat className="h-3.5 w-3.5" /> Ripeti:
                </span>
                <select
                  value={effectiveRecurrence?.type ?? ''}
                  onChange={(e) => {
                    const v = e.target.value as RecurrenceType | '';
                    if (!v) {
                      setManualRecurrence(null);
                      setTouched((t) => ({ ...t, recurrence: true }));
                    } else {
                      setManualRecurrence({ type: v, interval: 1 });
                      setTouched((t) => ({ ...t, recurrence: true }));
                      if (!effectiveDueDate) {
                        setManualDueDate(todayISO);
                        setTouched((t) => ({ ...t, dueDate: true, recurrence: true }));
                      }
                    }
                  }}
                  className="rounded border border-[#DDDDDD] bg-white px-2 py-1.5 text-base outline-none sm:py-1 sm:text-xs dark:border-[#444444] dark:bg-[#2A2A2A]"
                >
                  <option value="">Mai</option>
                  <option value="daily">Ogni giorno</option>
                  <option value="weekly">Ogni settimana</option>
                  <option value="monthly">Ogni mese</option>
                  <option value="yearly">Ogni anno</option>
                </select>
              </label>
            </div>
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setOpenMenu(null)}
                className="rounded bg-[#DC4C3E] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#C53727] sm:px-2.5 sm:py-1"
              >
                Fatto
              </button>
            </div>
          </div>
        )}

        {/* Popover Priorità */}
        {openMenu === 'priority' && (
          <div className="mt-2 w-full rounded-xl border border-[#E5E5E5] bg-white p-1.5 shadow-lg sm:absolute sm:top-9 sm:left-20 sm:z-30 sm:mt-0 sm:w-44 sm:shadow-xl dark:border-[#3A3A3A] dark:bg-[#2A2A2A]">
            {([1, 2, 3, 4] as Priority[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setManualPriority(p);
                  setTouched((t) => ({ ...t, priority: true }));
                  setOpenMenu(null);
                }}
                className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2.5 text-xs hover:bg-[#F5F5F5] sm:py-1.5 dark:hover:bg-[#333333] ${
                  effectivePriority === p ? 'font-semibold bg-[#F5F5F5] dark:bg-[#333333]' : ''
                }`}
              >
                <Flag className="h-3.5 w-3.5" style={{ color: PRIORITY_CONFIG[p].color }} />
                <span>{PRIORITY_CONFIG[p].label}</span>
              </button>
            ))}
          </div>
        )}

        {/* Popover Etichette */}
        {openMenu === 'labels' && (
          <div className="mt-2 max-h-56 w-full overflow-y-auto rounded-xl border border-[#E5E5E5] bg-white p-1.5 shadow-lg sm:absolute sm:top-9 sm:left-36 sm:z-30 sm:mt-0 sm:w-52 sm:shadow-xl dark:border-[#3A3A3A] dark:bg-[#2A2A2A]">
            {labels.length === 0 ? (
              <div className="px-2 py-2 text-xs text-[#888888]">
                Nessuna etichetta creata.
              </div>
            ) : (
              labels.map((lbl) => {
                const selected = effectiveLabelIds.includes(lbl.id);
                return (
                  <button
                    key={lbl.id}
                    type="button"
                    onClick={() => {
                      setManualLabelIds((prev) =>
                        prev.includes(lbl.id)
                          ? prev.filter((id) => id !== lbl.id)
                          : [...prev, lbl.id]
                      );
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2.5 text-xs hover:bg-[#F5F5F5] sm:py-1.5 dark:hover:bg-[#333333] ${
                      selected ? 'font-semibold bg-[#F5F5F5] dark:bg-[#333333]' : ''
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Tag className="h-3.5 w-3.5" style={{ color: lbl.color }} />
                      {lbl.name}
                    </span>
                    {selected && <span className="text-[#DC4C3E]">✓</span>}
                  </button>
                );
              })
            )}
          </div>
        )}

        {/* Popover Assegnatario */}
        {openMenu === 'assignee' && isCurrentCollaborative && (
          <div className="mt-2 max-h-56 w-full overflow-y-auto rounded-xl border border-[#E5E5E5] bg-white p-1.5 shadow-lg sm:absolute sm:top-9 sm:left-48 sm:z-30 sm:mt-0 sm:w-52 sm:shadow-xl dark:border-[#3A3A3A] dark:bg-[#2A2A2A]">
            <button
              type="button"
              onClick={() => {
                setAssignedToUserId(null);
                setAssignedToUsername(null);
                setTouched((t) => ({ ...t, assignee: true }));
                setOpenMenu(null);
              }}
              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs hover:bg-[#F5F5F5] sm:py-1.5 dark:hover:bg-[#333333] ${
                !effectiveAssignedToUserId ? 'font-semibold bg-[#F5F5F5] dark:bg-[#333333]' : ''
              }`}
            >
              <span>Nessuno</span>
              {!effectiveAssignedToUserId && <span className="text-[#DC4C3E]">✓</span>}
            </button>
            {currentProjectMembers.map((m) => {
              const isSelectedMember = effectiveAssignedToUserId === m.userId;
              return (
                <button
                  key={m.userId}
                  type="button"
                  onClick={() => {
                    setAssignedToUserId(m.userId);
                    setAssignedToUsername(m.username);
                    setTouched((t) => ({ ...t, assignee: true }));
                    setOpenMenu(null);
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-xs hover:bg-[#F5F5F5] sm:py-1.5 dark:hover:bg-[#333333] ${
                    isSelectedMember ? 'font-semibold bg-[#F5F5F5] dark:bg-[#333333]' : ''
                  }`}
                >
                  <span className="truncate">
                    @{m.username}
                    {m.role === 'owner' ? ' (Proprietario)' : ''}
                  </span>
                  {isSelectedMember && <span className="text-[#DC4C3E]">✓</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer: Progetto/Sezione + Annulla/Salva */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#EEEEEE] pt-2.5 dark:border-[#333333]">
        <div className="flex items-center gap-1.5">
          <div className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-[#555555] hover:bg-[#F5F5F5] dark:text-[#BBBBBB] dark:hover:bg-[#303030]">
            <FolderKanban
              className="h-3.5 w-3.5"
              style={{ color: currentProject?.color ?? '#246FE0' }}
            />
            <select
              value={effectiveProjectId}
              onChange={(e) => {
                setManualProjectId(e.target.value);
                setTouched((t) => ({ ...t, project: true }));
              }}
              className="bg-transparent text-base font-medium outline-none sm:text-xs dark:bg-[#252525]"
              aria-label="Seleziona progetto"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {projectSections.length > 0 && (
            <select
              value={sectionId ?? ''}
              onChange={(e) => setSectionId(e.target.value || null)}
              className="rounded-md bg-transparent px-2 py-1 text-base text-[#666666] outline-none hover:bg-[#F5F5F5] sm:text-xs dark:bg-[#252525] dark:text-[#AAAAAA] dark:hover:bg-[#303030]"
              aria-label="Seleziona sezione"
            >
              <option value="">Senza sezione</option>
              {projectSections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md bg-[#F3F3F3] px-4 py-2 text-sm font-semibold text-[#444444] hover:bg-[#E7E7E7] sm:px-3 sm:py-1.5 sm:text-xs dark:bg-[#333333] dark:text-[#CCCCCC] dark:hover:bg-[#3E3E3E]"
          >
            Annulla
          </button>
          <button
            type="submit"
            disabled={!rawTitle.trim() || saving}
            className="rounded-md bg-[#DC4C3E] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#C53727] disabled:cursor-not-allowed disabled:opacity-50 sm:px-3.5 sm:py-1.5 sm:text-xs"
          >
            {submitLabel}
          </button>
        </div>
      </div>
    </form>
  );
};
