import { describe, expect, it } from 'vitest';
import type { Label, Project, ProjectMember } from '../../types/todo';
import {
  applyAutocompleteSuggestion,
  getAutocompleteMatch,
  getAutocompleteSuggestions,
} from '../taskAutocomplete';

const projects: Project[] = [
  { id: 'inbox', name: 'Inbox', color: '#246FE0', isFavorite: false, isInbox: true, viewMode: 'list', order: 0, createdAt: 0 },
  { id: 'p-work', name: 'Lavoro', color: '#DC4C3E', isFavorite: false, isInbox: false, viewMode: 'list', order: 1, createdAt: 0 },
  { id: 'p-viewer', name: 'SolaLettura', color: '#888888', isFavorite: false, isInbox: false, viewMode: 'list', order: 2, createdAt: 0, shareRole: 'viewer' },
];

const labels: Label[] = [
  { id: 'l-veloce', name: 'veloce', color: '#299438', isFavorite: false, order: 0 },
  { id: 'l-casa', name: 'casa', color: '#FF9933', isFavorite: false, order: 1 },
];

const members: ProjectMember[] = [
  { userId: 'u1', username: 'daniele', role: 'owner' },
  { userId: 'u2', username: 'marco', role: 'editor' },
];

describe('taskAutocomplete', () => {
  it('rileva trigger #progetto, @persona/@etichetta, !priorita e /scadenza', () => {
    expect(getAutocompleteMatch('Fare spesa #la', 14)).toEqual({
      trigger: '#',
      query: 'la',
      start: 11,
      end: 14,
    });
    expect(getAutocompleteMatch('Chiamare @ma', 12)).toEqual({
      trigger: '@',
      query: 'ma',
      start: 9,
      end: 12,
    });
    expect(getAutocompleteMatch('Task !1', 7)).toEqual({
      trigger: '!',
      query: '1',
      start: 5,
      end: 7,
    });
    expect(getAutocompleteMatch('Visita /dom', 11)).toEqual({
      trigger: '/',
      query: 'dom',
      start: 7,
      end: 11,
    });
    // Non deve attivarsi dentro una data numerica tipo 12/12
    expect(getAutocompleteMatch('Visita 12/12', 12)).toBeNull();
  });

  it('filtra progetti (escludendo viewer), persone prima delle etichette, priorità e date', () => {
    const projMatch = getAutocompleteMatch('#', 1);
    const projSuggestions = getAutocompleteSuggestions(projMatch, { projects, labels, members });
    expect(projSuggestions.map((s) => s.label)).toEqual(['Inbox', 'Lavoro']);

    const atMatch = getAutocompleteMatch('@', 1);
    const atSuggestions = getAutocompleteSuggestions(atMatch, { projects, labels, members });
    expect(atSuggestions[0].kind).toBe('assignee');
    expect(atSuggestions.map((s) => s.label)).toEqual(['@daniele', '@marco', '@veloce', '@casa']);

    const prioMatch = getAutocompleteMatch('!2', 2);
    const prioSuggestions = getAutocompleteSuggestions(prioMatch, { projects, labels, members });
    expect(prioSuggestions).toHaveLength(1);
    expect(prioSuggestions[0].insertText).toBe('p2');

    const dateMatch = getAutocompleteMatch('/ogni', 5);
    const dateSuggestions = getAutocompleteSuggestions(dateMatch, { projects, labels, members });
    expect(dateSuggestions.length).toBeGreaterThanOrEqual(4);
    expect(dateSuggestions[0].kind).toBe('recurrence');
  });

  it('applica il suggerimento sostituendo il token attivo e aggiornando il cursore', () => {
    const text = 'Deploy @ma domani';
    const match = getAutocompleteMatch(text, 10)!;
    const suggestion = getAutocompleteSuggestions(match, { projects, labels, members })[0];
    const applied = applyAutocompleteSuggestion(text, match, suggestion);
    expect(applied.value).toBe('Deploy @marco domani');
    expect(applied.cursorPos).toBe(13);
  });
});
