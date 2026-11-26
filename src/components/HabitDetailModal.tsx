import React, { useMemo, useState } from 'react';
import {
  Archive,
  BookOpen,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Flame,
  Pencil,
  Timer,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { usePomodoro } from '../context/PomodoroContext';
import { stepHabitCheckIn, updateHabit, upsertHabitCheckIn } from '../db/database';
import type { Habit, HabitCheckIn } from '../types/todo';
import { getTodayISO, toISODate } from '../utils/dateUtils';
import { buildHabitHeatmap, calculateHabitStats } from '../utils/habitStats';
import { BottomSheet } from './BottomSheet';

interface HabitDetailModalProps {
  habit: Habit | null;
  checkIns: HabitCheckIn[];
  onEdit: (habit: Habit) => void;
  onDelete: (habit: Habit) => void;
  onOpenNote: (habit: Habit, date: string, currentNote: string) => void;
  onClose: () => void;
}

const MONTHS_IT = [
  'Gennaio',
  'Febbraio',
  'Marzo',
  'Aprile',
  'Maggio',
  'Giugno',
  'Luglio',
  'Agosto',
  'Settembre',
  'Ottobre',
  'Novembre',
  'Dicembre',
];

export const HabitDetailModal: React.FC<HabitDetailModalProps> = ({
  habit,
  checkIns,
  onEdit,
  onDelete,
  onOpenNote,
  onClose,
}) => {
  const { startForHabit } = usePomodoro();
  const todayISO = getTodayISO();
  const [monthCursor, setMonthCursor] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [todayNoteDraft, setTodayNoteDraft] = useState('');

  const habitCheckIns = useMemo(
    () => (habit ? checkIns.filter((c) => c.habitId === habit.id) : []),
    [checkIns, habit]
  );

  const checkInByDate = useMemo(
    () => new Map(habitCheckIns.map((c) => [c.date, c])),
    [habitCheckIns]
  );

  const stats = useMemo(
    () => (habit ? calculateHabitStats(habit, habitCheckIns, todayISO) : null),
    [habit, habitCheckIns, todayISO]
  );

  const heatmapCells = useMemo(
    () => (habit ? buildHabitHeatmap(habit, habitCheckIns, todayISO, 26) : []),
    [habit, habitCheckIns, todayISO]
  );

  const heatmapWeeks = useMemo(() => {
    const weeks: Array<typeof heatmapCells> = [];
    for (let i = 0; i < heatmapCells.length; i += 7) {
      weeks.push(heatmapCells.slice(i, i + 7));
    }
    return weeks;
  }, [heatmapCells]);

  const noteLogs = useMemo(
    () =>
      habitCheckIns
        .filter((c) => c.note.trim().length > 0)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [habitCheckIns]
  );

  const monthDays = useMemo(() => {
    const first = new Date(monthCursor.year, monthCursor.month, 1);
    const daysInMonth = new Date(monthCursor.year, monthCursor.month + 1, 0).getDate();
    const firstWeekday = first.getDay();
    const leadingBlanks = firstWeekday === 0 ? 6 : firstWeekday - 1;
    const cells: Array<{ iso: string | null; dayNum: number | null }> = [];
    for (let i = 0; i < leadingBlanks; i++) cells.push({ iso: null, dayNum: null });
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        iso: toISODate(new Date(monthCursor.year, monthCursor.month, d)),
        dayNum: d,
      });
    }
    return cells;
  }, [monthCursor]);

  if (!habit || !stats) return null;

  const shiftMonth = (delta: number) => {
    setMonthCursor((prev) => {
      const next = new Date(prev.year, prev.month + delta, 1);
      return { year: next.getFullYear(), month: next.getMonth() };
    });
  };

  const levelBg = (level: 0 | 1 | 2 | 3 | 4): string => {
    if (level === 0) return '';
    if (level === 1) return `${habit.color}33`;
    if (level === 2) return `${habit.color}66`;
    if (level === 3) return `${habit.color}AA`;
    return habit.color;
  };

  return (
    <BottomSheet
      isOpen={Boolean(habit)}
      onClose={onClose}
      maxWidthClass="md:max-w-3xl"
      desktopAlign="center"
      panelClassName="bg-white dark:bg-[#1E1E1E]"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-[#EEEEEE] px-5 py-3.5 dark:border-[#2F2F2F]">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-lg"
            style={{ backgroundColor: `${habit.color}20` }}
          >
            {habit.icon}
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-base font-bold">{habit.name}</h2>
            <p className="truncate text-xs text-[#777777] dark:text-[#999999]">
              {habit.goalType === 'quantitative'
                ? `Obiettivo: ${habit.targetValue} ${habit.unit} (+${habit.stepValue})`
                : 'Check-in giornaliero'}
              {habit.archived ? ' · Archiviata' : ''}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => {
              startForHabit(habit.id, habit.pomodoroMinutes ?? undefined);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#DC4C3E]/10 px-2.5 py-1.5 text-xs font-semibold text-[#DC4C3E] hover:bg-[#DC4C3E]/20 dark:text-[#FF7A6E]"
            title="Avvia Pomodoro per questa abitudine"
          >
            <Timer className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">
              Pomodoro{habit.pomodoroMinutes ? ` (${habit.pomodoroMinutes}m)` : ''}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              onEdit(habit);
              onClose();
            }}
            className="rounded-lg p-2 text-[#666666] hover:bg-[#F2F2F2] dark:text-[#AAAAAA] dark:hover:bg-[#2C2C2C]"
            title="Modifica abitudine"
          >
            <Pencil className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => void updateHabit(habit.id, { archived: !habit.archived })}
            className="rounded-lg p-2 text-[#666666] hover:bg-[#F2F2F2] dark:text-[#AAAAAA] dark:hover:bg-[#2C2C2C]"
            title={habit.archived ? 'Ripristina abitudine' : 'Archivia abitudine'}
          >
            <Archive className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              onDelete(habit);
              onClose();
            }}
            className="rounded-lg p-2 text-[#666666] hover:bg-red-50 hover:text-[#D1453B] dark:text-[#AAAAAA] dark:hover:bg-red-950/30"
            title="Elimina abitudine"
          >
            <Trash2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[#777777] hover:bg-[#F2F2F2] dark:hover:bg-[#2C2C2C]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto p-5">
        {/* KPI Streak & Stats */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-[#EEEEEE] bg-[#FCFAF8] p-3 dark:border-[#333333] dark:bg-[#262626]">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#777777] dark:text-[#AAAAAA]">
              <Flame className="h-3.5 w-3.5 text-[#EB8909]" /> Current Streak
            </div>
            <div className="mt-1 text-2xl font-bold">{stats.currentStreak}</div>
            <div className="text-[10px] text-[#888888]">giorni rispettati</div>
          </div>

          <div className="rounded-xl border border-[#EEEEEE] bg-[#FCFAF8] p-3 dark:border-[#333333] dark:bg-[#262626]">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#777777] dark:text-[#AAAAAA]">
              <Trophy className="h-3.5 w-3.5 text-[#058527]" /> Best Streak
            </div>
            <div className="mt-1 text-2xl font-bold">{stats.bestStreak}</div>
            <div className="text-[10px] text-[#888888]">record personale</div>
          </div>

          <div className="rounded-xl border border-[#EEEEEE] bg-[#FCFAF8] p-3 dark:border-[#333333] dark:bg-[#262626]">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#777777] dark:text-[#AAAAAA]">
              <Calendar className="h-3.5 w-3.5 text-[#246FE0]" /> Completamenti
            </div>
            <div className="mt-1 text-2xl font-bold">{stats.totalCompletions}</div>
            <div className="text-[10px] text-[#888888]">{stats.completionRate30d}% ultimi 30g</div>
          </div>

          <div className="rounded-xl border border-[#EEEEEE] bg-[#FCFAF8] p-3 dark:border-[#333333] dark:bg-[#262626]">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#777777] dark:text-[#AAAAAA]">
              <Timer className="h-3.5 w-3.5 text-[#DC4C3E]" /> Tempo Focus
            </div>
            <div className="mt-1 text-2xl font-bold">{stats.totalFocusMinutes}m</div>
            <div className="text-[10px] text-[#888888]">da Pomodoro</div>
          </div>
        </div>

        {/* Heatmap stile GitHub */}
        <div className="rounded-2xl border border-[#EEEEEE] p-4 dark:border-[#333333]">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-bold tracking-wide text-[#555555] uppercase dark:text-[#AAAAAA]">
              Habit Heatmap (ultimi 6 mesi)
            </h3>
            <div className="flex items-center gap-1 text-[10px] text-[#888888]">
              <span>Meno</span>
              {([0, 1, 2, 3, 4] as const).map((lvl) => (
                <span
                  key={lvl}
                  className={`h-3 w-3 rounded-[3px] ${
                    lvl === 0 ? 'bg-[#EFEFEF] dark:bg-[#2E2E2E]' : ''
                  }`}
                  style={lvl > 0 ? { backgroundColor: levelBg(lvl) } : undefined}
                />
              ))}
              <span>Più</span>
            </div>
          </div>

          <div className="overflow-x-auto pb-1">
            <div className="inline-flex gap-1">
              {heatmapWeeks.map((week, wIdx) => (
                <div key={wIdx} className="flex flex-col gap-1">
                  {week.map((cell) => (
                    <button
                      key={cell.date}
                      type="button"
                      disabled={cell.date > todayISO}
                      onClick={async () => {
                        const res = await stepHabitCheckIn(habit, cell.date);
                        if (res.justCompleted && habit.autoLog) {
                          onOpenNote(habit, cell.date, res.checkIn.note);
                        }
                      }}
                      title={`${cell.date}: ${
                        habit.goalType === 'quantitative'
                          ? `${cell.value}/${habit.targetValue} ${habit.unit}`
                          : cell.completed
                            ? 'Completata'
                            : 'Non completata'
                      }${cell.focusMinutes > 0 ? ` · ${cell.focusMinutes}m focus` : ''}`}
                      className={`h-3.5 w-3.5 rounded-[3px] transition-transform hover:scale-125 disabled:opacity-40 ${
                        cell.level === 0 ? 'bg-[#EFEFEF] dark:bg-[#2E2E2E]' : ''
                      } ${cell.date === todayISO ? 'ring-1 ring-[#202020] dark:ring-white' : ''}`}
                      style={cell.level > 0 ? { backgroundColor: levelBg(cell.level) } : undefined}
                    />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Calendario mensile + Habit Log */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {/* Calendario mensile */}
          <div className="rounded-2xl border border-[#EEEEEE] p-4 dark:border-[#333333]">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-xs font-bold">
                {MONTHS_IT[monthCursor.month]} {monthCursor.year}
              </h3>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => shiftMonth(-1)}
                  className="rounded p-1 hover:bg-[#F2F2F2] dark:hover:bg-[#333333]"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => shiftMonth(1)}
                  className="rounded p-1 hover:bg-[#F2F2F2] dark:hover:bg-[#333333]"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-semibold text-[#888888]">
              <span>L</span>
              <span>M</span>
              <span>M</span>
              <span>G</span>
              <span>V</span>
              <span>S</span>
              <span>D</span>
            </div>
            <div className="mt-1.5 grid grid-cols-7 gap-1">
              {monthDays.map((cell, idx) => {
                if (!cell.iso || !cell.dayNum) return <div key={`b-${idx}`} />;
                const c = checkInByDate.get(cell.iso);
                const done = Boolean(c?.completed);
                const partial = !done && (c?.value ?? 0) > 0;
                const isFuture = cell.iso > todayISO;
                return (
                  <button
                    key={cell.iso}
                    type="button"
                    disabled={isFuture}
                    onClick={async () => {
                      const res = await stepHabitCheckIn(habit, cell.iso!);
                      if (res.justCompleted && habit.autoLog) {
                        onOpenNote(habit, cell.iso!, res.checkIn.note);
                      }
                    }}
                    className={`flex h-8 items-center justify-center rounded-lg text-xs font-semibold transition-colors disabled:opacity-35 ${
                      done
                        ? 'text-white'
                        : partial
                          ? 'text-[#202020] dark:text-white'
                          : 'text-[#555555] hover:bg-[#F3F3F3] dark:text-[#CCCCCC] dark:hover:bg-[#303030]'
                    } ${cell.iso === todayISO ? 'ring-1 ring-[#DC4C3E]' : ''}`}
                    style={
                      done
                        ? { backgroundColor: habit.color }
                        : partial
                          ? { backgroundColor: `${habit.color}33` }
                          : undefined
                    }
                  >
                    {cell.dayNum}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Habit Log (Cronologia note) */}
          <div className="flex flex-col rounded-2xl border border-[#EEEEEE] p-4 dark:border-[#333333]">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-xs font-bold">
                <BookOpen className="h-3.5 w-3.5 text-[#246FE0]" />
                Habit Log ({noteLogs.length})
              </h3>
              <button
                type="button"
                onClick={() =>
                  onOpenNote(habit, todayISO, checkInByDate.get(todayISO)?.note ?? '')
                }
                className="text-[11px] font-semibold text-[#DC4C3E] hover:underline"
              >
                + Nota di oggi
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!todayNoteDraft.trim()) return;
                await upsertHabitCheckIn(habit, todayISO, { note: todayNoteDraft.trim() });
                setTodayNoteDraft('');
              }}
              className="mb-3 flex gap-1.5"
            >
              <input
                type="text"
                value={todayNoteDraft}
                onChange={(e) => setTodayNoteDraft(e.target.value)}
                placeholder="Aggiungi una nota rapida per oggi..."
                className="flex-1 rounded-lg border border-[#E0E0E0] bg-transparent px-2.5 py-1.5 text-xs outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A]"
              />
              <button
                type="submit"
                disabled={!todayNoteDraft.trim()}
                className="rounded-lg bg-[#DC4C3E] px-2.5 py-1.5 text-xs font-semibold text-white disabled:opacity-40"
              >
                Salva
              </button>
            </form>

            <div className="max-h-56 flex-1 space-y-2 overflow-y-auto">
              {noteLogs.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#888888]">
                  Nessuna nota registrata finora.
                </p>
              ) : (
                noteLogs.map((log) => (
                  <div
                    key={log.id}
                    onClick={() => onOpenNote(habit, log.date, log.note)}
                    className="cursor-pointer rounded-xl border border-[#F0F0F0] bg-[#FCFAF8] p-2.5 text-xs hover:border-[#DC4C3E]/40 dark:border-[#2E2E2E] dark:bg-[#262626]"
                  >
                    <div className="flex items-center justify-between text-[10px] font-semibold text-[#888888]">
                      <span>{log.date}</span>
                      <span>
                        {habit.goalType === 'quantitative'
                          ? `${log.value}/${habit.targetValue} ${habit.unit}`
                          : log.completed
                            ? 'Completata'
                            : ''}
                        {log.focusMinutes > 0 ? ` · ${log.focusMinutes}m focus` : ''}
                      </span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-[#202020] dark:text-[#EDEDED]">
                      {log.note}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </BottomSheet>
  );
};
