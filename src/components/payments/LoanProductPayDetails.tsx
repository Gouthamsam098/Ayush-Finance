import { useState } from 'react';
import { motion } from 'framer-motion';
import { Building2, Check, Copy, Info, Landmark, Smartphone } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useToast } from '@/components/ui/toast';
import { Dialog } from '@/components/ui/dialog';
import type { LoanTypeUpiRow } from '@/lib/loanTypeUpi';

/** `portal-summary` = compact row + dialog (customer portal). */
type Variant = 'portal' | 'recovery' | 'inline' | 'portal-summary';

interface Props {
  loanTypeLabel: string;
  details: LoanTypeUpiRow;
  variant?: Variant;
  className?: string;
  /** Shown in the UPI / bank remark tip (e.g. loan number). */
  paymentRemark?: string;
  amountLabel?: string | null;
}

function CopyChip({
  label,
  value,
  display,
  mono,
}: {
  label: string;
  value: string;
  display?: string;
  mono?: boolean;
}) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const shown = display ?? value;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast(`${label} copied`, 'success');
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast(`${label}: ${shown}`, 'info');
    }
  };

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className={cn(
        'group flex w-full items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-surface px-3 py-2.5 text-left transition-colors',
        'hover:border-primary/25 hover:bg-primary/[.03] dark:border-white/[.08] dark:hover:bg-white/[.03]',
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[10px] font-bold uppercase tracking-[0.12em] text-muted">{label}</span>
        <span className={cn('mt-0.5 block truncate text-[13px] font-semibold text-ink', mono && 'font-mono')}>
          {shown}
        </span>
      </span>
      <span
        className={cn(
          'grid h-9 w-9 shrink-0 place-items-center rounded-lg border transition-colors',
          copied
            ? 'border-success/30 bg-success/10 text-success'
            : 'border-slate-200/80 text-muted group-hover:border-primary/30 group-hover:text-primary dark:border-white/[.1]',
        )}
        aria-hidden
      >
        {copied ? <Check size={15} /> : <Copy size={15} />}
      </span>
    </button>
  );
}

function PayDetailsRemark({
  paymentRemark,
  showDefault,
}: {
  paymentRemark?: string;
  showDefault: boolean;
}) {
  if (!paymentRemark && !showDefault) return null;
  return (
    <div
      className={cn(
        'flex gap-2 rounded-xl border px-3.5 py-3 text-[11px] leading-relaxed',
        'border-primary/20 bg-primary/[.05] text-ink dark:border-primary/25 dark:bg-primary/[.08]',
      )}
    >
      <Building2 size={16} className="mt-0.5 shrink-0 text-primary" aria-hidden />
      <p>
        {paymentRemark ? (
          <>
            Mention <span className="font-bold">{paymentRemark}</span> in the payment remark / note so your
            payment is matched to the correct loan.
          </>
        ) : (
          <>Add your loan number in the payment remark so the lender can credit your account quickly.</>
        )}
      </p>
    </div>
  );
}

function PayDetailsPanels({
  details,
  compact,
}: {
  details: LoanTypeUpiRow;
  compact: boolean;
}) {
  return (
    <div className={cn('grid gap-4', !compact && 'lg:grid-cols-2')}>
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#5f259f]/12 text-[#5f259f] dark:text-violet-300">
            <Smartphone size={18} />
          </span>
          <div>
            <p className="font-display text-[13px] font-bold text-ink">Pay with UPI</p>
            <p className="text-[11px] text-muted">PhonePe, Google Pay, or any UPI app</p>
          </div>
        </div>
        <CopyChip label="UPI ID" value={details.payeeVpa} mono />
        <CopyChip label="Payee name" value={details.payeeName} />
      </div>

      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-primary/10 text-primary">
            <Landmark size={18} />
          </span>
          <div>
            <p className="font-display text-[13px] font-bold text-ink">Bank transfer</p>
            <p className="text-[11px] text-muted">NEFT / IMPS / RTGS</p>
          </div>
        </div>
        <CopyChip label="Bank" value={details.bankName} />
        <CopyChip label="Account number" value={details.accountNo} mono />
        <CopyChip label="IFSC" value={details.ifsc} mono />
        <CopyChip label="Account name" value={details.payeeName} />
      </div>
    </div>
  );
}

