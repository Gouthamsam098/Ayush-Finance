import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useData, LOAN_LABELS, isDailyLoan, isEmiLoan, isInstalmentLoan, isInterestOnly, behavesInterestOnly, emiFor, upfrontDeduction, DAILY_COLLECTION_RETAINED_MONTHS, type Loan, type LoanType, type RepaymentMode } from '@/mock/DataContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Dialog } from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import { Drawer } from '@/components/ui/drawer';
import { PageHeader, HeaderPrimaryButton } from '@/components/layout/PageHeader';
import { usePermissions } from '@/lib/permissions';
import { useSubmitGuard } from '@/hooks/useSubmitGuard';
import { cn } from '@/lib/utils';
import { computeFunds, interestRealised, cashDisbursedFor } from '@/lib/funds';
import { useInvestorCapitalVersion } from '@/lib/investments';
import { inr, inrShort, fmtDate, todayISO, addDays, addMonths, DAILY_TERM } from '@/lib/format';
import { CustomerAvatar } from '@/components/CustomerAvatar';
import { emptyNum, matchNum, numActive, type NumFilter } from '@/lib/customerFilters';
import { PAGE_SIZE_OPTIONS, pageNumbers } from '@/lib/pagination';
import { FilterCard, SegGroup, Seg, NumFilterRow, MatchPreview } from '@/components/ui/filter-kit';
import { StatCard } from '@/components/ui/stat-card';
import { config } from '@/lib/config';
import { ApiError } from '@/lib/api';
import { loanApi } from '@/services/loanApi';
import {
  Plus, FileText, Pencil, Trash2, CheckCircle2, SlidersHorizontal, MoreVertical,
  Wallet, AlertTriangle, CalendarClock, Layers, Lock, RotateCcw, ArrowUpDown, Activity, IndianRupee,
  User, Calendar, Car, Phone, Calculator, Percent, X, ChevronLeft, ChevronRight, ChevronDown, PiggyBank,
} from 'lucide-react';
import { LedgerDialog } from '@/components/LedgerDialog';
import { DatePicker } from '@/components/ui/date-picker';
import type { ReportTxSort } from '@/lib/agentCollectionReport';
import { TransactionSortToggle } from '@/components/ui/transaction-sort-toggle';
import { ExpandableSearch } from '@/components/ui/expandable-search';

const TYPE_OPTS = (Object.keys(LOAN_LABELS) as LoanType[]).map((v) => ({ value: v, label: LOAN_LABELS[v] }));

// Type chip colors — tuned for a light canvas (from the approved design).
const TYPE_META: Record<LoanType, { bg: string; fg: string; bd: string; dot: string }> = {
  DAILY_COLLECTION:   { bg: '#e7f6ef', fg: '#15803d', bd: '#c3ead6', dot: '#22c55e' },
  VEHICLE:            { bg: '#fdf3e0', fg: '#b45309', bd: '#f5e0b8', dot: '#f59e0b' },
  PROPERTY:           { bg: '#fdece2', fg: '#c2410c', bd: '#f7d5c1', dot: '#f97316' },
  DAILY_INTEREST:     { bg: '#f3ebfd', fg: '#7c3aed', bd: '#e0cffb', dot: '#a855f7' },
  MONTHLY_INTEREST:   { bg: '#e0f2f1', fg: '#0f766e', bd: '#b8e0dc', dot: '#14b8a6' },
  FLEXIBLE:           { bg: '#eceefe', fg: '#4f46e5', bd: '#d5d9fb', dot: '#818cf8' },
};

// One-line plain-English explanation of each product's economics.
const TYPE_EXPLAINER: Record<LoanType, string> = {
  DAILY_COLLECTION: '3 months of interest retained upfront (net = principal − 3× interest); daily instalments repay the full principal. Term = principal ÷ daily amount.',
  VEHICLE: 'Vehicle-secured EMI. Full principal disbursed; repaid in equal monthly EMIs including interest.',
  PROPERTY: 'Property-secured EMI. Full principal disbursed; repaid in equal monthly EMIs including interest.',
  DAILY_INTEREST: 'Interest-only. Customer pays the interest amount every day; the principal stays until separately settled.',
  MONTHLY_INTEREST: 'Interest-only. Customer pays the interest amount every month; the principal stays until separately settled.',
  FLEXIBLE: 'Custom term — one interest cycle over the chosen number of days; principal settled at the end.',
};

/** Signed calendar days from today to a YYYY-MM-DD date (negative = past). */
const daysUntil = (iso: string) => {
  const [y, m, dd] = iso.split('-').map(Number);
  const [ty, tm, td] = todayISO().split('-').map(Number);
  return Math.round((new Date(y, m - 1, dd).getTime() - new Date(ty, tm - 1, td).getTime()) / 86400000);
};

interface LoanForm {
  id?: number; customerId: string; type: LoanType; repaymentMode: RepaymentMode; principal: string; rate: string; loanDate: string;
  contact: string; remarks: string; dailyAmount: string; numDays: string;
  vehicleNumber: string; vehicleBrand: string; vehicleName: string;
}
const blank = (): LoanForm => ({
  customerId: '', type: 'DAILY_COLLECTION', repaymentMode: 'EMI', principal: '', rate: '', loanDate: todayISO(),
  contact: '', remarks: '', dailyAmount: '', numDays: '30', vehicleNumber: '', vehicleBrand: '', vehicleName: '',
});

/** Vehicle/Property repayment behavior: Tenure (EMI) or open-ended monthly interest. */
const REPAY_OPTS: { value: RepaymentMode; label: string }[] = [
  { value: 'EMI', label: 'Tenure (EMI)' },
  { value: 'MONTHLY_INTEREST', label: 'Monthly interest' },
];

/** Per-field validation errors for the loan form. */
type LoanErrors = Partial<Record<keyof LoanForm, string>>;

/** Map the backend's snake_case field errors onto the form's camelCase fields. */
const API_FIELD_TO_FORM: Record<string, keyof LoanForm> = {
  customer_id: 'customerId', type: 'type', repayment_mode: 'repaymentMode', principal: 'principal', rate: 'rate',
  loan_date: 'loanDate', num_days: 'numDays', contact: 'contact', remarks: 'remarks',
  vehicle_number: 'vehicleNumber', vehicle_brand: 'vehicleBrand', vehicle_name: 'vehicleName',
};
function mapLoanApiErrors(e: unknown): LoanErrors {
  if (!(e instanceof ApiError) || !e.fields) return {};
  const out: LoanErrors = {};
  for (const [k, msg] of Object.entries(e.fields)) {
    const formKey = API_FIELD_TO_FORM[k];
    if (formKey) out[formKey] = msg;
  }
  return out;
}

// ── Industrial-standard field limits ──
const MAX_PRINCIPAL = 100_000_000;   // ₹10 crore sanity cap
const MIN_PRINCIPAL = 100;           // ₹100 floor
const MAX_RATE = 100;                // percent
const MAX_EMI_MONTHS = 360;          // 30 years
const MAX_FLEX_DAYS = 3650;          // ~10 years
const MOBILE_RE = /^[6-9]\d{9}$/;    // Indian mobile
const VEHICLE_RE = /^[A-Z]{2}[ -]?\d{1,2}[ -]?[A-Z]{0,3}[ -]?\d{1,4}$/i; // lenient Indian plate
const MAX_REMARKS = 300;

const isIntStr = (s: string) => /^\d+$/.test(s.trim());
const isNumStr = (s: string) => /^\d+(\.\d+)?$/.test(s.trim());

/** Validate the whole loan form to industrial standard. Returns per-field errors. */
function validateLoanForm(f: LoanForm): LoanErrors {
  const e: LoanErrors = {};
  const P = Number(f.principal);
  const R = Number(f.rate);
  // EMI = Vehicle/Property in Tenure mode. In Monthly-interest mode they behave
  // interest-only (open-ended), so no tenure is required.
  const emi = isEmiLoan(f.type) && f.repaymentMode !== 'MONTHLY_INTEREST';
  const flex = f.type === 'FLEXIBLE';

  // Customer
  if (!f.customerId) e.customerId = 'Select a customer';

  // Principal — whole rupees only (no paise/decimals).
  if (!f.principal.trim()) e.principal = 'Principal is required';
  else if (!isNumStr(f.principal)) e.principal = 'Enter a valid amount';
  else if (!isIntStr(f.principal)) e.principal = 'Enter a whole rupee amount';
  else if (P < MIN_PRINCIPAL) e.principal = `Minimum ${inr(MIN_PRINCIPAL)}`;
  else if (P > MAX_PRINCIPAL) e.principal = `Cannot exceed ${inrShort(MAX_PRINCIPAL)}`;
  // Daily Collection splits the principal into exactly DAILY_TERM (100) equal
  // instalments (daily = principal / 100). Money is stored in whole rupees, so a
  // principal that does not divide evenly rounds the instalment UP and
  // over-collects across the term — ₹1,23,456 would repay ₹1,23,500, i.e. ₹44
  // more than borrowed. Requiring a multiple of ₹100 makes the split exact.
  // Mirrors the backend rule in domain/loan_input.go — keep the two in step.
  else if (isDailyLoan(f.type) && P % DAILY_TERM !== 0)
    e.principal = `Daily Collection principal must be a multiple of ${inr(DAILY_TERM)}`;

  // Rate — up to 2 decimals (0.25, 1.5, 12).
  if (!f.rate.trim()) e.rate = 'Interest rate is required';
  else if (!isNumStr(f.rate)) e.rate = 'Enter a valid rate';
  else if (R <= 0) e.rate = 'Rate must be greater than 0';
  else if (R > MAX_RATE) e.rate = `Rate cannot exceed ${MAX_RATE}%`;
  // Tolerance, not equality: 1.1 × 100 is 110.00000000000001 in floating point,
  // so an exact test refused 1.10, 1.15, 2.2, 4.35… Mirrors the backend's
  // domain.HasAtMostTwoDecimals.
  else if (Math.abs(R * 100 - Math.round(R * 100)) >= 1e-6) e.rate = 'Rate can have at most 2 decimals';

  // Tenure — EMI (months) / Flexible (days)
  if (emi) {
    if (!f.numDays.trim()) e.numDays = 'Tenure is required';
    else if (!isIntStr(f.numDays)) e.numDays = 'Enter whole months';
    else if (Number(f.numDays) < 1) e.numDays = 'At least 1 month';
    else if (Number(f.numDays) > MAX_EMI_MONTHS) e.numDays = `Max ${MAX_EMI_MONTHS} months`;
  } else if (flex) {
    if (!f.numDays.trim()) e.numDays = 'Number of days is required';
    else if (!isIntStr(f.numDays)) e.numDays = 'Enter whole days';
    else if (Number(f.numDays) < 1) e.numDays = 'At least 1 day';
    else if (Number(f.numDays) > MAX_FLEX_DAYS) e.numDays = `Max ${MAX_FLEX_DAYS} days`;
  }

  // Loan date — required, valid, not future, not absurdly old
  if (!f.loanDate) e.loanDate = 'Loan date is required';
  else {
    const dd = daysUntil(f.loanDate);
    if (Number.isNaN(dd)) e.loanDate = 'Invalid date';
    else if (dd > 0) e.loanDate = 'Loan date cannot be in the future';
    else if (dd < -3650) e.loanDate = 'Date is too far in the past';
  }

  // Contact — optional, but must be a valid mobile if provided
  if (f.contact.trim() && !MOBILE_RE.test(f.contact.trim()))
    e.contact = 'Enter a valid 10-digit mobile';

  // Vehicle number — required for Vehicle loans, format-checked
  if (f.type === 'VEHICLE') {
    if (!f.vehicleNumber.trim()) e.vehicleNumber = 'Vehicle number is required';
    else if (!VEHICLE_RE.test(f.vehicleNumber.trim())) e.vehicleNumber = 'Format e.g. KL-07-AB-1234';
  }

  // Remarks — optional, length-capped
  if (f.remarks.trim().length > MAX_REMARKS) e.remarks = `Max ${MAX_REMARKS} characters`;

  return e;
}

