import {
  PRIORITY_CONFIG,
  type Label,
  type Priority,
  type Project,
  type ProjectMember,
} from '../types/todo';

export type AutocompleteTrigger = '#' | '@' | '!' | '/';

export interface AutocompleteMatch {
  trigger: AutocompleteTrigger;
  query: string;
  start: number;
  end: number;
}

export type AutocompleteItemKind = 'project' | 'assignee' | 'label' | 'priority' | 'date' | 'recurrence';

export interface AutocompleteSuggestion {
  id: string;
  kind: AutocompleteItemKind;
  label: string;
  sublabel?: string;
  insertText: string;
  color?: string;
  emoji?: string | null;
}

const DATE_RECURRENCE_PRESETS: Array<{
  id: string;
  kind: 'date' | 'recurrence';
  label: string;
  sublabel: string;
  insertText: string;
  keywords: string;
}> = [
  { id: 'date-oggi', kind: 'date', label: 'Oggi', sublabel: 'Scadenza oggi', insertText: 'oggi', keywords: 'oggi today' },
  { id: 'date-domani', kind: 'date', label: 'Domani', sublabel: 'Scadenza domani', insertText: 'domani', keywords: 'domani tomorrow' },
  { id: 'date-dopodomani', kind: 'date', label: 'Dopodomani', sublabel: 'Tra 2 giorni', insertText: 'dopodomani', keywords: 'dopodomani' },
  { id: 'date-next-week', kind: 'date', label: 'Prossima settimana', sublabel: 'Lunedì prossimo', insertText: 'prossima settimana', keywords: 'prossima settimana lunedi' },
  { id: 'date-weekend', kind: 'date', label: 'Weekend', sublabel: 'Prossimo sabato', insertText: 'weekend', keywords: 'weekend fine settimana sabato' },
  { id: 'date-lun', kind: 'date', label: 'Lunedì', sublabel: 'Prossimo lunedì', insertText: 'lunedì', keywords: 'lunedi lunedì' },
  { id: 'date-mar', kind: 'date', label: 'Martedì', sublabel: 'Prossimo martedì', insertText: 'martedì', keywords: 'martedi martedì' },
  { id: 'date-mer', kind: 'date', label: 'Mercoledì', sublabel: 'Prossimo mercoledì', insertText: 'mercoledì', keywords: 'mercoledi mercoledì' },
  { id: 'date-gio', kind: 'date', label: 'Giovedì', sublabel: 'Prossimo giovedì', insertText: 'giovedì', keywords: 'giovedi giovedì' },
  { id: 'date-ven', kind: 'date', label: 'Venerdì', sublabel: 'Prossimo venerdì', insertText: 'venerdì', keywords: 'venerdi venerdì' },
  { id: 'rec-daily', kind: 'recurrence', label: 'Ogni giorno', sublabel: 'Ricorrenza giornaliera', insertText: 'ogni giorno', keywords: 'ogni giorno quotidiano' },
  { id: 'rec-weekly', kind: 'recurrence', label: 'Ogni settimana', sublabel: 'Ricorrenza settimanale', insertText: 'ogni settimana', keywords: 'ogni settimana settimanale' },
  { id: 'rec-monthly', kind: 'recurrence', label: 'Ogni mese', sublabel: 'Ricorrenza mensile', insertText: 'ogni mese', keywords: 'ogni mese mensile' },
  { id: 'rec-yearly', kind: 'recurrence', label: 'Ogni anno', sublabel: 'Ricorrenza annuale', insertText: 'ogni anno', keywords: 'ogni anno annuale' },
];

/**
 * Detects an active autocomplete trigger (`#`, `@`, `!`, `/`) immediately before the cursor.
 */
