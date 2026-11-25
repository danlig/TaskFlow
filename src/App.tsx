import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Menu, PanelLeftOpen, Plus, Search } from 'lucide-react';
import {
  createProject,
  createTask,
  db,
  deleteProjectCascade,
  deleteTaskWithSubtasks,
  rescheduleOverdueToToday,
  restoreTasks,
  toggleTaskCompletion,
  undoToggleCompletion,
  updateProject,
  updateTask,
} from './db/database';
import { clearSampleData, ensureInitialized } from './db/seed';
import { useToast, ToastProvider } from './context/ToastContext';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { usePwaInstall } from './hooks/usePwaInstall';
import { useTaskNotifications } from './hooks/useTaskNotifications';
import { useTheme } from './hooks/useTheme';
import { INBOX_PROJECT_ID, type Project, type Task, type ViewSelection } from './types/todo';
import { addDaysISO, getTodayISO } from './utils/dateUtils';
import type { TaskComposerValues } from './components/InlineTaskEditor';
import { CompletedView } from './components/CompletedView';
import { FiltersLabelsView } from './components/FiltersLabelsView';
import { InboxView } from './components/InboxView';
import { ProjectModal } from './components/ProjectModal';
import { ProjectView } from './components/ProjectView';
import { QuickAddModal } from './components/QuickAddModal';
import { SearchModal } from './components/SearchModal';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { TaskDetailModal } from './components/TaskDetailModal';
import { TodayView } from './components/TodayView';
import { UpcomingView } from './components/UpcomingView';

const MainShell: React.FC = () => {
  const { showToast } = useToast();
  const { theme, cycleTheme } = useTheme();
  const { canInstall, promptInstall } = usePwaInstall();
  useTaskNotifications();

  const [ready, setReady] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => window.innerWidth >= 768);
  const [activeView, setActiveView] = useState<ViewSelection>({ type: 'today' });

  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null);

  useEffect(() => {
    void ensureInitialized().then(() => setReady(true));
  }, []);

  const projects = useLiveQuery(() => db.projects.orderBy('order').toArray(), []) ?? [];
  const sections = useLiveQuery(() => db.sections.orderBy('order').toArray(), []) ?? [];
  const tasks = useLiveQuery(() => db.tasks.toArray(), []) ?? [];
  const labels = useLiveQuery(() => db.labels.orderBy('order').toArray(), []) ?? [];
  const filters = useLiveQuery(() => db.filters.orderBy('order').toArray(), []) ?? [];
  const settings = useLiveQuery(() => db.settings.get('default'), []);

  const detailTask = useMemo(
    () => (detailTaskId ? tasks.find((t) => t.id === detailTaskId) ?? null : null),
    [detailTaskId, tasks]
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

  const closeAllModals = useCallback(() => {
    setQuickAddOpen(false);
    setSearchOpen(false);
    setSettingsOpen(false);
    setProjectModalOpen(false);
    setDetailTaskId(null);
  }, []);

  useKeyboardShortcuts({
    onQuickAdd: () => setQuickAddOpen(true),
    onSearch: () => setSearchOpen(true),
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
      onUndo: async () => {
        await db.transaction('rw', db.tasks, async () => {
          for (const s of snapshots) {
            await db.tasks.update(s.id, { dueDate: s.prevDueDate });
          }
        });
      },
    });
  };

  const defaultQuickAddProjectId =
    activeView.type === 'project' ? activeView.projectId : INBOX_PROJECT_ID;
  const defaultQuickAddDueDate = activeView.type === 'today' ? getTodayISO() : null;

  if (!ready) {
    return (
      <div className="flex h-screen items-center justify-center bg-white text-sm text-[#777777] dark:bg-[#1E1E1E]">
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
            subtaskStatsByParent={subtaskStatsByParent}
            onCreateTask={handleCreateTask}
            onUpdateTask={handleUpdateTask}
            onToggleComplete={handleToggleComplete}
            onOpenDetail={(t) => setDetailTaskId(t.id)}
            onDeleteTask={handleDeleteTask}
            onRescheduleOverdue={handleRescheduleOverdue}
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

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-white text-[#202020] dark:bg-[#1E1E1E] dark:text-[#EDEDED]">
      <Sidebar
        isOpen={sidebarOpen}
        onCloseMobile={() => setSidebarOpen(false)}
        onToggleCollapse={() => setSidebarOpen(false)}
        activeView={activeView}
        onSelectView={setActiveView}
        onOpenQuickAdd={() => setQuickAddOpen(true)}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onCreateProject={() => {
          setEditingProject(null);
          setProjectModalOpen(true);
        }}
        onEditProject={(proj) => {
          setEditingProject(proj);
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
        projects={projects}
        labels={labels}
        filters={filters}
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
        {/* Top bar minimale su mobile o quando sidebar è chiusa */}
        <header className="flex h-12 shrink-0 items-center justify-between px-3 sm:px-4">
          <div className="flex items-center gap-2">
            {!sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="rounded-lg p-1.5 text-[#555555] hover:bg-[#F2F2F2] dark:text-[#BBBBBB] dark:hover:bg-[#2C2C2C]"
                aria-label="Apri barra laterale"
              >
                <PanelLeftOpen className="hidden h-5 w-5 md:block" />
                <Menu className="h-5 w-5 md:hidden" />
              </button>
            )}
            {sidebarOpen && (
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="rounded-lg p-1.5 text-[#555555] hover:bg-[#F2F2F2] md:hidden dark:text-[#BBBBBB]"
                aria-label="Menu"
              >
                <Menu className="h-5 w-5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 md:hidden">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="rounded-lg p-2 text-[#555555] hover:bg-[#F2F2F2] dark:text-[#BBBBBB]"
              aria-label="Cerca"
            >
              <Search className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setQuickAddOpen(true)}
              className="rounded-lg p-2 text-[#DC4C3E] hover:bg-[#FFF0EE]"
              aria-label="Aggiungi attività"
            >
              <Plus className="h-5 w-5" />
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto">{renderMainView()}</main>
      </div>

      {/* Modali globali */}
      <QuickAddModal
        isOpen={quickAddOpen}
        projects={projects}
        sections={sections}
        labels={labels}
        defaultProjectId={defaultQuickAddProjectId}
        defaultDueDate={defaultQuickAddDueDate}
        onCreateTask={handleCreateTask}
        onClose={() => setQuickAddOpen(false)}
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

      <SettingsModal
        isOpen={settingsOpen}
        settings={settings}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
};

export function App() {
  return (
    <ToastProvider>
      <MainShell />
    </ToastProvider>
  );
}

export default App;