// 'today' = the next instalment falls due TODAY. Distinct from 'soon'
// (due within 3 days), so the Dashboard's "Due Today" KPI can link to exactly
// the set it counted rather than a wider one.
type Urgency = 'all' | 'overdue' | 'today' | 'soon';
type SortMode = 'newest' | 'urgency' | 'amount';

function cmpLoanTransactionDate(a: Loan, b: Loan, sort: ReportTxSort): number {
  if (a.loanDate !== b.loanDate) {
    return sort === 'NEWEST' ? (a.loanDate < b.loanDate ? 1 : -1) : (a.loanDate < b.loanDate ? -1 : 1);
  }
  return sort === 'NEWEST' ? b.id - a.id : a.id - b.id;
}
type PortfolioTab = 'active' | 'closed';

/** Drawer-managed loan filters (draft is edited in the drawer, applied on button). */
interface LoanFilters {
  status: '' | 'ACTIVE' | 'CLOSED';
  /** '' = any; 'overdue' = in arrears; 'ontrack' = not overdue. Mirrors the
   *  toolbar's urgency chip so the drawer can express the same idea, and both
   *  are AND-ed in loanPasses — neither overrides the other. */
  overdue: '' | 'overdue' | 'ontrack';
  types: LoanType[];        // loan is one of these (empty = any)
  outstanding: NumFilter;   // rupees
  principal: NumFilter;     // rupees
  sort: SortMode;
}
const defaultLoanFilters = (): LoanFilters => ({
  status: '', overdue: '', types: [], outstanding: emptyNum(), principal: emptyNum(), sort: 'newest',
});

/** How many drawer dimensions are constraining the list (sort excluded; status uses tabs). */
const countLoanFilters = (f: LoanFilters, tab: PortfolioTab) =>
  (tab === 'active' && f.overdue ? 1 : 0) + (f.types.length ? 1 : 0) + (numActive(f.outstanding) ? 1 : 0) + (numActive(f.principal) ? 1 : 0);

