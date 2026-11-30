export type Priority = 1 | 2 | 3 | 4;

export type RecurrenceType = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface RecurrenceRule {
  type: RecurrenceType;
  interval: number;
  daysOfWeek?: number[]; // 0 = Domenica, 1 = Lunedì ... 6 = Sabato
}

export type ShareRole = 'editor' | 'viewer';
export type ProjectRole = 'owner' | ShareRole;
export type KanbanStatus = 'todo' | 'in_progress' | 'done';

export interface ProjectMember {
  userId: string;
  username: string;
  role: ProjectRole;
}

export interface Project {
  id: string;
  name: string;
  color: string;
  emoji?: string | null;
  folderId?: string | null;
  isFavorite: boolean;
  isInbox: boolean;
  viewMode: 'list' | 'board' | 'workflow';
  order: number;
  createdAt: number;
  updatedAt?: number;
  isSample?: boolean;
  ownerId?: string;
  ownerUsername?: string;
  shareRole?: ProjectRole;
  sharedCount?: number;
  members?: ProjectMember[];
}

export function isCollaborativeProject(project?: Project | null): boolean {
  return Boolean(
    project &&
      ((project.sharedCount ?? 0) > 0 ||
        (project.shareRole && project.shareRole !== 'owner') ||
        (project.members && project.members.length > 1))
  );
}

export interface ProjectFolder {
  id: string;
  name: string;
  color: string;
  emoji?: string | null;
  collapsed: boolean;
  order: number;
  createdAt: number;
  updatedAt?: number;
  isSample?: boolean;
  ownerId?: string;
  ownerUsername?: string;
  shareRole?: ProjectRole;
  sharedCount?: number;
}

export type HabitFrequencyType = 'specific_days' | 'times_per_week' | 'interval';
export type HabitGoalType = 'binary' | 'quantitative';
export type HabitTimeOfDay = 'morning' | 'afternoon' | 'evening' | 'anytime';

export interface HabitFrequency {
  type: HabitFrequencyType;
  daysOfWeek?: number[]; // 0 = Domenica .. 6 = Sabato
  timesPerWeek?: number; // 1..7
  intervalDays?: number; // >= 1
  startDate?: string; // YYYY-MM-DD
}

export interface Habit {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  frequency: HabitFrequency;
  goalType: HabitGoalType;
  targetValue: number;
  stepValue: number;
  unit: string;
  autoLog: boolean;
  reminders: string[]; // HH:mm[]
  timeOfDay: HabitTimeOfDay;
  pomodoroMinutes?: number | null;
  archived: boolean;
  order: number;
  createdAt: number;
  updatedAt?: number;
}

export interface HabitCheckIn {
  id: string; // `${habitId}:${date}`
  habitId: string;
  date: string; // YYYY-MM-DD
  value: number;
  completed: boolean;
  note: string;
  focusMinutes: number;
  updatedAt: number;
}

export interface Section {
  id: string;
  projectId: string;
  projectOwnerId?: string;
  name: string;
  order: number;
  collapsed: boolean;
  createdAt: number;
  updatedAt?: number;
  isSample?: boolean;
  createdByUserId?: string | null;
  createdByUsername?: string | null;
  assignedToUserId?: string | null;
  assignedToUsername?: string | null;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  projectId: string;
  projectOwnerId?: string;
  sectionId: string | null;
  parentId: string | null;
  priority: Priority;
  dueDate: string | null; // YYYY-MM-DD
  dueTime: string | null; // HH:mm
  recurrence: RecurrenceRule | null;
  labelIds: string[];
  isCompleted: boolean;
  completedAt: number | null;
  order: number;
  kanbanStatus?: KanbanStatus | null;
  estimatedMinutes?: number | null;
  notifiedAt: number | null;
  createdAt: number;
  updatedAt?: number;
  isSample?: boolean;
  createdByUserId?: string | null;
  createdByUsername?: string | null;
  assignedToUserId?: string | null;
  assignedToUsername?: string | null;
}

export interface Label {
  id: string;
  name: string;
  color: string;
  isFavorite: boolean;
  order: number;
  updatedAt?: number;
  isSample?: boolean;
}

export interface SavedFilter {
  id: string;
  name: string;
  query: string;
  color: string;
  isFavorite: boolean;
  order: number;
  updatedAt?: number;
  isSample?: boolean;
}

