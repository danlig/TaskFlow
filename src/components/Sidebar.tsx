import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Cloud,
  CloudOff,
  Download,
  Eye,
  Filter,
  Flame,
  Folder,
  FolderOpen,
  FolderPlus,
  Hash,
  Inbox,
  LayoutGrid,
  LogOut,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Plus,
  PlusCircle,
  RefreshCw,
  Search,
  HelpCircle,
  Settings,
  Shield,
  Sparkles,
  Square,
  Star,
  Sun,
  Tag,
  Ticket,
  Timer,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuthSync } from '../context/AuthSyncContext';
import { useContextMenu, useLongPress, type ContextMenuItem } from '../context/ContextMenuContext';
import { usePomodoro } from '../context/PomodoroContext';
import { deleteSavedFilter, updateSavedFilter } from '../db/database';
import type {
  AppSettings,
  Label,
  Project,
  ProjectFolder,
  SavedFilter,
  ViewSelection,
} from '../types/todo';
import { formatTimerMMSS } from './PomodoroWidget';

const SidebarProjectRow: React.FC<{
  className: string;
  draggable?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  onDragEnd?: () => void;
  onClick: (e: React.MouseEvent) => void;
  onOpenContext: (x: number, y: number) => void;
  children: React.ReactNode;
}> = ({
  className,
  draggable,
  onDragStart,
  onDragEnd,
  onClick,
  onOpenContext,
  children,
}) => {
  const longPress = useLongPress(onOpenContext, false, 500);
  return (
    <button
      type="button"
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={(e) => {
        if (longPress.shouldSuppressClick()) return;
        onClick(e);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpenContext(e.clientX, e.clientY);
      }}
      onTouchStart={longPress.onTouchStart}
      onTouchMove={longPress.onTouchMove}
      onTouchEnd={longPress.onTouchEnd}
      onTouchCancel={longPress.onTouchCancel}
      className={className}
    >
      {children}
    </button>
  );
};