export default function Loans() {
  const d = useData();
  const capitalVersion = useInvestorCapitalVersion();
  const { canEdit } = usePermissions();
  const toast = useToast();
  const [form, setForm] = useState<LoanForm | null>(null);
  const [ledger, setLedger] = useState<Loan | null>(null);
  const [confirm, setConfirm] = useState<Loan | null>(null);
  const [closeTarget, setCloseTarget] = useState<Loan | null>(null);
  const [menuFor, setMenuFor] = useState<number | null>(null); // row whose ⋮ menu is open
  // Deep links from the Dashboard KPIs (?status=ACTIVE, ?urgency=overdue) so the
  // list opens on EXACTLY the scope the clicked card counted. Read once as the
  // initial state — the user stays free to change filters afterwards.
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = ((): PortfolioTab => {
    const tab = (searchParams.get('tab') ?? '').toLowerCase();
    if (tab === 'closed') return 'closed';
    const s = (searchParams.get('status') ?? '').toUpperCase();
    if (s === 'CLOSED') return 'closed';
    return 'active';
  })();
  const initialUrgency = ((): Urgency => {
    const u = (searchParams.get('urgency') ?? '').toLowerCase();
    return u === 'overdue' || u === 'soon' || u === 'today' ? u : 'all';
  })();
  const initialSort = ((): SortMode => {
    const s = (searchParams.get('sort') ?? '').toLowerCase();
    return s === 'urgency' || s === 'amount' || s === 'newest' ? s : 'newest';
  })();
  const initialFilters = (): LoanFilters => ({ ...defaultLoanFilters(), sort: initialSort });
  const [portfolioTab, setPortfolioTab] = useState<PortfolioTab>(initialTab);
  // ?ledger=<loanNumber> opens that loan's ledger straight away, so the
  // dashboard's overdue list can link to ONE loan rather than dumping the user
  // on the full list to find it. Runs when the loans finish loading (API mode
  // fetches them after mount), and only while the param is present.
  const ledgerParam = searchParams.get('ledger');
  useEffect(() => {
    if (!ledgerParam) return;
    const match = d.loans.find((l) => l.loanNumber === ledgerParam);
    if (match) {
      setLedger(match);
      setPortfolioTab(match.status === 'CLOSED' ? 'closed' : 'active');
    }
  }, [ledgerParam, d.loans]);

  const setPortfolioTabAndUrl = (tab: PortfolioTab) => {
    setPortfolioTab(tab);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (tab === 'closed') next.set('tab', 'closed');
      else next.delete('tab');
      if (next.get('status') === 'ACTIVE' || next.get('status') === 'CLOSED') next.delete('status');
      return next;
    }, { replace: true });
  };

  useEffect(() => {
    if (portfolioTab === 'closed') setUrgency('all');
    setPage(1);
  }, [portfolioTab]);
  const [urgency, setUrgency] = useState<Urgency>(initialUrgency);
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<LoanFilters>(initialFilters);
  const [draft, setDraft] = useState<LoanFilters>(initialFilters);
  const [filterOpen, setFilterOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [errors, setErrors] = useState<LoanErrors>({});
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(6);
  const [txSort, setTxSort] = useState<ReportTxSort>('NEWEST');

  const custName = (id: number) => d.customers.find((c) => c.id === id)?.name ?? '—';
  const set = <K extends keyof LoanForm>(k: K, v: string) => {
    setForm((f) => (f ? { ...f, [k]: v } : f));
    setErrors((e) => (e[k] ? { ...e, [k]: undefined } : e)); // clear this field's error as the user edits
  };

  // ── Available funds guard ───────────────────────────────────────────────
  // CASH basis, from the shared helper the Dashboard KPI also uses, so the
  // number shown and the number that blocks a loan are always the same:
  //   capital + collections − disbursed − expenses
  // Interest earned raises capacity; every expense lowers it. Recomputed as
  // loans/collections/expenses change, so a repayment frees funds immediately.
  // When NO investor capital exists the guard is OFF (the business lends its
  // own money) — otherwise every loan would be blocked on day one.
  const funds = useMemo(
    () => computeFunds(
      d.loans, d.expenses,
      interestRealised(d.loans, d.collections),
      // Cash IN (total collected) — see computeFunds for why a receivable is wrong.
      d.collections.reduce((s, c) => s + c.amount, 0),
    ),
    // capitalVersion: recompute when investor capital arrives after the book,
    // or the guard keeps judging new loans against a stale ₹0.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [d.loans, d.collections, d.expenses, capitalVersion],
  );
  const fundsEnforced = funds.enforced;
  const investorCapital = funds.capital;
  // On EDIT, this loan's own CASH OUT is already inside the subtraction, so add
  // it back — otherwise editing a funded loan would look unfunded. Uses the
  // cash disbursed (not the receivable), matching computeFunds.
  // A loan with payments keeps its terms (the server refuses changes too):
  // changing amount, rate, type or dates would re-price every recorded receipt.
  const termsLocked = !!form?.id && d.collectedFor(form.id) > 0;
  const lockedCls = termsLocked ? 'cursor-not-allowed opacity-60' : undefined;
  const editingDisbursed = form?.id ? (() => {
    const orig = d.loans.find((l) => l.id === form.id);
    return orig ? cashDisbursedFor(orig) : 0;
  })() : 0;
  // Built from rawAvailable, NOT the 0-floored `available`: when the business is
  // genuinely overdrawn, adding the edited loan back to a clamped 0 erased the
  // deficit and let an edit raise a loan beyond real capacity.
  const fundsCeiling = Math.max(0, funds.rawAvailable + editingDisbursed);

  // ── Live loan preview — the single source of truth for every auto-calc shown
  //    in the form. Mirrors backend/internal/domain/loan.go economics exactly. ──
  const preview = useMemo(() => {
    const principal = form ? Number(form.principal) || 0 : 0;
    const rate = form ? Number(form.rate) || 0 : 0;
    const type = form?.type ?? 'DAILY_COLLECTION';
    const loanDate = form?.loanDate ?? todayISO();

    // Vehicle/Property in Monthly-interest mode behaves exactly like Monthly
    // Interest (30-day recurring interest, open-ended) rather than as an EMI.
    const monthlyMode = isEmiLoan(type) && (form?.repaymentMode === 'MONTHLY_INTEREST');
    const instalment = isInstalmentLoan(type);      // Daily Collection — upfront interest
    const emi = isEmiLoan(type) && !monthlyMode;     // Vehicle / Property — flat-interest EMI
    const interestOnly = isInterestOnly(type) || monthlyMode; // Daily/Monthly Interest, Flexible, monthly-mode Vehicle/Property
    // Interest cadence in days: Daily=1, Flexible=entered days, else 30.
    const cadenceDays = isDailyLoan(type) || type === 'DAILY_INTEREST' ? 1
      : type === 'FLEXIBLE' ? (form ? Number(form.numDays) || 30 : 30)
      : 30;

    // Overall interest = round(principal × rate / 100), once. Upfront deduction:
    // Daily Collection retains 3× interest; EMI / interest-only / Flexible take nothing.
    const interest = Math.round((principal * rate) / 100);
    const deduction = upfrontDeduction(type, interest);
    const netDisbursed = Math.max(0, principal - deduction);

    // Term, per-period amount, EMI.
    //  • DAILY_COLLECTION: term FIXED 100 days; daily AUTO = principal ÷ 100.
    //  • EMI (Vehicle/Property): tenure = entered months; EMI AUTO = (principal + interest) ÷ months.
    //  • Flexible: user-entered day-count. Interest-only: OPEN-ENDED.
    const months = form ? Number(form.numDays) || 0 : 0;
    const emiAmount = emi ? emiFor(principal, interest, months) : 0;
    const daily = type === 'DAILY_COLLECTION' ? (principal > 0 ? Math.round(principal / DAILY_TERM) : 0)
      : emi ? emiAmount
      : 0;
    const term = type === 'DAILY_COLLECTION' ? (principal > 0 ? DAILY_TERM : 0)
      : type === 'FLEXIBLE' ? months
      : emi ? months
      : 0;
    const numDays = term;

    // First due + maturity. Mirrors DataContext.nextDueFor / loanSchedule:
    // monthly cadence = same calendar day next month (not +30 days).
    const firstDue = type === 'FLEXIBLE' ? addDays(loanDate, cadenceDays)
      : type === 'MONTHLY_INTEREST' || monthlyMode || emi ? addMonths(loanDate, 1, 0)
      : addDays(loanDate, cadenceDays === 1 ? 1 : cadenceDays);
    const maturity = instalment && term > 0 ? addDays(loanDate, term * cadenceDays)  // daily: +term days
      : emi && term > 0 ? addDays(loanDate, term * 30)                  // EMI: +term months
      : null; // interest-only (incl. Flexible) → open-ended

    // Expected total collection: Daily Collection repays principal; EMI repays
    // principal + interest; interest-accruing (incl. Flexible) is open-ended → null.
    const totalRepayable = instalment ? principal
      : emi ? principal + interest
      : null;

    // Per-period figure label/value.
    const perLabel = cadenceDays === 1 ? 'Per day' : emi ? 'EMI / month'
      : type === 'MONTHLY_INTEREST' || monthlyMode ? 'Per month'
      : type === 'FLEXIBLE' ? `Every ${cadenceDays} days` : 'One cycle';
    const perValue = interestOnly ? interest : instalment ? daily : emi ? emiAmount : interest;

    // Effective annualized rate (display-only).
    const annualPct = interestOnly
      ? rate * (365 / cadenceDays)
      : emi
        ? (principal > 0 && months > 0 ? (interest / principal) * 100 * (12 / months) : 0)
        : (() => {
            const termDaysTotal = term * cadenceDays;
            return principal > 0 && termDaysTotal > 0 ? (interest / principal) * 100 * (365 / termDaysTotal) : 0;
          })();

    return { principal, rate, interest, deduction, netDisbursed, numDays, emi, months, emiAmount, instalment, interestOnly, cadenceDays, startDate: loanDate, firstDue, maturity, totalRepayable, perLabel, perValue, annualPct, type, daily };
  }, [form]);
  const { interest, deduction, netDisbursed } = preview;

  /** Effective next-due date — the live amount-based figure for EVERY loan type
   *  (mirrors backend Loan.NextDue): advances only when instalments/periods are
   *  actually funded, so overdue detection is truthful in both mock and API mode. */
  const nextDueOf = (l: Loan): string | null => d.nextDueFor(l);

  /** End/maturity date. Collection starts the day after disbursement, so the
   *  last of `term` instalments lands on start + term × cadence. Interest-accruing
   *  loans (Daily/Monthly Interest, Flexible) are open-ended → null. */
  const endDateOf = (l: Loan): string | null => {
    if (isInterestOnly(l.type)) return null; // includes Flexible (recurring interest, no fixed end)
    if (isInstalmentLoan(l.type) && l.numDays) return addDays(l.loanDate, l.numDays); // daily: +term days
    if (isEmiLoan(l.type) && l.numDays) return addDays(l.loanDate, l.numDays * 30);    // EMI: +term months
    return null;
  };

  /** Scheduled shortfall as of today — the "Overdue" column.
   *
   *  Dispatches on the THREE economic behaviours exactly as Dashboard's overdue
   *  list does, so the Loans column and the Dashboard can never disagree:
   *    • interest-only (Daily/Monthly Interest, Flexible) → accrued unpaid
   *      interest, uncapped (these loans run until settled);
   *    • daily instalment → billable days × daily amount, capped at the term;
   *    • EMI / monthly    → cycles fallen due × EMI, capped at the tenure.
   *
   *  Each helper already subtracts what has been collected and floors at 0, so
   *  a loan paid ahead reads 0 rather than a negative. Never recompute this
   *  inline — extend the DataContext helpers instead.
   *
   *  Uses behavesInterestOnly (the BEHAVIOUR predicate), not isInterestOnly (the
   *  TYPE one): a Vehicle/Property loan in MONTHLY_INTEREST mode accrues
   *  interest cycles rather than EMIs, so measuring it with the EMI formula
   *  would compare EMI-style expectations against its collections and report a
   *  wrong arrear. */
  const overdueAmountOf = (l: Loan): number =>
    behavesInterestOnly(l) ? d.totalDueForInterestOnly(l)
      : isDailyLoan(l.type) ? d.totalDueForDaily(l)
        : d.totalDueForMonthly(l);

  /** Signed days until due; null when there is no upcoming due (completed/closed). */
  const dueInDaysOf = (l: Loan): number | null => {
    if (l.status !== 'ACTIVE') return null;
    const nd = nextDueOf(l);
    return nd ? daysUntil(nd) : null;
  };

  /** Daily-cadence loans (Daily Collection, Daily Interest) are due EVERY day, so
   *  "due within 3 days" is meaningless noise for them — they're always ≤3 days
   *  out. The card only counts loans with a periodic (monthly/EMI) schedule
   *  genuinely approaching. Overdue still applies to daily loans separately. */
  const countsForSoon = (l: Loan) => !isDailyLoan(l.type) && l.type !== 'DAILY_INTEREST';

  const activeLoans = useMemo(() => d.loans.filter((l) => l.status === 'ACTIVE'), [d.loans]);
  const closedLoans = useMemo(() => d.loans.filter((l) => l.status === 'CLOSED'), [d.loans]);

  const activeStats = useMemo(() => ({
    count: activeLoans.length,
    outstanding: activeLoans.reduce((s, l) => s + d.outstandingFor(l), 0),
    overdue: activeLoans.filter((l) => { const dd = dueInDaysOf(l); return dd != null && dd < 0; }).length,
    soon: activeLoans.filter((l) => { if (!countsForSoon(l)) return false; const dd = dueInDaysOf(l); return dd != null && dd >= 0 && dd <= 3; }).length,
    dueToday: activeLoans.filter((l) => dueInDaysOf(l) === 0).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [activeLoans, d.collections]);

  const closedStats = useMemo(() => ({
    count: closedLoans.length,
    collected: closedLoans.reduce((s, l) => s + d.collectedFor(l.id), 0),
    principal: closedLoans.reduce((s, l) => s + l.principal, 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [closedLoans, d.collections]);

  /** Does a loan pass the toolbar state (urgency, query) plus a filter set? */
  const loanPasses = (l: Loan, f: LoanFilters): boolean => {
    const wantActive = portfolioTab === 'active';
    if (wantActive && l.status !== 'ACTIVE') return false;
    if (!wantActive && l.status !== 'CLOSED') return false;
    if (wantActive) {
      if (urgency === 'overdue') { const dd = dueInDaysOf(l); if (dd == null || dd >= 0) return false; }
      if (urgency === 'today') { const dd = dueInDaysOf(l); if (dd !== 0) return false; }
      if (urgency === 'soon') { if (!countsForSoon(l)) return false; const dd = dueInDaysOf(l); if (dd == null || dd < 0 || dd > 3) return false; }
    }
    if (query.trim()) {
      const q = query.toLowerCase();
      if (!custName(l.customerId).toLowerCase().includes(q)
        && !l.loanNumber.toLowerCase().includes(q)
        && !LOAN_LABELS[l.type].toLowerCase().includes(q)) return false;
    }
    if (wantActive && f.overdue) {
      const dd = dueInDaysOf(l);
      const isOver = dd != null && dd < 0;
      if (f.overdue === 'overdue' && !isOver) return false;
      if (f.overdue === 'ontrack' && isOver) return false;
    }
    if (f.types.length && !f.types.includes(l.type)) return false;
    if (!matchNum(d.outstandingFor(l), f.outstanding)) return false;
    if (!matchNum(l.principal, f.principal)) return false;
    return true;
  };

  const rows = useMemo(() => {
    const r = d.loans.filter((l) => loanPasses(l, filters));
    if (filters.sort === 'newest') r.sort((a, b) => cmpLoanTransactionDate(a, b, txSort));
    if (filters.sort === 'urgency') r.sort((a, b) => (dueInDaysOf(a) ?? 9999) - (dueInDaysOf(b) ?? 9999));
    if (filters.sort === 'amount') r.sort((a, b) => d.outstandingFor(b) - d.outstandingFor(a));
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.loans, d.collections, d.customers, filters, urgency, query, portfolioTab, txSort]);

  // Pagination (mirrors Customers). Reset to page 1 whenever the result set changes.
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pageRows = rows.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  useEffect(() => { setPage(1); }, [query, urgency, filters, pageSize, portfolioTab, txSort]);

  // Live count of what the drawer draft would match (respects urgency + search).
  const draftMatchCount = useMemo(
    () => d.loans.filter((l) => loanPasses(l, draft)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [d.loans, d.collections, d.customers, draft, urgency, query, portfolioTab],
  );

  const scopeTotal = portfolioTab === 'active' ? activeLoans.length : closedLoans.length;
  const activeFilterCount = countLoanFilters(filters, portfolioTab);
  const filtersOn = activeFilterCount > 0 || (portfolioTab === 'active' && urgency !== 'all') || !!query;
  const activeLabel = portfolioTab === 'closed'
    ? 'closed loans'
    : urgency === 'overdue' ? 'overdue'
      : urgency === 'today' ? 'due today'
        : urgency === 'soon' ? 'due soon' : 'active loans';
  const openFilters = () => { setDraft(filters); setFilterOpen(true); };
  const applyDraft = () => { setFilters(draft); setFilterOpen(false); };
  const pickTxSort = (next: ReportTxSort) => {
    setTxSort(next);
    if (filters.sort !== 'newest') {
      const nextFilters = { ...filters, sort: 'newest' as const };
      setFilters(nextFilters);
      setDraft(nextFilters);
    }
  };

  // One write at a time: the form's Save and the confirm dialogs' actions.
  const saveGuard = useSubmitGuard();
  const actionGuard = useSubmitGuard();
  const failMsg = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);
  const save = () => saveGuard.run(saveInner);
  const saveInner = async () => {
    if (!form) return;
    // Industrial-standard validation — every field asserted before save.
    const found = validateLoanForm(form);
    // FUNDING GUARD: never lend more than the investor capital that is still
    // free. Checked here (not only inline) so it cannot be bypassed by typing
    // fast, pasting, or submitting with the keyboard.
    if (fundsEnforced) {
      // Compare the CASH that will actually leave (Daily Collection retains its
      // interest upfront, so that is net-disbursed, not the principal).
      const want = preview.netDisbursed || Number(form.principal);
      if (fundsCeiling <= 0) {
        found.principal = investorCapital <= 0
          ? 'No funds available — add investor capital first'
          : 'No funds available — all cash is lent out';
      } else if (want > fundsCeiling) {
        found.principal = `Needs ${inr(want)} cash — only ${inr(fundsCeiling)} available`;
      }
    }
    if (Object.keys(found).length > 0) {
      setErrors(found);
      toast(
        fundsEnforced && found.principal?.startsWith('No funds')
          ? 'No funds available to lend — add investor capital or wait for repayments'
          : 'Please fix the highlighted fields',
        'error',
      );
      return;
    }
    setErrors({});
    // Vehicle/Property in Monthly-interest mode behaves like Monthly Interest:
    // open-ended, per-period = interest, next due +30 days (no EMI term).
    const monthlyMode = isEmiLoan(form.type) && form.repaymentMode === 'MONTHLY_INTEREST';
    const instalment = isInstalmentLoan(form.type);
    const interestOnly = isInterestOnly(form.type) || monthlyMode;
    const emi = isEmiLoan(form.type) && !monthlyMode;
    const principalNum = Number(form.principal);
    const monthsNum = Number(form.numDays);
    const cadenceDays = isDailyLoan(form.type) || form.type === 'DAILY_INTEREST' ? 1 : 30;
    const autoInterest = Math.round((principalNum * Number(form.rate)) / 100);
    // Term:
    //  • DAILY_COLLECTION: fixed 100-day term.  • EMI: tenure in months.
    //  • Flexible: entered days.  • Interest-only (incl. monthly-mode): open-ended.
    const term = form.type === 'DAILY_COLLECTION' ? DAILY_TERM
      : form.type === 'FLEXIBLE' ? monthsNum
      : emi ? monthsNum
      : undefined;
    // dailyAmount = per-period amount: auto principal÷100 for Daily Collection,
    // auto EMI for Vehicle/Property, auto interest for interest-only.
    const dailyAmount = form.type === 'DAILY_COLLECTION' ? Math.round(principalNum / DAILY_TERM)
      : emi ? emiFor(principalNum, autoInterest, monthsNum)
      : interestOnly ? autoInterest
      : undefined;
    const payload = {
      customerId: Number(form.customerId), type: form.type,
      repaymentMode: isEmiLoan(form.type) ? form.repaymentMode : undefined,
      principal: principalNum, rate: Number(form.rate),
      loanDate: form.loanDate, contact: form.contact || undefined, remarks: form.remarks || undefined,
      dailyAmount,
      numDays: term,
      nextDueDate: form.type === 'FLEXIBLE' ? addDays(form.loanDate, monthsNum)
        : form.type === 'MONTHLY_INTEREST' || monthlyMode || emi ? addMonths(form.loanDate, 1, 0)
        : instalment || interestOnly ? addDays(form.loanDate, cadenceDays === 1 ? 1 : cadenceDays) : undefined,
      // Plates are stored uppercase (input uppercases live; trim+uppercase here
      // also normalises pre-existing lowercase records on their next edit).
      vehicleNumber: form.type === 'VEHICLE' ? form.vehicleNumber.trim().toUpperCase() : undefined,
      vehicleBrand: form.type === 'VEHICLE' ? form.vehicleBrand : undefined,
      vehicleName: form.type === 'VEHICLE' ? form.vehicleName : undefined,
    };
    // In API mode call the backend directly and AWAIT it so failures surface
    // (the server derives all money math and validates the date/fields). Only
    // toast success and close the form when the write actually succeeds.
    if (config.useApi) {
      try {
        if (form.id) {
          const updated = await loanApi.update(form.id, payload);
          d.updateLoanRecord(updated);
          toast('Loan updated');
        } else {
          const created = await loanApi.create(payload);
          d.addLoanRecord(created);
          toast('Loan created');
        }
      } catch (e) {
        setErrors(mapLoanApiErrors(e));
        toast(e instanceof ApiError ? e.message : 'Failed to save loan', 'error');
        return; // keep the form open so the user can correct it
      }
    } else {
      if (form.id) { await d.updateLoan(form.id, payload); toast('Loan updated'); }
      else { await d.addLoan(payload); toast('Loan created'); }
    }
    setForm(null);
  };

  const editLoan = (l: Loan) => {
    setErrors({});
    setForm({
      id: l.id, customerId: String(l.customerId), type: l.type, repaymentMode: l.repaymentMode ?? 'EMI', principal: String(l.principal), rate: String(l.rate), loanDate: l.loanDate,
      contact: l.contact ?? '', remarks: l.remarks ?? '', dailyAmount: String(l.dailyAmount ?? ''), numDays: String(l.numDays ?? 30),
      vehicleNumber: l.vehicleNumber ?? '', vehicleBrand: l.vehicleBrand ?? '', vehicleName: l.vehicleName ?? '',
    });
  };
  const openCreate = () => { setErrors({}); setForm(blank()); };

  const phoneForLoan = (l: Loan) => {
    const fromLoan = (l.contact ?? '').replace(/\D/g, '');
    if (fromLoan.length >= 10) return fromLoan;
    const cust = d.customers.find((c) => c.id === l.customerId);
    const fromCust = (cust?.mobile ?? '').replace(/\D/g, '');
    return fromCust.length >= 10 ? fromCust : '';
  };

  return (
    <div className="flex min-h-full min-w-0 w-full flex-col">
      {/* Dark page header */}
      <PageHeader
        icon={<Layers size={20} />}
        title="Loans"
        subtitle={
          portfolioTab === 'active'
            ? `${activeStats.count} active loans · ${TYPE_OPTS.length} product types`
            : `${closedStats.count} closed loans · settlement register`
        }
        actions={canEdit('Loans') ? <HeaderPrimaryButton beam icon={<Plus size={14} />} onClick={openCreate}>Create Loan</HeaderPrimaryButton> : undefined}
      />

      <div className="page-content-shell flex min-w-0 w-full flex-1 flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setPortfolioTabAndUrl('active')}
            className={cn(
              'inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-all',
              portfolioTab === 'active'
                ? 'bg-gradient-to-r from-blue-700 to-blue-500 text-white shadow-[0_4px_14px_rgba(37,99,235,.35)]'
                : 'border border-slate-200/90 bg-surface text-muted hover:border-primary/30 dark:border-white/[.07]',
            )}
          >
            <Activity size={14} /> Active
            <span className={cn(
              'rounded-full px-1.5 py-0.5 text-[10px] font-bold',
              portfolioTab === 'active' ? 'bg-white/25' : 'bg-slate-100 dark:bg-white/[.08]',
            )}>
              {activeLoans.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setPortfolioTabAndUrl('closed')}
            className={cn(
              'inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition-all',
              portfolioTab === 'closed'
                ? 'bg-gradient-to-r from-slate-700 to-slate-600 text-white shadow-[0_4px_14px_rgba(51,65,85,.35)]'
                : 'border border-slate-200/90 bg-surface text-muted hover:border-primary/30 dark:border-white/[.07]',
            )}
          >
            <CheckCircle2 size={14} /> Closed
            <span className={cn(
              'rounded-full px-1.5 py-0.5 text-[10px] font-bold',
              portfolioTab === 'closed' ? 'bg-white/25' : 'bg-slate-100 dark:bg-white/[.08]',
            )}>
              {closedLoans.length}
            </span>
          </button>
        </div>

        {portfolioTab === 'active' ? (
        <div className="grid grid-cols-2 gap-2.5 [&>*]:min-w-0 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
          <StatCard label="Active loans" value={String(activeStats.count)} accent="#6366f1" icon={<Layers size={16} />}
            active={urgency === 'all'} onClick={() => setUrgency('all')} />
          <StatCard label="Total outstanding" value={inr(activeStats.outstanding)} accent="#8b5cf6" icon={<Wallet size={16} />} countUp={activeStats.outstanding} />
          <StatCard label="Overdue" value={String(activeStats.overdue)} accent="#ef4444" icon={<AlertTriangle size={16} />}
            active={urgency === 'overdue'} onClick={() => setUrgency('overdue')} />
          <StatCard label="Due today" value={String(activeStats.dueToday)} accent="#0ea5e9" icon={<CalendarClock size={16} />}
            active={urgency === 'today'} onClick={() => setUrgency('today')} />
          <StatCard label="Due within 3 days" value={String(activeStats.soon)} accent="#f59e0b" icon={<CalendarClock size={16} />}
            active={urgency === 'soon'} onClick={() => setUrgency('soon')} />
        </div>
        ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 [&>*]:min-w-0">
          <StatCard label="Closed loans" value={String(closedStats.count)} accent="#64748b" icon={<CheckCircle2 size={16} />} />
          <StatCard label="Total collected" value={inr(closedStats.collected)} accent="#10b981" icon={<IndianRupee size={16} />} countUp={closedStats.collected} />
          <StatCard label="Principal disbursed" value={inr(closedStats.principal)} accent="#6366f1" icon={<Wallet size={16} />} countUp={closedStats.principal} />
        </div>
        )}

        {/* Toolbar */}
        <div className="flex w-full min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-[14px]">
            <span className="text-muted">Showing</span>
            <span className="font-bold text-ink">{rows.length}</span>
            <span className="text-muted">{activeLabel}</span>
            {filtersOn && (
              <button
                onClick={() => { setFilters(defaultLoanFilters()); setDraft(defaultLoanFilters()); setUrgency('all'); setQuery(''); setTxSort('NEWEST'); }}
                className="ml-1 text-[13px] font-semibold text-blue-500 hover:underline"
              >
                Clear
              </button>
            )}
          </div>

          <div className="flex w-full min-w-0 flex-col gap-2.5 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
            <ExpandableSearch
              value={query}
              onChange={setQuery}
              placeholder="Search loan, borrower…"
              ariaLabel="Search loans"
              expandedClassName="w-full sm:w-60"
              inputClassName="text-[14px]"
            />

            <TransactionSortToggle value={txSort} onChange={pickTxSort} />

            {/* Filters — opens the premium drawer (same pattern as Customers) */}
            <button
              onClick={openFilters}
              className={`relative inline-flex items-center gap-2 rounded-[11px] border-[0.5px] px-4 py-[9px] text-[14px] font-semibold transition-colors ${
                activeFilterCount > 0
                  ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-400/40 dark:bg-blue-500/15 dark:text-blue-300'
                  : 'border-slate-200/80 bg-white text-ink/80 hover:bg-slate-50 dark:border-white/[.08] dark:bg-surface dark:hover:bg-white/[.03]'
              }`}
            >
              <SlidersHorizontal size={16} /> Filters
              {activeFilterCount > 0 && (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-blue-500 px-1.5 text-[11px] font-bold text-white">
                  {activeFilterCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Loan register — premium cards at every breakpoint (same pattern as Customers). */}
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          {pageRows.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-card border border-slate-200/90 bg-surface px-6 py-16 text-center shadow-card dark:border-white/[.07]">
              <div className="mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-blue-50 text-blue-500 dark:bg-blue-500/15">
                <Layers size={26} />
              </div>
              <h3 className="text-base font-semibold text-ink">
                {scopeTotal === 0
                  ? (portfolioTab === 'active' ? 'No active loans' : 'No closed loans')
                  : 'No matching loans'}
              </h3>
              <p className="mt-1 max-w-xs text-sm text-muted">
                {scopeTotal === 0
                  ? (portfolioTab === 'active'
                    ? 'Closed loans appear under the Closed tab. Create a loan to start the active book.'
                    : 'Settled loans will appear here after closure.')
                  : 'Try a different search or clear the filter.'}
              </p>
              {portfolioTab === 'active' && d.loans.length === 0 && canEdit('Loans') && (
                <Button onClick={openCreate} className="mt-5 !min-h-[44px]"><Plus size={16} /> Create loan</Button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3 [&>*]:min-w-0">
              {pageRows.map((l, idx) => {
                const t = TYPE_META[l.type];
                const dd = dueInDaysOf(l);
                const endDate = endDateOf(l);
                const closed = l.status !== 'ACTIVE';
                const rowCollected = d.collectedFor(l.id);
                const perSuffix = l.type === 'FLEXIBLE' ? '' : isDailyLoan(l.type) || l.type === 'DAILY_INTEREST' ? '/day' : '/mo';
                const over = closed ? 0 : overdueAmountOf(l);
                const overdueSchedule = !closed && dd != null && dd < 0;
                const tel = phoneForLoan(l);
                const showCall = overdueSchedule && tel.length >= 10;
                return (
                  <LoanCard
                    key={l.id}
                    loan={l}
                    borrowerName={custName(l.customerId)}
                    typeMeta={t}
                    typeLabel={LOAN_LABELS[l.type]}
                    collected={rowCollected}
                    outstanding={d.outstandingFor(l)}
                    given={cashDisbursedFor(l)}
                    deduction={Math.max(0, l.principal - cashDisbursedFor(l))}
                    overdueAmount={over}
                    endDate={endDate}
                    dueDays={dd}
                    closed={closed}
                    perSuffix={perSuffix}
                    showCall={showCall}
                    callTel={tel}
                    delay={Math.min(idx, 8) * 40}
                    menuOpen={menuFor === l.id}
                    onToggleMenu={() => setMenuFor(menuFor === l.id ? null : l.id)}
                    onCloseMenu={() => setMenuFor(null)}
                    onStatement={() => { setMenuFor(null); setLedger(l); }}
                    canEditLoans={canEdit('Loans')}
                    onEdit={() => { setMenuFor(null); editLoan(l); }}
                    onCloseLoan={() => {
                      setMenuFor(null);
                      const outstanding = d.outstandingFor(l);
                      if (outstanding > 0) { toast(`Cannot close — outstanding balance of ${inr(outstanding)} remains`, 'error'); return; }
                      setCloseTarget(l);
                    }}
                    onReopenLoan={() => {
                      setMenuFor(null);
                      void actionGuard.run(async () => {
                        try { await d.updateLoan(l.id, { status: 'ACTIVE' }); toast('Loan reopened'); }
                        catch (e) { toast(failMsg(e, 'Failed to reopen loan'), 'error'); }
                      });
                    }}
                  />
                );
              })}
            </div>
          )}
        </div>

        {/* Global click-outside overlay for row action menus — rendered outside motion.tr so fixed positioning works correctly */}
        {menuFor !== null && (
          <div className="fixed inset-0 z-40" onClick={() => setMenuFor(null)} />
        )}

        {/* Footer — pagination (matches Customers) */}
        {rows.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-[14px] text-muted">
            <span>
              Showing <span className="font-semibold text-ink">{(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, rows.length)}</span> of{' '}
              <span className="font-semibold text-ink">{rows.length}</span> loans
            </span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={currentPage === 1}
                className="grid h-9 w-9 place-items-center rounded-lg border-[0.5px] border-slate-200 bg-white text-muted transition-colors hover:bg-slate-50 disabled:opacity-40 dark:border-white/10 dark:bg-surface"
              >
                <ChevronLeft size={16} />
              </button>
              {pageNumbers(currentPage, totalPages).map((p, idx) =>
                p === '…' ? (
                  <span key={`e${idx}`} className="px-1 text-muted">…</span>
                ) : (
                  <button
                    key={p}
                    onClick={() => setPage(p as number)}
                    className={`grid h-9 min-w-9 place-items-center rounded-lg px-2.5 text-[14px] font-semibold transition-colors ${
                      p === currentPage
                        ? 'bg-blue-500 text-white shadow-sm shadow-blue-500/30'
                        : 'border-[0.5px] border-slate-200 bg-white text-ink/70 hover:bg-slate-50 dark:border-white/10 dark:bg-surface'
                    }`}
                  >
                    {p}
                  </button>
                ),
              )}
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages}
                className="grid h-9 w-9 place-items-center rounded-lg border-[0.5px] border-slate-200 bg-white text-muted transition-colors hover:bg-slate-50 disabled:opacity-40 dark:border-white/10 dark:bg-surface"
              >
                <ChevronRight size={16} />
              </button>
              <div className="relative ml-1">
                <select
                  value={pageSize}
                  onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
                  className="h-9 appearance-none rounded-lg border-[0.5px] border-slate-200 bg-white pl-2.5 pr-8 text-[14px] text-muted outline-none [color-scheme:light] dark:border-white/10 dark:bg-surface dark:[color-scheme:dark]"
                >
                  {PAGE_SIZE_OPTIONS.map((n) => (
                    <option key={n} value={n} style={{ backgroundColor: 'rgb(var(--surface))', color: 'rgb(var(--ink))' }}>{n} / page</option>
                  ))}
                </select>
                <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-muted" />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Filters — premium right-side drawer (draft, applied on button) */}
      <Drawer
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        width="md"
        icon={<SlidersHorizontal size={18} />}
        title="Filter loans"
        subtitle={portfolioTab === 'active' ? 'Refine the active book' : 'Refine the closed register'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDraft(defaultLoanFilters())}>Clear all</Button>
            <Button onClick={applyDraft}>Apply filters</Button>
          </>
        }
      >
        <div className="space-y-5">
          <MatchPreview
            matched={draftMatchCount}
            total={scopeTotal}
            activeCount={countLoanFilters(draft, portfolioTab)}
            itemLabel="loans"
            onClear={() => setDraft(defaultLoanFilters())}
          />

          {/* Sort */}
          <FilterCard icon={<ArrowUpDown size={16} />} title="Sort by" color="amber" active={draft.sort !== 'newest'}>
            <SegGroup>
              <Seg active={draft.sort === 'newest'} onClick={() => setDraft({ ...draft, sort: 'newest' })} tone="amber">Loan date</Seg>
              <Seg active={draft.sort === 'urgency'} onClick={() => setDraft({ ...draft, sort: 'urgency' })} tone="amber">Due next</Seg>
              <Seg active={draft.sort === 'amount'} onClick={() => setDraft({ ...draft, sort: 'amount' })} tone="amber">Largest first</Seg>
            </SegGroup>
          </FilterCard>

          {/* Loan type — exact palette pills */}
          <FilterCard icon={<Layers size={16} />} title="Loan type" color="violet" active={draft.types.length > 0}>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(LOAN_LABELS) as LoanType[]).map((t) => {
                const meta = TYPE_META[t];
                const on = draft.types.includes(t);
                return (
                  <button
                    key={t}
                    onClick={() =>
                      setDraft({ ...draft, types: on ? draft.types.filter((x) => x !== t) : [...draft.types, t] })
                    }
                    className={`flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-[13px] font-semibold transition-all ${
                      on ? '' : 'border-slate-200/70 bg-white text-ink/70 hover:bg-slate-50 dark:border-white/[.08] dark:bg-surface2 dark:text-slate-300 dark:hover:bg-white/[.05]'
                    }`}
                    style={on ? { background: meta.bg, color: meta.fg, borderColor: meta.bd } : undefined}
                  >
                    <span className="h-2 w-2 rounded-full" style={{ background: meta.dot }} />
                    {LOAN_LABELS[t]}
                  </button>
                );
              })}
            </div>
            {draft.types.length > 0 && (
              <p className="mt-2.5 text-[11px] text-muted">Showing loans of the selected type{draft.types.length > 1 ? 's' : ''}.</p>
            )}
          </FilterCard>

          {/* Portfolio */}
          <FilterCard icon={<IndianRupee size={16} />} title="Amounts" color="emerald" active={numActive(draft.outstanding) || numActive(draft.principal)}>
            <div className="space-y-3">
              <NumFilterRow label="Outstanding" unit="₹" value={draft.outstanding} onChange={(outstanding) => setDraft({ ...draft, outstanding })} />
              <NumFilterRow label="Principal" unit="₹" value={draft.principal} onChange={(principal) => setDraft({ ...draft, principal })} />
            </div>
          </FilterCard>

          {portfolioTab === 'active' && (
            <FilterCard icon={<AlertTriangle size={16} />} title="Repayment" color="amber" active={!!draft.overdue}>
              <SegGroup>
                <Seg active={draft.overdue === ''} onClick={() => setDraft({ ...draft, overdue: '' })}>All</Seg>
                <Seg active={draft.overdue === 'overdue'} onClick={() => setDraft({ ...draft, overdue: 'overdue' })} tone="amber">Overdue</Seg>
                <Seg active={draft.overdue === 'ontrack'} onClick={() => setDraft({ ...draft, overdue: 'ontrack' })} tone="emerald">On track</Seg>
              </SegGroup>
            </FilterCard>
          )}
        </div>
      </Drawer>

      {/* Create / Edit loan — card-based drawer */}
      <Drawer
        open={!!form}
        onClose={() => setForm(null)}
        width="xl"
        icon={<Layers size={18} />}
        title={form?.id ? 'Edit loan' : 'Create loan'}
        subtitle={form && !form.id ? `New loan number: ${d.nextLoanNo()}` : 'Update loan details'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)}>Cancel</Button>
            <Button variant="ghost" onClick={() => setSummaryOpen(true)}>
              <Calculator size={15} /> Preview summary
            </Button>
            {/* Disabled outright when there is nothing left to lend — clearer
                than letting the form be filled in only to fail on submit.
                Editing an existing loan is never blocked (its own capital is
                already counted in fundsCeiling). */}
            <Button
              onClick={save}
              loading={saveGuard.busy}
              disabled={fundsEnforced && !form?.id && fundsCeiling <= 0}
              title={fundsEnforced && !form?.id && fundsCeiling <= 0 ? 'No investor funds available to lend' : undefined}
            >
              {form?.id ? 'Save changes' : 'Create loan'}
            </Button>
          </>
        }
      >
        {form && (
          <div className="space-y-4">
            {termsLocked && (
              <div role="note" className="flex items-start gap-2 rounded-xl border border-primary/20 bg-primary/5 px-3.5 py-3 text-[12.5px] leading-relaxed text-ink">
                <Lock size={15} className="mt-0.5 shrink-0 text-primary" aria-hidden />
                <span>
                  <span className="font-bold">Payments are recorded on this loan</span>, so its customer, type, amount,
                  rate, loan date and tenure are locked — changing them would re-price every receipt already on the
                  ledger. Contact, remarks and vehicle details can still be edited.
                </span>
              </div>
            )}
            {/* 1 — Borrower & product */}
            <FormCard icon={<User size={16} />} title="Borrower & product" color="blue">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Select label="Customer *" disabled={termsLocked} className={lockedCls} value={form.customerId} onChange={(e) => {
                    const custId = e.target.value;
                    set('customerId', custId);
                    if (custId) {
                      const customer = d.customers.find((c) => c.id === Number(custId));
                      if (customer?.mobile) set('contact', customer.mobile);
                    }
                  }} error={errors.customerId}
                  options={[{ value: '', label: 'Select customer…' }, ...d.customers.map((c) => ({ value: String(c.id), label: `${c.name} (${c.code})` }))]} />
                <Select label="Loan type *" disabled={termsLocked} className={lockedCls} value={form.type} onChange={(e) => set('type', e.target.value)} options={TYPE_OPTS} />
                {/* Repayment mode — Vehicle/Property only. Tenure = EMI; Monthly = interest-only. */}
                {isEmiLoan(form.type) && (
                  <Select label="Repayment *" disabled={termsLocked} className={lockedCls} value={form.repaymentMode} onChange={(e) => set('repaymentMode', e.target.value)} options={REPAY_OPTS} />
                )}
              </div>
              {/* type explainer chip */}
              <div className="mt-3 flex items-center gap-2 rounded-lg px-3 py-2 text-[12px]"
                style={{ background: TYPE_META[form.type].bg, color: TYPE_META[form.type].fg }}>
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: TYPE_META[form.type].dot }} />
                {TYPE_EXPLAINER[form.type]}
              </div>
            </FormCard>

            {/* 2 — Amounts & interest */}
            <FormCard icon={<IndianRupee size={16} />} title="Amounts & interest" color="emerald">
              {/* Funding capacity — ALWAYS shown: a loan can only be funded from
                  available funds, so this is the ceiling, not a hint. */}
              <div className={cn(
                'mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg px-3 py-2 text-[12px]',
                fundsCeiling <= 0
                  ? 'bg-danger/10 text-danger'
                  : 'bg-teal-50 text-teal-700 dark:bg-teal-500/10 dark:text-teal-300',
              )}>
                <PiggyBank size={14} className="shrink-0" />
                {fundsCeiling <= 0 ? (
                  investorCapital <= 0
                    // Distinguish "no capital at all" from "capital fully lent
                    // out" — the fix differs (add an investor vs wait for repayments).
                    ? <span><span className="font-bold">No funds available.</span> Add investor capital on the Investments page before creating a loan.</span>
                    : <span><span className="font-bold">No funds available.</span> All capital is lent out — wait for repayments or add investor capital.</span>
                ) : (
                  <span>Available to lend: <span className="font-bold">{inr(fundsCeiling)}</span> ({inr(investorCapital)} capital − {inr(funds.outstanding)} lent out {funds.netProfit >= 0 ? '+' : '−'} {inr(Math.abs(funds.netProfit))} net profit)</span>
                )}
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input
                  label="Principal amount *" type="number" placeholder="0"
                  disabled={termsLocked} className={lockedCls}
                  value={form.principal}
                  onChange={(e) => set('principal', e.target.value)}
                  // Live funding feedback beats waiting for submit; the save
                  // handler re-checks the same rule so this is UX, not the gate.
                  // Measured on CASH OUT (net disbursed), which for Daily
                  // Collection is less than the principal.
                  error={errors.principal ?? (
                    fundsEnforced && preview.netDisbursed > 0 && preview.netDisbursed > fundsCeiling
                      ? `Needs ${inr(preview.netDisbursed)} cash — only ${inr(fundsCeiling)} available`
                      : undefined
                  )}
                />
                <Input label={preview.emi ? 'Interest rate (% overall) *' : 'Interest rate (%) *'} type="number" step="0.01" placeholder="0" disabled={termsLocked} className={lockedCls} value={form.rate} onChange={(e) => set('rate', e.target.value)} error={errors.rate} />
                {preview.emi && (
                  <Input label="Tenure (months) *" type="number" min="1" placeholder="e.g. 12" disabled={termsLocked} className={lockedCls} value={form.numDays} onChange={(e) => set('numDays', e.target.value)} error={errors.numDays} />
                )}
                {form.type === 'FLEXIBLE' && (
                  <Input label="Number of days *" type="number" min="1" placeholder="e.g. 30" disabled={termsLocked} className={lockedCls} value={form.numDays} onChange={(e) => set('numDays', e.target.value)} error={errors.numDays} />
                )}
              </div>

              {/* auto-calc chips */}
              <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {preview.interestOnly ? (
                  <>
                    <CalcChip label={`${preview.perLabel} interest (auto)`} value={inr(preview.interest)} hint={`${form.rate || 0}% of principal`} />
                    <CalcChip label="Principal disbursed" value={inr(netDisbursed)} tone="success" hint="Full amount given" />
                  </>
                ) : preview.emi ? (
                  <>
                    <CalcChip label="Interest (overall)" value={inr(interest)} hint={`${form.rate || 0}% of principal`} />
                    <CalcChip label="EMI / month (auto)" value={inr(preview.emiAmount)} hint={`(principal + interest) ÷ ${preview.months || 0}`} />
                    <CalcChip label="Total payable" value={inr(preview.principal + interest)} hint="principal + interest" />
                    <CalcChip label="Disbursed" value={inr(netDisbursed)} tone="success" hint="Full principal given" />
                  </>
                ) : (
                  <>
                    <CalcChip label={isDailyLoan(form.type) ? 'Interest / month (auto)' : 'Interest (auto)'} value={inr(interest)} />
                    {isDailyLoan(form.type) && <CalcChip label="Daily collection (auto)" value={inr(preview.daily)} hint={`principal ÷ ${DAILY_TERM}`} />}
                    {preview.instalment && <CalcChip label="Deduction (auto)" value={inr(deduction)} hint={isDailyLoan(form.type) ? `${DAILY_COLLECTION_RETAINED_MONTHS} months × interest, upfront` : 'Deducted upfront'} />}
                    <CalcChip label="Net disbursed" value={inr(netDisbursed)} tone="success" hint="Given to customer" />
                  </>
                )}
              </div>
            </FormCard>

            {/* 3 — Schedule */}
            <FormCard icon={<Calendar size={16} />} title="Schedule" color="violet">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <DatePicker label="Loan date" disabled={termsLocked} className={lockedCls} value={form.loanDate} onChange={(e) => set('loanDate', e.target.value)} error={errors.loanDate} />
                <div>
                  <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted">Term (auto)</span>
                  <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-semibold dark:border-white/[.08] dark:bg-white/[.04]">
                    <Lock size={13} className="text-muted" />
                    {preview.interestOnly
                      ? 'Open-ended (until settled)'
                      : preview.numDays > 0
                        ? `${preview.numDays} ${isDailyLoan(form.type) ? 'days' : preview.emi ? 'months' : 'days'}`
                        : preview.emi ? 'Enter tenure' : 'Enter principal'}
                  </div>
                </div>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2.5">
                <CalcChip label="Start date" value={fmtDate(preview.startDate)} />
                <CalcChip
                  label={preview.interestOnly ? 'First due' : preview.maturity ? 'End date' : 'First due'}
                  value={preview.interestOnly ? fmtDate(preview.firstDue) : fmtDate(preview.maturity ?? preview.firstDue)}
                />
              </div>
            </FormCard>

            {/* 4 — Vehicle details (VEHICLE only) */}
            {form.type === 'VEHICLE' && (
              <FormCard icon={<Car size={16} />} title="Vehicle details" color="amber"
                hint="Collateral information for the vehicle loan.">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Input label="Vehicle number *" placeholder="KL-07-AB-1234" value={form.vehicleNumber} onChange={(e) => set('vehicleNumber', e.target.value.toUpperCase())} error={errors.vehicleNumber} />
                  <Input label="Vehicle brand" placeholder="Maruti" value={form.vehicleBrand} onChange={(e) => set('vehicleBrand', e.target.value)} />
                  <Input label="Vehicle name" placeholder="Ertiga" value={form.vehicleName} onChange={(e) => set('vehicleName', e.target.value)} />
                </div>
              </FormCard>
            )}

            {/* 5 — Contact & notes */}
            <FormCard icon={<Phone size={16} />} title="Contact & notes" color="blue"
              hint="Optional reference details.">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input label="Contact number" placeholder="10-digit mobile" value={form.contact} onChange={(e) => set('contact', e.target.value)} error={errors.contact} />
                <Input label="Remarks" placeholder="Any notes about this loan" value={form.remarks} onChange={(e) => set('remarks', e.target.value)} error={errors.remarks} />
              </div>
            </FormCard>

          </div>
        )}
      </Drawer>

      {/* Loan summary popup */}
      <LoanSummaryPopup open={summaryOpen} onClose={() => setSummaryOpen(false)} p={preview} customer={form ? custName(Number(form.customerId)) : '—'} />

      {ledger && <LedgerDialog loan={ledger} onClose={() => setLedger(null)} statementOnly />}

      <Dialog open={!!confirm} onClose={() => setConfirm(null)} title="Delete loan?" subtitle={confirm ? `${confirm.loanNumber} · ${custName(confirm.customerId)}` : ''}
        footer={<><Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
          <Button variant="danger" loading={actionGuard.busy} onClick={() => actionGuard.run(async () => {
            if (!confirm) return;
            try { await d.deleteLoan(confirm.id); toast('Loan deleted', 'info'); setConfirm(null); }
            catch (e) { toast(failMsg(e, 'Failed to delete loan'), 'error'); }
          })}>Delete</Button></>}>
        <p className="text-sm text-muted">This removes the loan from the demo dataset. Its collections remain in history.</p>
      </Dialog>

      <Dialog open={!!closeTarget} onClose={() => setCloseTarget(null)} title="Close this loan?" subtitle={closeTarget ? `${closeTarget.loanNumber} · ${custName(closeTarget.customerId)}` : ''}
        footer={<><Button variant="ghost" onClick={() => setCloseTarget(null)}>Cancel</Button>
          <Button variant="success" loading={actionGuard.busy} onClick={() => actionGuard.run(async () => {
            if (!closeTarget) return;
            try { await d.closeLoan(closeTarget.id); toast('Loan closed'); setCloseTarget(null); }
            catch (e) { toast(failMsg(e, 'Failed to close loan'), 'error'); }
          })}>Close Loan</Button></>}>
        {closeTarget && (
          <div className="space-y-2 text-sm">
            <div className="flex justify-between"><span className="text-muted">Customer</span><span className="font-semibold">{custName(closeTarget.customerId)}</span></div>
            <div className="flex justify-between"><span className="text-muted">Loan Number</span><span className="font-mono font-semibold">{closeTarget.loanNumber}</span></div>
            <div className="flex justify-between"><span className="text-muted">Principal</span><span className="font-semibold">{inr(closeTarget.principal)}</span></div>
            <div className="flex justify-between"><span className="text-muted">Outstanding</span><span className="font-semibold text-success">{inr(d.outstandingFor(closeTarget))}</span></div>
            <p className="pt-2 text-xs text-muted">This loan will be marked as Closed and hidden from active collections. You can reopen it later if needed.</p>
          </div>
        )}
      </Dialog>
    </div>
  );
}

type LoanTypeMeta = { bg: string; fg: string; bd: string; dot: string };

/** Premium loan register card — all former table columns, every breakpoint. */
function LoanCard({
  loan,
  borrowerName,
  typeMeta,
  typeLabel,
  collected,
  outstanding,
  given,
  deduction,
  overdueAmount,
  endDate,
  dueDays,
  closed,
  perSuffix,
  showCall,
  callTel,
  delay = 0,
  menuOpen,
  onToggleMenu,
  onCloseMenu,
  onStatement,
  canEditLoans,
  onEdit,
  onCloseLoan,
  onReopenLoan,
}: {
  loan: Loan;
  borrowerName: string;
  typeMeta: LoanTypeMeta;
  typeLabel: string;
  collected: number;
  outstanding: number;
  given: number;
  deduction: number;
  overdueAmount: number;
  endDate: string | null;
  dueDays: number | null;
  closed: boolean;
  perSuffix: string;
  showCall: boolean;
  callTel: string;
  delay?: number;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onStatement: () => void;
  canEditLoans: boolean;
  onEdit: () => void;
  onCloseLoan: () => void;
  onReopenLoan: () => void;
}) {
  const scheduleOverdue = !closed && dueDays != null && dueDays < 0;
  const statusLabel = closed ? 'Closed' : scheduleOverdue ? 'Overdue' : 'Active';
  const statusTone = closed
    ? 'bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300'
    : scheduleOverdue
      ? 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300'
      : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300';
  const statusDot = closed ? 'bg-blue-500' : scheduleOverdue ? 'bg-red-500' : 'bg-emerald-500';
  const instalmentText = loan.dailyAmount ? `${inr(loan.dailyAmount)}${perSuffix ? ` ${perSuffix}` : ''}` : '—';
  const endLabel = endDate ? fmtDate(endDate) : isInterestOnly(loan.type) ? 'Open-ended' : '—';
  const overdueHero =
    closed ? '—' : overdueAmount > 0 ? inr(overdueAmount) : '—';
  const footerCols = showCall ? 'grid-cols-3' : 'grid-cols-2';

  return (
    <article
      className={cn(
        'anim-pop group relative flex h-full flex-col overflow-hidden rounded-card border bg-surface shadow-card ring-1 ring-slate-200/50 transition-[transform,box-shadow] duration-300 dark:ring-white/[.06]',
        'hover:-translate-y-0.5 hover:shadow-[0_20px_44px_-24px_rgba(5,56,204,.22)] dark:hover:shadow-[0_20px_44px_-24px_rgba(0,0,0,.55)]',
        scheduleOverdue ? 'border-danger/25 dark:border-danger/20' : 'border-slate-200/80 dark:border-white/[.08]',
        closed && !menuOpen && 'opacity-[0.88]',
        menuOpen && 'z-50',
      )}
      style={{ animationDelay: `${delay}ms` }}
    >
      <button
        type="button"
        onClick={onStatement}
        className="flex w-full items-start gap-4 border-b border-slate-100/90 bg-gradient-to-b from-slate-50/40 to-transparent px-5 py-4 text-left transition-colors hover:from-slate-50/70 dark:border-white/[.06] dark:from-white/[.02] dark:hover:from-white/[.04]"
      >
        <CustomerAvatar
          customerId={loan.customerId}
          name={borrowerName}
          className="h-11 w-11 rounded-xl border shadow-sm"
          textClassName="text-[13px]"
          fallbackStyle={{ background: typeMeta.bg, borderColor: typeMeta.bd, color: typeMeta.fg, borderWidth: 1, borderStyle: 'solid' }}
        >
          <span
            className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-surface"
            style={{ background: typeMeta.dot }}
          />
        </CustomerAvatar>

        <div className="grid min-w-0 flex-1 grid-cols-[1fr_auto] gap-x-2 gap-y-1">
          <h3 className="col-start-1 row-start-1 truncate text-[15px] font-bold leading-tight text-ink group-hover:text-primary">
            {borrowerName}
          </h3>
          <span className={`col-start-2 row-start-1 inline-flex shrink-0 items-center gap-1.5 self-start rounded-full px-2.5 py-1 text-[11px] font-bold ${statusTone}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${statusDot}`} />
            {statusLabel}
          </span>
          <p className="col-start-1 row-start-2 font-mono text-[11px] font-semibold tabular-nums text-ink/80">{loan.loanNumber}</p>
          <p className="col-span-2 row-start-3 text-[12px] font-semibold leading-snug" style={{ color: typeMeta.fg }}>
            {typeLabel}
          </p>
          <p className="col-span-2 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-muted">
            <Calendar size={11} className="shrink-0 opacity-70" />
            <span className="shrink-0">Start {fmtDate(loan.loanDate)}</span>
            {dueDays != null && !closed && <DueBadge days={dueDays} inline />}
          </p>
        </div>
      </button>

      <div className="border-b border-slate-100/90 px-5 py-4 dark:border-white/[.06]">
        <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">Overdue</p>
        <p
          className={cn(
            'mt-1.5 font-display text-[28px] font-bold leading-none tracking-tight tabular-nums',
            !closed && overdueAmount > 0 ? 'text-danger' : 'text-muted',
          )}
        >
          {overdueHero}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-px border-y border-slate-100 bg-slate-100/80 dark:border-white/[.06] dark:bg-white/[.05] sm:grid-cols-4">
        <LoanStatCell label="Given" value={inr(given)} />
        <LoanStatCell label="Principal" value={inr(loan.principal)} bold />
        <LoanStatCell label="Deduction" value={inr(deduction)} tone="amber" />
        <LoanStatCell label="Instalment" value={instalmentText} small />
      </div>

      <div className="grid grid-cols-3 gap-px border-b border-slate-100 bg-slate-100/80 dark:border-white/[.06] dark:bg-white/[.05]">
        <LoanStatCell label="Collected" value={inr(collected)} tone="success" />
        <LoanStatCell label="Outstanding" value={inr(outstanding)} bold emphasize={outstanding > 0} />
        <LoanStatCell label="End date" value={endLabel} small />
      </div>

      <div className={cn('mt-auto grid divide-x divide-slate-100 bg-slate-50/30 dark:divide-white/[.06] dark:bg-white/[.02]', footerCols)}>
        <div
          className="relative bg-surface dark:bg-surface"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && menuOpen) {
              e.stopPropagation();
              onCloseMenu();
              (e.currentTarget.querySelector('button') as HTMLElement | null)?.focus();
            }
          }}
        >
          <button
            type="button"
            onClick={onToggleMenu}
            title="More actions"
            aria-label="Loan actions"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            className="flex min-h-[48px] w-full flex-row items-center justify-center gap-1.5 px-1 py-2.5 text-[10.5px] font-semibold text-ink/70 transition-colors hover:bg-slate-50 hover:text-ink sm:text-[12px] dark:hover:bg-white/[.04]"
          >
            <MoreVertical size={16} /> More
          </button>
          {menuOpen && (
            <div
              role="menu"
              aria-label="Loan actions"
              className="absolute bottom-full left-0 z-50 mb-1 w-48 overflow-hidden rounded-xl border border-slate-200 bg-surface py-1 shadow-[0_12px_32px_rgba(30,39,64,.18)] dark:border-white/[.12]"
            >
              <MenuItem icon={<FileText size={14} />} label="Statement" onClick={onStatement} />
              {canEditLoans && (
                <>
                  <MenuItem icon={<Pencil size={14} />} label="Edit" onClick={onEdit} />
                  {loan.status === 'ACTIVE' ? (
                    <MenuItem icon={<CheckCircle2 size={14} />} label="Close loan" onClick={onCloseLoan} />
                  ) : (
                    <MenuItem icon={<RotateCcw size={14} />} label="Reopen loan" onClick={onReopenLoan} />
                  )}
                </>
              )}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onStatement}
          className="flex min-h-[48px] flex-row items-center justify-center gap-1.5 bg-surface px-1 py-2.5 text-[10.5px] font-semibold text-primary transition-colors hover:bg-primary/[.06] sm:text-[12px] dark:bg-surface"
        >
          <FileText size={16} /> Statement
        </button>
        {showCall ? (
          <a
            href={`tel:${callTel}`}
            className="flex min-h-[48px] flex-row items-center justify-center gap-1.5 bg-surface px-1 py-2.5 text-[10.5px] font-semibold text-success transition-colors hover:bg-success/[.08] sm:text-[12px] dark:bg-surface"
          >
            <Phone size={16} /> Call
          </a>
        ) : null}
      </div>
    </article>
  );
}

