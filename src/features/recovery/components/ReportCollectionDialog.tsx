import { useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Dialog } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import type { PayMode, Loan } from '@/mock/DataContext';
import { LOAN_LABELS } from '@/mock/DataContext';
import { todayISO, inr } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  LOAN_TYPE_UPI_CHANGED, isLoanTypeUpiSettled, readLoanTypeUpiMap, refreshLoanTypeUpi,
} from '@/lib/loanTypeUpiStore';
import { upiForLoanType } from '@/lib/loanTypeUpi';
import { LoanProductPayDetails } from '@/components/payments/LoanProductPayDetails';
import { HandCoins, Smartphone, ImagePlus, Upload, X } from 'lucide-react';
import {
  PAYMENT_PROOF_ACCEPT,
  PAYMENT_PROOF_MAX_BYTES,
} from '@/features/customer-portal/paymentProofStore';
import type { PaymentProofFile } from '../recoveryCollectionUi';

const MODES: PayMode[] = ['CASH', 'UPI', 'BANK', 'CHEQUE'];

export interface CollectionClaimSubmitPayload {
  amount: number;
  mode: PayMode;
  receiptDate: string;
  note: string;
  payeeVpa?: string;
  payeeName?: string;
  proofFile?: PaymentProofFile;
}

interface Props {
  open: boolean;
  onClose: () => void;
  loan: Loan;
  customerName: string;
  dueHint: number;
  variant?: 'create' | 'edit';
  initial?: {
    amount: number;
    mode: PayMode;
    receiptDate: string;
    note?: string;
    payeeVpa?: string;
    payeeName?: string;
  };
  onSubmit: (payload: CollectionClaimSubmitPayload) => Promise<string | null>;
}

