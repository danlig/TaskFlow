import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Hash, PanelLeftOpen, Search } from 'lucide-react';
import {
  createFolder,
  createHabit,
  createProject,
  createTask,
  db,
  deleteFolder,
  deleteHabitCascade,
  deleteProjectCascade,
  deleteTaskWithSubtasks,
  removeSharedProjectLocally,
  rescheduleOverdueToToday,
  restoreTaskDueDates,
  restoreTasks,
  toggleTaskCompletion,
  undoToggleCompletion,
  updateFolder,
  updateHabit,
  updateProject,
  updateTask,
  upsertHabitCheckIn,
} from './db/database';
import { api } from './api/client';
import { clearSampleData, ensureInitialized } from './db/seed';
import { AuthSyncProvider, useAuthSync } from './context/AuthSyncContext';
import { ContextMenuProvider } from './context/ContextMenuContext';
import { PomodoroProvider, usePomodoro } from './context/PomodoroContext';
import { TaskSelectionProvider } from './context/TaskSelectionContext';
import { useToast, ToastProvider } from './context/ToastContext';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { usePwaInstall } from './hooks/usePwaInstall';
import { useTaskNotifications } from './hooks/useTaskNotifications';
import { useTheme } from './hooks/useTheme';
import {
  INBOX_PROJECT_ID,
  type Habit,
  type Project,
  type ProjectFolder,
  type Task,
  type ViewSelection,
} from './types/todo';
import { addDaysISO, getTodayISO } from './utils/dateUtils';
import { isHabitScheduledForDate } from './utils/habitStats';
import type { TaskComposerValues } from './components/InlineTaskEditor';
import { AccountModal } from './components/AccountModal';
import { AdminModal } from './components/AdminModal';
import { BulkActionBar } from './components/BulkActionBar';
import { CalendarView } from './components/CalendarView';
import { CompletedView } from './components/CompletedView';
import { FiltersLabelsView } from './components/FiltersLabelsView';
import { FolderModal } from './components/FolderModal';
import { HabitDetailModal } from './components/HabitDetailModal';
import { HabitModal } from './components/HabitModal';
import { HabitNoteModal } from './components/HabitNoteModal';
import { HabitsView } from './components/HabitsView';
import { InboxView } from './components/InboxView';
import { JoinProjectModal } from './components/JoinProjectModal';
import { MobileBottomNav } from './components/MobileBottomNav';
import { ModeSwitcherModal } from './components/ModeSwitcherModal';
import { PomodoroWidget } from './components/PomodoroWidget';
import { ProjectModal } from './components/ProjectModal';
import { ProjectView } from './components/ProjectView';
import { PublicProjectView } from './components/PublicProjectView';
import { QuickAddModal } from './components/QuickAddModal';
import { SearchModal } from './components/SearchModal';
import { SettingsModal } from './components/SettingsModal';
import { ShareProjectModal } from './components/ShareProjectModal';
import { Sidebar } from './components/Sidebar';
import { TaskDetailModal } from './components/TaskDetailModal';
import { TodayView } from './components/TodayView';
import { UpcomingView } from './components/UpcomingView';

