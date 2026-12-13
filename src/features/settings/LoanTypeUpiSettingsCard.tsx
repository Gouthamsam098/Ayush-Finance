import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Smartphone, Check, CircleDashed, Info, Landmark, ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { cn } from '@/lib/utils';
import {
  LOAN_TYPE_UPI_ORDER,
  loanTypeUpiLabel,
  validateLoanTypeUpiMap,
  isEveryLoanTypeUpiConfigured,
  isLoanTypeUpiRowComplete,
  type LoanTypeUpiMap,
  type LoanTypeUpiField,
} from '@/lib/loanTypeUpi';
import type { LoanType } from '@/mock/DataContext';
import {
  LOAN_TYPE_UPI_CHANGED,
  readLegacyLocalLoanTypeUpiMap,
  readLoanTypeUpiMap,
  refreshLoanTypeUpi,
  saveLoanTypeUpiMap,
  isPortalLoanTypeUpiReady,
} from '@/lib/loanTypeUpiStore';

interface Props {
  embedded?: boolean;
}

const isBlank = (map: LoanTypeUpiMap) =>
  LOAN_TYPE_UPI_ORDER.every((t) => {
    const r = map[t];
    return !r.payeeVpa.trim() && !r.payeeName.trim() && !r.bankName.trim() && !r.accountNo.trim() && !r.ifsc.trim();
  });

function legacyDraft(saved: LoanTypeUpiMap): LoanTypeUpiMap | null {
  return isBlank(saved) ? readLegacyLocalLoanTypeUpiMap() : null;
}