function LoanStatCell({
  label,
  value,
  bold,
  small,
  tone,
  emphasize,
}: {
  label: string;
  value: string;
  bold?: boolean;
  small?: boolean;
  tone?: 'amber' | 'success' | 'danger';
  emphasize?: boolean;
}) {
  return (
    <div className="flex min-h-[4.25rem] flex-col justify-center bg-surface px-3 py-2.5 dark:bg-surface sm:px-4">
      <span className="text-[9px] font-bold uppercase tracking-[0.08em] text-muted">{label}</span>
      <span
        className={cn(
          'mt-1.5 truncate font-display font-bold leading-tight tabular-nums',
          small ? 'text-[12px]' : 'text-[14px]',
          bold && 'text-[15px]',
          tone === 'amber' && 'text-amber-600 dark:text-amber-400',
          tone === 'success' && 'text-success',
          tone === 'danger' && 'text-danger',
          emphasize && !tone && 'text-primary',
          !tone && !emphasize && 'text-ink',
        )}
      >
        {value}
      </span>
    </div>
  );
}

/** Due-date urgency badge — exact tones from the approved design. */
function DueBadge({ days, inline }: { days: number; inline?: boolean }) {
  let tone: { bg: string; fg: string; bd: string; dot: string };
  let label: string;
  if (days < 0) { tone = { bg: '#fdeaea', fg: '#dc2626', bd: '#f7cfcf', dot: '#ef4444' }; label = `${Math.abs(days)}d overdue`; }
  else if (days === 0) { tone = { bg: '#fdf3e0', fg: '#b45309', bd: '#f5e0b8', dot: '#f59e0b' }; label = 'Due today'; }
  else if (days <= 3) { tone = { bg: '#fdf3e0', fg: '#b45309', bd: '#f5e0b8', dot: '#f59e0b' }; label = `Due in ${days}d`; }
  else { tone = { bg: '#f1f3f8', fg: '#6b7591', bd: '#e2e6ef', dot: '#94a3b8' }; label = `In ${days}d`; }
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-[9px] py-[3px] text-[11.5px] font-semibold',
        !inline && 'mt-[5px]',
      )}
      style={{ background: tone.bg, color: tone.fg, borderColor: tone.bd }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: tone.dot }} />
      {label}
    </span>
  );
}