export function getAutocompleteMatch(text: string, cursorPos: number): AutocompleteMatch | null {
  const safeCursor = Math.max(0, Math.min(cursorPos, text.length));
  const before = text.slice(0, safeCursor);

  const match = before.match(/(?:^|\s)([#@!/])([^\s#@!/]*)$/);
  if (!match) return null;

  const trigger = match[1] as AutocompleteTrigger;
  const query = match[2];
  const triggerIndex = before.lastIndexOf(trigger);
  if (triggerIndex === -1) return null;

  return {
    trigger,
    query,
    start: triggerIndex,
    end: safeCursor,
  };
}

function rankByQuery<T>(items: T[], query: string, getName: (item: T) => string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;

  const prefix: T[] = [];
  const contains: T[] = [];
  for (const item of items) {
    const name = getName(item).toLowerCase();
    if (name.startsWith(q)) {
      prefix.push(item);
    } else if (name.includes(q)) {
      contains.push(item);
    }
  }
  return [...prefix, ...contains];
}

export function getAutocompleteSuggestions(
  match: AutocompleteMatch | null,
  context: {
    projects: Project[];
    labels: Label[];
    members: ProjectMember[];
  }
): AutocompleteSuggestion[] {
  if (!match) return [];
  const q = match.query.trim().toLowerCase();

  if (match.trigger === '#') {
    const editableProjects = context.projects.filter((p) => p.shareRole !== 'viewer');
    const ranked = rankByQuery(editableProjects, q, (p) => p.name);
    return ranked.slice(0, 8).map((p) => ({
      id: `proj-${p.id}`,
      kind: 'project',
      label: p.name,
      sublabel: p.isInbox ? 'Predefinito' : 'Progetto',
      insertText: `#${p.name}`,
      color: p.color,
      emoji: p.emoji,
    }));
  }

  if (match.trigger === '@') {
    const rankedMembers = rankByQuery(context.members, q, (m) => m.username);
    const rankedLabels = rankByQuery(context.labels, q, (l) => l.name);

    const memberSuggestions: AutocompleteSuggestion[] = rankedMembers.slice(0, 6).map((m) => ({
      id: `member-${m.userId}`,
      kind: 'assignee',
      label: `@${m.username}`,
      sublabel: m.role === 'owner' ? 'Assegna · Proprietario' : 'Assegna a',
      insertText: `@${m.username}`,
      color: '#246FE0',
    }));

    const labelSuggestions: AutocompleteSuggestion[] = rankedLabels.slice(0, 6).map((l) => ({
      id: `label-${l.id}`,
      kind: 'label',
      label: `@${l.name}`,
      sublabel: 'Etichetta',
      insertText: `@${l.name}`,
      color: l.color,
    }));

    return [...memberSuggestions, ...labelSuggestions].slice(0, 10);
  }

  if (match.trigger === '!') {
    const priorities: Priority[] = [1, 2, 3, 4];
    const items = priorities
      .filter((p) => {
        if (!q) return true;
        const cfg = PRIORITY_CONFIG[p];
        return (
          String(p).includes(q) ||
          `p${p}`.includes(q) ||
          cfg.label.toLowerCase().includes(q)
        );
      })
      .map((p) => ({
        id: `prio-${p}`,
        kind: 'priority' as const,
        label: PRIORITY_CONFIG[p].label,
        sublabel: `Inserisce p${p}`,
        insertText: `p${p}`,
        color: PRIORITY_CONFIG[p].color,
      }));
    return items;
  }

  if (match.trigger === '/') {
    const filtered = DATE_RECURRENCE_PRESETS.filter((preset) => {
      if (!q) return true;
      return (
        preset.label.toLowerCase().includes(q) ||
        preset.insertText.toLowerCase().includes(q) ||
        preset.keywords.toLowerCase().includes(q)
      );
    });
    return filtered.slice(0, 8).map((preset) => ({
      id: preset.id,
      kind: preset.kind,
      label: preset.label,
      sublabel: preset.sublabel,
      insertText: preset.insertText,
    }));
  }

  return [];
}

/**
 * Replaces the active trigger token with the chosen suggestion and returns the updated text & cursor position.
 */
export function applyAutocompleteSuggestion(
  text: string,
  match: AutocompleteMatch,
  suggestion: AutocompleteSuggestion
): { value: string; cursorPos: number } {
  const before = text.slice(0, match.start);
  const after = text.slice(match.end);
  const needsTrailingSpace = after.length === 0 || !/^\s/.test(after);
  const inserted = suggestion.insertText + (needsTrailingSpace ? ' ' : '');
  const value = before + inserted + after;
  const cursorPos = before.length + inserted.length;
  return { value, cursorPos };
}
