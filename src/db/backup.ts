import {
  INBOX_PROJECT_ID,
  type AppSettings,
  type Habit,
  type HabitCheckIn,
  type Label,
  type Project,
  type ProjectFolder,
  type SavedFilter,
  type Section,
  type Task,
} from '../types/todo';
import { getTodayISO } from '../utils/dateUtils';
import { db, notifyLocalMutation } from './database';
import { ensureInboxAndSettings } from './seed';

export interface BackupPayload {
  version: 1;
  exportedAt: string;
  projects: Project[];
  sections: Section[];
  tasks: Task[];
  labels: Label[];
  filters: SavedFilter[];
  folders?: ProjectFolder[];
  habits?: Habit[];
  habitCheckIns?: HabitCheckIn[];
  settings?: AppSettings;
}

export async function exportDatabaseToJson(): Promise<void> {
  const [projects, sections, tasks, labels, filters, folders, habits, habitCheckIns, settings] =
    await Promise.all([
      db.projects.toArray(),
      db.sections.toArray(),
      db.tasks.toArray(),
      db.labels.toArray(),
      db.filters.toArray(),
      db.folders.toArray(),
      db.habits.toArray(),
      db.habitCheckIns.toArray(),
      db.settings.get('default'),
    ]);

  const payload: BackupPayload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    projects,
    sections,
    tasks,
    labels,
    filters,
    folders,
    habits,
    habitCheckIns,
    settings,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `taskflow-backup-${getTodayISO()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null;
}

export async function importDatabaseFromJson(file: File): Promise<{
  projects: number;
  tasks: number;
}> {
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Il file selezionato non contiene JSON valido.');
  }

  if (!isRecord(parsed) || parsed.version !== 1) {
    throw new Error('Formato backup non riconosciuto (atteso version: 1).');
  }

  const projects = Array.isArray(parsed.projects) ? (parsed.projects as Project[]) : null;
  const sections = Array.isArray(parsed.sections) ? (parsed.sections as Section[]) : [];
  const tasks = Array.isArray(parsed.tasks) ? (parsed.tasks as Task[]) : null;
  const labels = Array.isArray(parsed.labels) ? (parsed.labels as Label[]) : [];
  const filters = Array.isArray(parsed.filters) ? (parsed.filters as SavedFilter[]) : [];
  const folders = Array.isArray(parsed.folders) ? (parsed.folders as ProjectFolder[]) : [];
  const habits = Array.isArray(parsed.habits) ? (parsed.habits as Habit[]) : [];
  const habitCheckIns = Array.isArray(parsed.habitCheckIns)
    ? (parsed.habitCheckIns as HabitCheckIn[])
    : [];

  if (!projects || !tasks) {
    throw new Error('Backup incompleto: mancano progetti o attività.');
  }

  const now = Date.now();
  const normalizedProjects = projects.map((p) => ({ ...p, isSample: false, updatedAt: now }));
  const normalizedSections = sections.map((s) => ({ ...s, isSample: false, updatedAt: now }));
  const normalizedTasks = tasks.map((t) => ({ ...t, isSample: false, updatedAt: now }));
  const normalizedLabels = labels.map((l) => ({ ...l, isSample: false, updatedAt: now }));
  const normalizedFilters = filters.map((f) => ({ ...f, isSample: false, updatedAt: now }));
  const normalizedFolders = folders.map((f) => ({ ...f, isSample: false, updatedAt: now }));
  const normalizedHabits = habits.map((h) => ({ ...h, updatedAt: now }));
  const normalizedCheckIns = habitCheckIns.map((c) => ({ ...c, updatedAt: now }));

  await db.transaction(
    'rw',
    [
      db.projects,
      db.sections,
      db.tasks,
      db.labels,
      db.filters,
      db.folders,
      db.habits,
      db.habitCheckIns,
      db.settings,
      db.syncOutbox,
      db.syncMeta,
    ],
    async () => {
      await Promise.all([
        db.projects.clear(),
        db.sections.clear(),
        db.tasks.clear(),
        db.labels.clear(),
        db.filters.clear(),
        db.folders.clear(),
        db.habits.clear(),
        db.habitCheckIns.clear(),
        db.syncOutbox.clear(),
      ]);

      await db.projects.bulkPut(normalizedProjects);
      if (normalizedSections.length > 0) await db.sections.bulkPut(normalizedSections);
      if (normalizedTasks.length > 0) await db.tasks.bulkPut(normalizedTasks);
      if (normalizedLabels.length > 0) await db.labels.bulkPut(normalizedLabels);
      if (normalizedFilters.length > 0) await db.filters.bulkPut(normalizedFilters);
      if (normalizedFolders.length > 0) await db.folders.bulkPut(normalizedFolders);
      if (normalizedHabits.length > 0) await db.habits.bulkPut(normalizedHabits);
      if (normalizedCheckIns.length > 0) await db.habitCheckIns.bulkPut(normalizedCheckIns);

      if (isRecord(parsed.settings)) {
        const s = parsed.settings as Partial<AppSettings>;
        await db.settings.put({
          id: 'default',
          theme: s.theme === 'light' || s.theme === 'dark' || s.theme === 'system' ? s.theme : 'system',
          notificationsEnabled: Boolean(s.notificationsEnabled),
          soundEnabled: s.soundEnabled !== false,
          sampleDataDismissed: Boolean(s.sampleDataDismissed),
        });
      }

      const meta = await db.syncMeta.get('state');
      if (meta) {
        await db.syncMeta.put({
          ...meta,
          pendingReplaceAll: true,
        });
      }
    }
  );

  await ensureInboxAndSettings();

  // Verify Inbox exists cleanly
  const inbox = await db.projects.get(INBOX_PROJECT_ID);
  if (!inbox) {
    throw new Error('Errore nel ripristino del progetto Inbox.');
  }

  notifyLocalMutation();
  return { projects: normalizedProjects.length, tasks: normalizedTasks.length };
}
