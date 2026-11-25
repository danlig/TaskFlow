import { describe, expect, it } from 'vitest';
import { formatRecurrenceItalian, getNextOccurrence } from '../recurrence';

describe('recurrence utils', () => {
  it('calcola occorrenza giornaliera e multi-giorno', () => {
    expect(getNextOccurrence('2026-11-25', { type: 'daily', interval: 1 })).toBe('2026-11-26');
    expect(getNextOccurrence('2026-11-29', { type: 'daily', interval: 3 })).toBe('2026-12-02');
  });

  it('calcola occorrenza settimanale con giorni specifici', () => {
    // 2026-11-25 is Wednesday (3)
    expect(
      getNextOccurrence('2026-11-25', { type: 'weekly', interval: 1, daysOfWeek: [1, 5] })
    ).toBe('2026-11-27'); // Friday
    expect(
      getNextOccurrence('2026-11-27', { type: 'weekly', interval: 1, daysOfWeek: [1, 5] })
    ).toBe('2026-11-30'); // Next Monday
  });

  it('gestisce correttamente il fine mese per ricorrenze mensili e annuali', () => {
    expect(getNextOccurrence('2026-01-31', { type: 'monthly', interval: 1 })).toBe('2026-02-28');
    expect(getNextOccurrence('2024-02-29', { type: 'yearly', interval: 1 })).toBe('2025-02-28');
  });

  it('formatta le regole in italiano', () => {
    expect(formatRecurrenceItalian({ type: 'daily', interval: 1 })).toBe('Ogni giorno');
    expect(formatRecurrenceItalian({ type: 'weekly', interval: 2 })).toBe('Ogni 2 settimane');
    expect(
      formatRecurrenceItalian({ type: 'weekly', interval: 1, daysOfWeek: [1] })
    ).toBe('Ogni lunedì');
  });
});
