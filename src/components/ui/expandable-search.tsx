import { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';

type Size = 'sm' | 'md' | 'lg';

const sizeStyles: Record<
  Size,
  { box: string; icon: number; text: string; pad: string }
> = {
  sm: { box: 'h-8', icon: 14, text: 'text-[12.5px]', pad: 'px-2.5' },
  md: { box: 'h-9', icon: 15, text: 'text-[13px]', pad: 'px-3' },
  lg: { box: 'h-11', icon: 16, text: 'text-sm', pad: 'px-3.5' },
};

export type ExpandableSearchProps = {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  /** Width / layout when expanded (collapsed is always icon-only). */
  expandedClassName?: string;
  size?: Size;
  /** Minimal border when collapsed; transparent fill like dashboard card header. */
  variant?: 'toolbar' | 'ghost';
  showClear?: boolean;
  onClear?: () => void;
  /** Extra work on Escape after clear + collapse (e.g. reset pagination). */
  onEscape?: () => void;
  inputClassName?: string;
};

/** Icon-only search control; expands on click to type. Stays open while query is non-empty. */
export function ExpandableSearch({
  value,
  onChange,
  placeholder = 'Search…',
  ariaLabel = 'Search',
  className,
  expandedClassName = 'w-52 sm:w-60',
  size = 'md',
  variant = 'toolbar',
  showClear = true,
  onClear,
  onEscape,
  inputClassName,
}: ExpandableSearchProps) {
  const s = sizeStyles[size];
  const [open, setOpen] = useState(() => !!value.trim());
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (value.trim()) setOpen(true);
  }, [value]);

  const expanded = open || !!value.trim();

  const openAndFocus = () => {
    setOpen(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const collapseIfEmpty = () => {
    if (!value.trim()) setOpen(false);
  };

  const clear = (e?: React.MouseEvent) => {
    e?.preventDefault();
    e?.stopPropagation();
    onChange('');
    onClear?.();
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  return (
    <div
      className={cn(
        'flex shrink-0 items-center overflow-hidden rounded-xl border-[0.5px] transition-all duration-200',
        s.box,
        expanded
          ? cn(
              'gap-2 border-slate-200/80 bg-white focus-within:border-primary/50 focus-within:ring-4 focus-within:ring-primary/10 dark:border-white/[.08] dark:bg-surface dark:focus-within:border-primary/60',
              variant === 'ghost' && 'focus-within:ring-0 dark:focus-within:border-indigo-400',
              s.pad,
              expandedClassName,
            )
          : variant === 'ghost'
            ? 'w-9 border-transparent bg-transparent'
            : 'w-9 border-slate-200/80 bg-white dark:border-white/[.08] dark:bg-surface',
        className,
        // User `flex-1` on the wrapper must not stretch the collapsed icon into a blank bar.
        !expanded && 'w-9 max-w-9 shrink-0 grow-0',
      )}
    >
      <button
        type="button"
        onClick={openAndFocus}
        disabled={expanded}
        aria-label={ariaLabel}
        aria-expanded={expanded}
        title="Search"
        className={cn(
          'grid shrink-0 place-items-center text-muted transition-colors',
          expanded
            ? cn('cursor-default text-slate-400 dark:text-muted', size === 'sm' ? 'h-8 w-3.5' : 'h-full w-4')
            : cn(
                'h-full w-full rounded-xl hover:bg-slate-100 hover:text-ink dark:hover:bg-white/[.08]',
              ),
        )}
      >
        <Search size={s.icon} aria-hidden />
      </button>
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={collapseIfEmpty}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          onChange('');
          onClear?.();
          onEscape?.();
          setOpen(false);
        }}
        placeholder={placeholder}
        tabIndex={expanded ? 0 : -1}
        aria-hidden={!expanded}
        aria-label={ariaLabel}
        className={cn(
          'h-full min-w-0 flex-1 bg-transparent text-ink outline-none placeholder:text-muted',
          s.text,
          inputClassName,
        )}
      />
      {showClear && expanded && value.trim() !== '' && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={clear}
          aria-label="Clear search"
          className="grid shrink-0 place-items-center rounded-lg p-0.5 text-muted transition-colors hover:bg-slate-100 hover:text-ink dark:hover:bg-white/[.06]"
        >
          <X size={size === 'sm' ? 13 : 14} />
        </button>
      )}
    </div>
  );
}