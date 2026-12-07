import { useCallback, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import type { RootState } from '@/store';
import { useData, type Loan, LOAN_LABELS, type LoanType } from '@/mock/DataContext';
import { recoveryDueNow } from './recoveryDue';
import { useRecovery } from './RecoveryContext';
import { PageHeader } from '@/components/layout/PageHeader';
import { StatCard } from '@/components/ui/stat-card';
import { inrShort, todayISO } from '@/lib/format';
import { cn } from '@/lib/utils';
import { DateRangeFilter } from '@/components/ui/date-range-filter';
import { HandCoins, CalendarClock, AlertCircle, Clock, Layers, ScrollText } from 'lucide-react';
import { ExpandableSearch } from '@/components/ui/expandable-search';
import { AgentActivityPanel } from './components/AgentActivityPanel';
import { recordAgentActivity } from '@/lib/recoveryAgentActivity';
import { RecoveryAssignmentCard } from './components/RecoveryAssignmentCard';
import { ReportCollectionDialog, type CollectionClaimSubmitPayload } from './components/ReportCollectionDialog';
import { submitPaymentProof } from '@/features/customer-portal/paymentProofStore';
import { enrichCollectionClaim } from '@/lib/recoveryClaimUpi';
import { PromiseToPayDialog } from './components/PromiseToPayDialog';
import { useToast } from '@/components/ui/toast';
import {
  latestCollectionClaimForAgent, latestOpenPromiseForLoan, openPromisesForAgent, pendingClaimForLoan,
} from './recoveryStore';
import type { CollectionClaimSubmission, PromiseSubmission } from './types';
import { LedgerDialog } from '@/components/LedgerDialog';
import { AgentPtpPanel } from './components/AgentPtpPanel';
import { classifyPtpTiming, type PtpTiming } from '@/lib/recoveryPtp';
import type { ReportTxSort } from '@/lib/agentCollectionReport';
import { lastCollectionDateByLoan, loanListTransactionDate, sortByTransactionDate } from '@/lib/transactionSort';
import { TransactionSortToggle } from '@/components/ui/transaction-sort-toggle';

// 'overdue' (the default) lists assigned loans with something due now;
// 'upToDate' lists the rest. Same test as the Overdue / Due amount cards
// (recoveryDueNow > 0), so the tab counts always match them. Nothing is
// unassigned — a loan just moves tab as it falls due or is paid up.
type AgentListFilter = 'overdue' | 'upToDate' | 'pending' | 'ptp' | 'history';
type PtpSubFilter = 'ALL' | PtpTiming;

export function CollectionsAgentView() {
  const user = useSelector((s: RootState) => s.auth.user)!;
  const d = useData();
  const recovery = useRecovery();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [activityDateFrom, setActivityDateFrom] = useState('');
  const [activityDateTo, setActivityDateTo] = useState('');
  const [payLoan, setPayLoan] = useState<Loan | null>(null);
  const [ptpLoan, setPtpLoan] = useState<Loan | null>(null);
  const [statementLoan, setStatementLoan] = useState<Loan | null>(null);
  const [listFilter, setListFilter] = useState<AgentListFilter>('overdue');
  const [loanTypeFilter, setLoanTypeFilter] = useState<LoanType | 'ALL'>('ALL');
  const [ptpSubFilter, setPtpSubFilter] = useState<PtpSubFilter>('ALL');
  const [txSort, setTxSort] = useState<ReportTxSort>('NEWEST');
  const [editPending, setEditPending] = useState<{ loan: Loan; claim: CollectionClaimSubmission } | null>(null);
  const editInitial = useMemo(() => {
    if (!editPending) return undefined;
    const claim = enrichCollectionClaim(editPending.claim);
    return {
      amount: claim.amount,
      mode: claim.mode,
      receiptDate: claim.receiptDate,
      note: claim.note,
      payeeVpa: claim.payeeVpa,
      payeeName: claim.payeeName,
    };
  }, [editPending]);

  const assignedIds = useMemo(() => recovery.getAssignments(user.id), [recovery, user.id]);

  const openPromises = useMemo(
    () => openPromisesForAgent(user.id, recovery.submissions),
    [user.id, recovery.submissions],
  );

  const ptpTodayCount = useMemo(
    () => openPromises.filter((p) => classifyPtpTiming(p.promiseDate) === 'TODAY').length,
    [openPromises],
  );

  const loanHasPendingClaim = useCallback((loanId: number) => (
    recovery.submissions.some(
      (s) => s.agentUserId === user.id && s.loanId === loanId && s.type === 'COLLECTION_CLAIM' && s.status === 'PENDING',
    )
  ), [recovery.submissions, user.id]);

  const assignedActiveLoans = useMemo(
    () => d.loans.filter((l) => assignedIds.includes(l.id) && l.status === 'ACTIVE'),
    [d.loans, assignedIds],
  );

  const overdueLoanIds = useMemo(
    () => new Set(assignedActiveLoans.filter((l) => recoveryDueNow(d, l) > 0).map((l) => l.id)),
    [d, assignedActiveLoans],
  );
  const inListTab = useCallback((l: Loan) => (
    listFilter === 'overdue' ? overdueLoanIds.has(l.id)
      : listFilter === 'upToDate' ? !overdueLoanIds.has(l.id)
        : true
  ), [listFilter, overdueLoanIds]);

  // Loan-type chip counts for the tab being shown (Overdue or Up to date).
  const loanTypeCounts = useMemo(() => {
    const inTab = assignedActiveLoans.filter(inListTab);
    const counts: Record<string, number> = { ALL: inTab.length };
    (Object.keys(LOAN_LABELS) as LoanType[]).forEach((t) => {
      counts[t] = inTab.filter((l) => l.type === t).length;
    });
    return counts;
  }, [assignedActiveLoans, inListTab]);

  const matchesSearch = useCallback((l: Loan, q: string) => {
    if (!q) return true;
    const c = d.customers.find((x) => x.id === l.customerId);
    return (
      l.loanNumber.toLowerCase().includes(q)
      || (c?.name ?? '').toLowerCase().includes(q)
      || (c?.mobile ?? '').includes(q)
      || (c?.code ?? '').toLowerCase().includes(q)
      || (c?.city ?? '').toLowerCase().includes(q)
    );
  }, [d.customers]);

  const lastPayByLoan = useMemo(() => lastCollectionDateByLoan(d.collections), [d.collections]);

  const loans = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = d.loans.filter((l) => {
      if (!assignedIds.includes(l.id) || l.status !== 'ACTIVE') return false;
      if (!inListTab(l)) return false;
      if ((listFilter === 'overdue' || listFilter === 'upToDate') && loanTypeFilter !== 'ALL' && l.type !== loanTypeFilter) return false;
      if (listFilter === 'pending' && !loanHasPendingClaim(l.id)) return false;
      return matchesSearch(l, q);
    });
    return sortByTransactionDate(
      filtered,
      (l) => {
        if (listFilter === 'pending') {
          const claim = latestCollectionClaimForAgent(l.id, user.id, recovery.submissions) as CollectionClaimSubmission | undefined;
          if (claim) return claim.receiptDate || claim.createdAt.slice(0, 10);
        }
        return loanListTransactionDate(l, lastPayByLoan);
      },
      (l) => l.id,
      txSort,
    );
  }, [d.loans, assignedIds, search, listFilter, loanTypeFilter, loanHasPendingClaim, inListTab, matchesSearch, lastPayByLoan, txSort, user.id, recovery.submissions]);

  // A search or loan-type filter that finds nothing in the open tab may match
  // loans in the OTHER one (Overdue ↔ Up to date) — say so, so a paid-up
  // customer is never mistaken for "not assigned to me".
  const otherTab: AgentListFilter | null = listFilter === 'overdue' ? 'upToDate' : listFilter === 'upToDate' ? 'overdue' : null;
  const otherTabMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!otherTab || (!q && loanTypeFilter === 'ALL')) return 0;
    return assignedActiveLoans.filter((l) => (otherTab === 'overdue' ? overdueLoanIds.has(l.id) : !overdueLoanIds.has(l.id))
      && (loanTypeFilter === 'ALL' || l.type === loanTypeFilter)
      && matchesSearch(l, q)).length;
  }, [otherTab, search, loanTypeFilter, assignedActiveLoans, overdueLoanIds, matchesSearch]);
  const otherTabName = otherTab === 'overdue' ? 'Overdue' : 'Up to date';

  const kpis = useMemo(() => {
    const assigned = assignedActiveLoans;
    const overdue = assigned.filter((l) => recoveryDueNow(d, l) > 0);
    const pending = recovery.submissions.filter((s) => s.agentUserId === user.id && s.type === 'COLLECTION_CLAIM' && s.status === 'PENDING').length;
    return {
      assigned: assigned.length,
      overdueCount: overdue.length,
      overdueAmt: overdue.reduce((s, l) => s + recoveryDueNow(d, l), 0),
      pending,
      ptpToday: ptpTodayCount,
      ptpOpen: openPromises.length,
    };
  }, [d, assignedActiveLoans, recovery.submissions, user.id, ptpTodayCount, openPromises.length]);

  const submitClaim = async (loan: Loan, payload: CollectionClaimSubmitPayload) => {
    const { proofFile, ...claimPayload } = payload;
    const c = d.customers.find((x) => x.id === loan.customerId);
    const err = await recovery.submitCollectionClaim({
      agentUserId: user.id,
      agentName: user.fullName || user.username,
      loanId: loan.id,
      customerName: c?.name ?? '—',
      loanNumber: loan.loanNumber,
      ...claimPayload,
    });
    if (err) return err;
    if (proofFile && claimPayload.mode === 'UPI') {
      // The screenshot is attached to the collection just submitted: it is that
      // payment's evidence, so approving the collection books it exactly once.
      const claimId = pendingClaimForLoan(loan.id)?.id ?? null;
      const proofErr = await submitPaymentProof({
        claimId,
        customerId: loan.customerId,
        loanId: loan.id,
        loanNumber: loan.loanNumber,
        fileName: proofFile.fileName,
        mimeType: proofFile.mimeType,
        dataUrl: proofFile.dataUrl,
        amountRupees: claimPayload.amount,
        purpose: 'CUSTOM',
        recoveryAgentName: user.fullName || user.username,
        submittedByName: user.fullName || user.username,
        submittedByRole: user.role,
      });
      if (proofErr) {
        // The collection itself was saved: close the dialog (re-submitting would
        // be refused as a second pending collection) and say where to retry.
        toast(`Collection submitted, but the screenshot was not: ${proofErr} Open the loan's details to attach it again.`, 'error');
        return null;
      }
      recordAgentActivity({
        agentUserId: user.id,
        at: new Date().toISOString(),
        kind: 'PROOF_UPLOADED',
        loanId: loan.id,
        loanNumber: loan.loanNumber,
        customerName: c?.name ?? '—',
        title: 'Screenshot submitted',
        detail: `With Collect · ${claimPayload.mode}`,
        amountRupees: claimPayload.amount,
      });
    }
    toast('Submitted for admin approval', 'success');
    return null;
  };

  const collectForLoanId = (loanId: number) => {
    const loan = d.loans.find((l) => l.id === loanId);
    if (loan) setPayLoan(loan);
  };

  const closePtp = async (id: string, status: 'FULFILLED' | 'CANCELLED') => {
    const err = await recovery.closePromiseToPay(id, user.id, status);
    if (err) {
      toast(err, 'error');
      return;
    }
    toast(status === 'FULFILLED' ? 'Promise marked fulfilled' : 'Promise cancelled', 'success');
  };

  return (
    <div className="flex min-h-full min-w-0 w-full flex-col">
      <PageHeader
        icon={<HandCoins size={20} />}
        title="My collections"
        subtitle={`${kpis.assigned} assigned · field recovery`}
      />

      <div className="flex min-w-0 w-full flex-1 flex-col gap-4 px-safe pb-safe pt-1 sm:gap-5 sm:px-5 md:px-6 lg:px-8">
        <div className="grid grid-cols-2 gap-2 sm:gap-2.5 md:grid-cols-4 lg:grid-cols-5 [&>*]:min-w-0">
          <StatCard label="Assigned" value={String(kpis.assigned)} accent="#6366f1" icon={<HandCoins size={16} />} />
          <StatCard
            label="Overdue"
            value={String(kpis.overdueCount)}
            accent="#ef4444"
            icon={<AlertCircle size={16} />}
            onClick={() => setListFilter('overdue')}
            active={listFilter === 'overdue'}
          />
          <StatCard label="Due amount" value={inrShort(kpis.overdueAmt)} accent="#f59e0b" icon={<CalendarClock size={16} />} />
          <StatCard
            label="Pending approval"
            value={String(kpis.pending)}
            accent="#8b5cf6"
            icon={<Clock size={16} />}
            active={listFilter === 'pending'}
            onClick={() => setListFilter('pending')}
          />
          <StatCard
            label="PTP today"
            value={String(kpis.ptpToday)}
            accent="#d97706"
            icon={<CalendarClock size={16} />}
            active={listFilter === 'ptp' && ptpSubFilter === 'TODAY'}
            onClick={() => {
              setListFilter('ptp');
              setPtpSubFilter('TODAY');
            }}
          />
        </div>

        <div className="flex items-start justify-between gap-2">
        <div className="-mx-1 flex min-w-0 flex-1 gap-2 overflow-x-auto px-1 pb-1 scrollbar-none sm:mx-0 sm:flex-wrap sm:overflow-visible sm:pb-0">
          <button
            type="button"
            onClick={() => setListFilter('overdue')}
            className={cn(
              'inline-flex shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-all min-h-11',
              listFilter === 'overdue'
                ? 'bg-gradient-to-r from-red-600 to-rose-500 text-white shadow-[0_4px_14px_rgba(225,29,72,.35)]'
                : 'border border-slate-200/90 bg-surface text-muted dark:border-white/[.07]',
            )}
          >
            <AlertCircle size={14} /> Overdue
            <span className={cn(
              'rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums',
              listFilter === 'overdue' ? 'bg-white/25' : 'bg-rose-500/12 text-rose-700 dark:text-rose-200',
            )}>
              {kpis.overdueCount}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setListFilter('upToDate')}
            className={cn(
              'inline-flex shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-all min-h-11',
              listFilter === 'upToDate'
                ? 'bg-gradient-to-r from-emerald-700 to-emerald-500 text-white shadow-[0_4px_14px_rgba(16,185,129,.35)]'
                : 'border border-slate-200/90 bg-surface text-muted dark:border-white/[.07]',
            )}
          >
            <Layers size={14} /> Up to date
            <span className={cn(
              'rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums',
              listFilter === 'upToDate' ? 'bg-white/25' : 'bg-slate-100 text-muted dark:bg-white/[.08]',
            )}>
              {kpis.assigned - kpis.overdueCount}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setListFilter('pending')}
            className={cn(
              'inline-flex shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-all min-h-11',
              listFilter === 'pending'
                ? 'bg-gradient-to-r from-violet-700 to-purple-500 text-white shadow-[0_4px_14px_rgba(139,92,246,.35)]'
                : 'border border-slate-200/90 bg-surface text-muted dark:border-white/[.07]',
            )}
          >
            <Clock size={14} /> Pending approval
            {kpis.pending > 0 && (
              <span className="rounded-full bg-white/25 px-1.5 py-0.5 text-[10px] font-bold">{kpis.pending}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => { setListFilter('ptp'); setPtpSubFilter('ALL'); }}
            className={cn(
              'inline-flex shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-all min-h-11',
              listFilter === 'ptp'
                ? 'bg-gradient-to-r from-[#022999] to-violet-600 text-white shadow-[0_4px_14px_rgba(79,70,229,.35)]'
                : 'border border-slate-200/90 bg-surface text-muted dark:border-white/[.07]',
            )}
          >
            <CalendarClock size={14} /> Promise to pay
            {kpis.ptpOpen > 0 && (
              <span className={cn(
                'rounded-full px-1.5 py-0.5 text-[10px] font-bold',
                listFilter === 'ptp' ? 'bg-white/25' : 'bg-violet-500/15 text-violet-700 dark:text-violet-200',
              )}>
                {kpis.ptpOpen}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setListFilter('history')}
            className={cn(
              'inline-flex shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold transition-all min-h-11',
              listFilter === 'history'
                ? 'bg-gradient-to-r from-slate-700 to-slate-500 text-white shadow-[0_4px_14px_rgba(71,85,105,.35)]'
                : 'border border-slate-200/90 bg-surface text-muted dark:border-white/[.07]',
            )}
          >
            <ScrollText size={14} /> Activity
          </button>
        </div>
        <TransactionSortToggle value={txSort} onChange={setTxSort} className="mt-1" />
        </div>

        <div
          className={cn(
            'flex flex-col gap-2 sm:flex-row sm:items-stretch',
            listFilter === 'history' && 'sm:gap-3',
          )}
        >
          <ExpandableSearch
            value={search}
            onChange={setSearch}
            size="lg"
            className="shrink-0 sm:h-11"
            expandedClassName="w-full min-w-0"
            placeholder={
              listFilter === 'ptp'
                ? 'Search promises…'
                : listFilter === 'history'
                  ? 'Search activity…'
                  : 'Search your assignments…'
            }
            ariaLabel="Search assignments"
            inputClassName="text-base sm:text-sm"
          />
          {listFilter === 'history' && (
            <DateRangeFilter
              from={activityDateFrom}
              to={activityDateTo}
              onApply={(f, t) => {
                setActivityDateFrom(f);
                setActivityDateTo(t);
              }}
              onClear={() => {
                setActivityDateFrom('');
                setActivityDateTo('');
              }}
            />
          )}
        </div>

        {(listFilter === 'overdue' || listFilter === 'upToDate') && assignedIds.length > 0 && (
          <div className="-mx-0.5 flex gap-2 overflow-x-auto pb-1 scrollbar-none sm:mx-0 sm:flex-wrap sm:overflow-visible sm:pb-0">
            {(
              [['ALL', 'All types'], ...(Object.keys(LOAN_LABELS) as LoanType[]).map((t) => [t, LOAN_LABELS[t]] as const)] as [string, string][]
            ).map(([val, label]) => {
              const on = loanTypeFilter === val;
              return (
                <button
                  key={val}
                  type="button"
                  onClick={() => setLoanTypeFilter(val as LoanType | 'ALL')}
                  className={cn(
                    'inline-flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-all min-h-10',
                    on
                      ? 'bg-gradient-to-r from-blue-700 to-blue-500 text-white shadow-[0_4px_14px_rgba(37,99,235,.35)]'
                      : 'border border-slate-200/90 bg-surface text-muted hover:border-primary/40 hover:text-primary dark:border-white/[.07]',
                  )}
                >
                  {label}
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums',
                      on ? 'bg-white/25' : 'bg-slate-100 text-muted dark:bg-white/[.08]',
                    )}
                  >
                    {loanTypeCounts[val] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {listFilter === 'history' ? (
          <AgentActivityPanel
            agentUserId={user.id}
            search={search}
            dateFrom={activityDateFrom}
            dateTo={activityDateTo}
            txSort={txSort}
          />
        ) : listFilter === 'ptp' ? (
          <AgentPtpPanel
            agentUserId={user.id}
            promises={openPromises}
            search={search}
            filter={ptpSubFilter}
            onFilterChange={setPtpSubFilter}
            txSort={txSort}
            onCollect={collectForLoanId}
            onFulfill={(id) => void closePtp(id, 'FULFILLED')}
            onCancel={(id) => void closePtp(id, 'CANCELLED')}
          />
        ) : assignedIds.length === 0 ? (
          <div className="rounded-card border border-slate-200/90 bg-surface px-6 py-16 text-center shadow-card dark:border-white/[.07]">
            <p className="font-display text-lg font-bold text-ink">No loans assigned yet</p>
            <p className="mt-2 text-[13px] text-muted">Ask an admin to assign accounts to you in Settings.</p>
          </div>
        ) : loans.length === 0 ? (
          <div className="rounded-card border border-slate-200/90 bg-surface px-6 py-16 text-center shadow-card dark:border-white/[.07]">
            <p className="font-display text-lg font-bold text-ink">
              {listFilter === 'pending' ? 'No pending submissions'
                : otherTabMatches > 0 ? `No matches in ${listFilter === 'overdue' ? 'Overdue' : 'Up to date'}`
                  : loanTypeFilter !== 'ALL' ? 'No assignments for this loan type'
                    : search.trim() ? 'No matches'
                      : listFilter === 'overdue' ? 'No overdue customers'
                        : 'No up-to-date customers'}
            </p>
            <p className="mt-2 text-[13px] text-muted">
              {listFilter === 'pending'
                ? 'Collections waiting for admin approval appear here, with their screenshots.'
                : otherTabMatches > 0
                  ? `${otherTabMatches} match${otherTabMatches === 1 ? '' : 'es'} in ${otherTabName}.`
                  : loanTypeFilter !== 'ALL'
                    ? 'Try another loan type or clear your search.'
                    : search.trim()
                      ? 'Try another search term.'
                      : listFilter === 'overdue'
                        ? 'Everyone assigned to you has nothing due right now.'
                        : 'Assigned customers with nothing due right now appear here.'}
            </p>
            {(listFilter === 'pending' || otherTabMatches > 0 || loanTypeFilter !== 'ALL'
              || (listFilter === 'overdue' && !search.trim() && kpis.assigned > kpis.overdueCount)) && (
              <button
                type="button"
                onClick={() => {
                  if (listFilter === 'pending') setListFilter('overdue');
                  else if (otherTabMatches > 0 && otherTab) setListFilter(otherTab);
                  else if (loanTypeFilter !== 'ALL') setLoanTypeFilter('ALL');
                  else setListFilter('upToDate');
                }}
                className="mt-4 text-[13px] font-semibold text-primary hover:underline"
              >
                {listFilter === 'pending' ? 'View overdue customers'
                  : otherTabMatches > 0 ? `Show in ${otherTabName}`
                    : loanTypeFilter !== 'ALL' ? 'Show all loan types'
                      : 'View up-to-date customers'}
              </button>
            )}
          </div>
        ) : (
          <div
            className="grid items-start gap-4 md:gap-5 [grid-template-columns:repeat(auto-fill,minmax(min(100%,18.5rem),1fr))]"
          >
            {loans.map((l, i) => {
              const cust = d.customers.find((c) => c.id === l.customerId);
              const due = recoveryDueNow(d, l);
              const claim = latestCollectionClaimForAgent(l.id, user.id, recovery.submissions) as CollectionClaimSubmission | undefined;
              const ptp = latestOpenPromiseForLoan(l.id, user.id, recovery.submissions) as PromiseSubmission | undefined;
              const ptpTiming = ptp ? classifyPtpTiming(ptp.promiseDate) : null;
              const ptpToday =
                ptp && (ptpTiming === 'TODAY' || ptpTiming === 'UPCOMING') ? ptp : undefined;
              const nd = d.nextDueFor(l);
              const today = todayISO();
              const scheduleOverdue = !!nd && nd < today;
              return (
                <RecoveryAssignmentCard
                  key={l.id}
                  loan={l}
                  cust={cust}
                  agentName={user.fullName || user.username}
                  due={due}
                  claim={claim}
                  ptpToday={ptpToday}
                  nd={nd}
                  scheduleOverdue={scheduleOverdue}
                  animationDelay={Math.min(i, 6) * 50}
                  onPay={() => setPayLoan(l)}
                  onPromise={() => setPtpLoan(l)}
                  onStatement={() => setStatementLoan(l)}
                  onEditPending={
                    claim?.status === 'PENDING'
                      ? () => setEditPending({ loan: l, claim })
                      : undefined
                  }
                />
              );
            })}
          </div>
        )}
      </div>

      {payLoan && (
        <ReportCollectionDialog
          open
          onClose={() => setPayLoan(null)}
          loan={payLoan}
          customerName={d.customers.find((c) => c.id === payLoan.customerId)?.name ?? '—'}
          dueHint={recoveryDueNow(d, payLoan)}
          onSubmit={(p) => submitClaim(payLoan, p)}
        />
      )}
      {editPending && (
        <ReportCollectionDialog
          open
          variant="edit"
          onClose={() => setEditPending(null)}
          loan={editPending.loan}
          customerName={d.customers.find((c) => c.id === editPending.loan.customerId)?.name ?? '—'}
          dueHint={recoveryDueNow(d, editPending.loan)}
          initial={editInitial}
          onSubmit={async (p) => {
            const err = await recovery.updatePendingCollectionClaim(editPending.claim.id, user.id, p);
            if (err) return err;
            toast('Pending submission updated', 'success');
            return null;
          }}
        />
      )}
      {statementLoan && (
        <LedgerDialog
          loan={statementLoan}
          onClose={() => setStatementLoan(null)}
          statementOnly
        />
      )}
      {ptpLoan && (() => {
        const existingOpen = latestOpenPromiseForLoan(
          ptpLoan.id,
          user.id,
          recovery.submissions,
        ) as PromiseSubmission | undefined;
        return (
        <PromiseToPayDialog
          open
          onClose={() => setPtpLoan(null)}
          loan={ptpLoan}
          customerName={d.customers.find((c) => c.id === ptpLoan.customerId)?.name ?? '—'}
          existingOpen={existingOpen}
          onSubmit={async (p) => {
            const c = d.customers.find((x) => x.id === ptpLoan.customerId);
            const hadOpen = Boolean(existingOpen);
            const err = await recovery.submitPromise({
              agentUserId: user.id,
              agentName: user.fullName || user.username,
              loanId: ptpLoan.id,
              customerName: c?.name ?? '—',
              loanNumber: ptpLoan.loanNumber,
              ...p,
            });
            if (err) {
              toast(`Promise not saved: ${err}`, 'error');
              throw new Error(err);
            }
            toast(hadOpen ? 'Promise updated' : 'Promise date saved', 'success');
          }}
        />
        );
      })()}
    </div>
  );
}