interface SidebarProps {
  isOpen: boolean;
  onCloseMobile: () => void;
  onToggleCollapse: () => void;
  activeView: ViewSelection;
  onSelectView: (view: ViewSelection) => void;
  onOpenQuickAdd: () => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onOpenHelp: () => void;
  onOpenAccount: () => void;
  onOpenAdmin: () => void;
  onCreateProject: () => void;
  onCreateProjectInFolder: (folderId: string) => void;
  onEditProject: (project: Project) => void;
  onDeleteProject: (project: Project) => void;
  onToggleFavoriteProject: (project: Project) => void;
  onMoveProjectToFolder: (project: Project, folderId: string | null) => void;
  onReorderProjects: (
    updates: Array<{ id: string; order: number; folderId?: string | null }>
  ) => Promise<void>;
  onReorderFolders: (updates: Array<{ id: string; order: number }>) => Promise<void>;
  onCreateFolder: () => void;
  onEditFolder: (folder: ProjectFolder) => void;
  onDeleteFolder: (folder: ProjectFolder) => void;
  onToggleFolderCollapse: (folder: ProjectFolder) => void;
  onShareFolder: (folder: ProjectFolder) => void;
  onLeaveFolder: (folder: ProjectFolder) => void;
  onShareProject: (project: Project) => void;
  onLeaveProject: (project: Project) => void;
  onOpenJoinProject: () => void;
  selectedProjectIds: Set<string>;
  onToggleSelectProject: (projectId: string) => void;
  onClearProjectSelection: () => void;
  onBulkMoveProjectsToFolder: (projectIds: string[], folderId: string | null) => Promise<void>;
  onBulkToggleFavoriteProjects: (projectIds: string[]) => Promise<void>;
  onBulkDeleteProjects: (projectIds: string[]) => Promise<void>;
  projects: Project[];
  folders: ProjectFolder[];
  labels: Label[];
  filters: SavedFilter[];
  habitsTodayStats?: { completed: number; total: number };
  counts: {
    inbox: number;
    today: number;
    upcoming: number;
    byProject: Record<string, number>;
  };
  hasSampleData: boolean;
  onClearSampleData: () => void;
  canInstallPwa: boolean;
  onInstallPwa: () => void;
  theme: AppSettings['theme'];
  onCycleTheme: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  isOpen,
  onCloseMobile,
  onToggleCollapse,
  activeView,
  onSelectView,
  onOpenQuickAdd,
  onOpenSearch,
  onOpenSettings,
  onOpenHelp,
  onOpenAccount,
  onOpenAdmin,
  onCreateProject,
  onCreateProjectInFolder,
  onEditProject,
  onDeleteProject,
  onToggleFavoriteProject,
  onMoveProjectToFolder,
  onReorderProjects,
  onReorderFolders,
  onCreateFolder,
  onEditFolder,
  onDeleteFolder,
  onToggleFolderCollapse,
  onShareFolder,
  onLeaveFolder,
  onShareProject,
  onLeaveProject,
  onOpenJoinProject,
  selectedProjectIds,
  onToggleSelectProject,
  onClearProjectSelection,
  onBulkMoveProjectsToFolder,
  onBulkToggleFavoriteProjects,
  onBulkDeleteProjects,
  projects,
  folders,
  labels,
  filters,
  habitsTodayStats,
  counts,
  hasSampleData,
  onClearSampleData,
  canInstallPwa,
  onInstallPwa,
  theme,
  onCycleTheme,
}) => {
  const { user, syncStatus, pendingAdminCount } = useAuthSync();
  const { openContextMenu } = useContextMenu();
  const { isRunning: pomoRunning, secondsLeft: pomoSeconds, setPanelOpen: setPomodoroOpen } = usePomodoro();
  const [menuProjectId, setMenuProjectId] = useState<string | null>(null);
  const [draggingType, setDraggingType] = useState<'project' | 'folder' | null>(null);
  const [draggingProjectIds, setDraggingProjectIds] = useState<string[]>([]);
  const [draggingFolderId, setDraggingFolderId] = useState<string | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [dropIndicator, setDropIndicator] = useState<{
    type: 'folder' | 'project';
    id: string;
    position: 'before' | 'after';
  } | null>(null);
  const [swipeX, setSwipeX] = useState(0);
  const [isSwipingDrawer, setIsSwipingDrawer] = useState(false);
  const drawerSwipeRef = useRef<{
    startX: number;
    startY: number;
    locked: 'horizontal' | 'vertical' | null;
  }>({ startX: 0, startY: 0, locked: null });

  const handleDrawerTouchStart = (e: React.TouchEvent) => {
    if (window.innerWidth >= 768 || !isOpen || e.touches.length !== 1) return;
    drawerSwipeRef.current = {
      startX: e.touches[0].clientX,
      startY: e.touches[0].clientY,
      locked: null,
    };
  };

  const handleDrawerTouchMove = (e: React.TouchEvent) => {
    if (window.innerWidth >= 768 || !isOpen || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - drawerSwipeRef.current.startX;
    const dy = e.touches[0].clientY - drawerSwipeRef.current.startY;
    if (drawerSwipeRef.current.locked === null) {
      if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
        if (dx < 0 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          drawerSwipeRef.current.locked = 'horizontal';
          setIsSwipingDrawer(true);
        } else {
          drawerSwipeRef.current.locked = 'vertical';
        }
      }
    }
    if (drawerSwipeRef.current.locked === 'horizontal') {
      setSwipeX(Math.min(0, dx));
    }
  };

  const handleDrawerTouchEnd = () => {
    const current = swipeX;
    const wasHorizontal = drawerSwipeRef.current.locked === 'horizontal';
    drawerSwipeRef.current.locked = null;
    setIsSwipingDrawer(false);
    setSwipeX(0);
    if (wasHorizontal && current <= -65) {
      onCloseMobile();
    }
  };

  const todayDayNum = new Date().getDate();
  const userProjects = projects
    .filter((p) => !p.isInbox)
    .sort((a, b) => a.order - b.order);
  const ownedProjects = userProjects.filter((p) => !p.shareRole || p.shareRole === 'owner');
  const sharedProjects = userProjects.filter((p) => p.shareRole && p.shareRole !== 'owner');

  const ownedFolders = folders
    .filter((f) => !f.shareRole || f.shareRole === 'owner')
    .sort((a, b) => a.order - b.order);
  const sharedFolders = folders
    .filter((f) => f.shareRole && f.shareRole !== 'owner')
    .sort((a, b) => a.order - b.order);

  const favoriteProjects = ownedProjects.filter((p) => p.isFavorite);
  const favoriteLabels = labels.filter((l) => l.isFavorite);
  const favoriteFilters = filters.filter((f) => f.isFavorite);
  const hasFavorites =
    favoriteProjects.length > 0 || favoriteLabels.length > 0 || favoriteFilters.length > 0;

  const isNavActive = (v: ViewSelection) => {
    if (v.type !== activeView.type) return false;
    if (v.type === 'project' && activeView.type === 'project') return v.projectId === activeView.projectId;
    if (v.type === 'label' && activeView.type === 'label') return v.labelId === activeView.labelId;
    if (v.type === 'filter' && activeView.type === 'filter') return v.filterId === activeView.filterId;
    return true;
  };

  const selectAndClose = (v: ViewSelection) => {
    onSelectView(v);
    if (window.innerWidth < 768) {
      onCloseMobile();
    }
  };

  const runActionAndCloseMobile = (fn: () => void) => {
    fn();
    if (window.innerWidth < 768) {
      onCloseMobile();
    }
  };

  const navBtnClass = (active: boolean, selected = false) =>
    `group flex w-full items-center justify-between rounded-lg px-2.5 py-3 text-[15px] transition-colors md:py-2 md:text-[14px] ${
      selected
        ? 'bg-[#DC4C3E]/12 font-semibold text-[#DC4C3E] ring-1 ring-inset ring-[#DC4C3E]/40 dark:bg-[#DC4C3E]/20 dark:text-[#FF8A80]'
        : active
          ? 'bg-[#FFEFE5] font-semibold text-[#DC4C3E] dark:bg-[#3B2624] dark:text-[#FF7A6E]'
          : 'text-[#202020] hover:bg-[#F2EFEA] dark:text-[#EDEDED] dark:hover:bg-[#303030]'
    }`;

  const resetDragState = () => {
    setDraggingType(null);
    setDraggingProjectIds([]);
    setDraggingFolderId(null);
    setDragOverTarget(null);
    setDropIndicator(null);
  };

  const getDraggedIds = (e: React.DragEvent): string[] => {
    const raw = e.dataTransfer.getData('application/x-taskflow-projects');
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string');
      } catch {
        // fallback below
      }
    }
    return draggingProjectIds;
  };

  const handleDropToFavorites = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const ids = getDraggedIds(e);
    resetDragState();
    if (ids.length === 0) return;
    for (const id of ids) {
      const p = ownedProjects.find((x) => x.id === id);
      if (p && !p.isFavorite) {
        onToggleFavoriteProject(p);
      }
    }
  };

  const handleDropToFolder = async (e: React.DragEvent, folder: ProjectFolder) => {
    e.preventDefault();
    e.stopPropagation();
    if (draggingType === 'folder') {
      const sourceFolderId =
        e.dataTransfer.getData('application/x-taskflow-folder') || draggingFolderId;
      const pos =
        dropIndicator?.type === 'folder' && dropIndicator.id === folder.id
          ? dropIndicator.position
          : 'before';
      resetDragState();
      if (!sourceFolderId || sourceFolderId === folder.id) return;
      const remaining = ownedFolders.filter((f) => f.id !== sourceFolderId);
      const sourceObj = ownedFolders.find((f) => f.id === sourceFolderId);
      const targetIdx = remaining.findIndex((f) => f.id === folder.id);
      if (!sourceObj || targetIdx === -1) return;
      remaining.splice(pos === 'after' ? targetIdx + 1 : targetIdx, 0, sourceObj);
      await onReorderFolders(remaining.map((f, idx) => ({ id: f.id, order: idx })));
      return;
    }

    const ids = getDraggedIds(e);
    resetDragState();
    if (ids.length === 0) return;
    const existingInFolder = ownedProjects.filter(
      (p) => p.folderId === folder.id && !ids.includes(p.id)
    );
    const draggedObjs = ids
      .map((id) => ownedProjects.find((p) => p.id === id))
      .filter((p): p is Project => Boolean(p));
    const merged = [...existingInFolder, ...draggedObjs];
    await onReorderProjects(
      merged.map((p, idx) => ({ id: p.id, order: idx, folderId: folder.id }))
    );
    if (folder.collapsed) {
      onToggleFolderCollapse(folder);
    }
  };

  const handleDropToRoot = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const ids = getDraggedIds(e);
    resetDragState();
    if (ids.length === 0) return;
    const folderIdsSet = new Set(ownedFolders.map((f) => f.id));
    const existingRoot = ownedProjects.filter(
      (p) => (!p.folderId || !folderIdsSet.has(p.folderId)) && !ids.includes(p.id)
    );
    const draggedObjs = ids
      .map((id) => ownedProjects.find((p) => p.id === id))
      .filter((p): p is Project => Boolean(p));
    const merged = [...draggedObjs, ...existingRoot];
    await onReorderProjects(merged.map((p, idx) => ({ id: p.id, order: idx, folderId: null })));
  };

  const renderProjectIcon = (proj: Project) =>
    proj.emoji ? (
      <span className="flex h-4 w-4 shrink-0 items-center justify-center text-sm leading-none">
        {proj.emoji}
      </span>
    ) : (
      <Hash className="h-4 w-4 shrink-0" style={{ color: proj.color }} />
    );

  const selectedIdsArray = Array.from(selectedProjectIds);

  return (
    <>
      {isOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/30 md:hidden"
          onClick={onCloseMobile}
        />
      )}

      <aside
        onTouchStart={handleDrawerTouchStart}
        onTouchMove={handleDrawerTouchMove}
        onTouchEnd={handleDrawerTouchEnd}
        onTouchCancel={handleDrawerTouchEnd}
        style={
          isOpen && swipeX < 0
            ? {
                transform: `translateX(${swipeX}px)`,
                transition: isSwipingDrawer ? 'none' : 'transform 200ms ease-out',
              }
            : undefined
        }
        className={`fixed inset-y-0 left-0 z-40 flex w-[86vw] max-w-[330px] shrink-0 flex-col border-r border-[#EEEEEE] bg-[#FCFAF8] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] transition-transform duration-200 md:static md:w-[280px] md:pt-0 md:pb-0 dark:border-[#2F2F2F] dark:bg-[#262626] ${
          isOpen ? 'translate-x-0' : '-translate-x-full md:hidden'
        }`}
      >
        {/* Header utente / brand */}
        <div className="flex items-center justify-between px-3 pt-3 pb-2">
          <button
            type="button"
            onClick={() => runActionAndCloseMobile(onOpenAccount)}
            className="flex min-w-0 items-center gap-2.5 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-[#EFECE7] dark:hover:bg-[#333333]"
            title={user ? 'Gestisci account e sincronizzazione' : 'Accedi o crea un account'}
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#DC4C3E] text-xs font-bold text-white shadow-xs md:h-7 md:w-7">
              {user ? user.username.slice(0, 1).toUpperCase() : 'T'}
            </div>
            <div className="min-w-0 leading-tight">
              <div className="flex items-center gap-1.5 truncate text-sm font-semibold text-[#202020] dark:text-[#EDEDED]">
                <span className="truncate">{user ? `@${user.username}` : 'TaskFlow'}</span>
              </div>
              <div className="flex items-center gap-1 text-[11px] text-[#777777] dark:text-[#999999]">
                {!user ? (
                  <>
                    <Cloud className="h-3 w-3" />
                    <span>Locale · Accedi</span>
                  </>
                ) : syncStatus === 'syncing' ? (
                  <>
                    <RefreshCw className="h-3 w-3 animate-spin text-[#246FE0]" />
                    <span>Sincronizzazione...</span>
                  </>
                ) : syncStatus === 'offline' ? (
                  <>
                    <CloudOff className="h-3 w-3 text-[#EB8909]" />
                    <span>Offline</span>
                  </>
                ) : syncStatus === 'error' ? (
                  <>
                    <AlertTriangle className="h-3 w-3 text-[#D1453B]" />
                    <span>Errore sync</span>
                  </>
                ) : (
                  <>
                    <Cloud className="h-3 w-3 text-[#058527] dark:text-[#4BB543]" />
                    <span>Sincronizzato</span>
                  </>
                )}
              </div>
            </div>
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onCycleTheme}
              title={`Tema: ${theme === 'system' ? 'Sistema' : theme === 'dark' ? 'Scuro' : 'Chiaro'}`}
              className="rounded-lg p-2 text-[#666666] hover:bg-[#EFECE7] md:p-1.5 dark:text-[#AAAAAA] dark:hover:bg-[#333333]"
            >
              {theme === 'dark' ? <Moon className="h-4.5 w-4.5 md:h-4 md:w-4" /> : <Sun className="h-4.5 w-4.5 md:h-4 md:w-4" />}
            </button>
            <button
              type="button"
              onClick={() => runActionAndCloseMobile(onOpenHelp)}
              title="Guida scorciatoie (?)"
              aria-label="Guida scorciatoie"
              className="rounded-lg p-2 text-[#666666] hover:bg-[#EFECE7] md:p-1.5 dark:text-[#AAAAAA] dark:hover:bg-[#333333]"
            >
              <HelpCircle className="h-4.5 w-4.5 md:h-4 md:w-4" />
            </button>
            <button
              type="button"
              onClick={() => runActionAndCloseMobile(onOpenSettings)}
              title="Impostazioni e Backup"
              className="rounded-lg p-2 text-[#666666] hover:bg-[#EFECE7] md:p-1.5 dark:text-[#AAAAAA] dark:hover:bg-[#333333]"
            >
              <Settings className="h-4.5 w-4.5 md:h-4 md:w-4" />
            </button>
            <button
              type="button"
              onClick={onToggleCollapse}
              title="Nascondi barra laterale"
              className="rounded-lg p-2 text-[#666666] hover:bg-[#EFECE7] md:p-1.5 dark:text-[#AAAAAA] dark:hover:bg-[#333333]"
            >
              <PanelLeftClose className="h-4.5 w-4.5 md:h-4 md:w-4" />
            </button>
          </div>
        </div>

        {/* Aggiungi & Cerca */}
        <div className="space-y-1 px-2.5 py-1.5">
          <button
            type="button"
            onClick={() => runActionAndCloseMobile(onOpenQuickAdd)}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-3 text-left text-[15px] font-semibold text-[#DC4C3E] transition-colors hover:bg-[#F5EBE8] md:py-2 md:text-[14px] dark:text-[#FF7A6E] dark:hover:bg-[#382725]"
          >
            <PlusCircle className="h-5 w-5 md:h-[18px] md:w-[18px]" />
            <span>Aggiungi attività</span>
            <kbd className="ml-auto hidden rounded bg-black/5 px-1.5 py-0.5 text-[10px] font-medium text-[#777777] md:inline-block dark:bg-white/10 dark:text-[#AAAAAA]">
              Q
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => runActionAndCloseMobile(onOpenSearch)}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-3 text-left text-[15px] text-[#444444] transition-colors hover:bg-[#F2EFEA] md:py-2 md:text-[14px] dark:text-[#CCCCCC] dark:hover:bg-[#303030]"
          >
            <Search className="h-5 w-5 text-[#666666] md:h-[18px] md:w-[18px] dark:text-[#999999]" />
            <span>Cerca</span>
            <kbd className="ml-auto hidden rounded bg-black/5 px-1.5 py-0.5 text-[10px] font-medium text-[#777777] md:inline-block dark:bg-white/10 dark:text-[#AAAAAA]">
              Ctrl K
            </kbd>
          </button>
        </div>

        {/* Viste principali + Preferiti + Progetti */}
        <nav className="flex-1 space-y-5 overflow-y-auto overscroll-contain px-2.5 py-2">
          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => selectAndClose({ type: 'inbox' })}
              className={navBtnClass(isNavActive({ type: 'inbox' }))}
            >
              <span className="flex items-center gap-2.5">
                <Inbox className="h-5 w-5 text-[#246FE0] md:h-[18px] md:w-[18px]" />
                <span>Inbox</span>
              </span>
              {counts.inbox > 0 && (
                <span className="text-xs text-[#777777] dark:text-[#999999]">
                  {counts.inbox}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => selectAndClose({ type: 'today' })}
              className={navBtnClass(isNavActive({ type: 'today' }))}
            >
              <span className="flex items-center gap-2.5">
                <span className="relative flex h-5 w-5 items-center justify-center text-[#058527] md:h-[18px] md:w-[18px] dark:text-[#4BB543]">
                  <Calendar className="h-5 w-5 md:h-[18px] md:w-[18px]" />
                  <span className="absolute pt-1 text-[8px] font-bold">{todayDayNum}</span>
                </span>
                <span>Oggi</span>
              </span>
              {counts.today > 0 && (
                <span className="text-xs font-medium text-[#058527] dark:text-[#4BB543]">
                  {counts.today}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => selectAndClose({ type: 'upcoming' })}
              className={navBtnClass(isNavActive({ type: 'upcoming' }))}
            >
              <span className="flex items-center gap-2.5">
                <CalendarDays className="h-5 w-5 text-[#692EC2] md:h-[18px] md:w-[18px] dark:text-[#A875FF]" />
                <span>Prossimi</span>
              </span>
              {counts.upcoming > 0 && (
                <span className="text-xs text-[#777777] dark:text-[#999999]">
                  {counts.upcoming}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => selectAndClose({ type: 'calendar' })}
              className={navBtnClass(isNavActive({ type: 'calendar' }))}
            >
              <span className="flex items-center gap-2.5">
                <CalendarRange className="h-5 w-5 text-[#158FAD] md:h-[18px] md:w-[18px]" />
                <span>Calendario</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => selectAndClose({ type: 'eisenhower' })}
              className={navBtnClass(isNavActive({ type: 'eisenhower' }))}
            >
              <span className="flex items-center gap-2.5">
                <LayoutGrid className="h-5 w-5 text-[#884DFF] md:h-[18px] md:w-[18px]" />
                <span>Matrice Eisenhower</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => selectAndClose({ type: 'habits' })}
              className={navBtnClass(isNavActive({ type: 'habits' }))}
            >
              <span className="flex items-center gap-2.5">
                <Flame className="h-5 w-5 text-[#EB8909] md:h-[18px] md:w-[18px]" />
                <span>Abitudini</span>
              </span>
              {habitsTodayStats && habitsTodayStats.total > 0 && (
                <span className="text-xs text-[#777777] dark:text-[#999999]">
                  {habitsTodayStats.completed}/{habitsTodayStats.total}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => runActionAndCloseMobile(() => setPomodoroOpen(true))}
              className={navBtnClass(false)}
            >
              <span className="flex items-center gap-2.5">
                <Timer className="h-5 w-5 text-[#DC4C3E] md:h-[18px] md:w-[18px]" />
                <span>Pomodoro</span>
              </span>
              {pomoRunning && (
                <span className="rounded-full bg-[#DC4C3E]/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#DC4C3E] dark:text-[#FF7A6E]">
                  {formatTimerMMSS(pomoSeconds)}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => selectAndClose({ type: 'filters-labels' })}
              className={navBtnClass(isNavActive({ type: 'filters-labels' }))}
            >
              <span className="flex items-center gap-2.5">
                <Filter className="h-5 w-5 text-[#C77100] md:h-[18px] md:w-[18px]" />
                <span>Filtri ed etichette</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => selectAndClose({ type: 'completed' })}
              className={navBtnClass(isNavActive({ type: 'completed' }))}
            >
              <span className="flex items-center gap-2.5">
                <CheckCircle2 className="h-5 w-5 text-[#666666] md:h-[18px] md:w-[18px] dark:text-[#999999]" />
                <span>Completati</span>
              </span>
            </button>

            {user?.role === 'admin' && (
              <button
                type="button"
                onClick={() => runActionAndCloseMobile(onOpenAdmin)}
                className={navBtnClass(false)}
              >
                <span className="flex items-center gap-2.5">
                  <Shield className="h-5 w-5 text-[#DC4C3E] md:h-[18px] md:w-[18px]" />
                  <span>Gestione utenti</span>
                </span>
                {pendingAdminCount > 0 && (
                  <span className="rounded-full bg-[#DC4C3E] px-1.5 py-0.5 text-[10px] font-bold text-white">
                    {pendingAdminCount}
                  </span>
                )}
              </button>
            )}
          </div>

          {/* Preferiti (sempre visibile come drop zone durante drag progetto) */}
          {(hasFavorites || draggingProjectIds.length > 0) && (
            <div
              onDragOver={(e) => {
                if (draggingProjectIds.length === 0) return;
                e.preventDefault();
                setDragOverTarget('favorites');
              }}
              onDragLeave={() => {
                if (dragOverTarget === 'favorites') setDragOverTarget(null);
              }}
              onDrop={(e) => void handleDropToFavorites(e)}
              className={`rounded-xl p-1 transition-colors ${
                dragOverTarget === 'favorites'
                  ? 'bg-[#EB8909]/15 ring-2 ring-[#EB8909]/60'
                  : ''
              }`}
            >
              <div className="mb-1 flex items-center justify-between px-1.5 text-xs font-semibold text-[#666666] dark:text-[#999999]">
                <span>Preferiti</span>
                {draggingProjectIds.length > 0 && (
                  <span className="text-[10px] text-[#EB8909]">Rilascia qui</span>
                )}
              </div>
              {!hasFavorites && draggingProjectIds.length > 0 ? (
                <div className="rounded-lg border border-dashed border-[#EB8909]/50 px-2.5 py-2 text-center text-[11px] text-[#AD6200] dark:text-[#FFB84D]">
                  Trascina qui per aggiungere ai Preferiti
                </div>
              ) : (
                <div className="space-y-0.5">
                  {favoriteProjects.map((proj) => (
                    <button
                      key={`fav-p-${proj.id}`}
                      type="button"
                      onClick={() => selectAndClose({ type: 'project', projectId: proj.id })}
                      className={navBtnClass(isNavActive({ type: 'project', projectId: proj.id }))}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        {renderProjectIcon(proj)}
                        <span className="truncate">{proj.name}</span>
                      </span>
                      {(counts.byProject[proj.id] ?? 0) > 0 && (
                        <span className="text-xs text-[#777777]">{counts.byProject[proj.id]}</span>
                      )}
                    </button>
                  ))}
                  {favoriteFilters.map((flt) => (
                    <SidebarProjectRow
                      key={`fav-f-${flt.id}`}
                      onClick={() => selectAndClose({ type: 'filter', filterId: flt.id })}
                      onOpenContext={(x, y) => {
                        openContextMenu(
                          x,
                          y,
                          [
                            {
                              type: 'action',
                              id: 'rename-flt',
                              label: 'Rinomina filtro',
                              icon: <Pencil className="h-3.5 w-3.5" />,
                              onSelect: () => {
                                const next = window.prompt('Nuovo nome del filtro:', flt.name);
                                if (next && next.trim() && next.trim() !== flt.name) {
                                  void updateSavedFilter(flt.id, { name: next.trim() });
                                }
                              },
                            },
                            {
                              type: 'action',
                              id: 'unfav-flt',
                              label: 'Rimuovi dai preferiti',
                              icon: <Star className="h-3.5 w-3.5 text-[#EB8909]" />,
                              onSelect: () => void updateSavedFilter(flt.id, { isFavorite: false }),
                            },
                            { type: 'divider', id: 'div-flt-fav' },
                            {
                              type: 'action',
                              id: 'del-flt',
                              label: 'Elimina filtro',
                              icon: <Trash2 className="h-3.5 w-3.5" />,
                              danger: true,
                              onSelect: () => void deleteSavedFilter(flt.id),
                            },
                          ],
                          flt.name
                        );
                      }}
                      className={navBtnClass(isNavActive({ type: 'filter', filterId: flt.id }))}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Filter className="h-4 w-4 shrink-0" style={{ color: flt.color }} />
                        <span className="truncate">{flt.name}</span>
                      </span>
                    </SidebarProjectRow>
                  ))}
                  {favoriteLabels.map((lbl) => (
                    <button
                      key={`fav-l-${lbl.id}`}
                      type="button"
                      onClick={() => selectAndClose({ type: 'label', labelId: lbl.id })}
                      className={navBtnClass(isNavActive({ type: 'label', labelId: lbl.id }))}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Tag className="h-4 w-4 shrink-0" style={{ color: lbl.color }} />
                        <span className="truncate">{lbl.name}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* I miei progetti */}
          <div>
            <div
              onDragOver={(e) => {
                if (draggingProjectIds.length === 0) return;
                e.preventDefault();
                setDragOverTarget('root');
              }}
              onDragLeave={() => {
                if (dragOverTarget === 'root') setDragOverTarget(null);
              }}
              onDrop={(e) => void handleDropToRoot(e)}
              className={`mb-1 flex items-center justify-between rounded-lg px-2.5 py-0.5 transition-colors ${
                dragOverTarget === 'root' ? 'bg-[#DC4C3E]/15 ring-1 ring-[#DC4C3E]/50' : ''
              }`}
            >
              <span className="text-xs font-semibold text-[#666666] dark:text-[#999999]">
                I miei progetti
                {dragOverTarget === 'root' ? ' · Rilascia fuori cartella' : ''}
              </span>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => runActionAndCloseMobile(onCreateFolder)}
                  title="Nuova cartella"
                  className="rounded p-1.5 text-[#666666] hover:bg-[#EAE6E0] hover:text-[#202020] md:p-1 dark:text-[#AAAAAA] dark:hover:bg-[#333333]"
                >
                  <FolderPlus className="h-4 w-4 md:h-3.5 md:w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => runActionAndCloseMobile(onCreateProject)}
                  title="Nuovo progetto"
                  className="rounded p-1.5 text-[#666666] hover:bg-[#EAE6E0] hover:text-[#202020] md:p-1 dark:text-[#AAAAAA] dark:hover:bg-[#333333]"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Bulk actions bar for selected projects */}
            {selectedProjectIds.size > 0 && (
              <div className="mb-2 space-y-1.5 rounded-xl border border-[#DC4C3E]/30 bg-[#FFF5F4] p-2 text-xs dark:bg-[#382725]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#DC4C3E] dark:text-[#FF8A80]">
                    {selectedProjectIds.size} progetti selezionati
                  </span>
                  <button
                    type="button"
                    onClick={onClearProjectSelection}
                    className="rounded p-0.5 text-[#777777] hover:bg-black/10 dark:hover:bg-white/10"
                    title="Esci da selezione progetti (Esc)"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  {ownedFolders.length > 0 && (
                    <select
                      value=""
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) return;
                        void onBulkMoveProjectsToFolder(
                          selectedIdsArray,
                          val === '__none__' ? null : val
                        );
                      }}
                      className="min-w-0 flex-1 rounded-lg border border-[#E0E0E0] bg-white px-1.5 py-1 text-[11px] outline-none dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                    >
                      <option value="">Sposta in cartella...</option>
                      <option value="__none__">Nessuna cartella</option>
                      {ownedFolders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.emoji ? `${f.emoji} ` : ''}
                          {f.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="button"
                    onClick={() => void onBulkToggleFavoriteProjects(selectedIdsArray)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E0E0E0] bg-white px-2 py-1 text-[11px] font-medium hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
                    title="Preferiti"
                  >
                    <Star className="h-3 w-3 text-[#EB8909]" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void onBulkDeleteProjects(selectedIdsArray)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#D1453B]/30 bg-white px-2 py-1 text-[11px] font-medium text-[#D1453B] hover:bg-red-50 dark:bg-[#1E1E1E] dark:text-[#FF7A6E]"
                    title="Elimina selezionati"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            )}

            <div className="space-y-0.5">
              {(() => {
                const folderIdsSet = new Set(ownedFolders.map((f) => f.id));
                const rootProjects = ownedProjects.filter(
                  (p) => !p.folderId || !folderIdsSet.has(p.folderId)
                );
                const hasDraggedProjectInFolder =
                  draggingType === 'project' &&
                  draggingProjectIds.some((id) => {
                    const p = ownedProjects.find((x) => x.id === id);
                    return Boolean(p?.folderId && folderIdsSet.has(p.folderId));
                  });

                const renderOwnedProject = (proj: Project, nested = false) => {
                  const active = isNavActive({ type: 'project', projectId: proj.id });
                  const isProjSelected = selectedProjectIds.has(proj.id);
                  const isIndicatorBefore =
                    dropIndicator?.type === 'project' &&
                    dropIndicator.id === proj.id &&
                    dropIndicator.position === 'before';
                  const isIndicatorAfter =
                    dropIndicator?.type === 'project' &&
                    dropIndicator.id === proj.id &&
                    dropIndicator.position === 'after';

                  const openOwnedCtx = (x: number, y: number) => {
                    const ctxItems: ContextMenuItem[] = [
                      {
                        type: 'action',
                        id: 'sel-proj',
                        label: isProjSelected
                          ? 'Deseleziona progetto'
                          : window.innerWidth < 768
                            ? 'Seleziona progetto'
                            : 'Seleziona progetto (Ctrl+Click)',
                        icon: isProjSelected ? (
                          <CheckSquare className="h-3.5 w-3.5 text-[#DC4C3E]" />
                        ) : (
                          <Square className="h-3.5 w-3.5" />
                        ),
                        onSelect: () => onToggleSelectProject(proj.id),
                      },
                    ];
                    if (user) {
                      ctxItems.push({
                        type: 'action',
                        id: 'share',
                        label: 'Condividi progetto',
                        icon: <Users className="h-3.5 w-3.5 text-[#DC4C3E]" />,
                        onSelect: () => runActionAndCloseMobile(() => onShareProject(proj)),
                      });
                    }
                    ctxItems.push(
                      {
                        type: 'action',
                        id: 'fav',
                        label: proj.isFavorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti',
                        icon: <Star className="h-3.5 w-3.5 text-[#EB8909]" />,
                        onSelect: () => onToggleFavoriteProject(proj),
                      },
                      {
                        type: 'action',
                        id: 'edit',
                        label: 'Modifica progetto',
                        icon: <Settings className="h-3.5 w-3.5" />,
                        onSelect: () => runActionAndCloseMobile(() => onEditProject(proj)),
                      }
                    );
                    if (ownedFolders.length > 0) {
                      ctxItems.push({
                        type: 'row',
                        id: 'move-folder',
                        label: 'Cartella',
                        actions: [
                          {
                            id: 'none',
                            label: 'Nessuna',
                            active: !proj.folderId,
                            onSelect: () => onMoveProjectToFolder(proj, null),
                          },
                          ...ownedFolders.map((f) => ({
                            id: f.id,
                            label: `${f.emoji ? `${f.emoji} ` : ''}${f.name}`,
                            color: f.color,
                            active: proj.folderId === f.id,
                            onSelect: () => onMoveProjectToFolder(proj, f.id),
                          })),
                        ],
                      });
                    }
                    ctxItems.push(
                      { type: 'divider', id: 'div-p' },
                      {
                        type: 'action',
                        id: 'del',
                        label: 'Elimina progetto',
                        icon: <Trash2 className="h-3.5 w-3.5" />,
                        danger: true,
                        onSelect: () => void onDeleteProject(proj),
                      }
                    );
                    openContextMenu(x, y, ctxItems, proj.name);
                  };

                  return (
                    <div
                      key={proj.id}
                      onDragOver={(e) => {
                        if (draggingType !== 'project' || draggingProjectIds.includes(proj.id)) {
                          return;
                        }
                        e.preventDefault();
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        const position: 'before' | 'after' =
                          e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                        setDragOverTarget(null);
                        setDropIndicator({ type: 'project', id: proj.id, position });
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                          if (dropIndicator?.type === 'project' && dropIndicator.id === proj.id) {
                            setDropIndicator(null);
                          }
                        }
                      }}
                      onDrop={async (e) => {
                        if (draggingType !== 'project') return;
                        e.preventDefault();
                        e.stopPropagation();
                        const ids = getDraggedIds(e);
                        const pos =
                          dropIndicator?.type === 'project' && dropIndicator.id === proj.id
                            ? dropIndicator.position
                            : 'after';
                        resetDragState();
                        if (ids.length === 0 || ids.includes(proj.id)) return;
                        const targetFolderId =
                          proj.folderId && folderIdsSet.has(proj.folderId) ? proj.folderId : null;
                        const targetGroup = ownedProjects.filter(
                          (p) =>
                            ((p.folderId && folderIdsSet.has(p.folderId) ? p.folderId : null) ===
                              targetFolderId) &&
                            !ids.includes(p.id)
                        );
                        const targetIdx = targetGroup.findIndex((p) => p.id === proj.id);
                        if (targetIdx === -1) return;
                        const draggedObjs = ids
                          .map((id) => ownedProjects.find((p) => p.id === id))
                          .filter((p): p is Project => Boolean(p));
                        targetGroup.splice(
                          pos === 'after' ? targetIdx + 1 : targetIdx,
                          0,
                          ...draggedObjs
                        );
                        await onReorderProjects(
                          targetGroup.map((p, idx) => ({
                            id: p.id,
                            order: idx,
                            folderId: targetFolderId,
                          }))
                        );
                      }}
                      className={`relative ${nested ? 'pl-4' : ''}`}
                    >
                      {isIndicatorBefore && (
                        <div className="pointer-events-none absolute top-0 right-1 left-1 z-10 h-0.5 rounded-full bg-[#DC4C3E]" />
                      )}
                      {isIndicatorAfter && (
                        <div className="pointer-events-none absolute right-1 bottom-0 left-1 z-10 h-0.5 rounded-full bg-[#DC4C3E]" />
                      )}
                      <SidebarProjectRow
                        draggable
                        onDragStart={(e) => {
                          e.stopPropagation();
                          const ids = isProjSelected ? selectedIdsArray : [proj.id];
                          setDraggingType('project');
                          setDraggingProjectIds(ids);
                          setDraggingFolderId(null);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData(
                            'application/x-taskflow-projects',
                            JSON.stringify(ids)
                          );
                        }}
                        onDragEnd={resetDragState}
                        onClick={(e) => {
                          if (e.ctrlKey || e.metaKey) {
                            e.preventDefault();
                            e.stopPropagation();
                            onToggleSelectProject(proj.id);
                            return;
                          }
                          selectAndClose({ type: 'project', projectId: proj.id });
                        }}
                        onOpenContext={openOwnedCtx}
                        className={navBtnClass(active, isProjSelected)}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          {renderProjectIcon(proj)}
                          <span className="truncate">{proj.name}</span>
                          {(proj.sharedCount ?? 0) > 0 && (
                            <Users className="h-3 w-3 shrink-0 text-[#888888]" />
                          )}
                        </span>
                        <span className="flex items-center gap-1">
                          {(counts.byProject[proj.id] ?? 0) > 0 && (
                            <span className="text-xs text-[#777777] md:group-hover:hidden">
                              {counts.byProject[proj.id]}
                            </span>
                          )}
                          <span
                            role="button"
                            tabIndex={0}
                            onClick={(e) => {
                              e.stopPropagation();
                              setMenuProjectId(menuProjectId === proj.id ? null : proj.id);
                            }}
                            className="inline-flex rounded p-1.5 text-[#777777] hover:bg-black/10 md:hidden md:p-0.5 md:group-hover:inline-flex dark:hover:bg-white/10"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </span>
                        </span>
                      </SidebarProjectRow>

                      {menuProjectId === proj.id && (
                        <>
                          <div
                            className="fixed inset-0 z-20"
                            onClick={() => setMenuProjectId(null)}
                          />
                          <div
                            className="absolute top-10 right-2 z-30 w-48 rounded-xl border border-[#E5E5E5] bg-white p-1.5 text-xs shadow-xl md:top-9 md:w-44 dark:border-[#3A3A3A] dark:bg-[#2A2A2A]"
                            onMouseLeave={() => setMenuProjectId(null)}
                          >
                            {user && (
                              <button
                                type="button"
                                onClick={() => {
                                  setMenuProjectId(null);
                                  runActionAndCloseMobile(() => onShareProject(proj));
                                }}
                                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2.5 hover:bg-[#F5F5F5] md:py-1.5 dark:hover:bg-[#333333]"
                              >
                                <Users className="h-3.5 w-3.5 text-[#DC4C3E]" />
                                Condividi progetto
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setMenuProjectId(null);
                                onToggleFavoriteProject(proj);
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2.5 hover:bg-[#F5F5F5] md:py-1.5 dark:hover:bg-[#333333]"
                            >
                              <Star className="h-3.5 w-3.5 text-[#EB8909]" />
                              {proj.isFavorite ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setMenuProjectId(null);
                                runActionAndCloseMobile(() => onEditProject(proj));
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2.5 hover:bg-[#F5F5F5] md:py-1.5 dark:hover:bg-[#333333]"
                            >
                              <Settings className="h-3.5 w-3.5" />
                              Modifica progetto
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setMenuProjectId(null);
                                void onDeleteProject(proj);
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2.5 text-[#D1453B] hover:bg-red-50 md:py-1.5 dark:hover:bg-red-950/30"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Elimina progetto
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                };

                if (ownedProjects.length === 0 && ownedFolders.length === 0) {
                  return (
                    <button
                      type="button"
                      onClick={() => runActionAndCloseMobile(onCreateProject)}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2.5 text-xs text-[#777777] hover:bg-[#F2EFEA] md:py-2 dark:text-[#999999] dark:hover:bg-[#303030]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Crea il tuo primo progetto
                    </button>
                  );
                }

                return (
                  <>
                    {ownedFolders.map((folder) => {
                      const folderProjects = ownedProjects.filter((p) => p.folderId === folder.id);
                      const folderTaskCount = folderProjects.reduce(
                        (sum, p) => sum + (counts.byProject[p.id] ?? 0),
                        0
                      );
                      const isFolderOver = dragOverTarget === `folder:${folder.id}`;
                      const isFolderBefore =
                        dropIndicator?.type === 'folder' &&
                        dropIndicator.id === folder.id &&
                        dropIndicator.position === 'before';
                      const isFolderAfter =
                        dropIndicator?.type === 'folder' &&
                        dropIndicator.id === folder.id &&
                        dropIndicator.position === 'after';

                      const openFolderCtx = (x: number, y: number) => {
                        const ctxItems: ContextMenuItem[] = [
                          {
                            type: 'action',
                            id: 'new-proj-folder',
                            label: 'Nuovo progetto nella cartella',
                            icon: <Plus className="h-3.5 w-3.5 text-[#DC4C3E]" />,
                            onSelect: () =>
                              runActionAndCloseMobile(() => onCreateProjectInFolder(folder.id)),
                          },
                        ];
                        if (user) {
                          ctxItems.push({
                            type: 'action',
                            id: 'share-folder',
                            label: 'Condividi cartella',
                            icon: <Users className="h-3.5 w-3.5 text-[#DC4C3E]" />,
                            onSelect: () => runActionAndCloseMobile(() => onShareFolder(folder)),
                          });
                        }
                        ctxItems.push(
                          {
                            type: 'action',
                            id: 'edit-folder',
                            label: 'Modifica cartella',
                            icon: <Pencil className="h-3.5 w-3.5" />,
                            onSelect: () => runActionAndCloseMobile(() => onEditFolder(folder)),
                          },
                          { type: 'divider', id: 'div-fld' },
                          {
                            type: 'action',
                            id: 'del-folder',
                            label: 'Elimina cartella',
                            icon: <Trash2 className="h-3.5 w-3.5" />,
                            danger: true,
                            onSelect: () => onDeleteFolder(folder),
                          }
                        );
                        openContextMenu(x, y, ctxItems, folder.name);
                      };

                      return (
                        <div
                          key={folder.id}
                          onDragOver={(e) => {
                            if (draggingType === 'folder') {
                              if (draggingFolderId === folder.id) return;
                              e.preventDefault();
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              const position: 'before' | 'after' =
                                e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                              setDragOverTarget(null);
                              setDropIndicator({ type: 'folder', id: folder.id, position });
                              return;
                            }
                            if (draggingType === 'project' && draggingProjectIds.length > 0) {
                              e.preventDefault();
                              e.stopPropagation();
                              setDropIndicator(null);
                              setDragOverTarget(`folder:${folder.id}`);
                            }
                          }}
                          onDragLeave={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                              if (isFolderOver) setDragOverTarget(null);
                              if (
                                dropIndicator?.type === 'folder' &&
                                dropIndicator.id === folder.id
                              ) {
                                setDropIndicator(null);
                              }
                            }
                          }}
                          onDrop={(e) => void handleDropToFolder(e, folder)}
                          className={`relative space-y-0.5 rounded-xl transition-colors ${
                            isFolderOver ? 'bg-[#246FE0]/12 ring-2 ring-[#246FE0]/50' : ''
                          }`}
                        >
                          {isFolderBefore && (
                            <div className="pointer-events-none absolute top-0 right-1 left-1 z-10 h-0.5 rounded-full bg-[#DC4C3E]" />
                          )}
                          {isFolderAfter && (
                            <div className="pointer-events-none absolute right-1 bottom-0 left-1 z-10 h-0.5 rounded-full bg-[#DC4C3E]" />
                          )}
                          <SidebarProjectRow
                            draggable
                            onDragStart={(e) => {
                              e.stopPropagation();
                              setDraggingType('folder');
                              setDraggingFolderId(folder.id);
                              setDraggingProjectIds([]);
                              e.dataTransfer.effectAllowed = 'move';
                              e.dataTransfer.setData('application/x-taskflow-folder', folder.id);
                            }}
                            onDragEnd={resetDragState}
                            onClick={() => onToggleFolderCollapse(folder)}
                            onOpenContext={openFolderCtx}
                            className="group flex w-full items-center justify-between rounded-lg px-2.5 py-2.5 text-[14px] font-semibold text-[#444444] transition-colors hover:bg-[#F2EFEA] md:py-2 md:text-[13px] dark:text-[#CCCCCC] dark:hover:bg-[#303030]"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              {folder.collapsed ? (
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#888888]" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#888888]" />
                              )}
                              {folder.emoji ? (
                                <span className="text-sm leading-none">{folder.emoji}</span>
                              ) : folder.collapsed ? (
                                <Folder className="h-4 w-4 shrink-0" style={{ color: folder.color }} />
                              ) : (
                                <FolderOpen className="h-4 w-4 shrink-0" style={{ color: folder.color }} />
                              )}
                              <span className="truncate">{folder.name}</span>
                              {(folder.sharedCount ?? 0) > 0 && (
                                <Users className="h-3 w-3 shrink-0 text-[#888888]" />
                              )}
                            </span>
                            <span className="flex items-center gap-1">
                              {folderTaskCount > 0 && (
                                <span className="text-xs font-normal text-[#777777]">
                                  {folderTaskCount}
                                </span>
                              )}
                            </span>
                          </SidebarProjectRow>

                          {!folder.collapsed && (
                            <div className="space-y-0.5">
                              {folderProjects.length === 0 ? (
                                <div className="py-1 pl-8 text-[11px] text-[#999999]">
                                  {isFolderOver ? 'Rilascia qui' : 'Cartella vuota'}
                                </div>
                              ) : (
                                folderProjects.map((p) => renderOwnedProject(p, true))
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {hasDraggedProjectInFolder && (
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setDropIndicator(null);
                          setDragOverTarget('no-folder');
                        }}
                        onDragLeave={() => {
                          if (dragOverTarget === 'no-folder') setDragOverTarget(null);
                        }}
                        onDrop={(e) => void handleDropToRoot(e)}
                        className={`my-1.5 rounded-lg border border-dashed px-2.5 py-2 text-center text-[11px] font-medium transition-colors ${
                          dragOverTarget === 'no-folder'
                            ? 'border-[#DC4C3E] bg-[#DC4C3E]/15 text-[#DC4C3E] dark:text-[#FF8A80]'
                            : 'border-[#CCCCCC] bg-[#F7F5F2] text-[#666666] dark:border-[#444444] dark:bg-[#2C2C2C] dark:text-[#AAAAAA]'
                        }`}
                      >
                        Nessuna cartella · Rilascia qui
                      </div>
                    )}

                    {rootProjects.map((proj) => renderOwnedProject(proj, false))}
                  </>
                );
              })()}
            </div>
          </div>

          {/* Condivisi con me */}
          {(user || sharedProjects.length > 0 || sharedFolders.length > 0) && (
            <div>
              <div className="mb-1 flex items-center justify-between px-2.5">
                <span className="text-xs font-semibold text-[#666666] dark:text-[#999999]">
                  Condivisi con me
                </span>
                {user && (
                  <button
                    type="button"
                    onClick={() => runActionAndCloseMobile(onOpenJoinProject)}
                    title="Unisciti con codice invito"
                    className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] font-medium text-[#666666] hover:bg-[#EAE6E0] hover:text-[#202020] dark:text-[#AAAAAA] dark:hover:bg-[#333333]"
                  >
                    <Ticket className="h-3 w-3" />
                    Unisciti
                  </button>
                )}
              </div>

              <div className="space-y-0.5">
                {sharedProjects.length === 0 && sharedFolders.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => runActionAndCloseMobile(onOpenJoinProject)}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs text-[#777777] hover:bg-[#F2EFEA] dark:text-[#999999] dark:hover:bg-[#303030]"
                  >
                    <Ticket className="h-3.5 w-3.5" />
                    Inserisci un codice invito
                  </button>
                ) : (
                  <>
                    {sharedFolders.map((folder) => {
                      const folderProjs = sharedProjects.filter((p) => p.folderId === folder.id);
                      const openSharedFolderCtx = (x: number, y: number) => {
                        openContextMenu(
                          x,
                          y,
                          [
                            {
                              type: 'action',
                              id: 'leave-folder',
                              label: 'Lascia cartella',
                              icon: <LogOut className="h-3.5 w-3.5" />,
                              danger: true,
                              onSelect: () => void onLeaveFolder(folder),
                            },
                          ],
                          folder.name
                        );
                      };

                      return (
                        <div key={`shared-fld-${folder.id}`} className="space-y-0.5">
                          <SidebarProjectRow
                            onClick={() => onToggleFolderCollapse(folder)}
                            onOpenContext={openSharedFolderCtx}
                            className="group flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[14px] font-semibold text-[#444444] transition-colors hover:bg-[#F2EFEA] md:text-[13px] dark:text-[#CCCCCC] dark:hover:bg-[#303030]"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              {folder.collapsed ? (
                                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#888888]" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#888888]" />
                              )}
                              {folder.emoji ? (
                                <span className="text-sm leading-none">{folder.emoji}</span>
                              ) : folder.collapsed ? (
                                <Folder className="h-4 w-4 shrink-0" style={{ color: folder.color }} />
                              ) : (
                                <FolderOpen className="h-4 w-4 shrink-0" style={{ color: folder.color }} />
                              )}
                              <span className="min-w-0 truncate">
                                <span className="block truncate">{folder.name}</span>
                                {folder.ownerUsername && (
                                  <span className="block truncate text-[10px] font-normal text-[#888888]">
                                    @{folder.ownerUsername}
                                  </span>
                                )}
                              </span>
                            </span>
                            {folder.shareRole === 'viewer' && (
                              <Eye className="h-3 w-3 shrink-0 text-[#888888]" />
                            )}
                          </SidebarProjectRow>

                          {!folder.collapsed && (
                            <div className="space-y-0.5 pl-4">
                              {folderProjs.map((proj) => {
                                const active = isNavActive({ type: 'project', projectId: proj.id });
                                return (
                                  <SidebarProjectRow
                                    key={proj.id}
                                    onClick={() => selectAndClose({ type: 'project', projectId: proj.id })}
                                    onOpenContext={openSharedFolderCtx}
                                    className={navBtnClass(active)}
                                  >
                                    <span className="flex min-w-0 items-center gap-2.5">
                                      {renderProjectIcon(proj)}
                                      <span className="truncate">{proj.name}</span>
                                    </span>
                                    {(counts.byProject[proj.id] ?? 0) > 0 && (
                                      <span className="text-xs text-[#777777]">
                                        {counts.byProject[proj.id]}
                                      </span>
                                    )}
                                  </SidebarProjectRow>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {sharedProjects
                      .filter((p) => !p.folderId || !sharedFolders.some((f) => f.id === p.folderId))
                      .map((proj) => {
                        const active = isNavActive({ type: 'project', projectId: proj.id });
                        const openSharedCtx = (x: number, y: number) => {
                          openContextMenu(
                            x,
                            y,
                            [
                              {
                                type: 'action',
                                id: 'leave',
                                label: 'Lascia progetto',
                                icon: <LogOut className="h-3.5 w-3.5" />,
                                danger: true,
                                onSelect: () => void onLeaveProject(proj),
                              },
                            ],
                            proj.name
                          );
                        };

                        return (
                          <div key={proj.id} className="relative">
                            <SidebarProjectRow
                              onClick={() => selectAndClose({ type: 'project', projectId: proj.id })}
                              onOpenContext={openSharedCtx}
                              className={navBtnClass(active)}
                            >
                              <span className="flex min-w-0 items-center gap-2.5">
                                {renderProjectIcon(proj)}
                                <span className="min-w-0 truncate">
                                  <span className="block truncate">{proj.name}</span>
                                  {proj.ownerUsername && (
                                    <span className="block truncate text-[10px] font-normal text-[#888888]">
                                      @{proj.ownerUsername}
                                    </span>
                                  )}
                                </span>
                              </span>
                              <span className="flex items-center gap-1">
                                {proj.shareRole === 'viewer' && (
                                  <Eye className="h-3 w-3 text-[#888888]" />
                                )}
                                {(counts.byProject[proj.id] ?? 0) > 0 && (
                                  <span className="text-xs text-[#777777] md:group-hover:hidden">
                                    {counts.byProject[proj.id]}
                                  </span>
                                )}
                                <span
                                  role="button"
                                  tabIndex={0}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setMenuProjectId(menuProjectId === proj.id ? null : proj.id);
                                  }}
                                  className="inline-flex rounded p-1.5 text-[#777777] hover:bg-black/10 md:hidden md:p-0.5 md:group-hover:inline-flex dark:hover:bg-white/10"
                                >
                                  <MoreHorizontal className="h-4 w-4" />
                                </span>
                              </span>
                            </SidebarProjectRow>

                            {menuProjectId === proj.id && (
                              <>
                                <div
                                  className="fixed inset-0 z-20"
                                  onClick={() => setMenuProjectId(null)}
                                />
                                <div
                                  className="absolute top-10 right-2 z-30 w-44 rounded-xl border border-[#E5E5E5] bg-white p-1.5 text-xs shadow-xl md:top-9 dark:border-[#3A3A3A] dark:bg-[#2A2A2A]"
                                  onMouseLeave={() => setMenuProjectId(null)}
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setMenuProjectId(null);
                                      void onLeaveProject(proj);
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2.5 text-[#D1453B] hover:bg-red-50 md:py-1.5 dark:hover:bg-red-950/30"
                                  >
                                    <LogOut className="h-3.5 w-3.5" />
                                    Lascia progetto
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        );
                      })}
                  </>
                )}
              </div>
            </div>
          )}
        </nav>

        {/* Footer: Dati di esempio + Installa PWA */}
        <div className="space-y-2 border-t border-[#EEEEEE] p-2.5 dark:border-[#2F2F2F]">
          {hasSampleData && (
            <div className="rounded-xl bg-[#FFF6F4] p-2.5 text-xs dark:bg-[#332422]">
              <div className="flex items-center gap-1.5 font-semibold text-[#DC4C3E] dark:text-[#FF8A80]">
                <Sparkles className="h-3.5 w-3.5" />
                Dati di esempio attivi
              </div>
              <p className="mt-0.5 text-[11px] text-[#666666] dark:text-[#BBBBBB]">
                Puoi rimuoverli tutti in un clic quando vuoi.
              </p>
              <button
                type="button"
                onClick={onClearSampleData}
                className="mt-2 w-full rounded-lg bg-[#DC4C3E] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#C53727]"
              >
                Rimuovi dati di esempio
              </button>
            </div>
          )}

          {canInstallPwa && (
            <button
              type="button"
              onClick={onInstallPwa}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#DC4C3E]/30 bg-white px-3 py-2 text-xs font-semibold text-[#DC4C3E] hover:bg-[#FFF5F4] dark:bg-[#1E1E1E] dark:text-[#FF7A6E]"
            >
              <Download className="h-3.5 w-3.5" />
              Installa app sul dispositivo
            </button>
          )}
        </div>
      </aside>
    </>
  );
};
