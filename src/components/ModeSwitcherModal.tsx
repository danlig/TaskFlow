import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  Filter,
  Flame,
  Hash,
  Inbox,
  LayoutGrid,
  Search,
  Timer,
  X,
} from 'lucide-react';
import type { Project, ViewSelection } from '../types/todo';

interface ModeSwitcherModalProps {
  isOpen: boolean;
  projects: Project[];
  onSelectView: (view: ViewSelection) => void;
  onOpenPomodoro: () => void;
  onClose: () => void;
}

interface ModeItem {
  id: string;
  label: string;
  subtitle: string;
  keywords: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

export const ModeSwitcherModal: React.FC<ModeSwitcherModalProps> = ({
  isOpen,
  projects,
  onSelectView,
  onOpenPomodoro,
  onClose,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [isOpen]);

  const allItems = useMemo<ModeItem[]>(() => {
    const base: ModeItem[] = [
      {
        id: 'mode-today',
        label: 'Oggi',
        subtitle: 'Attività e abitudini di oggi',
        keywords: 'oggi today task abitudini',
        icon: <Calendar className="h-4 w-4 text-[#058527]" />,
        onSelect: () => onSelectView({ type: 'today' }),
      },
      {
        id: 'mode-pomodoro',
        label: 'Pomodoro Timer',
        subtitle: 'Modalità focus & pause',
        keywords: 'pomodoro timer focus pausa',
        icon: <Timer className="h-4 w-4 text-[#DC4C3E]" />,
        onSelect: () => onOpenPomodoro(),
      },
      {
        id: 'mode-calendar',
        label: 'Calendario',
        subtitle: 'Time-blocking giornaliero e settimanale',
        keywords: 'calendario calendar ore slot agenda',
        icon: <CalendarRange className="h-4 w-4 text-[#158FAD]" />,
        onSelect: () => onSelectView({ type: 'calendar' }),
      },
      {
        id: 'mode-eisenhower',
        label: 'Matrice di Eisenhower',
        subtitle: 'Quadranti Urgente / Importante dinamici',
        keywords: 'eisenhower matrice quadranti urgente importante',
        icon: <LayoutGrid className="h-4 w-4 text-[#884DFF]" />,
        onSelect: () => onSelectView({ type: 'eisenhower' }),
      },
      {
        id: 'mode-habits',
        label: 'Abitudini (Habit Tracker)',
        subtitle: 'Griglia settimanale, streak, heatmap e diario',
        keywords: 'abitudini habit tracker streak heatmap',
        icon: <Flame className="h-4 w-4 text-[#EB8909]" />,
        onSelect: () => onSelectView({ type: 'habits' }),
      },
      {
        id: 'mode-inbox',
        label: 'Inbox',
        subtitle: 'Raccolta rapida attività',
        keywords: 'inbox posta arrivo',
        icon: <Inbox className="h-4 w-4 text-[#246FE0]" />,
        onSelect: () => onSelectView({ type: 'inbox' }),
      },
      {
        id: 'mode-upcoming',
        label: 'Prossimi',
        subtitle: 'Pianificazione prossimi giorni',
        keywords: 'prossimi upcoming settimana',
        icon: <CalendarDays className="h-4 w-4 text-[#692EC2]" />,
        onSelect: () => onSelectView({ type: 'upcoming' }),
      },
      {
        id: 'mode-filters',
        label: 'Filtri ed etichette',
        subtitle: 'Query personalizzate e tag',
        keywords: 'filtri etichette tag label',
        icon: <Filter className="h-4 w-4 text-[#C77100]" />,
        onSelect: () => onSelectView({ type: 'filters-labels' }),
      },
      {
        id: 'mode-completed',
        label: 'Completati',
        subtitle: 'Storico attività completate',
        keywords: 'completati archivio storico',
        icon: <CheckCircle2 className="h-4 w-4 text-[#666666]" />,
        onSelect: () => onSelectView({ type: 'completed' }),
      },
    ];

    const projItems: ModeItem[] = projects
      .filter((p) => !p.isInbox)
      .map((p) => ({
        id: `mode-proj-${p.id}`,
        label: p.name,
        subtitle: `Progetto · ${
          p.viewMode === 'workflow' ? 'Workflow' : p.viewMode === 'board' ? 'Bacheca' : 'Lista'
        }`,
        keywords: `progetto ${p.name.toLowerCase()}`,
        icon: p.emoji ? (
          <span className="text-sm">{p.emoji}</span>
        ) : (
          <Hash className="h-4 w-4" style={{ color: p.color }} />
        ),
        onSelect: () => onSelectView({ type: 'project', projectId: p.id }),
      }));

    return [...base, ...projItems];
  }, [onOpenPomodoro, onSelectView, projects]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems;
    return allItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.keywords.includes(q)
    );
  }, [allItems, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    const el = itemRefs.current[selectedIndex];
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  if (!isOpen) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (filtered.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % filtered.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
    } else if (e.key === 'Enter') {
      const target = filtered[selectedIndex];
      if (target) {
        e.preventDefault();
        target.onSelect();
        onClose();
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-stretch justify-center bg-black/45 p-0 md:items-start md:px-4 md:pt-20"
      onClick={onClose}
    >
      <div
        onKeyDown={handleKeyDown}
        onClick={(e) => e.stopPropagation()}
        className="flex h-[100dvh] w-full flex-col overflow-hidden overscroll-contain rounded-none bg-white pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] shadow-2xl md:h-auto md:max-h-[70vh] md:max-w-md md:rounded-2xl md:pt-0 md:pb-0 dark:bg-[#252525]"
      >
        <div className="flex items-center gap-2.5 border-b border-[#EEEEEE] px-3 py-3 md:gap-3 md:px-4 dark:border-[#333333]">
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#555555] active:bg-[#F2F2F2] md:hidden dark:text-[#BBBBBB] dark:active:bg-[#333333]"
            aria-label="Indietro"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <Search className="hidden h-4 w-4 text-[#DC4C3E] md:block" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Passa a una vista o progetto..."
            className="flex-1 bg-transparent text-base outline-none md:text-sm"
          />
          <button
            type="button"
            onClick={onClose}
            className="hidden rounded-lg p-1.5 text-[#777777] hover:bg-[#F2F2F2] md:inline-flex dark:hover:bg-[#333333]"
            aria-label="Chiudi"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-0.5 overflow-y-auto overscroll-contain p-2">
          {filtered.length === 0 ? (
            <p className="px-3 py-4 text-center text-xs text-[#888888]">
              Nessuna modalità trovata.
            </p>
          ) : (
            filtered.map((item, idx) => {
              const active = idx === selectedIndex;
              return (
                <button
                  key={item.id}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={() => {
                    item.onSelect();
                    onClose();
                  }}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                    active
                      ? 'bg-[#FFEFE5] text-[#202020] ring-1 ring-[#DC4C3E]/40 dark:bg-[#3B2624] dark:text-white'
                      : 'hover:bg-[#F5F5F5] dark:hover:bg-[#303030]'
                  }`}
                >
                  <span className="shrink-0">{item.icon}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium">{item.label}</div>
                    <div className="truncate text-[11px] text-[#777777] dark:text-[#999999]">
                      {item.subtitle}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
