import {
  INBOX_PROJECT_ID,
  type AppSettings,
  type Label,
  type Project,
  type SavedFilter,
  type Section,
  type Task,
} from '../types/todo';
import { getTodayISO } from '../utils/dateUtils';
import { db } from './database';
import { ensureInboxAndSettings } from './seed';

export interface BackupPayload {
  version: 1;
  exportedAt: string;
  projects: Project[];
  sections: Section[];
  tasks: Task[];
  labels: Label[];
  filters: SavedFilter[];
  settings?: AppSettings;
}

export async function exportDatabaseToJson(): Promise<void> {
  const [projects, sections, tasks, labels, filters, settings] = await Promise.all([
    db.projects.toArray(),
    db.sections.toArray(),
    db.tasks.toArray(),
    db.labels.toArray(),
    db.filters.toArray(),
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

  if (!projects || !tasks) {
    throw new Error('Backup incompleto: mancano progetti o attività.');
  }

  await db.transaction(
    'rw',
    [db.projects, db.sections, db.tasks, db.labels, db.filters, db.settings],
    async () => {
      await Promise.all([
        db.projects.clear(),
        db.sections.clear(),
        db.tasks.clear(),
        db.labels.clear(),
        db.filters.clear(),
      ]);

      await db.projects.bulkPut(projects);
      if (sections.length > 0) await db.sections.bulkPut(sections);
      if (tasks.length > 0) await db.tasks.bulkPut(tasks);
      if (labels.length > 0) await db.labels.bulkPut(labels);
      if (filters.length > 0) await db.filters.bulkPut(filters);

      if (isRecord(parsed.settings)) {
        const s = parsed.settings as Partial<AppSettings>;
        await db.settings.put({
          id: 'default',
          theme: s.theme === 'light' || s.theme === 'dark' || s.theme === 'system' ? s.theme : 'system',
          notificationsEnabled: Boolean(s.notificationsEnabled),
          sampleDataDismissed: Boolean(s.sampleDataDismissed),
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

  return { projects: projects.length, tasks: tasks.length };
}
