import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  BarChart3,
  BookOpen,
  Check,
  Flame,
  Pencil,
  Plus,
  Timer,
  Trash2,
} from 'lucide-react';
import { usePomodoro } from '../context/PomodoroContext';
import { stepHabitCheckIn, updateHabit } from '../db/database';
import type { Habit, HabitCheckIn, HabitTimeOfDay } from '../types/todo';
import { getTodayISO, getWeekdayShort, parseISODate } from '../utils/dateUtils';
import { calculateHabitStats, getLastNDaysISO } from '../utils/habitStats';

interface HabitsViewProps {
  habits: Habit[];
  checkIns: HabitCheckIn[];
  onCreateHabit: () => void;
  onEditHabit: (habit: Habit) => void;
  onDeleteHabit: (habit: Habit) => void;
  onOpenDetail: (habit: Habit) => void;
  onOpenNote: (habit: Habit, date: string, currentNote: string) => void;
}

const TIME_LABELS: Record<HabitTimeOfDay, string> = {
  morning: 'Mattina',
  afternoon: 'Pomeriggio',
  evening: 'Sera',
  anytime: 'Qualsiasi momento',
};

export const HabitsView: React.FC<HabitsViewProps> = ({
  habits,
  checkIns,
  onCreateHabit,
  onEditHabit,
  onDeleteHabit,
  onOpenDetail,
  onOpenNote,
}) => {
  const { startForHabit } = usePomodoro();
  const todayISO = getTodayISO();
  const last7Days = useMemo(() => getLastNDaysISO(todayISO, 7), [todayISO]);

  const [timeFilter, setTimeFilter] = useState<'all' | HabitTimeOfDay>('all');
  const [showArchived, setShowArchived] = useState(false);

  const checkInsByHabitAndDate = useMemo(() => {
    const map = new Map<string, HabitCheckIn>();
    for (const c of checkIns) {
      map.set(`${c.habitId}:${c.date}`, c);
    }
    return map;
  }, [checkIns]);

  const visibleHabits = useMemo(
    () =>
      habits
        .filter((h) => (showArchived ? h.archived : !h.archived))
        .filter((h) => (timeFilter === 'all' ? true : h.timeOfDay === timeFilter))
        .sort((a, b) => a.order - b.order),
    [habits, showArchived, timeFilter]
  );

  const archivedCount = useMemo(() => habits.filter((h) => h.archived).length, [habits]);

  const handleTapDay = async (habit: Habit, date: string) => {
    const res = await stepHabitCheckIn(habit, date);
    if (res.justCompleted && habit.autoLog) {
      onOpenNote(habit, date, res.checkIn.note);
    }
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-4 pt-3 pb-10 sm:px-8 sm:py-6">
      {/* Header */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="hidden text-2xl font-bold tracking-tight md:block">Abitudini</h1>
          <p className="text-xs text-[#777777] md:mt-1 dark:text-[#999999]">
            Griglia degli ultimi 7 giorni · Clicca su un&apos;abitudine per streak, heatmap e diario
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {archivedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowArchived((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                showArchived
                  ? 'border-[#DC4C3E] bg-[#DC4C3E]/10 text-[#DC4C3E]'
                  : 'border-[#E5E5E5] text-[#666666] hover:bg-[#F5F5F5] dark:border-[#333333] dark:text-[#AAAAAA] dark:hover:bg-[#2C2C2C]'
              }`}
            >
              <Archive className="h-3.5 w-3.5" />
              Archiviate ({archivedCount})
            </button>
          )}

          <button
            type="button"
            onClick={onCreateHabit}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#DC4C3E] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#C53727]"
          >
            <Plus className="h-4 w-4" />
            Nuova abitudine
          </button>
        </div>
      </div>

      {/* Time-of-day filter pills */}
      <div className="mb-4 flex flex-wrap gap-1.5 text-xs">
        {(
          [
            { id: 'all', label: 'Tutte' },
            { id: 'morning', label: 'Mattina' },
            { id: 'afternoon', label: 'Pomeriggio' },
            { id: 'evening', label: 'Sera' },
            { id: 'anytime', label: 'Qualsiasi momento' },
          ] as Array<{ id: 'all' | HabitTimeOfDay; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setTimeFilter(tab.id)}
            className={`rounded-full border px-3 py-1 font-medium transition-colors ${
              timeFilter === tab.id
                ? 'border-[#DC4C3E] bg-[#DC4C3E]/10 text-[#DC4C3E]'
                : 'border-[#E5E5E5] text-[#666666] hover:bg-[#F5F5F5] dark:border-[#333333] dark:text-[#AAAAAA] dark:hover:bg-[#2C2C2C]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {visibleHabits.length === 0 ? (
        <div className="mt-10 rounded-2xl border border-dashed border-[#E0E0E0] p-10 text-center dark:border-[#333333]">
          <Flame className="mx-auto mb-2.5 h-10 w-10 text-[#EB8909]/60" />
          <p className="text-sm font-semibold">
            {showArchived ? 'Nessuna abitudine archiviata' : 'Nessuna abitudine ancora'}
          </p>
          <p className="mt-1 text-xs text-[#777777] dark:text-[#999999]">
            {showArchived
              ? 'Le abitudini interrotte compaiono qui conservando tutto lo storico.'
              : 'Crea la tua prima abitudine con frequenza flessibile, contatore o timer Pomodoro.'}
          </p>
          {!showArchived && (
            <button
              type="button"
              onClick={onCreateHabit}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#DC4C3E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#C53727]"
            >
              <Plus className="h-4 w-4" /> Crea abitudine
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Mobile native card list */}
          <div className="space-y-3 md:hidden">
            {visibleHabits.map((habit) => {
              const stats = calculateHabitStats(habit, checkIns, todayISO);
              return (
                <div
                  key={`m-${habit.id}`}
                  className="rounded-2xl border border-[#EEEEEE] bg-white p-3.5 shadow-2xs dark:border-[#2F2F2F] dark:bg-[#232323]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenDetail(habit)}
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <span
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-lg"
                        style={{ backgroundColor: `${habit.color}20` }}
                      >
                        {habit.icon}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-bold text-[#202020] dark:text-[#EDEDED]">
                          {habit.name}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#777777] dark:text-[#999999]">
                          <span>{TIME_LABELS[habit.timeOfDay]}</span>
                          {habit.goalType === 'quantitative' && (
                            <span>
                              · {habit.targetValue} {habit.unit}
                            </span>
                          )}
                          {habit.autoLog && <BookOpen className="inline h-3 w-3 text-[#246FE0]" />}
                        </div>
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#EB8909]/10 px-2 py-0.5 text-[11px] font-bold text-[#AD6200] dark:text-[#FFB84D]">
                        <Flame className="h-3 w-3" />
                        {stats.currentStreak}
                      </span>
                      <button
                        type="button"
                        onClick={() => startForHabit(habit.id, habit.pomodoroMinutes ?? undefined)}
                        title="Avvia Pomodoro"
                        className="rounded-lg p-2 text-[#DC4C3E] active:bg-[#FFF0EE] dark:active:bg-[#382725]"
                      >
                        <Timer className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-7 gap-1.5">
                    {last7Days.map((iso) => {
                      const d = parseISODate(iso);
                      const isToday = iso === todayISO;
                      const c = checkInsByHabitAndDate.get(`${habit.id}:${iso}`);
                      const completed = Boolean(c?.completed);
                      const val = c?.value ?? 0;
                      const pct =
                        habit.goalType === 'binary'
                          ? completed
                            ? 100
                            : 0
                          : Math.min(100, Math.round((val / Math.max(1, habit.targetValue)) * 100));

                      return (
                        <button
                          key={iso}
                          type="button"
                          onClick={() => void handleTapDay(habit, iso)}
                          className="flex flex-col items-center gap-1"
                        >
                          <span
                            className={`text-[10px] font-semibold uppercase ${
                              isToday ? 'text-[#DC4C3E]' : 'text-[#888888]'
                            }`}
                          >
                            {getWeekdayShort(iso).slice(0, 2)}
                          </span>
                          <span
                            className={`flex h-9 w-full items-center justify-center rounded-xl border text-[10px] font-bold transition-all active:scale-95 ${
                              completed
                                ? 'border-transparent text-white shadow-2xs'
                                : val > 0
                                  ? 'border-current bg-transparent'
                                  : isToday
                                    ? 'border-[#DC4C3E]/50 text-[#DC4C3E]'
                                    : 'border-[#E5E5E5] text-[#999999] dark:border-[#3A3A3A]'
                            }`}
                            style={
                              completed
                                ? { backgroundColor: habit.color }
                                : val > 0
                                  ? { color: habit.color, backgroundColor: `${habit.color}18` }
                                  : undefined
                            }
                          >
                            {completed ? (
                              <Check className="h-4 w-4" strokeWidth={2.5} />
                            ) : habit.goalType === 'quantitative' && val > 0 ? (
                              <span>{pct}%</span>
                            ) : (
                              <span>{d.getDate()}</span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-2.5 flex items-center justify-end gap-1 border-t border-[#F4F4F4] pt-2 dark:border-[#2E2E2E]">
                    <button
                      type="button"
                      onClick={() => onOpenDetail(habit)}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-[#666666] active:bg-[#F0F0F0] dark:text-[#AAAAAA] dark:active:bg-[#333333]"
                    >
                      <BarChart3 className="h-3.5 w-3.5" />
                      Stats
                    </button>
                    <button
                      type="button"
                      onClick={() => onEditHabit(habit)}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium text-[#666666] active:bg-[#F0F0F0] dark:text-[#AAAAAA] dark:active:bg-[#333333]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      Modifica
                    </button>
                    <button
                      type="button"
                      onClick={() => void updateHabit(habit.id, { archived: !habit.archived })}
                      className="rounded-lg p-1.5 text-[#666666] active:bg-[#F0F0F0] dark:text-[#AAAAAA] dark:active:bg-[#333333]"
                      title={habit.archived ? 'Ripristina' : 'Archivia'}
                    >
                      {habit.archived ? (
                        <ArchiveRestore className="h-3.5 w-3.5" />
                      ) : (
                        <Archive className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteHabit(habit)}
                      className="rounded-lg p-1.5 text-[#666666] active:bg-red-50 active:text-[#D1453B] dark:text-[#AAAAAA] dark:active:bg-red-950/30"
                      title="Elimina"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop 7-day table */}
          <div className="hidden overflow-x-auto rounded-2xl border border-[#EEEEEE] bg-white md:block dark:border-[#2F2F2F] dark:bg-[#232323]">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#EEEEEE] bg-[#FCFAF8] text-[#777777] dark:border-[#2F2F2F] dark:bg-[#262626] dark:text-[#999999]">
                <th className="px-4 py-3 font-semibold">Abitudine</th>
                {last7Days.map((iso) => {
                  const d = parseISODate(iso);
                  const isToday = iso === todayISO;
                  return (
                    <th key={iso} className="w-16 px-1.5 py-2.5 text-center">
                      <div className="text-[10px] uppercase">{getWeekdayShort(iso)}</div>
                      <div
                        className={`mx-auto mt-0.5 flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                          isToday ? 'bg-[#DC4C3E] text-white' : 'text-[#202020] dark:text-[#EDEDED]'
                        }`}
                      >
                        {d.getDate()}
                      </div>
                    </th>
                  );
                })}
                <th className="w-20 px-3 py-3 text-center font-semibold">Streak</th>
                <th className="w-32 px-3 py-3 text-right font-semibold">Azioni</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2F2F2] dark:divide-[#2E2E2E]">
              {visibleHabits.map((habit) => {
                const stats = calculateHabitStats(habit, checkIns, todayISO);
                return (
                  <tr
                    key={habit.id}
                    className="group transition-colors hover:bg-[#FAFAFA] dark:hover:bg-[#2A2A2A]"
                  >
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => onOpenDetail(habit)}
                        className="flex items-center gap-2.5 text-left"
                      >
                        <span
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-base"
                          style={{ backgroundColor: `${habit.color}20` }}
                        >
                          {habit.icon}
                        </span>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-[#202020] hover:text-[#DC4C3E] dark:text-[#EDEDED]">
                            {habit.name}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#777777] dark:text-[#999999]">
                            <span>{TIME_LABELS[habit.timeOfDay]}</span>
                            {habit.goalType === 'quantitative' && (
                              <span>
                                · {habit.targetValue} {habit.unit}
                              </span>
                            )}
                            {habit.autoLog && (
                              <span title="Auto-log diario attivo">
                                <BookOpen className="inline h-3 w-3 text-[#246FE0]" />
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    </td>

                    {last7Days.map((iso) => {
                      const c = checkInsByHabitAndDate.get(`${habit.id}:${iso}`);
                      const completed = Boolean(c?.completed);
                      const val = c?.value ?? 0;
                      const pct =
                        habit.goalType === 'binary'
                          ? completed
                            ? 100
                            : 0
                          : Math.min(100, Math.round((val / Math.max(1, habit.targetValue)) * 100));

                      return (
                        <td key={iso} className="px-1.5 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => void handleTapDay(habit, iso)}
                            title={
                              habit.goalType === 'quantitative'
                                ? `${val}/${habit.targetValue} ${habit.unit} (+${habit.stepValue})`
                                : completed
                                  ? 'Completata'
                                  : 'Segna completata'
                            }
                            className={`mx-auto flex h-9 w-9 flex-col items-center justify-center rounded-xl border text-[10px] font-bold transition-all ${
                              completed
                                ? 'border-transparent text-white shadow-2xs'
                                : val > 0
                                  ? 'border-current bg-transparent'
                                  : 'border-[#E5E5E5] text-[#999999] hover:border-[#DC4C3E]/50 dark:border-[#3A3A3A]'
                            }`}
                            style={
                              completed
                                ? { backgroundColor: habit.color }
                                : val > 0
                                  ? { color: habit.color, backgroundColor: `${habit.color}18` }
                                  : undefined
                            }
                          >
                            {completed ? (
                              <Check className="h-4 w-4" strokeWidth={2.5} />
                            ) : habit.goalType === 'quantitative' && val > 0 ? (
                              <span>{pct}%</span>
                            ) : (
                              <span className="h-1.5 w-1.5 rounded-full bg-current opacity-30" />
                            )}
                          </button>
                        </td>
                      );
                    })}

                    <td className="px-3 py-2 text-center">
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#EB8909]/10 px-2 py-0.5 font-bold text-[#AD6200] dark:text-[#FFB84D]">
                        <Flame className="h-3 w-3" />
                        {stats.currentStreak}
                      </span>
                    </td>

                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => startForHabit(habit.id, habit.pomodoroMinutes ?? undefined)}
                          title="Avvia Pomodoro per questa abitudine"
                          className="rounded-lg p-1.5 text-[#DC4C3E] hover:bg-[#FFF0EE] dark:hover:bg-[#382725]"
                        >
                          <Timer className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenDetail(habit)}
                          title="Statistiche e Heatmap"
                          className="rounded-lg p-1.5 text-[#666666] hover:bg-[#F0F0F0] dark:text-[#AAAAAA] dark:hover:bg-[#333333]"
                        >
                          <BarChart3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onEditHabit(habit)}
                          title="Modifica"
                          className="rounded-lg p-1.5 text-[#666666] hover:bg-[#F0F0F0] dark:text-[#AAAAAA] dark:hover:bg-[#333333]"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void updateHabit(habit.id, { archived: !habit.archived })}
                          title={habit.archived ? 'Ripristina' : 'Archivia'}
                          className="rounded-lg p-1.5 text-[#666666] hover:bg-[#F0F0F0] dark:text-[#AAAAAA] dark:hover:bg-[#333333]"
                        >
                          {habit.archived ? (
                            <ArchiveRestore className="h-3.5 w-3.5" />
                          ) : (
                            <Archive className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteHabit(habit)}
                          title="Elimina"
                          className="rounded-lg p-1.5 text-[#666666] hover:bg-red-50 hover:text-[#D1453B] dark:text-[#AAAAAA] dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      )}
    </div>
  );
};
