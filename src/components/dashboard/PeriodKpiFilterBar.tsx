import { useCallback, useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { CalendarRange, Check, ChevronDown, Layers } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LOAN_LABELS, type LoanType } from '@/mock/DataContext';
import { Seg, SegGroup } from '@/components/ui/filter-kit';
import {
  PeriodFilter,
  RANGE_PRESETS,
  type PeriodMode,
  type PeriodRangeKey,
} from '@/components/dashboard/PeriodFilter';

export type PeriodLoanFilter = LoanType | 'ALL';

const LOAN_TYPES = Object.keys(LOAN_LABELS) as LoanType[];

interface Props {
  periodMode: PeriodMode;
  periodDate: string;
  periodRange: PeriodRangeKey;
  onModeChange: (mode: PeriodMode) => void;
  onDateChange: (iso: string) => void;
  onRangeSelect: (key: PeriodRangeKey) => void;
  onResetPeriod: () => void;
  loanType: PeriodLoanFilter;
  onLoanTypeChange: (type: PeriodLoanFilter) => void;
}

function LoanTypeMenu({
  value,
  onChange,
}: {
  value: PeriodLoanFilter;
  onChange: (type: PeriodLoanFilter) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const label = value === 'ALL' ? 'All loan types' : LOAN_LABELS[value];

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open, close]);

  const pick = (t: PeriodLoanFilter) => {
    onChange(t);
    close();
  };

  return (
    <div ref={ref} className="relative w-full min-w-0 sm:w-auto">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className={cn(
          'flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left transition-all sm:min-w-[200px]',
          'border-slate-200/80 bg-surface shadow-sm hover:border-violet-400/35 hover:bg-violet-500/[.04]',
          'dark:border-white/[.1] dark:bg-white/[.04] dark:hover:bg-violet-500/[.08]',
          open && 'border-violet-400/40 ring-2 ring-violet-500/15',
          value !== 'ALL' && 'border-violet-300/50 bg-violet-500/[.04]',
        )}
      >
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-violet-500/10 text-violet-600 dark:text-violet-300">
          <Layers size={16} strokeWidth={2} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[10px] font-bold uppercase tracking-[0.1em] text-muted">Loan product</span>
          <span className="block truncate text-[13px] font-semibold text-ink">{label}</span>
        </span>
        <ChevronDown size={16} className={cn('shrink-0 text-muted transition-transform', open && 'rotate-180')} />
      </button>

      <AnimatePresence>
        {open && (
          <motion.ul
            role="listbox"
            initial={{ opacity: 0, y: 6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.99 }}
            transition={{ duration: 0.16 }}
            className={cn(
              'absolute right-0 z-[120] mt-2 max-h-[min(320px,50vh)] w-full min-w-[220px] overflow-y-auto rounded-2xl',
              'border border-slate-200/90 bg-surface p-1.5 shadow-[0_20px_50px_-20px_rgba(15,23,42,.35)]',
              'dark:border-white/[.1] dark:bg-[#0f1424]',
            )}
          >
            {(['ALL', ...LOAN_TYPES] as PeriodLoanFilter[]).map((t) => {
              const active = value === t;
              const itemLabel = t === 'ALL' ? 'All loan types' : LOAN_LABELS[t];
              return (
                <li key={t}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => pick(t)}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-[13px] font-medium transition-colors',
                      active
                        ? 'bg-violet-500/12 text-violet-700 dark:text-violet-200'
                        : 'text-ink hover:bg-slate-100/80 dark:hover:bg-white/[.06]',
                    )}
                  >
                    <span className="flex-1">{itemLabel}</span>
                    {active && <Check size={16} className="shrink-0 text-violet-600 dark:text-violet-300" />}
                  </button>
                </li>
              );
            })}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Date + loan filters for the “What happened” KPI row. */
export function PeriodKpiFilterBar({
  periodMode,
  periodDate,
  periodRange,
  onModeChange,
  onDateChange,
  onRangeSelect,
  onResetPeriod,
  loanType,
  onLoanTypeChange,
}: Props) {
  return (
    <motion.div
      layout
      className={cn(
        'flex flex-col gap-3 rounded-2xl border border-slate-200/80 p-3 shadow-[0_8px_30px_-20px_rgba(79,70,229,.25)]',
        'bg-gradient-to-br from-surface via-slate-50/60 to-violet-500/[.05]',
        'dark:border-white/[.08] dark:from-[#0b1020] dark:via-[#0b1020] dark:to-violet-500/[.08]',
        'sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-4 sm:p-3.5',
      )}
    >
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex items-center gap-2">
          <CalendarRange size={15} className="text-primary" aria-hidden />
          <span className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Date range</span>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <SegGroup>
            {RANGE_PRESETS.map((p) => (
              <Seg
                key={p.key}
                active={periodMode === 'range' && periodRange === p.key}
                onClick={() => onRangeSelect(p.key)}
                tone="indigo"
              >
                <span className="text-[12px]">{p.chip}</span>
              </Seg>
            ))}
          </SegGroup>
          <PeriodFilter
            showClock={false}
            mode={periodMode}
            dateISO={periodDate}
            rangeKey={periodRange}
            onModeChange={onModeChange}
            onDateChange={onDateChange}
            onRangeSelect={onRangeSelect}
            onReset={onResetPeriod}
          />
        </div>
      </div>

      <LoanTypeMenu value={loanType} onChange={onLoanTypeChange} />
    </motion.div>
  );
}