export function LoanTypeUpiSettingsCard({ embedded }: Props) {
  const toast = useToast();
  const [draft, setDraft] = useState<LoanTypeUpiMap>(() => readLoanTypeUpiMap());
  const [tick, setTick] = useState(0);
  const [saving, setSaving] = useState(false);
  const [openType, setOpenType] = useState<LoanType | null>(LOAN_TYPE_UPI_ORDER[0]);

  const saved = useMemo(() => readLoanTypeUpiMap(), [tick]);
  const portalReady = useMemo(() => isPortalLoanTypeUpiReady(), [tick]);
  const fromLegacy = useMemo(() => legacyDraft(saved) != null, [saved]);

  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    window.addEventListener(LOAN_TYPE_UPI_CHANGED, bump);
    void refreshLoanTypeUpi();
    return () => window.removeEventListener(LOAN_TYPE_UPI_CHANGED, bump);
  }, []);

  useEffect(() => {
    const server = readLoanTypeUpiMap();
    setDraft(legacyDraft(server) ?? server);
  }, [tick]);

  const fieldErrors = useMemo(() => validateLoanTypeUpiMap(draft), [draft]);

  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(saved),
    [draft, saved],
  );

  const configuredCount = useMemo(
    () => LOAN_TYPE_UPI_ORDER.filter((t) => isLoanTypeUpiRowComplete(draft[t])).length,
    [draft],
  );
  const allTypesReady = useMemo(() => isEveryLoanTypeUpiConfigured(saved), [saved]);

  const setRow = useCallback((type: LoanType, field: LoanTypeUpiField, value: string) => {
    setDraft((prev) => ({
      ...prev,
      [type]: { ...prev[type], [field]: field === 'ifsc' ? value.toUpperCase() : value },
    }));
  }, []);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    const err = await saveLoanTypeUpiMap(draft);
    setSaving(false);
    if (err) {
      toast(err, 'error');
      return;
    }
    setTick((n) => n + 1);
    toast('Payment details saved — portal & statements updated', 'success');
  };

  const progressPct = Math.round((configuredCount / LOAN_TYPE_UPI_ORDER.length) * 100);

  return (
    <div className={cn('space-y-4', !embedded && 'rounded-card border border-slate-200/80 bg-surface p-4 shadow-card dark:border-white/[.08] sm:p-5')}>
      {!embedded && (
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-violet-500/12 text-violet-600 dark:text-violet-300">
            <Smartphone size={20} />
          </span>
          <div>
            <p className="font-display text-[15px] font-bold text-ink">Customer portal · payment by loan type</p>
            <p className="mt-1 text-[12px] leading-relaxed text-muted">
              UPI and bank details per product. Borrowers and recovery agents see only the row that matches their loan type.
            </p>
          </div>
        </div>
      )}

      <div className="rounded-2xl border border-slate-200/80 bg-gradient-to-br from-slate-50/80 via-surface to-violet-500/[.04] p-4 dark:border-white/[.08] dark:from-white/[.02] dark:via-surface dark:to-violet-500/[.06] sm:p-5">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-display text-sm font-bold text-ink">Setup progress</p>
          <span
            className={cn(
              'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide',
              portalReady ? 'bg-success/15 text-success' : 'bg-warning/15 text-warning',
            )}
          >
            {configuredCount} / {LOAN_TYPE_UPI_ORDER.length}
          </span>
        </div>
        <p className="mt-1 text-[12px] text-muted">
          {portalReady
            ? allTypesReady
              ? 'All loan types are ready — portal, recovery, and statements use these details.'
              : `${configuredCount} loan ${configuredCount === 1 ? 'type' : 'types'} ready. Add more products anytime; borrowers only see details for their loan type.`
            : 'Configure at least one loan type (UPI ID, payee name, bank name, account number, and IFSC) to enable payments.'}
        </p>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-200/80 dark:bg-white/[.08]">
          <motion.div
            className={cn(
              'h-full rounded-full',
              portalReady ? 'bg-success' : 'bg-gradient-to-r from-primary to-violet-500',
            )}
            initial={false}
            animate={{ width: `${progressPct}%` }}
            transition={{ type: 'spring', stiffness: 120, damping: 20 }}
          />
        </div>
      </div>

      {fromLegacy && (
        <p className="flex items-start gap-2 rounded-xl border border-primary/20 bg-primary/[.05] px-3.5 py-2.5 text-[12px] leading-relaxed text-ink dark:border-primary/25">
          <Info size={15} className="mt-0.5 shrink-0 text-primary" aria-hidden />
          <span>
            Older browser-only UPI IDs were found. Review every field and click
            <span className="font-semibold"> Save payment details</span> so all devices and the borrower portal stay in sync.
          </span>
        </p>
      )}

      <div className="space-y-2">
        {LOAN_TYPE_UPI_ORDER.map((type) => {
          const row = draft[type];
          const err = fieldErrors?.[type];
          const complete = isLoanTypeUpiRowComplete(row);
          const expanded = openType === type;

          return (
            <motion.div
              key={type}
              layout
              className={cn(
                'overflow-hidden rounded-2xl border shadow-soft transition-colors',
                complete
                  ? 'border-success/25 bg-success/[.02] dark:border-success/20'
                  : 'border-slate-200/80 bg-surface dark:border-white/[.08]',
              )}
            >
              <button
                type="button"
                onClick={() => setOpenType(expanded ? null : type)}
                className="flex w-full items-center gap-3 px-4 py-3.5 text-left sm:px-5"
                aria-expanded={expanded}
              >
                <span
                  className={cn(
                    'grid h-9 w-9 shrink-0 place-items-center rounded-xl',
                    complete ? 'bg-success/15 text-success' : 'bg-slate-100 text-muted dark:bg-white/[.06]',
                  )}
                >
                  {complete ? <Check size={17} strokeWidth={2.5} /> : <CircleDashed size={17} />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="font-display text-[14px] font-bold text-ink">{loanTypeUpiLabel(type)}</span>
                  <span className="mt-0.5 block text-[11px] text-muted">
                    {complete
                      ? 'UPI & bank ready'
                      : err
                        ? 'Incomplete — expand to fix'
                        : 'Tap to add payment details'}
                  </span>
                </span>
                <ChevronDown
                  size={18}
                  className={cn('shrink-0 text-muted transition-transform', expanded && 'rotate-180')}
                  aria-hidden
                />
              </button>

              <AnimatePresence initial={false}>
                {expanded && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.22 }}
                    className="overflow-hidden"
                  >
                    <div className="grid gap-4 border-t border-slate-200/80 px-4 pb-4 pt-3 dark:border-white/[.06] sm:grid-cols-2 sm:gap-5 sm:px-5 sm:pb-5 sm:pt-4">
                      <motion.div
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="rounded-2xl border border-violet-200/60 bg-gradient-to-br from-violet-500/[.06] to-surface p-4 dark:border-violet-500/20 dark:from-violet-500/[.08]"
                      >
                        <div className="mb-3 flex items-center gap-2">
                          <Smartphone size={16} className="text-[#5f259f] dark:text-violet-300" aria-hidden />
                          <span className="font-display text-[13px] font-bold text-ink">UPI</span>
                        </div>
                        <div className="space-y-3">
                          <Input
                            label="UPI ID"
                            placeholder="business@ybl"
                            value={row.payeeVpa}
                            onChange={(e) => setRow(type, 'payeeVpa', e.target.value)}
                            error={err?.payeeVpa}
                            autoComplete="off"
                            spellCheck={false}
                            className="font-mono text-[13px]"
                          />
                          <Input
                            label="Payee name"
                            placeholder="Shown in UPI apps & on statements"
                            value={row.payeeName}
                            onChange={(e) => setRow(type, 'payeeName', e.target.value)}
                            error={err?.payeeName}
                            autoComplete="off"
                          />
                        </div>
                      </motion.div>

                      <div className="rounded-2xl border border-slate-200/80 bg-slate-50/40 p-4 dark:border-white/[.08] dark:bg-white/[.02]">
                        <motion.div className="mb-3 flex items-center gap-2">
                          <Landmark size={16} className="text-primary" aria-hidden />
                          <span className="font-display text-[13px] font-bold text-ink">Bank transfer</span>
                        </motion.div>
                        <motion.div className="space-y-3">
                          <Input
                            label="Bank name"
                            placeholder="e.g. HDFC Bank"
                            value={row.bankName}
                            onChange={(e) => setRow(type, 'bankName', e.target.value)}
                            error={err?.bankName}
                            autoComplete="off"
                          />
                          <Input
                            label="Account number"
                            placeholder="9–18 digits"
                            inputMode="numeric"
                            value={row.accountNo}
                            onChange={(e) => setRow(type, 'accountNo', e.target.value.replace(/\D/g, ''))}
                            error={err?.accountNo}
                            autoComplete="off"
                            className="font-mono text-[13px]"
                          />
                          <Input
                            label="IFSC code"
                            placeholder="HDFC0001234"
                            value={row.ifsc}
                            onChange={(e) => setRow(type, 'ifsc', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11))}
                            error={err?.ifsc}
                            autoComplete="off"
                            className="font-mono text-[13px]"
                          />
                        </motion.div>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          );
        })}
      </div>

      <motion.div
        className={cn(
          'flex flex-col-reverse gap-2 rounded-2xl border border-transparent p-1 sm:flex-row sm:justify-end',
          dirty && 'border-slate-200/80 bg-slate-50/50 dark:border-white/[.08] dark:bg-white/[.02] sm:px-3 sm:py-2',
        )}
      >
        <Button
          type="button"
          variant="ghost"
          className="w-full sm:w-auto"
          disabled={!dirty || saving}
          onClick={() => setDraft(readLoanTypeUpiMap())}
        >
          Reset changes
        </Button>
        <Button type="button" className="w-full sm:w-auto" loading={saving} disabled={!dirty} onClick={() => void save()}>
          Save payment details
        </Button>
      </motion.div>
    </div>
  );
}