import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, ArrowLeft, CloudOff, Hash, PanelLeftOpen, RefreshCw, Search } from 'lucide-react';
import {
  bulkDeleteProjectsCascade,
  bulkUpdateProjects,
  createFolder,
  createHabit,
  createProject,
  createTask,
  db,
  deleteFolder,
  deleteHabitCascade,
  deleteProjectCascade,
  deleteTaskWithSubtasks,
  removeSharedFolderLocally,
  removeSharedProjectLocally,
  reorderFolders,
  reorderProjects,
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
import { ContextMenuProvider, useContextMenu } from './context/ContextMenuContext';
import { PomodoroProvider, usePomodoro } from './context/PomodoroContext';
import { TaskSelectionProvider, useTaskSelection } from './context/TaskSelectionContext';
import { useToast, ToastProvider } from './context/ToastContext';
import { useBackNavigation } from './hooks/useBackNavigation';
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
import {
  isSameView,
  isSecondaryMobileView,
  popViewHistory,
  pushViewHistory,
} from './utils/navigationHistory';
import { setSoundEnabledCache } from './utils/soundEffects';
import type { TaskComposerValues } from './components/InlineTaskEditor';
import { AccountModal } from './components/AccountModal';
import { AdminModal } from './components/AdminModal';
import { BulkActionBar } from './components/BulkActionBar';
import { CalendarView } from './components/CalendarView';
import { CompletedView } from './components/CompletedView';
import { EisenhowerView } from './components/EisenhowerView';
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
import { ShortcutsModal } from './components/ShortcutsModal';
import { ShareFolderModal } from './components/ShareFolderModal';
import { ShareProjectModal } from './components/ShareProjectModal';
import { Sidebar } from './components/Sidebar';
import { TaskDetailModal } from './components/TaskDetailModal';
import { TodayView } from './components/TodayView';
import { UpcomingView } from './components/UpcomingView';

const MainShell: React.FC = () => {
  const { showToast } = useToast();
  const { user, authLoading, isOnline, syncStatus, pendingCount, syncNow, setActiveProjectRoom } = useAuthSync();
  const { isOpen: contextMenuOpen, closeContextMenu } = useContextMenu();
  const { panelOpen: pomodoroOpen, setPanelOpen: setPomodoroOpen, setHabitAutoLogHandler } = usePomodoro();
  const { selectionCount: taskSelectionCount, clearSelection: clearTaskSelection } = useTaskSelection();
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
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 768);
  const [activeView, setActiveView] = useState<ViewSelection>({ type: 'today' });
  const [viewStack, setViewStack] = useState<ViewSelection[]>([]);
  const mainScrollRef = useRef<HTMLElement | null>(null);

  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddDueDateOverride, setQuickAddDueDateOverride] = useState<string | null | undefined>(
    undefined
  );
  const [quickAddDueTimeOverride, setQuickAddDueTimeOverride] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [modeSwitcherOpen, setModeSwitcherOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [joinProjectOpen, setJoinProjectOpen] = useState(false);
  const [shareProjectId, setShareProjectId] = useState<string | null>(null);
  const [shareFolderId, setShareFolderId] = useState<string | null>(null);
  const [selectedProjectIds, setSelectedProjectIds] = useState<Set<string>>(() => new Set());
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
  const [taskDetailHistory, setTaskDetailHistory] = useState<string[]>([]);

  useEffect(() => {
    const onResize = () => setIsMobileViewport(window.innerWidth < 768);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const applyNavigationUrl = useCallback(
    (rawUrl: string) => {
      if (typeof window === 'undefined') return;
      try {
        const url = new URL(rawUrl, window.location.origin);
        const action = url.searchParams.get('action');
        const viewParam = url.searchParams.get('view');
        if (!action && !viewParam) return;

        if (
          viewParam === 'today' ||
          viewParam === 'inbox' ||
          viewParam === 'upcoming' ||
          viewParam === 'habits' ||
          viewParam === 'calendar'
        ) {
          setActiveView({ type: viewParam });
        }
        if (action === 'quick-add') {
          setQuickAddOpen(true);
        } else if (action === 'pomodoro') {
          setPomodoroOpen(true);
        }

        const current = new URL(window.location.href);
        current.searchParams.delete('action');
        current.searchParams.delete('view');
        window.history.replaceState({}, '', current.pathname + current.search + current.hash);
      } catch {
        // Ignore malformed navigation URLs
      }
    },
    [setPomodoroOpen]
  );

  // Handle PWA shortcut query parameters (?action=quick-add|pomodoro, ?view=...)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    applyNavigationUrl(window.location.href);
  }, [applyNavigationUrl]);

  // Handle notificationclick navigation messages from the Service Worker
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      if (
        event.data &&
        typeof event.data === 'object' &&
        (event.data as { type?: string }).type === 'TASKFLOW_NAVIGATE' &&
        typeof (event.data as { url?: unknown }).url === 'string'
      ) {
        applyNavigationUrl((event.data as { url: string }).url);
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [applyNavigationUrl]);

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

  useEffect(() => {
    if (settings) {
      setSoundEnabledCache(settings.soundEnabled !== false);
    }
  }, [settings]);

  const navigateToView = useCallback(
    (nextView: ViewSelection) => {
      if (isSameView(activeView, nextView)) {
        mainScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      setViewStack((prev) => pushViewHistory(prev, activeView, nextView));
      setActiveView(nextView);
    },
    [activeView]
  );

  const navigateBackView = useCallback(() => {
    setViewStack((prev) => {
      const { nextView, nextStack } = popViewHistory(prev, activeView);
      setActiveView(nextView);
      return nextStack;
    });
  }, [activeView]);

  const openTaskDetail = useCallback(
    (task: Task) => {
      setDetailTaskId((prevId) => {
        if (prevId && prevId !== task.id) {
          setTaskDetailHistory((hist) => [...hist, prevId]);
        }
        return task.id;
      });
    },
    []
  );

  const closeTaskDetail = useCallback(() => {
    setDetailTaskId(null);
    setTaskDetailHistory([]);
  }, []);

  useEffect(() => {
    mainScrollRef.current?.scrollTo({ top: 0 });
  }, [activeView]);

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

  const shareFolder = useMemo(
    () => (shareFolderId ? folders.find((f) => f.id === shareFolderId) ?? null : null),
    [shareFolderId, folders]
  );

  const shareFolderProjects = useMemo(
    () => (shareFolderId ? projects.filter((p) => p.folderId === shareFolderId) : []),
    [shareFolderId, projects]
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

  const hasOpenModal =
    quickAddOpen ||
    searchOpen ||
    modeSwitcherOpen ||
    settingsOpen ||
    accountOpen ||
    adminOpen ||
    joinProjectOpen ||
    Boolean(shareProjectId) ||
    Boolean(shareFolderId) ||
    projectModalOpen ||
    folderModalOpen ||
    habitModalOpen ||
    Boolean(detailHabitId) ||
    Boolean(habitNotePrompt) ||
    Boolean(detailTaskId) ||
    pomodoroOpen;

  const popTopmostLayer = useCallback(() => {
    if (contextMenuOpen) {
      closeContextMenu();
      return;
    }
    if (habitNotePrompt) {
      setHabitNotePrompt(null);
      return;
    }
    if (habitModalOpen) {
      setHabitModalOpen(false);
      return;
    }
    if (adminOpen) {
      setAdminOpen(false);
      return;
    }
    if (shareProjectId) {
      setShareProjectId(null);
      return;
    }
    if (shareFolderId) {
      setShareFolderId(null);
      return;
    }
    if (joinProjectOpen) {
      setJoinProjectOpen(false);
      return;
    }
    if (projectModalOpen) {
      setProjectModalOpen(false);
      return;
    }
    if (folderModalOpen) {
      setFolderModalOpen(false);
      return;
    }
    if (accountOpen) {
      if (!user?.mustChangePassword) {
        setAccountOpen(false);
      }
      return;
    }
    if (settingsOpen) {
      setSettingsOpen(false);
      return;
    }
    if (helpOpen) {
      setHelpOpen(false);
      return;
    }
    if (detailTaskId) {
      if (taskDetailHistory.length > 0) {
        const prevTaskId = taskDetailHistory[taskDetailHistory.length - 1];
        setTaskDetailHistory((hist) => hist.slice(0, -1));
        setDetailTaskId(prevTaskId);
      } else {
        setDetailTaskId(null);
      }
      return;
    }
    if (detailHabitId) {
      setDetailHabitId(null);
      return;
    }
    if (pomodoroOpen) {
      setPomodoroOpen(false);
      return;
    }
    if (quickAddOpen) {
      setQuickAddOpen(false);
      setQuickAddDueDateOverride(undefined);
      setQuickAddDueTimeOverride(null);
      return;
    }
    if (searchOpen) {
      setSearchOpen(false);
      return;
    }
    if (modeSwitcherOpen) {
      setModeSwitcherOpen(false);
      return;
    }
    if (taskSelectionCount > 0) {
      clearTaskSelection();
      return;
    }
    if (selectedProjectIds.size > 0) {
      setSelectedProjectIds(new Set());
      return;
    }
    if (isMobileViewport && sidebarOpen) {
      setSidebarOpen(false);
      return;
    }
    if (viewStack.length > 0 || activeView.type !== 'today') {
      navigateBackView();
      return;
    }
    if (publicShareToken) {
      setPublicShareToken(null);
      if (typeof window !== 'undefined' && window.location.search.includes('share=')) {
        const url = new URL(window.location.href);
        url.searchParams.delete('share');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      }
    }
  }, [
    accountOpen,
    activeView.type,
    adminOpen,
    clearTaskSelection,
    closeContextMenu,
    contextMenuOpen,
    detailHabitId,
    detailTaskId,
    folderModalOpen,
    habitModalOpen,
    habitNotePrompt,
    isMobileViewport,
    joinProjectOpen,
    modeSwitcherOpen,
    navigateBackView,
    pomodoroOpen,
    projectModalOpen,
    publicShareToken,
    quickAddOpen,
    searchOpen,
    selectedProjectIds.size,
    setPomodoroOpen,
    settingsOpen,
    helpOpen,
    shareFolderId,
    shareProjectId,
    sidebarOpen,
    taskDetailHistory,
    taskSelectionCount,
    user?.mustChangePassword,
    viewStack.length,
  ]);

  const backDepth =
    (contextMenuOpen ? 1 : 0) +
    (habitNotePrompt ? 1 : 0) +
    (habitModalOpen ? 1 : 0) +
    (adminOpen ? 1 : 0) +
    (shareProjectId ? 1 : 0) +
    (shareFolderId ? 1 : 0) +
    (joinProjectOpen ? 1 : 0) +
    (projectModalOpen ? 1 : 0) +
    (folderModalOpen ? 1 : 0) +
    (accountOpen && !user?.mustChangePassword ? 1 : 0) +
    (settingsOpen ? 1 : 0) +
    (helpOpen ? 1 : 0) +
    (detailTaskId ? 1 + taskDetailHistory.length : 0) +
    (detailHabitId ? 1 : 0) +
    (pomodoroOpen ? 1 : 0) +
    (quickAddOpen ? 1 : 0) +
    (searchOpen ? 1 : 0) +
    (modeSwitcherOpen ? 1 : 0) +
    (taskSelectionCount > 0 ? 1 : 0) +
    (selectedProjectIds.size > 0 ? 1 : 0) +
    (isMobileViewport && sidebarOpen ? 1 : 0) +
    (viewStack.length > 0 ? viewStack.length : activeView.type !== 'today' ? 1 : 0) +
    (publicShareToken ? 1 : 0);

  useBackNavigation(backDepth, popTopmostLayer);

  const handleEscape = useCallback(() => {
    popTopmostLayer();
  }, [popTopmostLayer]);

  useKeyboardShortcuts({
    onQuickAdd: openQuickAddDefault,
    onSearch: () => setSearchOpen(true),
    onModeSwitcher: () => setModeSwitcherOpen(true),
    onHelp: () => setHelpOpen((prev) => !prev),
    onEscape: handleEscape,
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
      assignedToUserId: values.assignedToUserId ?? null,
      assignedToUsername: values.assignedToUsername ?? null,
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
      ...(values.assignedToUserId !== undefined
        ? {
            assignedToUserId: values.assignedToUserId,
            assignedToUsername: values.assignedToUsername ?? null,
          }
        : {}),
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

  useEffect(() => {
    if (!user || activeView.type !== 'project') {
      setActiveProjectRoom(null);
      return;
    }
    const proj = projects.find((p) => p.id === activeView.projectId);
    const isCollaborative = Boolean(
      proj && ((proj.shareRole && proj.shareRole !== 'owner') || (proj.sharedCount ?? 0) > 0)
    );
    if (isCollaborative && proj) {
      setActiveProjectRoom({
        ownerId: proj.ownerId ?? user.id,
        projectId: proj.id,
      });
    } else {
      setActiveProjectRoom(null);
    }
  }, [activeView, projects, setActiveProjectRoom, user]);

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

  const handleLeaveSharedFolder = async (folder: ProjectFolder) => {
    if (!folder.ownerId) return;
    if (!window.confirm(`Lasciare la cartella condivisa "${folder.name}"?`)) return;
    try {
      await api.leaveSharedFolder(folder.id, folder.ownerId);
      const childIds = new Set(
        projects.filter((p) => p.folderId === folder.id && p.shareRole && p.shareRole !== 'owner').map((p) => p.id)
      );
      await removeSharedFolderLocally(folder.id);
      if (activeView.type === 'project' && childIds.has(activeView.projectId)) {
        setActiveView({ type: 'today' });
      }
      showToast({ message: `Hai lasciato la cartella "${folder.name}"` });
    } catch (err) {
      showToast({
        message: err instanceof Error ? err.message : 'Errore nel lasciare la cartella',
      });
    }
  };

  const toggleSelectProject = (projectId: string) => {
    setSelectedProjectIds((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  };

  const handleBulkMoveProjectsToFolder = async (projectIds: string[], folderId: string | null) => {
    const count = await bulkUpdateProjects(projectIds, { folderId });
    setSelectedProjectIds(new Set());
    if (count > 0) {
      showToast({
        message: folderId
          ? `${count} progetti spostati nella cartella`
          : `${count} progetti rimossi dalla cartella`,
      });
    }
  };

  const handleBulkToggleFavoriteProjects = async (projectIds: string[]) => {
    const selected = projects.filter((p) => projectIds.includes(p.id));
    if (selected.length === 0) return;
    const allFav = selected.every((p) => p.isFavorite);
    const count = await bulkUpdateProjects(projectIds, { isFavorite: !allFav });
    setSelectedProjectIds(new Set());
    if (count > 0) {
      showToast({
        message: allFav
          ? `${count} progetti rimossi dai preferiti`
          : `${count} progetti aggiunti ai preferiti`,
      });
    }
  };

  const handleBulkDeleteProjects = async (projectIds: string[]) => {
    if (projectIds.length === 0) return;
    if (!window.confirm(`Eliminare ${projectIds.length} progetti selezionati e tutte le relative attività?`)) {
      return;
    }
    const deletedCount = await bulkDeleteProjectsCascade(projectIds);
    if (activeView.type === 'project' && projectIds.includes(activeView.projectId)) {
      setActiveView({ type: 'today' });
    }
    setSelectedProjectIds(new Set());
    if (deletedCount > 0) {
      showToast({ message: `${deletedCount} progetti eliminati` });
    }
  };

  const mobileHeader = useMemo(() => {
    const showBack = isSecondaryMobileView(activeView);
    switch (activeView.type) {
      case 'today':
        return { title: 'Oggi', showBack };
      case 'inbox':
        return { title: 'Inbox', showBack };
      case 'upcoming':
        return { title: 'Prossimi', showBack };
      case 'calendar':
        return { title: 'Calendario', showBack };
      case 'eisenhower':
        return { title: 'Matrice Eisenhower', showBack };
      case 'habits':
        return { title: 'Abitudini', showBack };
      case 'filters-labels':
        return { title: 'Filtri ed etichette', showBack };
      case 'completed':
        return { title: 'Completati', showBack };
      case 'project': {
        const proj = projects.find((p) => p.id === activeView.projectId);
        return {
          title: proj?.name ?? 'Progetto',
          projectColor: proj?.color,
          projectEmoji: proj?.emoji ?? null,
          showBack,
        };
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
            onOpenDetail={openTaskDetail}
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
            onOpenDetail={openTaskDetail}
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
            onOpenDetail={openTaskDetail}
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
            onOpenDetail={openTaskDetail}
            onQuickAddAtSlot={(dueDate, dueTime) => {
              setQuickAddDueDateOverride(dueDate);
              setQuickAddDueTimeOverride(dueTime);
              setQuickAddOpen(true);
            }}
          />
        );
      case 'eisenhower':
        return (
          <EisenhowerView
            tasks={tasks}
            projects={projects}
            sections={sections}
            labels={labels}
            onCreateTask={handleCreateTask}
            onToggleComplete={handleToggleComplete}
            onOpenDetail={openTaskDetail}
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
            onSelectView={navigateToView}
            onToggleComplete={handleToggleComplete}
            onOpenDetail={openTaskDetail}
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
            onSelectView={navigateToView}
            onToggleComplete={handleToggleComplete}
            onOpenDetail={openTaskDetail}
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
            onSelectView={navigateToView}
            onToggleComplete={handleToggleComplete}
            onOpenDetail={openTaskDetail}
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
            onOpenDetail={openTaskDetail}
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
            onOpenDetail={openTaskDetail}
            onDeleteTask={handleDeleteTask}
          />
        );
      }
    }
  };

  return (
    <div className="flex h-[100dvh] w-screen overflow-hidden bg-white text-[#202020] dark:bg-[#1E1E1E] dark:text-[#EDEDED]">
      <Sidebar
        isOpen={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
        onToggleCollapse={() => setSidebarOpen(false)}
        activeView={activeView}
        onSelectView={navigateToView}
        onOpenQuickAdd={openQuickAddDefault}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onOpenHelp={() => setHelpOpen(true)}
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
        onReorderProjects={reorderProjects}
        onReorderFolders={reorderFolders}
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
        onShareFolder={(folder) => setShareFolderId(folder.id)}
        onLeaveFolder={(folder) => void handleLeaveSharedFolder(folder)}
        onShareProject={(proj) => setShareProjectId(proj.id)}
        onLeaveProject={(proj) => void handleLeaveSharedProject(proj)}
        onOpenJoinProject={() => setJoinProjectOpen(true)}
        selectedProjectIds={selectedProjectIds}
        onToggleSelectProject={toggleSelectProject}
        onClearProjectSelection={() => setSelectedProjectIds(new Set())}
        onBulkMoveProjectsToFolder={handleBulkMoveProjectsToFolder}
        onBulkToggleFavoriteProjects={handleBulkToggleFavoriteProjects}
        onBulkDeleteProjects={handleBulkDeleteProjects}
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
        <header className="flex min-h-14 shrink-0 items-center justify-between border-b border-[#F0F0F0] bg-white px-4 pt-[env(safe-area-inset-top)] md:min-h-12 md:border-b-0 md:bg-transparent md:px-4 md:pt-0 dark:border-[#2A2A2A] dark:bg-[#1E1E1E] md:dark:bg-transparent">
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
                  onClick={navigateBackView}
                  className="-ml-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#555555] active:bg-[#F2F2F2] dark:text-[#BBBBBB] dark:active:bg-[#2C2C2C]"
                  aria-label="Indietro"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
              )}
              {mobileHeader.projectEmoji ? (
                <span className="shrink-0 text-xl leading-none">{mobileHeader.projectEmoji}</span>
              ) : (
                mobileHeader.projectColor && (
                  <Hash
                    className="h-5 w-5 shrink-0"
                    style={{ color: mobileHeader.projectColor }}
                  />
                )
              )}
              <span className="truncate text-[19px] font-bold tracking-tight">
                {mobileHeader.title}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1 md:hidden">
            {(!isOnline || syncStatus === 'offline') && (
              <button
                type="button"
                onClick={() => (user ? setAccountOpen(true) : setSettingsOpen(true))}
                className="inline-flex items-center gap-1 rounded-full bg-[#EB8909]/15 px-2.5 py-1 text-[11px] font-semibold text-[#AD6200] active:opacity-80 dark:text-[#FFB84D]"
                title="Modalità offline attiva"
              >
                <CloudOff className="h-3.5 w-3.5" />
                <span>Offline</span>
                {pendingCount > 0 && (
                  <span className="rounded-full bg-[#EB8909] px-1.5 text-[10px] font-bold text-white">
                    {pendingCount}
                  </span>
                )}
              </button>
            )}
            {isOnline && user && syncStatus === 'syncing' && (
              <span
                className="inline-flex items-center gap-1 rounded-full bg-[#246FE0]/10 px-2 py-1 text-[11px] font-semibold text-[#246FE0] dark:text-[#6EA8FF]"
                aria-label="Sincronizzazione in corso"
              >
                <RefreshCw className="h-3 w-3 animate-spin" />
              </span>
            )}
            {isOnline && syncStatus === 'error' && (
              <button
                type="button"
                onClick={() => (user ? void syncNow() : setAccountOpen(true))}
                className="inline-flex items-center gap-1 rounded-full bg-[#D1453B]/12 px-2.5 py-1 text-[11px] font-semibold text-[#D1453B] dark:text-[#FF7A6E]"
                title="Errore sincronizzazione · Tocca per riprovare"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                <span>Sync</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="-mr-2 flex h-11 w-11 items-center justify-center rounded-full text-[#555555] active:bg-[#F2F2F2] dark:text-[#BBBBBB] dark:active:bg-[#2C2C2C]"
              aria-label="Cerca"
            >
              <Search className="h-5.5 w-5.5" />
            </button>
          </div>
        </header>

        <main
          ref={mainScrollRef}
          className="flex-1 overflow-y-auto overscroll-contain pb-[calc(92px+env(safe-area-inset-bottom))] md:pb-0"
        >
          {renderMainView()}
        </main>
      </div>

      <MobileBottomNav
        activeView={activeView}
        sidebarOpen={sidebarOpen}
        hideFab={sidebarOpen || hasOpenModal || taskSelectionCount > 0}
        counts={counts}
        onSelectView={(view) => {
          navigateToView(view);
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
        onSelectTask={openTaskDetail}
        onClose={closeTaskDetail}
      />

      <SearchModal
        isOpen={searchOpen}
        tasks={tasks}
        projects={projects}
        labels={labels}
        onToggleComplete={handleToggleComplete}
        onSelectTask={openTaskDetail}
        onSelectView={navigateToView}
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
        onSelectView={navigateToView}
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

      <ShortcutsModal
        isOpen={helpOpen}
        onClose={() => setHelpOpen(false)}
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

      <ShareFolderModal
        folder={shareFolder}
        folderProjects={shareFolderProjects}
        onClose={() => setShareFolderId(null)}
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

      <BulkActionBar
        tasks={tasks}
        projects={projects}
        onOpenDetail={openTaskDetail}
      />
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
