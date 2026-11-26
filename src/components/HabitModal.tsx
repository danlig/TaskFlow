import React, { useEffect, useState } from 'react';
import { Bell, BookOpen, Plus, Timer, Trash2, X } from 'lucide-react';
import {
  TODOIST_COLORS,
  type Habit,
  type HabitFrequencyType,
  type HabitGoalType,
  type HabitTimeOfDay,
} from '../types/todo';
import { getTodayISO } from '../utils/dateUtils';
import type { CreateHabitInput } from '../db/database';
import { BottomSheet } from './BottomSheet';

interface HabitModalProps {
  isOpen: boolean;
  editingHabit: Habit | null;
  onSave: (data: CreateHabitInput) => Promise<void>;
  onClose: () => void;
}

const HABIT_ICONS = ['💧', '📖', '🏃', '🧘', '💪', '🥗', '🧠', '✍️', '🎯', '😴', '🎸', '✨'];

const WEEKDAYS_IT: Array<{ day: number; short: string }> = [
  { day: 1, short: 'Lun' },
  { day: 2, short: 'Mar' },
  { day: 3, short: 'Mer' },
  { day: 4, short: 'Gio' },
  { day: 5, short: 'Ven' },
  { day: 6, short: 'Sab' },
  { day: 0, short: 'Dom' },
];

const TIME_OF_DAY_OPTIONS: Array<{ value: HabitTimeOfDay; label: string }> = [
  { value: 'morning', label: 'Mattina' },
  { value: 'afternoon', label: 'Pomeriggio' },
  { value: 'evening', label: 'Sera' },
  { value: 'anytime', label: 'Qualsiasi momento' },
];