const MainShell: React.FC = () => {
  const { showToast } = useToast();
  const { user, authLoading, syncNow } = useAuthSync();
  const { setPanelOpen: setPomodoroOpen, setHabitAutoLogHandler } = usePomodoro();
  const { theme, cycleTheme } = useTheme();
  const { canInstall, promptInstall } = usePwaInstall();
  useTaskNotifications();

  const [publicShareToken, setPublicShareToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    return params.get('share')?.trim() || null;
  });
  const [pendingInviteCode, setPendingInviteCode] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    return params.get('invite')?.trim().toUpperCase() || null;
  });

  const [ready, setReady] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 768);
  const [activeView, setActiveView] = useState<ViewSelection>({ type: 'today' });

  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddDueDateOverride, setQuickAddDueDateOverride] = useState<string | null | undefined>(
    undefined
  );
  const [quickAddDueTimeOverride, setQuickAddDueTimeOverride] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [modeSwitcherOpen, setModeSwitcherOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [joinProjectOpen, setJoinProjectOpen] = useState(false);
  const [shareProjectId, setShareProjectId] = useState<string | null>(null);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [defaultProjectFolderId, setDefaultProjectFolderId] = useState<string | null>(null);
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [editingFolder, setEditingFolder] = useState<ProjectFolder | null>(null);
  const [habitModalOpen, setHabitModalOpen] = useState(false);
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null);
  const [detailHabitId, setDetailHabitId] = useState<string | null>(null);
  const [habitNotePrompt, setHabitNotePrompt] = useState<{
    habit: Habit;
    date: string;
    note: string;
  } | null>(null);
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null);

  useEffect(() => {
    setHabitAutoLogHandler((habit, date, note) => {
      setHabitNotePrompt({ habit, date, note });
    });
    return () => setHabitAutoLogHandler(null);
  }, [setHabitAutoLogHandler]);

  useEffect(() => {
    void ensureInitialized().then(() => setReady(true));
  }, []);

  useEffect(() => {
    if (user?.mustChangePassword) {
      setAccountOpen(true);
    }
  }, [user?.id, user?.mustChangePassword]);

  // Handle ?invite=CODE URL parameter automatically
  useEffect(() => {
    if (!pendingInviteCode || authLoading) return;

    if (typeof window !== 'undefined' && window.location.search.includes('invite=')) {
      const url = new URL(window.location.href);
      url.searchParams.delete('invite');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }

    if (!user) {
      setAccountOpen(true);
      showToast({ message: 'Accedi o registrati per unirti al progetto condiviso' });
      return;
    }

    const code = pendingInviteCode;
    setPendingInviteCode(null);
    void (async () => {
      try {
        const res = await api.joinProjectInvite(code);
        await syncNow();
        setActiveView({ type: 'project', projectId: res.projectId });
        showToast({
          message: res.alreadyOwner
            ? `Sei già il proprietario di “${res.projectName}”`
            : `Ti sei unito a “${res.projectName}”`,
        });
      } catch (err) {
        showToast({
          message: err instanceof Error ? err.message : 'Codice invito non valido o scaduto',
        });
      }
    })();
  }, [authLoading, pendingInviteCode, showToast, syncNow, user]);

  const projects = useLiveQuery(() => db.projects.orderBy('order').toArray(), []) ?? [];
  const folders = useLiveQuery(() => db.folders.orderBy('order').toArray(), []) ?? [];
  const sections = useLiveQuery(() => db.sections.orderBy('order').toArray(), []) ?? [];
  const tasks = useLiveQuery(() => db.tasks.toArray(), []) ?? [];
  const labels = useLiveQuery(() => db.labels.orderBy('order').toArray(), []) ?? [];
  const filters = useLiveQuery(() => db.filters.orderBy('order').toArray(), []) ?? [];
  const habits = useLiveQuery(() => db.habits.orderBy('order').toArray(), []) ?? [];
  const habitCheckIns = useLiveQuery(() => db.habitCheckIns.toArray(), []) ?? [];
  const settings = useLiveQuery(() => db.settings.get('default'), []);

  const detailHabit = useMemo(
    () => (detailHabitId ? habits.find((h) => h.id === detailHabitId) ?? null : null),
    [detailHabitId, habits]
  );

  const habitsTodayStats = useMemo(() => {
    const today = getTodayISO();
    const scheduled = habits.filter((h) => !h.archived && isHabitScheduledForDate(h, today));
    const doneIds = new Set(
      habitCheckIns.filter((c) => c.date === today && c.completed).map((c) => c.habitId)
    );
    const completed = scheduled.filter((h) => doneIds.has(h.id)).length;
    return { completed, total: scheduled.length };
  }, [habitCheckIns, habits]);

  const detailTask = useMemo(
    () => (detailTaskId ? tasks.find((t) => t.id === detailTaskId) ?? null : null),
    [detailTaskId, tasks]
  );

  const shareProject = useMemo(
    () => (shareProjectId ? projects.find((p) => p.id === shareProjectId) ?? null : null),
    [shareProjectId, projects]
  );

  const subtaskStatsByParent = useMemo(() => {
    const map = new Map<string, { total: number; completed: number }>();
    for (const t of tasks) {
      if (!t.parentId) continue;
      const cur = map.get(t.parentId) ?? { total: 0, completed: 0 };
      cur.total += 1;
      if (t.isCompleted) cur.completed += 1;
      map.set(t.parentId, cur);
    }
    return map;
  }, [tasks]);

  const counts = useMemo(() => {
    const today = getTodayISO();
    const plus14 = addDaysISO(today, 14);
    let inbox = 0;
    let todayCount = 0;
    let upcoming = 0;
    const byProject: Record<string, number> = {};

    for (const t of tasks) {
      if (t.isCompleted || t.parentId !== null) continue;
      if (t.projectId === INBOX_PROJECT_ID) inbox += 1;
      byProject[t.projectId] = (byProject[t.projectId] ?? 0) + 1;
      if (t.dueDate && t.dueDate <= today) todayCount += 1;
      if (t.dueDate && t.dueDate >= today && t.dueDate <= plus14) upcoming += 1;
    }

    return { inbox, today: todayCount, upcoming, byProject };
  }, [tasks]);

  const hasSampleData = useMemo(
    () =>
      !settings?.sampleDataDismissed &&
      (tasks.some((t) => t.isSample) || projects.some((p) => p.isSample)),
    [settings?.sampleDataDismissed, tasks, projects]
  );

  const openQuickAddDefault = useCallback(() => {
    setQuickAddDueDateOverride(undefined);
    setQuickAddDueTimeOverride(null);
    setQuickAddOpen(true);
  }, []);

  const closeAllModals = useCallback(() => {
    setQuickAddOpen(false);
    setSearchOpen(false);
    setModeSwitcherOpen(false);
    setSettingsOpen(false);
    setAccountOpen(false);
    setAdminOpen(false);
    setJoinProjectOpen(false);
    setShareProjectId(null);
    setProjectModalOpen(false);
    setFolderModalOpen(false);
    setHabitModalOpen(false);
    setDetailHabitId(null);
    setHabitNotePrompt(null);
    setDetailTaskId(null);
    setPomodoroOpen(false);
  }, [setPomodoroOpen]);

  useKeyboardShortcuts({
    onQuickAdd: openQuickAddDefault,
    onSearch: () => setSearchOpen(true),
    onModeSwitcher: () => setModeSwitcherOpen(true),
    onEscape: closeAllModals,
  });

  const handleCreateTask = async (values: TaskComposerValues) => {
    await createTask({
      title: values.title,
      description: values.description,
      projectId: values.projectId,
      sectionId: values.sectionId,
      priority: values.priority,
      dueDate: values.dueDate,
      dueTime: values.dueTime,
      recurrence: values.recurrence,
      labelIds: values.labelIds,
      kanbanStatus: values.kanbanStatus,
    });
  };

  const handleUpdateTask = async (id: string, values: TaskComposerValues) => {
    await updateTask(id, {
      title: values.title,
      description: values.description,
      projectId: values.projectId,
      sectionId: values.sectionId,
      priority: values.priority,
      dueDate: values.dueDate,
      dueTime: values.dueTime,
      recurrence: values.recurrence,
      labelIds: values.labelIds,
    });
  };

  const handleToggleComplete = async (task: Task) => {
    const res = await toggleTaskCompletion(task.id);
    if (!res) return;
    if (!task.isCompleted) {
      showToast({
        message: task.recurrence
          ? 'Attività completata · Prossima occorrenza programmata'
          : '1 attività completata',
        onUndo: () => undoToggleCompletion(res),
      });
    } else {
      showToast({
        message: 'Attività ripristinata',
        onUndo: () => undoToggleCompletion(res),
      });
    }
  };

  const handleDeleteTask = async (task: Task) => {
    const deleted = await deleteTaskWithSubtasks(task.id);
    if (deleted.length > 0) {
      showToast({
        message: `"${task.title}" eliminata`,
        onUndo: () => restoreTasks(deleted),
      });
    }
  };

  const handleRescheduleOverdue = async (taskIds: string[]) => {
    if (taskIds.length === 0) return;
    const today = getTodayISO();
    const snapshots = await rescheduleOverdueToToday(taskIds, today);
    showToast({
      message: `${snapshots.length} attività riprogrammate a oggi`,
      onUndo: () => restoreTaskDueDates(snapshots),
    });
  };

  const defaultQuickAddProjectId = useMemo(() => {
    if (activeView.type === 'project') {
      const p = projects.find((pr) => pr.id === activeView.projectId);
      if (p && p.shareRole !== 'viewer') return p.id;
    }
    return INBOX_PROJECT_ID;
  }, [activeView, projects]);
  const defaultQuickAddDueDate = activeView.type === 'today' ? getTodayISO() : null;

  const handleLeaveSharedProject = async (proj: Project) => {
    if (!proj.ownerId) return;
    if (!window.confirm(`Lasciare il progetto condiviso "${proj.name}"?`)) return;
    try {
      await api.leaveSharedProject(proj.id, proj.ownerId);
      await removeSharedProjectLocally(proj.id);
      if (activeView.type === 'project' && activeView.projectId === proj.id) {
        setActiveView({ type: 'today' });
      }
      showToast({ message: `Hai lasciato "${proj.name}"` });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Errore nel lasciare il progetto',
      });
    }
  };

  const mobileHeader = useMemo(() => {
    switch (activeView.type) {
      case 'today':
        return { title: 'Oggi' };
      case 'inbox':
        return { title: 'Inbox' };
      case 'upcoming':
        return { title: 'Prossimi' };
      case 'calendar':
        return { title: 'Calendario' };
      case 'habits':
        return { title: 'Abitudini' };
      case 'filters-labels':
        return { title: 'Filtri ed etichette' };
      case 'completed':
        return { title: 'Completati' };
      case 'project': {
        const proj = projects.find((p) => p.id === activeView.projectId);
        return { title: proj?.name ?? 'Progetto', projectColor: proj?.color };
      }
      case 'filter': {
        const flt = filters.find((f) => f.id === activeView.filterId);
        return { title: flt?.name ?? 'Filtro', showBack: true };
      }
      case 'label': {
        const lbl = labels.find((l) => l.id === activeView.labelId);
        return { title: lbl ? `@${lbl.name}` : 'Etichetta', showBack: true };
      }
    }
  }, [activeView, projects, filters, labels]);

  if (publicShareToken) {
    return (
      <PublicProjectView
        token={publicShareToken}
        onExit={() => {
          setPublicShareToken(null);
          if (typeof window !== 'undefined' && window.location.search.includes('share=')) {
            const url = new URL(window.location.href);
            url.searchParams.delete('share');
            window.history.replaceState({}, '', url.pathname + url.search + url.hash);
          }
        }}
      />
    );
  }

  if (!ready) {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-white text-sm text-[#777777] dark:bg-[#1E1E1E]">
        Caricamento TaskFlow...
      </div>
    );
  }

  const renderMainView = () => {
    switch (activeView.type) {
      case 'inbox':
        return (
          <InboxView
            tasks={tasks}
            projects={projects}
            sections={sections}
            labels={labels}
            subtaskStatsByParent={subtaskStatsByParent}
            onCreateTask={handleCreateTask}
            onUpdateTask={handleUpdateTask}
            onToggleComplete={handleToggleComplete}
            onOpenDetail={(t) => setDetailTaskId(t.id)}
            onDeleteTask={handleDeleteTask}
          />
        );
      case 'today':
        return (
          <TodayView
            tasks={tasks}
            projects={projects}
            sections={sections}
            labels={labels}
            habits={habits}
            habitCheckIns={habitCheckIns}
            subtaskStatsByParent={subtaskStatsByParent}
            onCreateTask={handleCreateTask}
            onUpdateTask={handleUpdateTask}
            onToggleComplete={handleToggleComplete}
            onOpenDetail={(t) => setDetailTaskId(t.id)}
            onDeleteTask={handleDeleteTask}
            onRescheduleOverdue={handleRescheduleOverdue}
            onOpenHabitDetail={(h) => setDetailHabitId(h.id)}
            onOpenHabitNote={(habit, date, note) => setHabitNotePrompt({ habit, date, note })}
          />
        );
      case 'upcoming':
        return (
          <UpcomingView
            tasks={tasks}
            projects={projects}
            sections={sections}
            labels={labels}
            subtaskStatsByParent={subtaskStatsByParent}
            onCreateTask={handleCreateTask}
            onUpdateTask={handleUpdateTask}
            onToggleComplete={handleToggleComplete}
            onOpenDetail={(t) => setDetailTaskId(t.id)}
            onDeleteTask={handleDeleteTask}
            onRescheduleOverdue={handleRescheduleOverdue}
          />
        );
      case 'calendar':
        return (
          <CalendarView
            tasks={tasks}
            projects={projects}
            subtaskStatsByParent={subtaskStatsByParent}
            onToggleComplete={handleToggleComplete}
            onOpenDetail={(t) => setDetailTaskId(t.id)}
            onQuickAddAtSlot={(dueDate, dueTime) => {
              setQuickAddDueDateOverride(dueDate);
              setQuickAddDueTimeOverride(dueTime);
              setQuickAddOpen(true);
            }}
          />
        );
      case 'habits':
        return (
          <HabitsView
            habits={habits}
            checkIns={habitCheckIns}
            onCreateHabit={() => {
              setEditingHabit(null);
              setHabitModalOpen(true);
            }}
            onEditHabit={(h) => {
              setEditingHabit(h);
              setHabitModalOpen(true);
            }}
            onDeleteHabit={async (h) => {
              if (window.confirm(`Eliminare l'abitudine "${h.name}" e tutto il suo storico?`)) {
                await deleteHabitCascade(h.id);
                if (detailHabitId === h.id) setDetailHabitId(null);
                showToast({ message: `Abitudine "${h.name}" eliminata` });
              }
            }}
            onOpenDetail={(h) => setDetailHabitId(h.id)}
            onOpenNote={(habit, date, note) => setHabitNotePrompt({ habit, date, note })}
          />
        );
      case 'filters-labels':
        return (
          <FiltersLabelsView
            mode="overview"
            tasks={tasks}
            projects={projects}
            labels={labels}
            filters={filters}
            subtaskStatsByParent={subtaskStatsByParent}
            onSelectView={setActiveView}
            onToggleComplete={handleToggleComplete}
            onOpenDetail={(t) => setDetailTaskId(t.id)}
            onDeleteTask={handleDeleteTask}
          />
        );
      case 'filter':
        return (
          <FiltersLabelsView
            mode="filter"
            selectedFilterId={activeView.filterId}
            tasks={tasks}
            projects={projects}
            labels={labels}
            filters={filters}
            subtaskStatsByParent={subtaskStatsByParent}
            onSelectView={setActiveView}
            onToggleComplete={handleToggleComplete}
            onOpenDetail={(t) => setDetailTaskId(t.id)}
            onDeleteTask={handleDeleteTask}
          />
        );
      case 'label':
        return (
          <FiltersLabelsView
            mode="label"
            selectedLabelId={activeView.labelId}
            tasks={tasks}
            projects={projects}
            labels={labels}
            filters={filters}
            subtaskStatsByParent={subtaskStatsByParent}
            onSelectView={setActiveView}
            onToggleComplete={handleToggleComplete}
            onOpenDetail={(t) => setDetailTaskId(t.id)}
            onDeleteTask={handleDeleteTask}
          />
        );
      case 'completed':
        return (
          <CompletedView
            tasks={tasks}
            projects={projects}
            labels={labels}
            onToggleComplete={handleToggleComplete}
            onOpenDetail={(t) => setDetailTaskId(t.id)}
            onDelete={handleDeleteTask}
          />
        );
      case 'project': {
        const proj = projects.find((p) => p.id === activeView.projectId);
        if (!proj) {
          return (
            <div className="mx-auto max-w-3xl px-6 py-10 text-sm text-[#777777]">
              Progetto non trovato.
            </div>
          );
        }
        return (
          <ProjectView
            project={proj}
            tasks={tasks}
            projects={projects}
            sections={sections}
            labels={labels}
            subtaskStatsByParent={subtaskStatsByParent}
            canShare={Boolean(user)}
            onShareProject={(p) => setShareProjectId(p.id)}
            onLeaveProject={(p) => void handleLeaveSharedProject(p)}
            onCreateTask={handleCreateTask}
            onUpdateTask={handleUpdateTask}
            onToggleComplete={handleToggleComplete}
            onOpenDetail={(t) => setDetailTaskId(t.id)}
            onDeleteTask={handleDeleteTask}
          />
        );
      }
    }
  };

  const hasOpenModal =
    quickAddOpen ||
    searchOpen ||
    modeSwitcherOpen ||
    settingsOpen ||
    accountOpen ||
    adminOpen ||
    joinProjectOpen ||
    Boolean(shareProjectId) ||
    projectModalOpen ||
    folderModalOpen ||
    habitModalOpen ||
    Boolean(detailHabitId) ||
    Boolean(habitNotePrompt) ||
    Boolean(detailTaskId);

  return (
    <div className="flex h-[100dvh] w-screen overflow-hidden bg-white text-[#202020] dark:bg-[#1E1E1E] dark:text-[#EDEDED]">
      <Sidebar
        isOpen={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
        onToggleCollapse={() => setSidebarOpen(false)}
        activeView={activeView}
        onSelectView={setActiveView}
        onOpenQuickAdd={openQuickAddDefault}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenAccount={() => setAccountOpen(true)}
        onOpenAdmin={() => setAdminOpen(true)}
        onCreateProject={() => {
          setEditingProject(null);
          setDefaultProjectFolderId(null);
          setProjectModalOpen(true);
        }}
        onCreateProjectInFolder={(folderId) => {
          setEditingProject(null);
          setDefaultProjectFolderId(folderId);
          setProjectModalOpen(true);
        }}
        onEditProject={(proj) => {
          setEditingProject(proj);
          setDefaultProjectFolderId(proj.folderId ?? null);
          setProjectModalOpen(true);
        }}
        onDeleteProject={async (proj) => {
          if (window.confirm(`Eliminare il progetto "${proj.name}" e tutte le sue attività?`)) {
            await deleteProjectCascade(proj.id);
            if (activeView.type === 'project' && activeView.projectId === proj.id) {
              setActiveView({ type: 'today' });
            }
            showToast({ message: `Progetto "${proj.name}" eliminato` });
          }
        }}
        onToggleFavoriteProject={async (proj) => {
          await updateProject(proj.id, { isFavorite: !proj.isFavorite });
        }}
        onMoveProjectToFolder={async (proj, folderId) => {
          await updateProject(proj.id, { folderId });
        }}
        onCreateFolder={() => {
          setEditingFolder(null);
          setFolderModalOpen(true);
        }}
        onEditFolder={(folder) => {
          setEditingFolder(folder);
          setFolderModalOpen(true);
        }}
        onDeleteFolder={async (folder) => {
          if (window.confirm(`Eliminare la cartella "${folder.name}"? I progetti al suo interno resteranno disponibili.`)) {
            await deleteFolder(folder.id);
            showToast({ message: `Cartella "${folder.name}" eliminata` });
          }
        }}
        onToggleFolderCollapse={async (folder) => {
          await updateFolder(folder.id, { collapsed: !folder.collapsed });
        }}
        onShareProject={(proj) => setShareProjectId(proj.id)}
        onLeaveProject={(proj) => void handleLeaveSharedProject(proj)}
        onOpenJoinProject={() => setJoinProjectOpen(true)}
        projects={projects}
        folders={folders}
        labels={labels}
        filters={filters}
        habitsTodayStats={habitsTodayStats}
        counts={counts}
        hasSampleData={hasSampleData}
        onClearSampleData={async () => {
          await clearSampleData();
          if (activeView.type === 'project' && activeView.projectId === 'sample-project-welcome') {
            setActiveView({ type: 'today' });
          }
          showToast({ message: 'Dati di esempio rimossi' });
        }}
        canInstallPwa={canInstall}
        onInstallPwa={promptInstall}
        theme={theme}
        onCycleTheme={cycleTheme}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar: compatta su mobile con titolo vista + cerca; su desktop solo toggle sidebar */}
        <header className="flex min-h-12 shrink-0 items-center justify-between border-b border-[#F0F0F0] bg-white px-4 pt-[env(safe-area-inset-top)] md:border-b-0 md:bg-transparent md:px-4 md:pt-0 dark:border-[#2A2A2A] dark:bg-[#1E1E1E] md:dark:bg-transparent">
          <div className="flex min-w-0 items-center gap-2">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="hidden rounded-lg p-1.5 text-[#555555] hover:bg-[#F2F2F2] md:inline-flex dark:text-[#BBBBBB] dark:hover:bg-[#2C2C2C]"
                aria-label="Apri barra laterale"
              >
                <PanelLeftOpen className="h-5 w-5" />
              </button>
            )}

            <div className="flex min-w-0 items-center gap-2 md:hidden">
              {mobileHeader.showBack && (
                <button
                  type="button"
                  onClick={() => setActiveView({ type: 'filters-labels' })}
                  className="-ml-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#555555] active:bg-[#F2F2F2] dark:text-[#BBBBBB] dark:active:bg-[#2C2C2C]"
                  aria-label="Indietro"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
              )}
              {mobileHeader.projectColor && (
                <Hash
                  className="h-5 w-5 shrink-0"
                  style={{ color: mobileHeader.projectColor }}
                />
              )}
              <span className="truncate text-[17px] font-bold tracking-tight">
                {mobileHeader.title}
              </span>
            </div>
          </div>

          <div className="flex items-center md:hidden">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="-mr-2 flex h-10 w-10 items-center justify-center rounded-full text-[#555555] active:bg-[#F2F2F2] dark:text-[#BBBBBB] dark:active:bg-[#2C2C2C]"
              aria-label="Cerca"
            >
              <Search className="h-5 w-5" />
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto pb-[calc(84px+env(safe-area-inset-bottom))] md:pb-0">
          {renderMainView()}
        </main>
      </div>

      <MobileBottomNav
        activeView={activeView}
        sidebarOpen={sidebarOpen}
        hideFab={sidebarOpen || hasOpenModal}
        counts={counts}
        onSelectView={(view) => {
          setActiveView(view);
          setSidebarOpen(false);
        }}
        onOpenBrowse={() => setSidebarOpen(true)}
        onOpenQuickAdd={openQuickAddDefault}
      />

      {/* Modali globali */}
      <QuickAddModal
        isOpen={quickAddOpen}
        projects={projects}
        sections={sections}
        labels={labels}
        defaultProjectId={defaultQuickAddProjectId}
        defaultDueDate={
          quickAddDueDateOverride !== undefined ? quickAddDueDateOverride : defaultQuickAddDueDate
        }
        defaultDueTime={quickAddDueTimeOverride}
        onCreateTask={handleCreateTask}
        onClose={() => {
          setQuickAddOpen(false);
          setQuickAddDueDateOverride(undefined);
          setQuickAddDueTimeOverride(null);
        }}
      />

      <TaskDetailModal
        task={detailTask}
        allTasks={tasks}
        projects={projects}
        sections={sections}
        labels={labels}
        onToggleComplete={handleToggleComplete}
        onDeleteTask={handleDeleteTask}
        onSelectTask={(t) => setDetailTaskId(t.id)}
        onClose={() => setDetailTaskId(null)}
      />

      <SearchModal
        isOpen={searchOpen}
        tasks={tasks}
        projects={projects}
        labels={labels}
        onToggleComplete={handleToggleComplete}
        onSelectTask={(t) => setDetailTaskId(t.id)}
        onSelectView={setActiveView}
        onClose={() => setSearchOpen(false)}
      />

      <ProjectModal
        isOpen={projectModalOpen}
        editingProject={editingProject}
        folders={folders}
        defaultFolderId={defaultProjectFolderId}
        onSave={async (data) => {
          if (editingProject) {
            await updateProject(editingProject.id, data);
          } else {
            const created = await createProject(data);
            setActiveView({ type: 'project', projectId: created.id });
          }
        }}
        onClose={() => setProjectModalOpen(false)}
      />

      <FolderModal
        isOpen={folderModalOpen}
        editingFolder={editingFolder}
        onSave={async (data) => {
          if (editingFolder) {
            await updateFolder(editingFolder.id, data);
          } else {
            await createFolder(data);
          }
        }}
        onClose={() => setFolderModalOpen(false)}
      />

      <HabitModal
        isOpen={habitModalOpen}
        editingHabit={editingHabit}
        onSave={async (data) => {
          if (editingHabit) {
            await updateHabit(editingHabit.id, data);
          } else {
            await createHabit(data);
          }
        }}
        onClose={() => setHabitModalOpen(false)}
      />

      <HabitDetailModal
        habit={detailHabit}
        checkIns={habitCheckIns}
        onEdit={(h) => {
          setEditingHabit(h);
          setHabitModalOpen(true);
        }}
        onDelete={async (h) => {
          if (window.confirm(`Eliminare l'abitudine "${h.name}" e tutto il suo storico?`)) {
            await deleteHabitCascade(h.id);
            setDetailHabitId(null);
            showToast({ message: `Abitudine "${h.name}" eliminata` });
          }
        }}
        onOpenNote={(habit, date, note) => setHabitNotePrompt({ habit, date, note })}
        onClose={() => setDetailHabitId(null)}
      />

      <HabitNoteModal
        isOpen={Boolean(habitNotePrompt)}
        habit={habitNotePrompt?.habit ?? null}
        date={habitNotePrompt?.date ?? getTodayISO()}
        initialNote={habitNotePrompt?.note ?? ''}
        onSave={async (note) => {
          if (!habitNotePrompt) return;
          await upsertHabitCheckIn(habitNotePrompt.habit, habitNotePrompt.date, { note });
          showToast({ message: 'Nota salvata nel diario' });
        }}
        onClose={() => setHabitNotePrompt(null)}
      />

      <ModeSwitcherModal
        isOpen={modeSwitcherOpen}
        projects={projects}
        onSelectView={setActiveView}
        onOpenPomodoro={() => setPomodoroOpen(true)}
        onClose={() => setModeSwitcherOpen(false)}
      />

      <SettingsModal
        isOpen={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
        onOpenAccount={() => setAccountOpen(true)}
        onOpenAdmin={() => setAdminOpen(true)}
      />

      <AccountModal
        isOpen={accountOpen}
        onClose={() => setAccountOpen(false)}
        onOpenAdmin={() => setAdminOpen(true)}
      />

      <AdminModal
        isOpen={adminOpen}
        onClose={() => setAdminOpen(false)}
      />

      <ShareProjectModal
        project={shareProject}
        onClose={() => setShareProjectId(null)}
        onSharesChanged={() => void syncNow()}
      />

      <JoinProjectModal
        isOpen={joinProjectOpen}
        onClose={() => setJoinProjectOpen(false)}
        onJoined={(projectId) => setActiveView({ type: 'project', projectId })}
      />

      <PomodoroWidget
        tasks={tasks}
        projects={projects}
        habits={habits}
        onToggleComplete={handleToggleComplete}
      />

      <BulkActionBar tasks={tasks} projects={projects} />
    </div>
  );
};

export function App() {
  return (
    <ToastProvider>
      <ContextMenuProvider>
        <TaskSelectionProvider>
          <PomodoroProvider>
            <AuthSyncProvider>
              <MainShell />
            </AuthSyncProvider>
          </PomodoroProvider>
        </TaskSelectionProvider>
      </ContextMenuProvider>
    </ToastProvider>
  );
}

export default App;