/** Borderless icon action button used on each loan row. */
/** One row of the ⋮ actions dropdown on a loan row. */
function MenuItem({ icon, label, onClick, danger }: { icon: React.ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      role="menuitem"
      className={`flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13px] font-semibold transition-colors ${
        danger
          ? 'text-red-500 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/10'
          : 'text-ink/80 hover:bg-slate-50 hover:text-blue-600 dark:hover:bg-white/[.05] dark:hover:text-blue-400'
      }`}
    >
      {icon} {label}
    </button>
  );
}

// ─────────────── loan form pieces ───────────────
type FormCardColor = 'blue' | 'emerald' | 'violet' | 'amber';
const formCardIcon: Record<FormCardColor, string> = {
  blue: 'bg-blue-100 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400',
  emerald: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400',
  violet: 'bg-blue-100 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400',
  amber: 'bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400',
};
const formCardAccent: Record<FormCardColor, string> = {
  blue: 'before:bg-blue-500', emerald: 'before:bg-emerald-500', violet: 'before:bg-blue-500', amber: 'before:bg-amber-500',
};

/** Self-documenting section card for the loan form: icon + title + hint. */
function FormCard({ icon, title, hint, color, children }: { icon: React.ReactNode; title: string; hint?: string; color: FormCardColor; children: React.ReactNode }) {
  return (
    <section
      className={`relative overflow-hidden rounded-2xl border-[0.5px] border-slate-200/70 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,.04)] dark:border-white/[.06] dark:bg-surface2
        before:absolute before:inset-y-0 before:left-0 before:w-1 ${formCardAccent[color]}`}
    >
      <div className="mb-3.5 flex items-center gap-2.5">
        <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${formCardIcon[color]}`}>{icon}</span>
        <div className="min-w-0">
          <h4 className="text-[14px] font-bold tracking-tight text-ink">{title}</h4>
          {hint && <p className="text-[11.5px] text-muted">{hint}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

/** A read-only auto-calculated value chip. */
function CalcChip({ label, value, hint, tone }: { label: string; value: string; hint?: string; tone?: 'success' }) {
  return (
    <div className={`rounded-xl border-[0.5px] px-3 py-2.5 ${
      tone === 'success'
        ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-500/25 dark:bg-emerald-500/10'
        : 'border-slate-200/70 bg-slate-50 dark:border-white/[.06] dark:bg-white/[.03]'
    }`}>
      <div className="flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-wide text-muted">
        <Lock size={10} /> {label}
      </div>
      <div className={`mt-0.5 font-display text-[16px] font-bold tabular-nums ${tone === 'success' ? 'text-emerald-600 dark:text-emerald-400' : 'text-ink'}`}>{value}</div>
      {hint && <div className="text-[10px] text-muted">{hint}</div>}
    </div>
  );
}

type LoanPreview = {
  principal: number; rate: number; interest: number; deduction: number; netDisbursed: number;
  numDays: number; emi: boolean; months: number; emiAmount: number; instalment: boolean; interestOnly: boolean; cadenceDays: number;
  startDate: string; firstDue: string; maturity: string | null;
  totalRepayable: number | null; perLabel: string; perValue: number; annualPct: number;
  type: LoanType; daily: number;
};

/** A label/value line inside a summary section. */
function SumRow({ k, v, tone, strong, icon }: { k: string; v: string; tone?: 'success' | 'muted' | 'danger'; strong?: boolean; icon?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between py-2.5">
      <span className="flex items-center gap-2 text-[13px] text-muted">{icon}{k}</span>
      <span className={`tabular-nums ${strong ? 'text-[16px] font-bold' : 'text-[14px] font-semibold'} ${
        tone === 'success' ? 'text-emerald-600 dark:text-emerald-400'
          : tone === 'danger' ? 'text-red-600 dark:text-red-400'
          : tone === 'muted' ? 'text-ink/70' : 'text-ink'
      }`}>{v}</span>
    </div>
  );
}

/** A titled section card in the summary popup. */
function SumSection({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border-[0.5px] border-slate-200/70 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,.04)] dark:border-white/[.06] dark:bg-surface2">
      <div className="mb-1.5 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-muted">
        <span className="text-blue-500 dark:text-blue-400">{icon}</span>{title}
      </div>
      <div className="divide-y divide-slate-100 dark:divide-white/[.05]">{children}</div>
    </section>
  );
}

/** Professional loan-summary popup — gradient hero, key-figure tiles, grouped sections. */
function LoanSummaryPopup({ open, onClose, p, customer }: { open: boolean; onClose: () => void; p: LoanPreview; customer: string }) {
  useEffect(() => {
    const onEsc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    if (open) document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [open, onClose]);
  if (!open) return null;

  const meta = TYPE_META[p.type];
  const lastDayRemainder = p.instalment && p.daily > 0 ? p.principal % p.daily : 0;
  const termLabel = p.interestOnly ? 'Open-ended'
    : p.numDays > 0 ? `${p.numDays} ${isDailyLoan(p.type) ? 'days' : p.emi ? 'months' : 'days'}`
    : '—';

  return (
    <div className="fixed inset-0 z-[210] flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-md" />
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative flex max-h-[92vh] w-full max-w-lg sm:max-w-md flex-col overflow-hidden rounded-3xl bg-slate-50 shadow-[0_30px_80px_-20px_rgba(0,0,0,.55)] dark:bg-[#0c1220] animate-rise"
      >
        {/* Gradient hero header */}
        <div className="relative shrink-0 overflow-hidden bg-gradient-to-br from-blue-800 via-blue-700 to-blue-600 px-6 pb-7 pt-5 text-white">
          <span className="pointer-events-none absolute -right-10 -top-12 h-44 w-44 rounded-full bg-white/10 blur-2xl" />
          <span className="pointer-events-none absolute -bottom-14 right-14 h-32 w-32 rounded-full border border-white/15" />
          <span className="pointer-events-none absolute -bottom-8 -left-6 h-24 w-24 rounded-full bg-blue-400/20 blur-2xl" />
          <div className="relative flex items-start justify-between">
            <div className="flex items-center gap-2.5">
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-white/15 ring-1 ring-white/20 backdrop-blur">
                <Calculator size={20} />
              </span>
              <div>
                <div className="text-[15px] font-bold">Loan summary</div>
                <div className="text-[12px] text-white/70">{customer}</div>
              </div>
            </div>
            <button onClick={onClose} className="grid h-8 w-8 place-items-center rounded-lg text-white/70 transition-colors hover:bg-white/15 hover:text-white">
              <X size={18} />
            </button>
          </div>

          {/* Headline: net disbursed */}
          <div className="relative mt-6">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-white/70">
              {p.instalment ? 'Net disbursed to customer' : 'Disbursed to customer'}
            </div>
            <div className="mt-1 font-display text-[36px] font-extrabold leading-none tabular-nums">{inr(p.netDisbursed)}</div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-1 text-[11.5px] font-semibold ring-1 ring-white/20">
                <span className="h-2 w-2 rounded-full" style={{ background: meta.dot }} /> {LOAN_LABELS[p.type]}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[11.5px] font-semibold ring-1 ring-white/20">
                <Percent size={11} /> {p.rate}% interest
              </span>
            </div>
          </div>
        </div>

        {/* Key-figure tiles overlapping the hero */}
        <div className="relative z-10 -mt-4 grid grid-cols-3 gap-2.5 px-5">
          <MiniStat label="Principal" value={inr(p.principal)} />
          <MiniStat label={p.perLabel} value={inr(p.perValue)} />
          <MiniStat label="Term" value={termLabel} small />
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {/* Money breakdown */}
          <SumSection icon={<IndianRupee size={13} />} title="Money breakdown">
            <SumRow k="Principal" v={inr(p.principal)} />
            {p.interestOnly
              ? <SumRow k={`${p.perLabel} interest (auto)`} v={inr(p.interest)} />
              : <SumRow k={p.emi ? 'Interest (overall)' : 'Interest'} v={inr(p.interest)} />}
            {p.emi && <SumRow k="Total payable" v={inr(p.principal + p.interest)} />}
            {p.emi && <SumRow k="EMI / month" v={inr(p.emiAmount)} strong />}
            {p.instalment && <SumRow k="Deduction (upfront)" v={`− ${inr(p.deduction)}`} tone="danger" />}
            <SumRow k={p.instalment ? 'Net disbursed' : 'Disbursed'} v={inr(p.netDisbursed)} tone="success" strong />
          </SumSection>

          {/* Schedule */}
          <SumSection icon={<Calendar size={13} />} title="Schedule">
            <SumRow k="Start date" v={fmtDate(p.startDate)} />
            {p.interestOnly ? (
              <>
                <SumRow k="Term" v="Open-ended (until settled)" tone="muted" />
                <SumRow k="First due" v={fmtDate(p.firstDue)} strong />
              </>
            ) : (
              <>
                {p.numDays > 0 && <SumRow k="Term" v={termLabel} tone="muted" />}
                <SumRow k={p.maturity ? 'End date' : 'First due'} v={fmtDate(p.maturity ?? p.firstDue)} strong />
                {p.totalRepayable != null && <SumRow k="Total collection" v={inr(p.totalRepayable)} tone="muted" />}
              </>
            )}
          </SumSection>

          {/* Remainder note */}
          {lastDayRemainder > 0 && (
            <div className="flex items-start gap-2 rounded-xl border-[0.5px] border-blue-200 bg-blue-50 px-3 py-2.5 text-[12px] text-blue-800 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-300">
              <AlertTriangle size={15} className="mt-px shrink-0" />
              <span>
                The final instalment collects <b>{inr(lastDayRemainder)}</b> instead of {inr(p.daily)} (principal isn't an exact multiple).
              </span>
            </div>
          )}
        </div>

        <div className="shrink-0 border-t border-slate-200/70 bg-white/60 px-5 py-3.5 dark:border-white/[.06] dark:bg-white/[.02]">
          <Button className="w-full justify-center" onClick={onClose}>Got it</Button>
        </div>
      </div>
    </div>
  );
}

/** A compact key-figure tile shown between the hero and the detail sections. */
function MiniStat({ label, value, small }: { label: string; value: string; small?: boolean }) {
  return (
    <div className="rounded-xl border-[0.5px] border-slate-200/70 bg-white p-2.5 text-center shadow-[0_4px_14px_-8px_rgba(15,23,42,.25)] dark:border-white/[.08] dark:bg-surface2">
      <div className={`font-display font-bold tabular-nums text-ink ${small ? 'text-[13px]' : 'text-[15px]'}`}>{value}</div>
      <div className="mt-0.5 truncate text-[10px] font-medium uppercase tracking-wide text-muted">{label}</div>
    </div>
  );
}
