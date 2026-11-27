import React from 'react';
import { Calendar, CalendarDays, Inbox, Menu, Plus } from 'lucide-react';
import type { ViewSelection } from '../types/todo';
import { triggerHaptic } from '../utils/soundEffects';

interface MobileBottomNavProps {
  activeView: ViewSelection;
  sidebarOpen: boolean;
  hideFab: boolean;
  counts: {
    inbox: number;
    today: number;
    upcoming: number;
  };
  onSelectView: (view: ViewSelection) => void;
  onOpenBrowse: () => void;
  onOpenQuickAdd: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeView,
  sidebarOpen,
  hideFab,
  counts,
  onSelectView,
  onOpenBrowse,
  onOpenQuickAdd,
}) => {
  const todayDayNum = new Date().getDate();

  const isTodayActive = !sidebarOpen && activeView.type === 'today';
  const isInboxActive = !sidebarOpen && activeView.type === 'inbox';
  const isUpcomingActive = !sidebarOpen && activeView.type === 'upcoming';
  const isBrowseActive =
    sidebarOpen || !['today', 'inbox', 'upcoming'].includes(activeView.type);

  const tabClass = (active: boolean) =>
    `relative flex flex-col items-center justify-center gap-1 text-xs font-semibold transition-colors ${
      active
        ? 'text-[#DC4C3E] dark:text-[#FF7A6E]'
        : 'text-[#666666] active:text-[#202020] dark:text-[#A0A0A0] dark:active:text-[#EDEDED]'
    }`;

  return (
    <div className="select-none md:hidden">
      {!hideFab && (
        <button
          type="button"
          onClick={() => {
            triggerHaptic(10);
            onOpenQuickAdd();
          }}
          aria-label="Aggiungi attività"
          className="fixed right-4 bottom-[calc(80px+env(safe-area-inset-bottom))] z-30 flex h-[60px] w-[60px] items-center justify-center rounded-full bg-[#DC4C3E] text-white shadow-lg shadow-[#DC4C3E]/35 transition-transform active:scale-95 dark:bg-[#DE4C4A]"
        >
          <Plus className="h-7 w-7" strokeWidth={2.5} />
        </button>
      )}

      <nav
        aria-label="Navigazione principale mobile"
        className="fixed inset-x-0 bottom-0 z-20 border-t border-[#EEEEEE] bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md dark:border-[#2F2F2F] dark:bg-[#1E1E1E]/95"
      >
        <div className="grid h-[68px] grid-cols-4">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(8);
              onSelectView({ type: 'today' });
            }}
            className={tabClass(isTodayActive)}
          >
            <span className="relative flex h-6 w-6 items-center justify-center">
              <Calendar className="h-6 w-6" />
              <span className="absolute pt-1 text-[9px] font-bold">{todayDayNum}</span>
              {counts.today > 0 && (
                <span className="absolute -top-1.5 -right-3 flex h-4.5 min-w-[18px] items-center justify-center rounded-full bg-[#DC4C3E] px-1 text-[10px] font-bold text-white">
                  {counts.today > 99 ? '99+' : counts.today}
                </span>
              )}
            </span>
            <span>Oggi</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(8);
              onSelectView({ type: 'inbox' });
            }}
            className={tabClass(isInboxActive)}
          >
            <span className="relative flex h-6 w-6 items-center justify-center">
              <Inbox className="h-6 w-6" />
              {counts.inbox > 0 && (
                <span className="absolute -top-1.5 -right-3 flex h-4.5 min-w-[18px] items-center justify-center rounded-full bg-[#246FE0] px-1 text-[10px] font-bold text-white">
                  {counts.inbox > 99 ? '99+' : counts.inbox}
                </span>
              )}
            </span>
            <span>Inbox</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(8);
              onSelectView({ type: 'upcoming' });
            }}
            className={tabClass(isUpcomingActive)}
          >
            <span className="flex h-6 w-6 items-center justify-center">
              <CalendarDays className="h-6 w-6" />
            </span>
            <span>Prossimi</span>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(8);
              onOpenBrowse();
            }}
            className={tabClass(isBrowseActive)}
          >
            <span className="flex h-6 w-6 items-center justify-center">
              <Menu className="h-6 w-6" />
            </span>
            <span>Sfoglia</span>
          </button>
        </div>
      </nav>
    </div>
  );
};
