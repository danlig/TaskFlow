import { describe, expect, it } from 'vitest';
import type { ViewSelection } from '../../types/todo';
import {
  isSameView,
  isSecondaryMobileView,
  popViewHistory,
  pushViewHistory,
} from '../navigationHistory';

describe('navigationHistory', () => {
  it('compares views accurately', () => {
    expect(isSameView({ type: 'today' }, { type: 'today' })).toBe(true);
    expect(isSameView({ type: 'today' }, { type: 'inbox' })).toBe(false);
    expect(
      isSameView({ type: 'project', projectId: 'p1' }, { type: 'project', projectId: 'p1' })
    ).toBe(true);
    expect(
      isSameView({ type: 'project', projectId: 'p1' }, { type: 'project', projectId: 'p2' })
    ).toBe(false);
    expect(
      isSameView({ type: 'filter', filterId: 'f1' }, { type: 'label', labelId: 'f1' })
    ).toBe(false);
  });

  it('identifies secondary mobile views outside main bottom tabs', () => {
    expect(isSecondaryMobileView({ type: 'today' })).toBe(false);
    expect(isSecondaryMobileView({ type: 'inbox' })).toBe(false);
    expect(isSecondaryMobileView({ type: 'upcoming' })).toBe(false);

    expect(isSecondaryMobileView({ type: 'project', projectId: 'p1' })).toBe(true);
    expect(isSecondaryMobileView({ type: 'habits' })).toBe(true);
    expect(isSecondaryMobileView({ type: 'calendar' })).toBe(true);
    expect(isSecondaryMobileView({ type: 'eisenhower' })).toBe(true);
    expect(isSecondaryMobileView({ type: 'completed' })).toBe(true);
    expect(isSecondaryMobileView({ type: 'filters-labels' })).toBe(true);
    expect(isSecondaryMobileView({ type: 'filter', filterId: 'f1' })).toBe(true);
    expect(isSecondaryMobileView({ type: 'label', labelId: 'l1' })).toBe(true);
  });

  it('pushes history entries, avoids duplicates, and enforces max cap', () => {
    let stack: ViewSelection[] = [];
    stack = pushViewHistory(stack, { type: 'today' }, { type: 'today' });
    expect(stack).toEqual([]);

    stack = pushViewHistory(stack, { type: 'today' }, { type: 'inbox' });
    expect(stack).toEqual([{ type: 'today' }]);

    // Pushing same current view consecutively does not duplicate
    stack = pushViewHistory(stack, { type: 'today' }, { type: 'upcoming' });
    expect(stack).toEqual([{ type: 'today' }]);

    stack = pushViewHistory(stack, { type: 'inbox' }, { type: 'project', projectId: 'p1' });
    expect(stack).toEqual([{ type: 'today' }, { type: 'inbox' }]);

    // Enforces maxLen
    let capped: ViewSelection[] = [];
    for (let i = 0; i < 6; i++) {
      capped = pushViewHistory(
        capped,
        { type: 'project', projectId: `p${i}` },
        { type: 'project', projectId: `p${i + 1}` },
        3
      );
    }
    expect(capped).toEqual([
      { type: 'project', projectId: 'p3' },
      { type: 'project', projectId: 'p4' },
      { type: 'project', projectId: 'p5' },
    ]);
  });

  it('pops history entries and applies smart fallbacks when empty', () => {
    const stack: ViewSelection[] = [{ type: 'today' }, { type: 'filters-labels' }];
    const firstPop = popViewHistory(stack, { type: 'filter', filterId: 'f1' });
    expect(firstPop.nextView).toEqual({ type: 'filters-labels' });
    expect(firstPop.nextStack).toEqual([{ type: 'today' }]);

    const secondPop = popViewHistory(firstPop.nextStack, firstPop.nextView);
    expect(secondPop.nextView).toEqual({ type: 'today' });
    expect(secondPop.nextStack).toEqual([]);

    // Empty stack fallback from filter/label goes to filters-labels
    expect(popViewHistory([], { type: 'label', labelId: 'l1' })).toEqual({
      nextView: { type: 'filters-labels' },
      nextStack: [],
    });

    // Empty stack fallback from project goes to today
    expect(popViewHistory([], { type: 'project', projectId: 'p1' })).toEqual({
      nextView: { type: 'today' },
      nextStack: [],
    });
  });
});
