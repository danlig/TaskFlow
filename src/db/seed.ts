import { INBOX_PROJECT_ID, type AppSettings, type Label, type Project, type SavedFilter, type Section, type Task } from '../types/todo';
import { addDaysISO, getTodayISO } from '../utils/dateUtils';
import { db } from './database';

export async function ensureInboxAndSettings(): Promise<AppSettings> {
  const inbox = await db.projects.get(INBOX_PROJECT_ID);
  if (!inbox) {
    await db.projects.put({
      id: INBOX_PROJECT_ID,
      name: 'Inbox',
      color: '#246FE0',
      isFavorite: false,
      isInbox: true,
      viewMode: 'list',
      order: 0,
      createdAt: Date.now(),
      updatedAt: 0,
    });
  }

  let settings = await db.settings.get('default');
  if (!settings) {
    settings = {
      id: 'default',
      theme: 'system',
      notificationsEnabled: false,
      soundEnabled: true,
      sampleDataDismissed: false,
    };
    await db.settings.put(settings);
  }
  return settings;
}

export async function seedSampleData(): Promise<void> {
  const now = Date.now();
  const today = getTodayISO();
  const tomorrow = addDaysISO(today, 1);

  const sampleProject: Project = {
    id: 'sample-project-welcome',
    name: 'Benvenuto',
    color: '#DC4C3E',
    isFavorite: true,
    isInbox: false,
    viewMode: 'list',
    order: 1,
    createdAt: now,
    isSample: true,
  };

  const sampleSections: Section[] = [
    {
      id: 'sample-sec-todo',
      projectId: sampleProject.id,
      name: 'Da fare',
      order: 0,
      collapsed: false,
      createdAt: now,
      isSample: true,
    },
    {
      id: 'sample-sec-doing',
      projectId: sampleProject.id,
      name: 'In corso',
      order: 1,
      collapsed: false,
      createdAt: now,
      isSample: true,
    },
  ];

  const sampleLabels: Label[] = [
    { id: 'sample-lbl-veloce', name: 'veloce', color: '#299438', isFavorite: false, order: 0, isSample: true },
    { id: 'sample-lbl-casa', name: 'casa', color: '#FF9933', isFavorite: false, order: 1, isSample: true },
    { id: 'sample-lbl-lavoro', name: 'lavoro', color: '#4073FF', isFavorite: true, order: 2, isSample: true },
  ];

  const sampleFilters: SavedFilter[] = [
    {
      id: 'sample-flt-high',
      name: 'Priorità alta',
      query: 'p1 | p2',
      color: '#D1453B',
      isFavorite: true,
      order: 0,
      isSample: true,
    },
    {
      id: 'sample-flt-nodate',
      name: 'Senza data',
      query: 'senza data',
      color: '#808080',
      isFavorite: false,
      order: 1,
      isSample: true,
    },
  ];

  const sampleTasks: Task[] = [
    {
      id: 'sample-task-1',
      title: 'Premi Q per aggiungere una nuova attività con testo naturale',
      description: 'Prova a scrivere: "Comprare il latte domani alle 18:00 p2 @casa"',
      projectId: INBOX_PROJECT_ID,
      sectionId: null,
      parentId: null,
      priority: 2,
      dueDate: today,
      dueTime: '18:00',
      recurrence: null,
      labelIds: ['sample-lbl-veloce'],
      isCompleted: false,
      completedAt: null,
      order: 0,
      notifiedAt: null,
      createdAt: now,
      isSample: true,
    },
    {
      id: 'sample-task-2',
      title: 'Revisione giornaliera della lista Oggi',
      description: 'Attività ricorrente: completandola si riprogrammerà automaticamente a domani.',
      projectId: sampleProject.id,
      sectionId: 'sample-sec-todo',
      parentId: null,
      priority: 3,
      dueDate: today,
      dueTime: null,
      recurrence: { type: 'daily', interval: 1 },
      labelIds: ['sample-lbl-lavoro'],
      isCompleted: false,
      completedAt: null,
      order: 1,
      notifiedAt: null,
      createdAt: now + 1,
      isSample: true,
    },
    {
      id: 'sample-task-3',
      title: 'Organizza il progetto con i sotto-task',
      description: 'Apri questa attività per vedere i sotto-task e provare la vista Bacheca (Kanban) in alto a destra.',
      projectId: sampleProject.id,
      sectionId: 'sample-sec-doing',
      parentId: null,
      priority: 1,
      dueDate: tomorrow,
      dueTime: null,
      recurrence: null,
      labelIds: ['sample-lbl-lavoro'],
      isCompleted: false,
      completedAt: null,
      order: 2,
      notifiedAt: null,
      createdAt: now + 2,
      isSample: true,
    },
    {
      id: 'sample-task-3-sub1',
      title: 'Trascina una card tra le colonne in vista Bacheca',
      description: '',
      projectId: sampleProject.id,
      sectionId: 'sample-sec-doing',
      parentId: 'sample-task-3',
      priority: 4,
      dueDate: null,
      dueTime: null,
      recurrence: null,
      labelIds: [],
      isCompleted: false,
      completedAt: null,
      order: 0,
      notifiedAt: null,
      createdAt: now + 3,
      isSample: true,
    },
    {
      id: 'sample-task-3-sub2',
      title: 'Esporta un backup JSON dalle Impostazioni',
      description: '',
      projectId: sampleProject.id,
      sectionId: 'sample-sec-doing',
      parentId: 'sample-task-3',
      priority: 4,
      dueDate: null,
      dueTime: null,
      recurrence: null,
      labelIds: [],
      isCompleted: true,
      completedAt: now,
      order: 1,
      notifiedAt: null,
      createdAt: now + 4,
      isSample: true,
    },
    {
      id: 'sample-task-4',
      title: 'Esplora i filtri e le etichette personalizzate',
      description: 'Puoi cercare rapidamente qualsiasi attività premendo Ctrl+K (o Cmd+K).',
      projectId: INBOX_PROJECT_ID,
      sectionId: null,
      parentId: null,
      priority: 4,
      dueDate: null,
      dueTime: null,
      recurrence: null,
      labelIds: ['sample-lbl-casa'],
      isCompleted: false,
      completedAt: null,
      order: 1,
      notifiedAt: null,
      createdAt: now + 5,
      isSample: true,
    },
  ];

  await db.transaction('rw', db.projects, db.sections, db.labels, db.filters, db.tasks, async () => {
    await db.projects.bulkPut([sampleProject]);
    await db.sections.bulkPut(sampleSections);
    await db.labels.bulkPut(sampleLabels);
    await db.filters.bulkPut(sampleFilters);
    await db.tasks.bulkPut(sampleTasks);
  });
}

