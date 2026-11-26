import React from 'react';
import { Check } from 'lucide-react';
import { PRIORITY_CONFIG, type Priority } from '../types/todo';

interface TaskCheckboxProps {
  priority: Priority;
  checked: boolean;
  onToggle: (e: React.MouseEvent) => void;
  size?: 'sm' | 'md';
  disabled?: boolean;
}

export const TaskCheckbox: React.FC<TaskCheckboxProps> = ({
  priority,
  checked,
  onToggle,
  size = 'md',
  disabled = false,
}) => {
  const cfg = PRIORITY_CONFIG[priority];
  const hitArea =
    size === 'sm'
      ? '-m-2.5 h-10 w-10 md:m-0 md:h-auto md:w-auto'
      : '-m-3 h-11 w-11 md:m-0 md:h-auto md:w-auto';
  const dim =
    size === 'sm'
      ? 'h-[20px] w-[20px] md:h-4 md:w-4'
      : 'h-[22px] w-[22px] md:h-[18px] md:w-[18px]';
  const iconDim = size === 'sm' ? 'h-3 w-3 md:h-2.5 md:w-2.5' : 'h-3.5 w-3.5 md:h-3 md:w-3';

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onToggle(e);
      }}
      aria-label={checked ? 'Segna come da fare' : 'Completa attività'}
      className={`group/chk relative flex shrink-0 items-center justify-center ${hitArea} ${
        disabled ? 'cursor-default opacity-75' : ''
      }`}
    >
      <span
        className={`flex items-center justify-center rounded-full border-[1.75px] transition-all duration-150 ${dim} ${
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
      </span>
    </button>
  );
};
