import type { ViewSelection } from '../types/todo';

export function isSameView(a: ViewSelection, b: ViewSelection): boolean {
  if (a.type !== b.type) return false;
  if (a.type === 'project' && b.type === 'project') {
    return a.projectId === b.projectId;
  }
  if (a.type === 'filter' && b.type === 'filter') {
    return a.filterId === b.filterId;
  }
  if (a.type === 'label' && b.type === 'label') {
    return a.labelId === b.labelId;
  }
  return true;
}

export function isSecondaryMobileView(view: ViewSelection): boolean {
  return (
    view.type === 'project' ||
    view.type === 'filter' ||
    view.type === 'label' ||
    view.type === 'habits' ||
    view.type === 'calendar' ||
    view.type === 'eisenhower' ||
    view.type === 'completed' ||
    view.type === 'filters-labels'
  );
}

export function pushViewHistory(
  stack: ViewSelection[],
  current: ViewSelection,
  next: ViewSelection,
  maxLen = 15
): ViewSelection[] {
  if (isSameView(current, next)) {
    return stack;
  }
  const last = stack[stack.length - 1];
  if (last && isSameView(last, current)) {
    return stack;
  }
  const nextStack = [...stack, current];
  if (nextStack.length > maxLen) {
    return nextStack.slice(nextStack.length - maxLen);
  }
  return nextStack;
}

export function popViewHistory(
  stack: ViewSelection[],
  current: ViewSelection
): { nextView: ViewSelection; nextStack: ViewSelection[] } {
  if (stack.length > 0) {
    const nextView = stack[stack.length - 1];
    return {
      nextView,
      nextStack: stack.slice(0, -1),
    };
  }
  if (current.type === 'filter' || current.type === 'label') {
    return {
      nextView: { type: 'filters-labels' },
      nextStack: [],
    };
  }
  return {
    nextView: { type: 'today' },
    nextStack: [],
  };
}