let initPromise: Promise<void> | null = null;

export function ensureInitialized(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      const settings = await ensureInboxAndSettings();
      const projectCount = await db.projects.count();
      const taskCount = await db.tasks.count();
      if (!settings.sampleDataDismissed && projectCount <= 1 && taskCount === 0) {
        await seedSampleData();
      }
    })();
  }
  return initPromise;
}

export async function clearSampleData(): Promise<void> {
  await db.transaction(
    'rw',
    [db.projects, db.sections, db.tasks, db.labels, db.filters, db.settings],
    async () => {
      const sampleTasks = await db.tasks.filter((t) => Boolean(t.isSample)).toArray();
      await db.tasks.bulkDelete(sampleTasks.map((t) => t.id));

      const sampleSections = await db.sections.filter((s) => Boolean(s.isSample)).toArray();
      await db.sections.bulkDelete(sampleSections.map((s) => s.id));

      const sampleProjects = await db.projects
        .filter((p) => Boolean(p.isSample) && !p.isInbox)
        .toArray();
      await db.projects.bulkDelete(sampleProjects.map((p) => p.id));

      const sampleLabels = await db.labels.filter((l) => Boolean(l.isSample)).toArray();
      await db.labels.bulkDelete(sampleLabels.map((l) => l.id));

      const sampleFilters = await db.filters.filter((f) => Boolean(f.isSample)).toArray();
      await db.filters.bulkDelete(sampleFilters.map((f) => f.id));

      const current = await db.settings.get('default');
      await db.settings.put({
        id: 'default',
        theme: current?.theme ?? 'system',
        notificationsEnabled: current?.notificationsEnabled ?? false,
        soundEnabled: current?.soundEnabled ?? true,
        sampleDataDismissed: true,
      });
    }
  );
}