/** Borrower- and agent-facing payment instructions for one loan product. */
export function LoanProductPayDetails({
  loanTypeLabel,
  details,
  variant = 'portal',
  className,
  paymentRemark,
  amountLabel,
}: Props) {
  const compact = variant === 'inline';
  const recovery = variant === 'recovery';
  const portalSummary = variant === 'portal-summary';
  const [dialogOpen, setDialogOpen] = useState(false);

  const subtitle =
    amountLabel != null
      ? `${loanTypeLabel} · pay ${amountLabel}`
      : loanTypeLabel;

  if (portalSummary) {
    return (
      <>
        <motion.div
          initial={{ opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          className={cn(
            'flex items-center gap-2 rounded-xl border border-slate-200/80 bg-surface px-3 py-2.5 dark:border-white/[.08]',
            className,
          )}
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
            <Landmark size={17} strokeWidth={2} aria-hidden />
          </span>
          <motion.div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold text-ink">UPI & bank details</p>
            <p className="truncate text-[11px] text-muted">
              {details.payeeVpa}
              <span className="mx-1 opacity-40">·</span>
              {details.bankName}
            </p>
          </motion.div>
          <button
            type="button"
            onClick={() => setDialogOpen(true)}
            aria-label="View full payment details"
            className={cn(
              'grid h-9 w-9 shrink-0 place-items-center rounded-lg border transition-colors',
              'border-primary/25 bg-primary/[.06] text-primary',
              'hover:bg-primary/12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
            )}
          >
            <Info size={18} strokeWidth={2.25} />
          </button>
        </motion.div>

        <Dialog
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          title="Payment details"
          subtitle={subtitle}
          centerOnMobile
          wide
        >
          <div className="space-y-4">
            <p className="text-[12px] leading-relaxed text-muted">
              Use only these details for <span className="font-semibold text-ink">{loanTypeLabel}</span> loans.
            </p>
            <PayDetailsPanels details={details} compact={false} />
            <PayDetailsRemark paymentRemark={paymentRemark} showDefault />
          </div>
        </Dialog>
      </>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className={cn(
        'overflow-hidden rounded-2xl border shadow-soft',
        recovery
          ? 'border-violet-300/40 bg-gradient-to-br from-violet-500/[.06] via-surface to-surface dark:border-violet-500/20'
          : 'border-slate-200/80 bg-surface dark:border-white/[.08]',
        className,
      )}
    >
      <div
        className={cn(
          'border-b border-slate-200/80 px-4 py-3 dark:border-white/[.06]',
          recovery && 'border-violet-200/50 dark:border-violet-500/15',
          compact ? 'py-2.5' : 'sm:px-5 sm:py-3.5',
        )}
      >
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Payment details</p>
        <p className="mt-0.5 font-display text-[14px] font-bold text-ink sm:text-[15px]">{loanTypeLabel}</p>
        <p className="mt-1 text-[11px] leading-relaxed text-muted sm:text-[12px]">
          Use only these details for <span className="font-semibold text-ink">{loanTypeLabel}</span> loans
          {amountLabel ? (
            <>
              {' '}
              · pay <span className="font-semibold text-ink">{amountLabel}</span>
            </>
          ) : null}
          .
        </p>
      </div>

      <div className={cn('p-4 sm:p-5')}>
        <PayDetailsPanels details={details} compact={compact} />
      </div>

      {(paymentRemark || variant === 'portal') && (
        <div className="mx-4 mb-4 sm:mx-5 sm:mb-5">
          <PayDetailsRemark paymentRemark={paymentRemark} showDefault={variant === 'portal'} />
        </div>
      )}
    </motion.div>
  );
}