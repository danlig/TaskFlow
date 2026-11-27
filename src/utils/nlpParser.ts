import type { Label, Priority, Project, ProjectMember, RecurrenceRule } from '../types/todo';
import { addDaysISO, toISODate } from './dateUtils';

export interface ParsedToken {
  kind: 'date' | 'time' | 'recurrence' | 'priority' | 'project' | 'label' | 'assignee';
  raw: string;
  display: string;
  start: number;
  end: number;
}

export interface ParsedTaskResult {
  cleanTitle: string;
  dueDate: string | null;
  dueTime: string | null;
  recurrence: RecurrenceRule | null;
  priority: Priority | null;
  projectId: string | null;
  labelIds: string[];
  assignedToUserId: string | null;
  assignedToUsername: string | null;
  tokens: ParsedToken[];
}

const WEEKDAY_MAP: Record<string, number> = {
  domenica: 0,
  dom: 0,
  lunedi: 1,
  'lunedì': 1,
  lun: 1,
  martedi: 2,
  'martedì': 2,
  mar: 2,
  mercoledi: 3,
  'mercoledì': 3,
  mer: 3,
  giovedi: 4,
  'giovedì': 4,
  gio: 4,
  venerdi: 5,
  'venerdì': 5,
  ven: 5,
  sabato: 6,
  sab: 6,
};

const MONTH_MAP: Record<string, number> = {
  gennaio: 1,
  gen: 1,
  febbraio: 2,
  feb: 2,
  marzo: 3,
  mar: 3,
  aprile: 4,
  apr: 4,
  maggio: 5,
  mag: 5,
  giugno: 6,
  giu: 6,
  luglio: 7,
  lug: 7,
  agosto: 8,
  ago: 8,
  settembre: 9,
  set: 9,
  ottobre: 10,
  ott: 10,
  novembre: 11,
  nov: 11,
  dicembre: 12,
  dic: 12,
};

function overlaps(ranges: Array<[number, number]>, start: number, end: number): boolean {
  return ranges.some(([s, e]) => start < e && end > s);
}

function nextWeekdayDate(from: Date, targetDow: number, allowToday: boolean): string {
  const currentDow = from.getDay();
  let delta = (targetDow - currentDow + 7) % 7;
  if (delta === 0 && !allowToday) {
    delta = 7;
  }
  const result = new Date(from.getFullYear(), from.getMonth(), from.getDate() + delta);
  return toISODate(result);
}

function buildValidDateISO(year: number, month1Based: number, day: number): string | null {
  if (month1Based < 1 || month1Based > 12 || day < 1 || day > 31) return null;
  const d = new Date(year, month1Based - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month1Based - 1 || d.getDate() !== day) {
    return null;
  }
  return toISODate(d);
}

