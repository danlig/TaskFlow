import { describe, expect, it } from 'vitest';
import type { Label, Project, Task } from '../../types/todo';
import { evaluateFilterQuery } from '../filterQuery';
import { parseTaskInput } from '../nlpParser';

const projects: Project[] = [
  { id: 'inbox', name: 'Inbox', color: '#246FE0', isFavorite: false, isInbox: true, viewMode: 'list', order: 0, createdAt: 0 },
  { id: 'p-work', name: 'Lavoro', color: '#DC4C3E', isFavorite: false, isInbox: false, viewMode: 'list', order: 1, createdAt: 0 },
  { id: 'p-home', name: 'Casa Mia', color: '#299438', isFavorite: false, isInbox: false, viewMode: 'list', order: 2, createdAt: 0 },
];

const labels: Label[] = [
  { id: 'l-veloce', name: 'veloce', color: '#299438', isFavorite: false, order: 0 },
  { id: 'l-spesa', name: 'spesa', color: '#FF9933', isFavorite: false, order: 1 },
];

// Wednesday 2026-11-25 10:00
const refDate = new Date(2026, 10, 25, 10, 0, 0);

describe('parseTaskInput (NLP Italiano)', () => {
  it('estrae data relativa, orario, priorità, progetto ed etichette', () => {
    const res = parseTaskInput(
      'Inviare report trimestrale domani alle 14:30 p1 #Lavoro @veloce',
      projects,
      labels,
      refDate
    );

    expect(res.cleanTitle).toBe('Inviare report trimestrale');
    expect(res.dueDate).toBe('2026-11-26');
    expect(res.dueTime).toBe('14:30');
    expect(res.priority).toBe(1);
    expect(res.projectId).toBe('p-work');
    expect(res.labelIds).toEqual(['l-veloce']);
  });

  it('supporta progetti con più parole e ricorrenza giornaliera', () => {
    const res = parseTaskInput(
      'Annaffiare le piante ogni giorno ore 9 #Casa Mia @spesa',
      projects,
      labels,
      refDate
    );

    expect(res.cleanTitle).toBe('Annaffiare le piante');
    expect(res.dueDate).toBe('2026-11-25');
    expect(res.dueTime).toBe('09:00');
    expect(res.recurrence).toEqual({ type: 'daily', interval: 1 });
    expect(res.projectId).toBe('p-home');
    expect(res.labelIds).toEqual(['l-spesa']);
  });

  it('riconosce ogni lunedì e imposta la prossima data coerente', () => {
    const res = parseTaskInput('Riunione settimanale ogni lunedì 10:15 p2', projects, labels, refDate);
    expect(res.cleanTitle).toBe('Riunione settimanale');
    expect(res.recurrence).toEqual({ type: 'weekly', interval: 1, daysOfWeek: [1] });
    expect(res.dueDate).toBe('2026-11-30');
    expect(res.dueTime).toBe('10:15');
    expect(res.priority).toBe(2);
  });

  it('riconosce date GG/MM e nomi mese italiani', () => {
    const r1 = parseTaskInput('Prenotare visita 12/12', projects, labels, refDate);
    expect(r1.cleanTitle).toBe('Prenotare visita');
    expect(r1.dueDate).toBe('2026-12-12');

    const r2 = parseTaskInput('Festa aziendale 5 gennaio', projects, labels, refDate);
    expect(r2.cleanTitle).toBe('Festa aziendale');
    expect(r2.dueDate).toBe('2027-01-05');
  });

  it('riconosce oggi, dopodomani e weekend', () => {
    expect(parseTaskInput('Chiamare Marco oggi', projects, labels, refDate).dueDate).toBe('2026-11-25');
    expect(parseTaskInput('Spesa dopodomani', projects, labels, refDate).dueDate).toBe('2026-11-27');
    expect(parseTaskInput('Pulizie weekend', projects, labels, refDate).dueDate).toBe('2026-11-28');
  });

  it('assegna il task a un membro del progetto tramite @username', () => {
    const sharedProjects: Project[] = [
      ...projects,
      {
        id: 'p-team',
        name: 'TeamApp',
        color: '#246FE0',
        isFavorite: false,
        isInbox: false,
        viewMode: 'list',
        order: 3,
        createdAt: 0,
        sharedCount: 1,
        members: [
          { userId: 'u1', username: 'daniele', role: 'owner' },
          { userId: 'u2', username: 'mario', role: 'editor' },
        ],
      },
    ];

    const res = parseTaskInput('Deploy backend #TeamApp @mario @veloce', sharedProjects, labels, refDate);
    expect(res.cleanTitle).toBe('Deploy backend');
    expect(res.projectId).toBe('p-team');
    expect(res.assignedToUserId).toBe('u2');
    expect(res.assignedToUsername).toBe('mario');
    expect(res.labelIds).toEqual(['l-veloce']);
  });
});

describe('evaluateFilterQuery', () => {
  const projMap = new Map(projects.map((p) => [p.id, p]));
  const lblMap = new Map(labels.map((l) => [l.id, l]));

  const sampleTask: Task = {
    id: 't1',
    title: 'Controllare budget',
    description: '',
    projectId: 'p-work',
    sectionId: null,
    parentId: null,
    priority: 1,
    dueDate: '2026-11-25',
    dueTime: null,
    recurrence: null,
    labelIds: ['l-veloce'],
    isCompleted: false,
    completedAt: null,
    order: 0,
    notifiedAt: null,
    createdAt: 0,
  };

  it('valuta operatori & e | correttamente', () => {
    expect(evaluateFilterQuery('p1 & oggi', sampleTask, projMap, lblMap, refDate)).toBe(true);
    expect(evaluateFilterQuery('p2 | @veloce', sampleTask, projMap, lblMap, refDate)).toBe(true);
    expect(evaluateFilterQuery('p1 & #Casa Mia', sampleTask, projMap, lblMap, refDate)).toBe(false);
    expect(evaluateFilterQuery('!senza data & #Lavoro', sampleTask, projMap, lblMap, refDate)).toBe(true);
  });
});
