import React from 'react';
import { Check } from 'lucide-react';
import { PRIORITY_CONFIG, type Priority } from '../types/todo';

interface TaskCheckboxProps {
  priority: Priority;
  checked: boolean;
  onToggle: (e: React.MouseEvent) => void;
  size?: 'sm' | 'md';
}

export const TaskCheckbox: React.FC<TaskCheckboxProps> = ({
  priority,
  checked,
  onToggle,
  size = 'md',
}) => {
  const cfg = PRIORITY_CONFIG[priority];
  const dim = size === 'sm' ? 'h-4 w-4' : 'h-[18px] w-[18px]';
  const iconDim = size === 'sm' ? 'h-2.5 w-2.5' : 'h-3 w-3';

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle(e);
      }}
      aria-label={checked ? 'Segna come da fare' : 'Completa attività'}
      className={`group/chk relative flex shrink-0 items-center justify-center rounded-full border-[1.75px] transition-all duration-150 ${dim} ${
        checked ? 'animate-check-pop' : ''
      }`}
      style={{
        borderColor: cfg.color,
        backgroundColor: checked ? cfg.color : priority < 4 ? cfg.bgTint : 'transparent',
      }}
    >
      <Check
        className={`${iconDim} transition-opacity duration-150 ${
          checked
            ? 'text-white opacity-100'
            : 'opacity-0 group-hover/chk:opacity-100'
        }`}
        style={!checked ? { color: cfg.color } : undefined}
        strokeWidth={3}
      />
    </button>
  );
};