export function parseTaskInput(
  input: string,
  projects: Project[],
  labels: Label[],
  now: Date = new Date(),
  members: ProjectMember[] = []
): ParsedTaskResult {
  const tokens: ParsedToken[] = [];
  const usedRanges: Array<[number, number]> = [];

  let dueDate: string | null = null;
  let dueTime: string | null = null;
  let recurrence: RecurrenceRule | null = null;
  let priority: Priority | null = null;
  let projectId: string | null = null;
  const labelIds: string[] = [];
  let assignedToUserId: string | null = null;
  let assignedToUsername: string | null = null;

  const todayISO = toISODate(now);

  const claim = (
    kind: ParsedToken['kind'],
    start: number,
    end: number,
    display: string
  ) => {
    usedRanges.push([start, end]);
    tokens.push({
      kind,
      raw: input.slice(start, end),
      display,
      start,
      end,
    });
  };

  // 1. Project (#ProjectName — longest match first, supports multi-word if exact match or single token)
  const sortedProjects = [...projects].sort((a, b) => b.name.length - a.name.length);
  const hashMatches = [...input.matchAll(/(?:^|\s)#([^\s#@]+(?:\s+[^\s#@]+)*)/g)];
  for (const m of hashMatches) {
    if (projectId) break;
    const matchStr = m[0];
    const hashPos = m.index! + matchStr.indexOf('#');
    const afterHash = input.slice(hashPos + 1);
    for (const proj of sortedProjects) {
      const escaped = proj.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`^(${escaped})(?=\\s|$)`, 'i');
      const hit = afterHash.match(re);
      if (hit) {
        const end = hashPos + 1 + hit[1].length;
        if (!overlaps(usedRanges, hashPos, end)) {
          projectId = proj.id;
          claim('project', hashPos, end, `#${proj.name}`);
          break;
        }
      }
    }
  }

  // 2. Assignees & Labels (@username or @labelName)
  const matchedProject = projectId ? projects.find((p) => p.id === projectId) : undefined;
  const effectiveMembers = matchedProject ? (matchedProject.members ?? []) : members;
  const memberMap = new Map(effectiveMembers.map((m) => [m.username.toLowerCase(), m]));
  const labelMap = new Map(labels.map((l) => [l.name.toLowerCase(), l]));
  for (const m of input.matchAll(/(?:^|\s)(@([^\s#@]+))/g)) {
    const fullAt = m[1];
    const name = m[2].toLowerCase();
    const start = m.index! + m[0].indexOf('@');
    const end = start + fullAt.length;
    if (overlaps(usedRanges, start, end)) continue;

    const foundMember = memberMap.get(name);
    if (foundMember && !assignedToUserId) {
      assignedToUserId = foundMember.userId;
      assignedToUsername = foundMember.username;
      claim('assignee', start, end, `@${foundMember.username}`);
      continue;
    }

    const foundLabel = labelMap.get(name);
    if (foundLabel) {
      if (!labelIds.includes(foundLabel.id)) {
        labelIds.push(foundLabel.id);
      }
      claim('label', start, end, `@${foundLabel.name}`);
    }
  }

  // 3. Priority (p1, p2, p3, p4)
  for (const m of input.matchAll(/\b(p[1-4])\b/gi)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (!overlaps(usedRanges, start, end) && priority === null) {
      priority = Number(m[1][1]) as Priority;
      claim('priority', start, end, `P${priority}`);
    }
  }

  // 4. Recurrence rules in Italian
  const recurrencePatterns: Array<{
    re: RegExp;
    parse: (m: RegExpMatchArray) => { rule: RecurrenceRule; defaultDate?: string; label: string };
  }> = [
    {
      re: /\bogni\s+(\d+)\s+(giorn[oi]|settiman[ae]|mes[ei]|ann[oi])\b/gi,
      parse: (m) => {
        const interval = Math.max(1, Number(m[1]));
        const unit = m[2].toLowerCase();
        if (unit.startsWith('giorn')) {
          return { rule: { type: 'daily', interval }, defaultDate: todayISO, label: `Ogni ${interval} giorni` };
        }
        if (unit.startsWith('settiman')) {
          return { rule: { type: 'weekly', interval }, defaultDate: todayISO, label: `Ogni ${interval} settimane` };
        }
        if (unit.startsWith('mes')) {
          return { rule: { type: 'monthly', interval }, defaultDate: todayISO, label: `Ogni ${interval} mesi` };
        }
        return { rule: { type: 'yearly', interval }, defaultDate: todayISO, label: `Ogni ${interval} anni` };
      },
    },
    {
      re: /\bogni\s+(luned[iì]|marted[iì]|mercoled[iì]|gioved[iì]|venerd[iì]|sabato|domenica)(?=\s|$|[.,;!?])/gi,
      parse: (m) => {
        const wdKey = m[1].toLowerCase();
        const dow = WEEKDAY_MAP[wdKey];
        const nextDate = nextWeekdayDate(now, dow, true);
        return {
          rule: { type: 'weekly', interval: 1, daysOfWeek: [dow] },
          defaultDate: nextDate,
          label: `Ogni ${wdKey}`,
        };
      },
    },
    {
      re: /\b(ogni\s+giorno|tutti\s+i\s+giorni|quotidianamente)\b/gi,
      parse: () => ({ rule: { type: 'daily', interval: 1 }, defaultDate: todayISO, label: 'Ogni giorno' }),
    },
    {
      re: /\b(ogni\s+settimana|tutte\s+le\s+settimane|settimanalmente)\b/gi,
      parse: () => ({ rule: { type: 'weekly', interval: 1 }, defaultDate: todayISO, label: 'Ogni settimana' }),
    },
    {
      re: /\b(ogni\s+mese|tutti\s+i\s+mesi|mensilmente)\b/gi,
      parse: () => ({ rule: { type: 'monthly', interval: 1 }, defaultDate: todayISO, label: 'Ogni mese' }),
    },
    {
      re: /\b(ogni\s+anno|tutti\s+gli\s+anni|annualmente)\b/gi,
      parse: () => ({ rule: { type: 'yearly', interval: 1 }, defaultDate: todayISO, label: 'Ogni anno' }),
    },
  ];

  for (const pat of recurrencePatterns) {
    if (recurrence) break;
    for (const m of input.matchAll(pat.re)) {
      const start = m.index!;
      const end = start + m[0].length;
      if (!overlaps(usedRanges, start, end)) {
        const parsed = pat.parse(m);
        recurrence = parsed.rule;
        if (!dueDate && parsed.defaultDate) {
          dueDate = parsed.defaultDate;
        }
        claim('recurrence', start, end, parsed.label);
        break;
      }
    }
  }

  // 5. Explicit Dates
  const trySetDate = (start: number, end: number, iso: string | null, label: string): boolean => {
    if (!iso || overlaps(usedRanges, start, end)) return false;
    dueDate = iso;
    claim('date', start, end, label);
    return true;
  };

  // 5a. Numeric DD/MM or DD/MM/YYYY
  for (const m of input.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g)) {
    const start = m.index!;
    const end = start + m[0].length;
    const day = Number(m[1]);
    const month = Number(m[2]);
    let year = m[3] ? Number(m[3]) : now.getFullYear();
    if (m[3] && m[3].length === 2) year += 2000;
    let iso = buildValidDateISO(year, month, day);
    if (iso && !m[3] && iso < todayISO) {
      iso = buildValidDateISO(year + 1, month, day);
    }
    if (trySetDate(start, end, iso, m[0])) break;
  }

  // 5b. Named month: "15 dicembre" / "3 mar 2027"
  if (!tokens.some((t) => t.kind === 'date')) {
    for (const m of input.matchAll(
      /\b(\d{1,2})\s+(gennaio|gen|febbraio|feb|marzo|mar|aprile|apr|maggio|mag|giugno|giu|luglio|lug|agosto|ago|settembre|set|ottobre|ott|novembre|nov|dicembre|dic)(?:\s+(\d{4}))?\b/gi
    )) {
      const start = m.index!;
      const end = start + m[0].length;
      const day = Number(m[1]);
      const month = MONTH_MAP[m[2].toLowerCase()];
      const year = m[3] ? Number(m[3]) : now.getFullYear();
      let iso = buildValidDateISO(year, month, day);
      if (iso && !m[3] && iso < todayISO) {
        iso = buildValidDateISO(year + 1, month, day);
      }
      if (trySetDate(start, end, iso, m[0])) break;
    }
  }

  // 5c. Relative Italian keywords
  if (!tokens.some((t) => t.kind === 'date')) {
    const relativePatterns: Array<{ re: RegExp; resolve: () => { iso: string; label: string } }> = [
      {
        re: /\bdopodomani\b/gi,
        resolve: () => ({ iso: addDaysISO(todayISO, 2), label: 'Dopodomani' }),
      },
      {
        re: /\bdomani\b/gi,
        resolve: () => ({ iso: addDaysISO(todayISO, 1), label: 'Domani' }),
      },
      {
        re: /\boggi\b/gi,
        resolve: () => ({ iso: todayISO, label: 'Oggi' }),
      },
      {
        re: /\b(?:la\s+)?prossima\s+settimana\b/gi,
        resolve: () => ({ iso: nextWeekdayDate(now, 1, false), label: 'Prossima settimana' }),
      },
      {
        re: /\b(?:il\s+)?(?:fine\s+settimana|weekend)\b/gi,
        resolve: () => ({ iso: nextWeekdayDate(now, 6, true), label: 'Weekend' }),
      },
    ];

    for (const pat of relativePatterns) {
      let matched = false;
      for (const m of input.matchAll(pat.re)) {
        const start = m.index!;
        const end = start + m[0].length;
        const { iso, label } = pat.resolve();
        if (trySetDate(start, end, iso, label)) {
          matched = true;
          break;
        }
      }
      if (matched) break;
    }
  }

  // 5d. Weekday names: "prossimo lunedì", "venerdì", "lun"
  if (!tokens.some((t) => t.kind === 'date')) {
    for (const m of input.matchAll(
      /\b(?:prossim[oa]\s+)?(luned[iì]|marted[iì]|mercoled[iì]|gioved[iì]|venerd[iì]|sabato|domenica|lunedi|martedi|mercoledi|giovedi|venerdi|lun|mar|mer|gio|ven|sab|dom)(?=\s|$|[.,;!?])/gi
    )) {
      const start = m.index!;
      const end = start + m[0].length;
      const dow = WEEKDAY_MAP[m[1].toLowerCase()];
      if (dow !== undefined) {
        const iso = nextWeekdayDate(now, dow, false);
        if (trySetDate(start, end, iso, m[0])) break;
      }
    }
  }

  // 6. Time: "alle 14:30", "ore 9", "18:00"
  const timePatterns = [
    /\b(?:alle|ore)\s+([01]?\d|2[0-3])(?:[:.]([0-5]\d))?\b/gi,
    /\b([01]?\d|2[0-3]):([0-5]\d)\b/g,
  ];
  for (const re of timePatterns) {
    if (dueTime) break;
    for (const m of input.matchAll(re)) {
      const start = m.index!;
      const end = start + m[0].length;
      if (!overlaps(usedRanges, start, end)) {
        const hh = String(Number(m[1])).padStart(2, '0');
        const mm = m[2] ? m[2] : '00';
        dueTime = `${hh}:${mm}`;
        if (!dueDate) {
          dueDate = todayISO;
        }
        claim('time', start, end, dueTime);
        break;
      }
    }
  }

  // 7. Build cleanTitle by removing matched ranges
  const sortedRanges = [...usedRanges].sort((a, b) => a[0] - b[0]);
  let clean = '';
  let cursor = 0;
  for (const [start, end] of sortedRanges) {
    if (start > cursor) {
      clean += input.slice(cursor, start);
    }
    cursor = Math.max(cursor, end);
  }
  clean += input.slice(cursor);
  const cleanTitle = clean.replace(/\s{2,}/g, ' ').trim();

  return {
    cleanTitle,
    dueDate,
    dueTime,
    recurrence,
    priority,
    projectId,
    labelIds,
    assignedToUserId,
    assignedToUsername,
    tokens: [...tokens].sort((a, b) => a.start - b.start),
  };
}
