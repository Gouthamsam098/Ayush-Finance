import type { ReportTxSort } from '@/lib/agentCollectionReport';
import { cn } from '@/lib/utils';

/** Compact newest/oldest control — sits flush right in toolbars. */
export function TransactionSortToggle({
  value,
  onChange,
  className,
}: {
  value: ReportTxSort;
  onChange: (next: ReportTxSort) => void;
  className?: string;
}) {
  const isNewest = value === 'NEWEST';
  const flip = () => onChange(isNewest ? 'OLDEST' : 'NEWEST');

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isNewest}
      aria-label={isNewest ? 'Latest transactions first. Activate to show oldest first.' : 'Oldest transactions first. Activate to show latest first.'}
      onClick={flip}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-lg border-[0.5px] border-slate-200/80 bg-white px-2 py-1',
        'transition-colors hover:border-slate-300/90 hover:bg-slate-50/80',
        'dark:border-white/[.08] dark:bg-surface dark:hover:bg-white/[.04]',
        className,
      )}
    >
      <span
        className={cn(
          'text-[10px] font-semibold tracking-tight transition-colors',
          isNewest ? 'text-primary' : 'text-muted',
        )}
      >
        Latest
      </span>
      <span
        className="relative inline-flex h-5 w-9 shrink-0 items-center rounded-full bg-slate-200/90 p-0.5 dark:bg-white/10"
        aria-hidden
      >
        <span
          className={cn(
            'h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 ease-out dark:bg-surface',
            isNewest ? 'translate-x-0' : 'translate-x-4',
          )}
        />
      </span>
      <span
        className={cn(
          'text-[10px] font-semibold tracking-tight transition-colors',
          !isNewest ? 'text-primary' : 'text-muted',
        )}
      >
        Oldest
      </span>
    </button>
  );
}