export interface AppSettings {
  id: 'default';
  theme: 'light' | 'dark' | 'system';
  notificationsEnabled: boolean;
  soundEnabled?: boolean;
  sampleDataDismissed: boolean;
}

export type UserRole = 'admin' | 'user';
export type UserStatus = 'active' | 'pending' | 'suspended';

export interface AuthUser {
  id: string;
  username: string;
  role: UserRole;
  status: UserStatus;
  mustChangePassword: boolean;
  createdAt: number;
  lastLoginAt: number | null;
}

export interface AdminUser extends AuthUser {
  updatedAt: number;
  approvedAt: number | null;
  approvedBy: string | null;
  registrationIp: string | null;
  lastLoginIp: string | null;
}

export type PomodoroPhase = 'focus' | 'shortBreak' | 'longBreak';

export interface PomodoroDurations {
  focus: number;
  shortBreak: number;
  longBreak: number;
}

export interface PomodoroState {
  id: 'default';
  phase: PomodoroPhase;
  secondsLeft: number;
  endTimeMs: number | null;
  isRunning: boolean;
  taskId: string | null;
  habitId: string | null;
  completedPomodoros: number;
  sessionMinutes: number;
  durations: PomodoroDurations;
  controllerClientId?: string | null;
  updatedAt: number;
}

export type SyncEntityType =
  | 'project'
  | 'section'
  | 'task'
  | 'label'
  | 'filter'
  | 'folder'
  | 'habit'
  | 'habit_checkin'
  | 'pomodoro';

export interface SyncOutboxEntry {
  key: string; // `${entityType}:${entityId}`
  entityType: SyncEntityType;
  entityId: string;
  action: 'upsert' | 'delete';
  updatedAt: number;
  projectOwnerId?: string;
}

export interface ProjectCollaborator {
  userId: string;
  username: string;
  role: ShareRole;
  createdAt: number;
}

export interface ProjectInvite {
  id: string;
  code: string;
  role: ShareRole;
  createdAt: number;
}

export interface ProjectPublicLink {
  token: string;
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PublicProjectPayload {
  project: {
    id: string;
    name: string;
    color: string;
    viewMode: 'list' | 'board';
    ownerUsername: string;
  };
  sections: Section[];
  tasks: Task[];
}

export interface SyncMetaState {
  id: 'state';
  userId: string;
  user?: AuthUser;
  lastCursor: number;
  lastSyncedAt: number | null;
  pendingReplaceAll?: boolean;
}

export type ViewSelection =
  | { type: 'inbox' }
  | { type: 'today' }
  | { type: 'upcoming' }
  | { type: 'calendar' }
  | { type: 'habits' }
  | { type: 'eisenhower' }
  | { type: 'filters-labels' }
  | { type: 'completed' }
  | { type: 'project'; projectId: string }
  | { type: 'filter'; filterId: string }
  | { type: 'label'; labelId: string };

export const INBOX_PROJECT_ID = 'inbox';

export const TODOIST_COLORS: ReadonlyArray<{ name: string; hex: string }> = [
  { name: 'Rosso corallo', hex: '#DC4C3E' },
  { name: 'Lampone', hex: '#B8255F' },
  { name: 'Arancione', hex: '#FF9933' },
  { name: 'Giallo ocra', hex: '#FAD000' },
  { name: 'Verde oliva', hex: '#AFB83B' },
  { name: 'Verde menta', hex: '#299438' },
  { name: 'Turchese', hex: '#158FAD' },
  { name: 'Blu cielo', hex: '#14AAF5' },
  { name: 'Blu cobalto', hex: '#4073FF' },
  { name: 'Viola', hex: '#884DFF' },
  { name: 'Lavanda', hex: '#AF38EB' },
  { name: 'Grigio antracite', hex: '#808080' },
];

export const PRIORITY_CONFIG: Record<
  Priority,
  { label: string; shortLabel: string; color: string; bgTint: string }
> = {
  1: { label: 'Priorità 1', shortLabel: 'P1', color: '#D1453B', bgTint: 'rgba(209, 69, 59, 0.12)' },
  2: { label: 'Priorità 2', shortLabel: 'P2', color: '#EB8909', bgTint: 'rgba(235, 137, 9, 0.12)' },
  3: { label: 'Priorità 3', shortLabel: 'P3', color: '#246FE0', bgTint: 'rgba(36, 111, 224, 0.12)' },
  4: { label: 'Priorità 4', shortLabel: 'P4', color: '#808080', bgTint: 'rgba(128, 128, 128, 0.12)' },
};