export function ReportCollectionDialog({
  open,
  onClose,
  loan,
  customerName,
  dueHint,
  variant = 'create',
  initial,
  onSubmit,
}: Props) {
  const [amount, setAmount] = useState(dueHint > 0 ? String(dueHint) : '');
  const [mode, setMode] = useState<PayMode>('CASH');
  const [date, setDate] = useState(todayISO());
  const [note, setNote] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const proofInputRef = useRef<HTMLInputElement>(null);
  const [proofFile, setProofFile] = useState<PaymentProofFile | null>(null);
  const [proofLabel, setProofLabel] = useState<string | null>(null);

  // The UPI IDs come from the server (Settings); re-read when they load or change.
  const [upiTick, setUpiTick] = useState(0);
  useEffect(() => {
    const bump = () => setUpiTick((n) => n + 1);
    window.addEventListener(LOAN_TYPE_UPI_CHANGED, bump);
    return () => window.removeEventListener(LOAN_TYPE_UPI_CHANGED, bump);
  }, []);
  useEffect(() => {
    if (open) void refreshLoanTypeUpi();
  }, [open]);

  const loanTypeUpi = useMemo(() => upiForLoanType(readLoanTypeUpiMap(), loan.type), [loan.type, open, upiTick]);
  const upiLoading = useMemo(() => !isLoanTypeUpiSettled(), [open, upiTick]);

  useEffect(() => {
    if (!open) return;
    if (variant === 'edit' && initial) {
      setAmount(String(initial.amount));
      setMode(initial.mode);
      setDate(initial.receiptDate);
      setNote(initial.note ?? '');
    } else {
      setAmount(dueHint > 0 ? String(dueHint) : '');
      setMode('CASH');
      setDate(todayISO());
      setNote('');
    }
    setError(null);
    setProofFile(null);
    setProofLabel(null);
    if (proofInputRef.current) proofInputRef.current.value = '';
  }, [open, variant, initial, dueHint]);

  const upiReady = mode === 'UPI' && loanTypeUpi != null;
  const upiPending = mode === 'UPI' && !loanTypeUpi && upiLoading;
  const upiBlocked = mode === 'UPI' && !loanTypeUpi && !upiLoading;
  const upiProofRequired = variant === 'create' && mode === 'UPI' && upiReady;
  const upiProofMissing = upiProofRequired && !proofFile;

  const ingestProof = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please upload a screenshot (JPEG, PNG, or WebP).');
      return;
    }
    if (file.size > PAYMENT_PROOF_MAX_BYTES) {
      setError('Image must be 5 MB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setProofFile({
        fileName: file.name,
        mimeType: file.type,
        dataUrl: reader.result as string,
      });
      setProofLabel(`${file.name} · ${(file.size / 1024).toFixed(0)} KB`);
      setError(null);
    };
    reader.onerror = () => setError('Could not read that file. Try again.');
    reader.readAsDataURL(file);
  };

  const save = async () => {
    const n = Number(amount);
    if (!n || n <= 0) { setError('Enter a valid amount'); return; }
    if (mode === 'UPI') {
      if (!loanTypeUpi) {
        setError(`Payment details are not configured for ${LOAN_LABELS[loan.type]}. Ask admin to complete Settings → Customer portal · payment details.`);
        return;
      }
      if (variant === 'create' && !proofFile) {
        setError('Attach a payment screenshot for UPI collections.');
        return;
      }
    }
    setLoading(true);
    setError(null);
    const payload: CollectionClaimSubmitPayload = {
      amount: n,
      mode,
      receiptDate: date,
      note: note.trim(),
      ...(mode === 'UPI' && loanTypeUpi
        ? { payeeVpa: loanTypeUpi.payeeVpa, payeeName: loanTypeUpi.payeeName }
        : {}),
      ...(variant === 'create' && mode === 'UPI' && proofFile ? { proofFile } : {}),
    };
    const err = await onSubmit(payload);
    setLoading(false);
    if (err) { setError(err); return; }
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={variant === 'edit' ? 'Edit pending submission' : 'Customer paid'}
      subtitle={`${customerName} · ${loan.loanNumber}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={loading} disabled={upiBlocked || upiPending || upiProofMissing}>
            <HandCoins size={15} />
            {loading && variant === 'create' && mode === 'UPI'
              ? 'Submitting collection & screenshot…'
              : variant === 'edit'
                ? 'Save changes'
                : 'Submit for approval'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="rounded-xl border border-amber-200/80 bg-amber-50/80 px-4 py-3 text-[13px] leading-relaxed text-amber-900 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-100">
          {variant === 'edit'
            ? 'Update the amount or receipt details while admin approval is still pending.'
            : <>Amount is recorded only after an <strong>admin approves</strong> this submission. The ledger updates on approval.</>}
        </p>
        {dueHint > 0 && (
          <p className="text-[13px] text-muted">Due now: <span className="font-semibold text-danger">{inr(dueHint)}</span></p>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Amount collected *" type="number" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <Select label="Mode" value={mode} onChange={(e) => setMode(e.target.value as PayMode)} options={MODES.map((m) => ({ value: m, label: m }))} />
          {/* Full row, full width — the same size as the date field in the
              staff Add collection popup. (col-span must sit on the grid cell:
              Input applies className to the <input>, so it never spanned.) */}
          <div className="sm:col-span-2">
            <Input label="Receipt date *" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>

        {upiPending && !loanTypeUpi && (
          <p className="flex items-center gap-2 text-[12px] text-muted">
            <Smartphone size={16} className="shrink-0 animate-pulse" aria-hidden />
            Loading payment details for {LOAN_LABELS[loan.type]}…
          </p>
        )}
        {loanTypeUpi ? (
          <LoanProductPayDetails
            variant="recovery"
            loanTypeLabel={LOAN_LABELS[loan.type]}
            details={loanTypeUpi}
            amountLabel={inr(Number(amount) || 0)}
            paymentRemark={loan.loanNumber}
          />
        ) : !upiLoading ? (
          <p className="rounded-xl border border-warning/35 bg-warning/[.06] px-4 py-3 text-[12px] leading-relaxed text-ink">
            Payment details for <strong>{LOAN_LABELS[loan.type]}</strong> are missing. Ask admin to complete
            Settings → Customer portal · payment details (UPI + bank) before recording UPI collections.
          </p>
        ) : null}

        <AnimatePresence mode="wait">
          {mode === 'UPI' && loanTypeUpi && (
            <motion.p
              key="upi-hint"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="text-[12px] leading-relaxed text-muted"
            >
              For UPI mode, the customer must pay to the <strong className="text-ink">{LOAN_LABELS[loan.type]}</strong> UPI ID
              above. Attach their payment screenshot below.
            </motion.p>
          )}
        </AnimatePresence>

        {upiProofRequired && (
          <div className="rounded-2xl border border-slate-200/80 bg-slate-50/50 p-4 dark:border-white/[.08] dark:bg-white/[.03]">
            <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Payment screenshot *</p>
            <p className="mt-1 text-[12px] text-muted">Required for UPI. Attached to this collection — the admin checks it when approving.</p>
            <input
              ref={proofInputRef}
              type="file"
              accept={PAYMENT_PROOF_ACCEPT}
              className="sr-only"
              onChange={(e) => ingestProof(e.target.files?.[0])}
            />
            {proofFile ? (
              <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
                <img
                  src={proofFile.dataUrl}
                  alt=""
                  className="h-24 w-full max-w-[140px] rounded-xl border border-slate-200/80 object-cover dark:border-white/[.08]"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-semibold text-ink">{proofLabel}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setProofFile(null);
                      setProofLabel(null);
                      if (proofInputRef.current) proofInputRef.current.value = '';
                    }}
                    className="mt-2 inline-flex items-center gap-1 text-[12px] font-semibold text-danger hover:underline"
                  >
                    <X size={14} /> Remove
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => proofInputRef.current?.click()}
                className="mt-3 flex w-full min-h-24 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-primary/35 bg-primary/[.04] px-4 py-4 text-[13px] font-semibold text-primary transition-colors hover:bg-primary/[.08]"
              >
                <ImagePlus size={22} aria-hidden />
                <span className="inline-flex items-center gap-1.5">
                  <Upload size={14} aria-hidden /> Choose screenshot
                </span>
              </button>
            )}
          </div>
        )}

        <Input label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Paid at shop, partial…" />
        {error && <p className="text-[13px] font-medium text-danger" role="alert">{error}</p>}
      </div>
    </Dialog>
  );
}