export const HabitModal: React.FC<HabitModalProps> = ({
  isOpen,
  editingHabit,
  onSave,
  onClose,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [icon, setIcon] = useState('💧');
  const [color, setColor] = useState(TODOIST_COLORS[7].hex);

  const [freqType, setFreqType] = useState<HabitFrequencyType>('specific_days');
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([1, 2, 3, 4, 5, 6, 0]);
  const [timesPerWeek, setTimesPerWeek] = useState(4);
  const [intervalDays, setIntervalDays] = useState(2);

  const [goalType, setGoalType] = useState<HabitGoalType>('binary');
  const [targetValue, setTargetValue] = useState(2000);
  const [stepValue, setStepValue] = useState(250);
  const [unit, setUnit] = useState('ml');

  const [autoLog, setAutoLog] = useState(false);
  const [timeOfDay, setTimeOfDay] = useState<HabitTimeOfDay>('morning');
  const [reminders, setReminders] = useState<string[]>([]);
  const [newReminder, setNewReminder] = useState('09:00');
  const [pomodoroMinutes, setPomodoroMinutes] = useState<string>('');

  useEffect(() => {
    if (!isOpen) return;
    if (editingHabit) {
      setName(editingHabit.name);
      setDescription(editingHabit.description);
      setIcon(editingHabit.icon);
      setColor(editingHabit.color);
      setFreqType(editingHabit.frequency.type);
      setDaysOfWeek(editingHabit.frequency.daysOfWeek ?? [1, 2, 3, 4, 5, 6, 0]);
      setTimesPerWeek(editingHabit.frequency.timesPerWeek ?? 4);
      setIntervalDays(editingHabit.frequency.intervalDays ?? 2);
      setGoalType(editingHabit.goalType);
      setTargetValue(editingHabit.targetValue || 2000);
      setStepValue(editingHabit.stepValue || 250);
      setUnit(editingHabit.unit || 'ml');
      setAutoLog(editingHabit.autoLog);
      setTimeOfDay(editingHabit.timeOfDay);
      setReminders(editingHabit.reminders ?? []);
      setPomodoroMinutes(editingHabit.pomodoroMinutes ? String(editingHabit.pomodoroMinutes) : '');
    } else {
      setName('');
      setDescription('');
      setIcon('💧');
      setColor(TODOIST_COLORS[7].hex);
      setFreqType('specific_days');
      setDaysOfWeek([1, 2, 3, 4, 5, 6, 0]);
      setTimesPerWeek(4);
      setIntervalDays(2);
      setGoalType('binary');
      setTargetValue(2000);
      setStepValue(250);
      setUnit('ml');
      setAutoLog(false);
      setTimeOfDay('morning');
      setReminders([]);
      setNewReminder('09:00');
      setPomodoroMinutes('');
    }
  }, [isOpen, editingHabit]);

  if (!isOpen) return null;

  const toggleDay = (day: number) => {
    setDaysOfWeek((prev) => {
      if (prev.includes(day)) {
        return prev.length > 1 ? prev.filter((d) => d !== day) : prev;
      }
      return [...prev, day];
    });
  };

  const addReminder = () => {
    if (!newReminder || reminders.includes(newReminder)) return;
    setReminders((prev) => [...prev, newReminder].sort());
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    const pomoNum = pomodoroMinutes.trim() ? Number(pomodoroMinutes) : null;
    const cleanPomo =
      pomoNum !== null && Number.isFinite(pomoNum) && pomoNum >= 1 && pomoNum <= 180
        ? Math.round(pomoNum)
        : null;

    const startDate = editingHabit?.frequency.startDate ?? getTodayISO();

    await onSave({
      name: name.trim(),
      description: description.trim(),
      icon,
      color,
      frequency: {
        type: freqType,
        daysOfWeek: freqType === 'specific_days' ? daysOfWeek : undefined,
        timesPerWeek: freqType === 'times_per_week' ? timesPerWeek : undefined,
        intervalDays: freqType === 'interval' ? intervalDays : undefined,
        startDate,
      },
      goalType,
      targetValue: goalType === 'binary' ? 1 : Math.max(1, targetValue),
      stepValue: goalType === 'binary' ? 1 : Math.max(1, stepValue),
      unit: goalType === 'binary' ? '' : unit.trim(),
      autoLog,
      reminders,
      timeOfDay,
      pomodoroMinutes: cleanPomo,
    });
    onClose();
  };

  return (
    <BottomSheet
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="md:max-w-lg"
      panelClassName="p-5 pt-0 md:pt-5"
    >
      <div className="max-h-[85dvh] overflow-y-auto pt-1 md:pt-0">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-bold text-[#202020] dark:text-[#EDEDED]">
            {editingHabit ? 'Modifica abitudine' : 'Nuova abitudine'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-[#777777] hover:bg-[#F2F2F2] md:p-1 dark:hover:bg-[#333333]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          {/* Nome + icona */}
          <div className="space-y-2">
            <label className="block font-semibold text-[#555555] dark:text-[#BBBBBB]">
              Nome abitudine
            </label>
            <input
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Es. Bere 2L d'acqua, Leggere 20 pagine, Studiare..."
              className="w-full rounded-lg border border-[#DDDDDD] bg-transparent px-3 py-2.5 text-sm outline-none focus:border-[#DC4C3E] dark:border-[#3A3A3A]"
            />
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Descrizione o motivazione (opzionale)"
              className="w-full rounded-lg border border-[#EEEEEE] bg-transparent px-3 py-2 text-xs outline-none focus:border-[#DC4C3E] dark:border-[#333333]"
            />
          </div>

          {/* Icona e Colore */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block font-semibold text-[#555555] dark:text-[#BBBBBB]">
                Icona
              </label>
              <div className="flex flex-wrap gap-1.5">
                {HABIT_ICONS.map((ic) => (
                  <button
                    key={ic}
                    type="button"
                    onClick={() => setIcon(ic)}
                    className={`flex h-8 w-8 items-center justify-center rounded-lg border text-base transition-transform ${
                      icon === ic
                        ? 'scale-105 border-[#DC4C3E] bg-[#DC4C3E]/10'
                        : 'border-[#E5E5E5] hover:bg-[#F5F5F5] dark:border-[#3A3A3A] dark:hover:bg-[#303030]'
                    }`}
                  >
                    {ic}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block font-semibold text-[#555555] dark:text-[#BBBBBB]">
                Colore
              </label>
              <div className="flex flex-wrap gap-2">
                {TODOIST_COLORS.map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => setColor(c.hex)}
                    className={`h-6 w-6 rounded-full transition-transform ${
                      color === c.hex
                        ? 'scale-110 ring-2 ring-[#202020] ring-offset-2 dark:ring-white dark:ring-offset-[#252525]'
                        : ''
                    }`}
                    style={{ backgroundColor: c.hex }}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Frequenza */}
          <div className="rounded-xl border border-[#EEEEEE] bg-[#FCFAF8] p-3 dark:border-[#333333] dark:bg-[#1E1E1E]">
            <label className="mb-2 block font-semibold text-[#444444] dark:text-[#CCCCCC]">
              Frequenza
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'specific_days', label: 'Giorni fissi' },
                  { id: 'times_per_week', label: 'Volte / sett.' },
                  { id: 'interval', label: 'Intervallo' },
                ] as Array<{ id: HabitFrequencyType; label: string }>
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFreqType(item.id)}
                  className={`rounded-lg border py-1.5 font-semibold transition-colors ${
                    freqType === item.id
                      ? 'border-[#DC4C3E] bg-[#DC4C3E]/10 text-[#DC4C3E]'
                      : 'border-[#E0E0E0] bg-white text-[#666666] dark:border-[#3A3A3A] dark:bg-[#262626] dark:text-[#AAAAAA]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {freqType === 'specific_days' && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {WEEKDAYS_IT.map((wd) => {
                  const active = daysOfWeek.includes(wd.day);
                  return (
                    <button
                      key={wd.day}
                      type="button"
                      onClick={() => toggleDay(wd.day)}
                      className={`flex-1 rounded-lg border py-1.5 font-semibold transition-colors ${
                        active
                          ? 'border-[#DC4C3E] bg-[#DC4C3E] text-white'
                          : 'border-[#E0E0E0] bg-white text-[#666666] dark:border-[#3A3A3A] dark:bg-[#262626] dark:text-[#AAAAAA]'
                      }`}
                    >
                      {wd.short}
                    </button>
                  );
                })}
              </div>
            )}

            {freqType === 'times_per_week' && (
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <span className="text-[#666666] dark:text-[#AAAAAA]">
                  Numero di giorni a settimana:
                </span>
                <div className="flex items-center gap-1.5">
                  {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setTimesPerWeek(n)}
                      className={`h-7 w-7 rounded-lg border font-bold ${
                        timesPerWeek === n
                          ? 'border-[#DC4C3E] bg-[#DC4C3E] text-white'
                          : 'border-[#E0E0E0] bg-white text-[#555555] dark:border-[#3A3A3A] dark:bg-[#262626]'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {freqType === 'interval' && (
              <div className="mt-2.5 flex items-center gap-2">
                <span className="text-[#666666] dark:text-[#AAAAAA]">Ripeti ogni</span>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={intervalDays}
                  onChange={(e) => setIntervalDays(Math.max(1, Number(e.target.value) || 1))}
                  className="w-16 rounded-lg border border-[#DDDDDD] bg-white px-2 py-1 text-center font-semibold outline-none dark:border-[#3A3A3A] dark:bg-[#262626]"
                />
                <span className="text-[#666666] dark:text-[#AAAAAA]">giorni</span>
              </div>
            )}
          </div>

          {/* Obiettivo giornaliero (Goal) */}
          <div className="rounded-xl border border-[#EEEEEE] bg-[#FCFAF8] p-3 dark:border-[#333333] dark:bg-[#1E1E1E]">
            <label className="mb-2 block font-semibold text-[#444444] dark:text-[#CCCCCC]">
              Obiettivo giornaliero (Goal)
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setGoalType('binary')}
                className={`rounded-lg border py-1.5 font-semibold ${
                  goalType === 'binary'
                    ? 'border-[#DC4C3E] bg-[#DC4C3E]/10 text-[#DC4C3E]'
                    : 'border-[#E0E0E0] bg-white text-[#666666] dark:border-[#3A3A3A] dark:bg-[#262626]'
                }`}
              >
                Check-in binario (Fatto)
              </button>
              <button
                type="button"
                onClick={() => setGoalType('quantitative')}
                className={`rounded-lg border py-1.5 font-semibold ${
                  goalType === 'quantitative'
                    ? 'border-[#DC4C3E] bg-[#DC4C3E]/10 text-[#DC4C3E]'
                    : 'border-[#E0E0E0] bg-white text-[#666666] dark:border-[#3A3A3A] dark:bg-[#262626]'
                }`}
              >
                Contatore quantitativo
              </button>
            </div>

            {goalType === 'quantitative' && (
              <div className="mt-2.5 grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] text-[#777777]">Obiettivo</label>
                  <input
                    type="number"
                    min={1}
                    value={targetValue}
                    onChange={(e) => setTargetValue(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full rounded-lg border border-[#DDDDDD] bg-white px-2.5 py-1.5 font-semibold outline-none dark:border-[#3A3A3A] dark:bg-[#262626]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#777777]">Step per tap</label>
                  <input
                    type="number"
                    min={1}
                    value={stepValue}
                    onChange={(e) => setStepValue(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full rounded-lg border border-[#DDDDDD] bg-white px-2.5 py-1.5 font-semibold outline-none dark:border-[#3A3A3A] dark:bg-[#262626]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-[#777777]">Unità</label>
                  <input
                    type="text"
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder="ml, pag, min"
                    className="w-full rounded-lg border border-[#DDDDDD] bg-white px-2.5 py-1.5 outline-none dark:border-[#3A3A3A] dark:bg-[#262626]"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Fascia oraria & Pomodoro */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-semibold text-[#555555] dark:text-[#BBBBBB]">
                Sezione del giorno
              </label>
              <select
                value={timeOfDay}
                onChange={(e) => setTimeOfDay(e.target.value as HabitTimeOfDay)}
                className="w-full rounded-lg border border-[#DDDDDD] bg-white px-2.5 py-2 outline-none dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
              >
                {TIME_OF_DAY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 flex items-center gap-1 font-semibold text-[#555555] dark:text-[#BBBBBB]">
                <Timer className="h-3.5 w-3.5 text-[#DC4C3E]" /> Focus Pomodoro (min)
              </label>
              <input
                type="number"
                min={1}
                max={180}
                value={pomodoroMinutes}
                onChange={(e) => setPomodoroMinutes(e.target.value)}
                placeholder="Es. 30 (opzionale)"
                className="w-full rounded-lg border border-[#DDDDDD] bg-white px-2.5 py-2 outline-none dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
              />
            </div>
          </div>

          {/* Promemoria multipli */}
          <div className="rounded-xl border border-[#EEEEEE] p-3 dark:border-[#333333]">
            <label className="mb-2 flex items-center gap-1.5 font-semibold text-[#555555] dark:text-[#BBBBBB]">
              <Bell className="h-3.5 w-3.5 text-[#EB8909]" /> Promemoria
            </label>
            <div className="flex items-center gap-2">
              <input
                type="time"
                value={newReminder}
                onChange={(e) => setNewReminder(e.target.value)}
                className="rounded-lg border border-[#DDDDDD] bg-white px-2.5 py-1.5 outline-none dark:border-[#3A3A3A] dark:bg-[#1E1E1E]"
              />
              <button
                type="button"
                onClick={addReminder}
                className="inline-flex items-center gap-1 rounded-lg bg-[#F3F3F3] px-2.5 py-1.5 font-semibold hover:bg-[#E7E7E7] dark:bg-[#333333] dark:hover:bg-[#404040]"
              >
                <Plus className="h-3.5 w-3.5" /> Aggiungi orario
              </button>
            </div>
            {reminders.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {reminders.map((r) => (
                  <span
                    key={r}
                    className="inline-flex items-center gap-1 rounded-full bg-[#EB8909]/15 px-2.5 py-1 font-medium text-[#AD6200] dark:text-[#FFB84D]"
                  >
                    {r}
                    <button
                      type="button"
                      onClick={() => setReminders((prev) => prev.filter((x) => x !== r))}
                      className="rounded-full hover:text-[#D1453B]"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Auto-log / Diario */}
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#EEEEEE] px-3 py-2.5 dark:border-[#333333]">
            <span className="flex items-center gap-2">
              <BookOpen className="h-4 w-4 text-[#246FE0]" />
              <span>
                <span className="block font-semibold text-[#202020] dark:text-[#EDEDED]">
                  Auto-log / Diario
                </span>
                <span className="block text-[11px] text-[#777777] dark:text-[#999999]">
                  Apri una finestra di nota quando completi l&apos;abitudine
                </span>
              </span>
            </span>
            <input
              type="checkbox"
              checked={autoLog}
              onChange={(e) => setAutoLog(e.target.checked)}
              className="h-4 w-4 accent-[#DC4C3E]"
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-[#F3F3F3] px-4 py-2 text-xs font-semibold text-[#444444] hover:bg-[#E7E7E7] dark:bg-[#333333] dark:text-[#CCCCCC]"
            >
              Annulla
            </button>
            <button
              type="submit"
              disabled={!name.trim()}
              className="rounded-lg bg-[#DC4C3E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#C53727] disabled:opacity-50"
            >
              {editingHabit ? 'Salva modifiche' : 'Crea abitudine'}
            </button>
          </div>
        </form>
      </div>
    </BottomSheet>
  );
};
