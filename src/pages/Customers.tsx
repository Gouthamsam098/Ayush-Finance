import { useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useMotionTemplate, useMotionValue, useReducedMotion } from 'framer-motion';
import { useData, LOAN_LABELS, type Customer } from '@/mock/DataContext';
import { cashDisbursedFor } from '@/lib/funds';
import { Badge } from '@/components/ui/badge';
import { Dialog } from '@/components/ui/dialog';
import { Drawer } from '@/components/ui/drawer';
import { useToast } from '@/components/ui/toast';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { DatePicker } from '@/components/ui/date-picker';
import { Button } from '@/components/ui/button';
import { inr, inrShort, fmtDate, todayISO } from '@/lib/format';
import { CustomerAvatar } from '@/components/CustomerAvatar';
import { bumpCustomerPhotoCache, cacheCustomerPhotoDataUrl } from '@/lib/customerPhoto';
import { cn } from '@/lib/utils';
import { config } from '@/lib/config';
import { validateCustomerForm, INDIAN_STATES, type FieldErrors } from '@/lib/customerValidation';
import { customerApi, type PortalLogin } from '@/services/customerApi';
import { documentApi, type DocumentType } from '@/services/documentApi';
import { ApiError } from '@/lib/api';
import {
  portalCredentialErrors,
  provisionCustomerPortalUser,
} from '@/lib/provisionCustomerPortalUser';
import { downloadCSV } from '@/lib/export';
import type { LoanType } from '@/mock/DataContext';
import { LOAN_LABELS as LOAN_TYPE_LABELS } from '@/mock/DataContext';
import { PageHeader, HeaderGhostButton, HeaderPrimaryButton } from '@/components/layout/PageHeader';
import { usePermissions } from '@/lib/permissions';
import {
  type CustomerFilters, defaultFilters, factsFor, passesFilters,
  countActive, numActive,
} from '@/lib/customerFilters';
import {
  FilterCard, SegGroup, Seg, ToggleRow, NumFilterRow, CityPill, MatchPreview, drawerSelectCls,
} from '@/components/ui/filter-kit';
import { ExpandableSearch } from '@/components/ui/expandable-search';
import {
  Plus, Eye, Pencil, Trash2, Download, Users,
  FileText, AlertTriangle, AlertCircle, Clock, IndianRupee,
  User, MapPin, ShieldCheck, Upload, SlidersHorizontal, Activity,
  CreditCard, Check, X, Car, Home, RotateCcw, ChevronLeft, ChevronRight, ChevronDown,
  Phone, ArrowUpRight, Wallet, Layers,
} from 'lucide-react';

type FormState = Partial<Customer>;
const empty: FormState = { name: '', mobile: '' };
type KycKind = 'AADHAAR' | 'PAN';

/** Loan type drives which extra documents are collected. */
type LoanTypeOption = LoanType;
const LOAN_TYPE_OPTIONS: { value: LoanTypeOption; label: string }[] = (
  Object.entries(LOAN_TYPE_LABELS) as [LoanType, string][]
).map(([value, label]) => ({ value, label }));

/** Document tiles. Aadhaar + PAN are shown for every loan type; Vehicle adds
 *  License + RC, Property adds a Property document. ALL uploads are optional —
 *  the tiles indicate what to collect, but none blocks saving a customer. */
const DOC_TILES: { type: DocumentType; label: string; icon: React.ReactNode; color: SectionColor }[] = [
  { type: 'AADHAAR', label: 'Aadhaar Card', icon: <FileText size={18} />, color: 'blue' },
  { type: 'PAN', label: 'PAN Card', icon: <CreditCard size={18} />, color: 'amber' },
  { type: 'LICENSE', label: 'Driving License', icon: <Car size={18} />, color: 'violet' },
  { type: 'RC', label: 'RC (Registration)', icon: <Car size={18} />, color: 'violet' },
  { type: 'PROPERTY', label: 'Property Document', icon: <Home size={18} />, color: 'emerald' },
  { type: 'PHOTO', label: 'Photo', icon: <User size={18} />, color: 'blue' },
  { type: 'OTHER', label: 'Other Document', icon: <FileText size={18} />, color: 'amber' },
];

/** Documents that are ALWAYS offered but never required. */
const OPTIONAL_DOCS: DocumentType[] = ['PHOTO', 'OTHER'];

/** REQUIRED document types for a loan type (drives the missing-doc validation). */
function requiredDocsForLoan(loanType?: LoanTypeOption): DocumentType[] {
  const base: DocumentType[] = ['AADHAAR', 'PAN'];
  if (loanType === 'VEHICLE') return [...base, 'LICENSE', 'RC'];
  if (loanType === 'PROPERTY') return [...base, 'PROPERTY'];
  return base;
}

/** ALL document tiles shown for a loan type = required ones + the optional PHOTO/OTHER. */
function docTilesForLoan(loanType?: LoanTypeOption): DocumentType[] {
  return [...requiredDocsForLoan(loanType), ...OPTIONAL_DOCS];
}

// Backend field names (snake_case) → form field keys (camelCase) so a
// server-side validation error highlights the right input.
const API_FIELD_MAP: Record<string, string> = {
  father_name: 'fatherName', alt_mobile: 'altMobile', date_of_birth: 'dateOfBirth',
  monthly_income: 'monthlyIncome', reference_name: 'referenceName',
  reference_mobile: 'referenceMobile', aadhaar_number: 'aadhaar', pan_number: 'pan',
};

function mapApiErrorFields(e: unknown): FieldErrors {
  if (!(e instanceof ApiError) || !e.fields) return {};
  const out: FieldErrors = {};
  for (const [k, v] of Object.entries(e.fields)) out[API_FIELD_MAP[k] ?? k] = v;
  return out;
}

function apiErrorMessage(e: unknown, fallback: string): string {
  if (e instanceof ApiError) return e.message || fallback;
  return e instanceof Error ? e.message : fallback;
}

/**
 * Map a backend CONFLICT (duplicate mobile / Aadhaar / PAN) to the specific
 * form field and a clear message. The backend reports these as a plain conflict
 * message with no field map, so we key off the message text.
 */
function conflictField(e: unknown): { field: 'mobile' | 'aadhaar' | 'pan'; message: string } | null {
  if (!(e instanceof ApiError) || e.code !== 'CONFLICT') return null;
  const m = e.message.toLowerCase();
  if (m.includes('aadhaar')) return { field: 'aadhaar', message: 'Aadhaar number already exists' };
  if (m.includes('pan')) return { field: 'pan', message: 'PAN number already exists' };
  if (m.includes('mobile')) return { field: 'mobile', message: 'Mobile number already exists' };
  return null;
}

const PAGE_SIZE_OPTIONS = [10, 25, 50];

export default function Customers() {
  const d = useData();
  const toast = useToast();
  const { canEdit } = usePermissions();
  const [q, setQ] = useState('');
  // Applied (live) filters drive the table; `draft` is edited in the drawer and
  // committed on Apply so numeric inputs don't re-filter on every keystroke.
  const [filters, setFilters] = useState<CustomerFilters>(defaultFilters);
  const [draft, setDraft] = useState<CustomerFilters>(defaultFilters);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [filterOpen, setFilterOpen] = useState(false);
  const [form, setForm] = useState<FormState | null>(null);
  const [editId, setEditId] = useState<number | null>(null);
  // In-flight flag for the save round-trip (create also uploads documents).
  const [saving, setSaving] = useState(false);
  // Delete-customer in flight (state for the spinner, ref to block a same-frame
  // second click) — the delete cascades to loans, payments and documents.
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);
  const [view, setView] = useState<Customer | null>(null);
  const [confirm, setConfirm] = useState<Customer | null>(null);
  const [kycKind, setKycKind] = useState<KycKind>('AADHAAR');
  // Loan type chosen in the form; decides which document tiles appear.
  const [loanType, setLoanType] = useState<LoanTypeOption>('DAILY_COLLECTION');
  // Files picked in the form, keyed by document type, uploaded on save.
  const [pendingDocs, setPendingDocs] = useState<Partial<Record<DocumentType, File>>>({});
  // Per-field validation errors, shown inline. Populated on save attempt and
  // cleared per-field as the user edits.
  const [errors, setErrors] = useState<FieldErrors>({});
  // Which required document tiles are missing (highlighted red on save attempt).
  const [docErrors, setDocErrors] = useState<DocumentType[]>([]);
  const [portalPassword, setPortalPassword] = useState('');
  const [portalConfirm, setPortalConfirm] = useState('');
  // API mode, edit drawer: the customer's existing portal login. undefined =
  // not checked yet (or demo mode), null = none, so one can be created here.
  const [portalLogin, setPortalLogin] = useState<PortalLogin | null | undefined>(undefined);

  const cities = useMemo(
    () => Array.from(new Set(d.customers.map((c) => c.city).filter(Boolean))).sort() as string[],
    [d.customers],
  );
  const states = useMemo(
    () => Array.from(new Set(d.customers.map((c) => c.state).filter(Boolean))).sort() as string[],
    [d.customers],
  );

  // Derived KYC state for a customer — used by both the filters and the table
  // badges so they always agree.
  const kycOf = (c: Customer): 'VERIFIED' | 'PENDING' =>
    c.hasAadhaar || c.hasPan || (c.address && c.city) ? 'VERIFIED' : 'PENDING';

  const filtered = useMemo(() => {
    const t = q.toLowerCase().trim();
    // todayISO(), never toISOString(): the latter converts to UTC, which in IST
    // (UTC+5:30) returns YESTERDAY between 00:00 and 05:29 local — so an early
    // morning overdue filter would silently omit accounts that fell due today.
    const today = todayISO();
    return d.customers.filter((c) => {
      const matchesQuery = !t
        || c.name.toLowerCase().includes(t)
        || c.mobile.includes(t)
        || c.code.toLowerCase().includes(t)
        || (c.email?.toLowerCase().includes(t) ?? false);
      if (!matchesQuery) return false;
      const facts = factsFor(c, d.loans, d.outstandingFor, kycOf(c), today, d.nextDueFor);
      return passesFilters(c, facts, filters);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.customers, d.loans, q, filters]);

  // Live count of how many customers the *draft* would match (drawer preview).
  const draftMatchCount = useMemo(() => {
    const today = todayISO(); // local date — see `filtered` above
    return d.customers.filter((c) => passesFilters(c, factsFor(c, d.loans, d.outstandingFor, kycOf(c), today, d.nextDueFor), draft)).length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [d.customers, d.loans, draft]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const rows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const activeFilterCount = countActive(filters);
  const filtersActive = !!q || activeFilterCount > 0;
  const resetFilters = () => { setQ(''); setFilters(defaultFilters()); setDraft(defaultFilters()); setPage(1); };
  // Apply the drawer draft to the live filters.
  const applyDraft = () => { setFilters(draft); setPage(1); setFilterOpen(false); };
  // Open the drawer, seeding the draft from the currently-applied filters.
  const openFilters = () => { setDraft(filters); setFilterOpen(true); };

  const openAdd = () => {
    setEditId(null);
    setKycKind('AADHAAR');
    setLoanType('DAILY_COLLECTION');
    setPendingDocs({});
    setErrors({});
    setDocErrors([]);
    setPortalPassword('');
    setPortalConfirm('');
    setPortalLogin(undefined);
    setForm({ ...empty });
  };
  const openEdit = (c: Customer) => {
    setEditId(c.id);
    setKycKind(c.hasPan && !c.hasAadhaar ? 'PAN' : 'AADHAAR');
    setLoanType('DAILY_COLLECTION');
    setPendingDocs({});
    setErrors({});
    setDocErrors([]);
    setPortalPassword('');
    setPortalConfirm('');
    setPortalLogin(undefined);
    if (config.useApi) {
      customerApi.getPortalLogin(c.id).then(setPortalLogin).catch(() => { /* section stays hidden */ });
    }
    // Never prefill raw KYC (backend only returns masked); leave blank on edit.
    setForm({ ...c, aadhaar: undefined, pan: undefined });
  };
  const set = (k: keyof Customer, v: string) => {
    const upperFields: (keyof Customer)[] = ['name', 'fatherName', 'occupation', 'city', 'referenceName'];
    const value = upperFields.includes(k) ? v.toUpperCase() : v;
    setForm((f) => ({ ...f, [k]: k === 'monthlyIncome' ? Number(value) || undefined : value }));
    // Clear this field's error as the user edits it.
    setErrors((e) => (e[k] ? { ...e, [k]: undefined } : e));
  };

  // Phone fields accept digits only, capped at 10. A live red message shows
  // while the entry is a partial (1–9 digit) number.
  const MOBILE_LABELS: Record<'mobile' | 'altMobile' | 'referenceMobile', string> = {
    mobile: 'Mobile number',
    altMobile: 'Alternate mobile',
    referenceMobile: 'Reference mobile',
  };
  const setMobile = (k: 'mobile' | 'altMobile' | 'referenceMobile', v: string) => {
    const digits = v.replace(/\D/g, '').slice(0, 10);
    setForm((f) => ({ ...f, [k]: digits }));
    setErrors((e) => ({
      ...e,
      [k]: digits.length > 0 && digits.length < 10 ? `${MOBILE_LABELS[k]} must be 10 digits` : undefined,
    }));
  };

  const readFileAsDataUrl = (file: File): Promise<{ dataUrl: string; mime: string }> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        resolve({
          dataUrl: reader.result as string,
          mime: file.type || (/\.(jpe?g|png|webp)$/i.test(file.name) ? 'image/jpeg' : 'application/octet-stream'),
        });
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });

  // Upload every file the user picked (API → backend; demo → DataContext documents).
  const uploadPendingDocs = async (customerId: number) => {
    let hadPhoto = false;
    for (const type of docTilesForLoan(loanType)) {
      const file = pendingDocs[type];
      if (!file) continue;
      if (type === 'PHOTO') hadPhoto = true;
      try {
        const encoded = type === 'PHOTO' ? await readFileAsDataUrl(file) : null;
        if (encoded?.dataUrl.startsWith('data:image/')) {
          cacheCustomerPhotoDataUrl(customerId, encoded.dataUrl);
        }
        if (config.useApi) {
          await documentApi.upload(customerId, type, file);
        } else {
          const { dataUrl, mime } = encoded ?? await readFileAsDataUrl(file);
          d.addDocument({
            customerId,
            type,
            fileName: file.name,
            size: `${(file.size / 1024 / 1024).toFixed(2)} MB`,
            dataUrl,
            mime,
            date: todayISO(),
          });
        }
      } catch {
        toast(`Failed to upload ${type} document`, 'error');
      }
    }
    if (hadPhoto || config.useApi) bumpCustomerPhotoCache();
    setPendingDocs({});
  };

  // DOUBLE-SUBMIT GUARD: `saveInner` has many early-return paths, so the
  // in-flight flag is released in a single finally around the whole body rather
  // than at each exit. Without it, a second click during the create round-trip
  // (which also uploads KYC documents) can create a duplicate customer.
  const save = async () => {
    if (saving) return;
    setSaving(true);
    try { await saveInner(); } finally { setSaving(false); }
  };
  const saveInner = async () => {
    if (!form) return;
    // Only send the KYC field the user is currently entering; clear the other
    // so a stale value from a toggle switch isn't submitted.
    const payload: FormState = {
      ...form,
      aadhaar: kycKind === 'AADHAAR' ? form.aadhaar : undefined,
      pan: kycKind === 'PAN' ? form.pan : undefined,
    };

    // Full client-side validation (mirrors the backend). On edit, KYC may be
    // left blank to keep the existing value, so relax the required-KYC rule.
    const hasKyc = !!editId && (!!form.hasAadhaar || !!form.hasPan);
    const found = validateCustomerForm(payload, { hasKyc });

    // Documents are OPTIONAL — no upload blocks saving a customer. The tiles
    // still show which documents are EXPECTED for the chosen loan type (see
    // requiredDocsForLoan), so the operator knows what to collect, but a
    // customer can be created now and their paperwork attached later.
    //
    // Deliberately kept as an empty list rather than deleting the check, so the
    // error plumbing below stays intact if the rule is ever reinstated.
    const missingDocs: DocumentType[] = [];

    if (Object.keys(found).length > 0 || missingDocs.length > 0) {
      setErrors(found);
      setDocErrors(missingDocs);
      toast(
        missingDocs.length > 0 && Object.keys(found).length === 0
          ? 'Please upload all required documents'
          : 'Please fix the highlighted fields',
        'error',
      );
      return;
    }
    const emailForPortal = (payload.email ?? '').trim();
    // On add, an email means a portal login (password required). On edit (API
    // mode, customer without a login) it is optional: only when a password is typed.
    const wantsPortal = !!emailForPortal && (
      !editId || (portalLogin === null && !!(portalPassword || portalConfirm))
    );
    const portalErrors = wantsPortal
      ? portalCredentialErrors(emailForPortal, portalPassword, portalConfirm)
      : {};
    if (Object.keys(portalErrors).length > 0) {
      setErrors((prev) => ({ ...prev, ...portalErrors }));
      toast('Set a portal password for this email', 'error');
      return;
    }

    setErrors({});
    setDocErrors([]);

    // true = created, false = failed (toast shown), undefined = not requested.
    const attachPortalLogin = async (created: Customer): Promise<boolean | undefined> => {
      if (!wantsPortal || !portalPassword) return undefined;
      if (config.useApi) {
        try {
          await customerApi.createPortalLogin(created.id, emailForPortal, portalPassword);
          return true;
        } catch (e) {
          toast(`Portal login not created: ${apiErrorMessage(e, 'please try again')}. Edit the customer to retry.`, 'error');
          return false;
        }
      }
      try {
        provisionCustomerPortalUser({
          customerId: created.id,
          email: emailForPortal,
          fullName: created.name,
          password: portalPassword,
        });
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Portal login could not be created', 'error');
        return false;
      }
      return true;
    };

    // UI guard: block a mobile number that already belongs to another customer,
    // with an instant, clear message. The backend still enforces uniqueness.
    const enteredMobile = (payload.mobile ?? '').replace(/\D/g, '');
    if (
      enteredMobile.length === 10 &&
      d.customers.some((c) => c.mobile.replace(/\D/g, '') === enteredMobile && c.id !== editId)
    ) {
      setErrors((e) => ({ ...e, mobile: 'Mobile number already exists' }));
      toast('Mobile number already exists', 'error');
      return;
    }

    if (editId && config.useApi) {
      // Update via API and await it so failures surface (no false success).
      try {
        const updated = await customerApi.update(editId, payload);
        await uploadPendingDocs(editId);
        d.updateCustomerRecord(updated); // reflect the authoritative record
        const portalOk = await attachPortalLogin(updated);
        if (portalOk !== false) toast(portalOk ? 'Customer updated · portal login created' : 'Customer updated');
      } catch (e) {
        const conflict = conflictField(e);
        if (conflict) {
          setErrors((prev) => ({ ...prev, [conflict.field]: conflict.message }));
          toast(conflict.message, 'error');
          return;
        }
        setErrors(mapApiErrorFields(e));
        toast(apiErrorMessage(e, 'Failed to update customer'), 'error');
        return;
      }
    } else if (editId) {
      d.updateCustomer(editId, payload);
      await uploadPendingDocs(editId);
      toast('Customer updated');
    } else if (config.useApi) {
      // Create via API so we get the new ID, then attach documents to it.
      try {
        const created = await customerApi.create(payload);
        await uploadPendingDocs(created.id);
        d.addCustomerRecord(created); // reflect in list without a refetch
        const portalOk = await attachPortalLogin(created);
        toast(portalOk === false ? 'Customer added (portal login failed)' : portalOk ? 'Customer added · portal login created' : 'Customer added');
      } catch (e) {
        const conflict = conflictField(e);
        if (conflict) {
          setErrors((prev) => ({ ...prev, [conflict.field]: conflict.message }));
          toast(conflict.message, 'error');
          return;
        }
        setErrors(mapApiErrorFields(e));
        toast(apiErrorMessage(e, 'Failed to add customer'), 'error');
        return;
      }
    } else {
      const created = d.addCustomer(payload as Omit<Customer, 'id' | 'code' | 'createdAt'>);
      if (created) {
        await uploadPendingDocs(created.id);
        const portalOk = await attachPortalLogin(created);
        toast(portalOk === false ? 'Customer added (portal login failed)' : portalOk ? 'Customer added · portal login created' : 'Customer added');
      } else {
        toast('Customer added');
      }
    }
    setPortalPassword('');
    setPortalConfirm('');
    setForm(null);
  };

  const loansOf = (id: number) => d.loans.filter((l) => l.customerId === id);
  const today = todayISO(); // local date — never toISOString() (UTC shifts the day)
  // Live overdue — same rule as Collections/Dashboard (amount-based next due),
  // not the stored loan.nextDueDate which stays frozen after payments.
  const loanIsOverdue = (l: (typeof d.loans)[number]) => {
    if (l.status !== 'ACTIVE' || d.outstandingFor(l) <= 0) return false;
    const nd = d.nextDueFor(l);
    return !!nd && nd < today;
  };
  const customerIsOverdue = (cLoans: typeof d.loans) => cLoans.some(loanIsOverdue);

  const handleExport = () => {
    const headers = [
      'Customer Code', 'Name', 'Mobile', 'Alt. Mobile', 'City', 'State',
      'Occupation', 'Monthly Income', 'KYC', 'Active Loans', 'Outstanding', 'Status', 'Since',
    ];

    const rows = filtered.map((c) => {
      const cLoans = loansOf(c.id);
      const activeCount = cLoans.filter((l) => l.status === 'ACTIVE').length;
      const outstanding = cLoans.reduce((s, l) => s + d.outstandingFor(l), 0);
      const kyc = kycOf(c);

      const hasOverdue = customerIsOverdue(cLoans);

      const status = hasOverdue
        ? 'Overdue'
        : activeCount > 0
          ? 'Active'
          : 'Inactive';

      return [
        c.code,
        c.name,
        c.mobile,
        c.altMobile || '',
        c.city || '',
        c.state || '',
        c.occupation || '',
        c.monthlyIncome ?? '',
        kyc === 'VERIFIED' ? 'Verified' : 'Pending',
        activeCount,
        outstanding,
        status,
        c.createdAt,
      ];
    });

    const stamp = today;
    downloadCSV(headers, rows, `Customers_Export_${stamp}.csv`);
  };
  const totalCustomers = d.customers.length;
  const activeCustomers = d.customers.filter((c) => loansOf(c.id).some((l) => l.status === 'ACTIVE')).length;
  const totalOutstanding = d.loans.reduce((sum, l) => sum + d.outstandingFor(l), 0);

  const overdueCustomers = d.customers.filter((c) => customerIsOverdue(loansOf(c.id)));

  // Customers awaiting KYC — drives the "pending KYC" meta chip.
  const pendingKycCustomers = d.customers.filter((c) => kycOf(c) === 'PENDING');

  return (
    // Full-height column: dark header (full-bleed) + padded, scroll-managed body.
    <div className="flex min-h-full min-w-0 w-full flex-col">
      {/* Dark page header */}
      <PageHeader
        icon={<Users size={20} />}
        title="Customers"
        subtitle="Manage profiles, KYC and loan accounts"
        actions={
          <>
            <HeaderGhostButton icon={<Download size={14} />} onClick={handleExport}>Export</HeaderGhostButton>
            {canEdit('Customers') && <HeaderPrimaryButton beam icon={<Plus size={14} />} onClick={openAdd}>Add customer</HeaderPrimaryButton>}
          </>
        }
      />

      {/* Body — subtle ambient mesh canvas for glassmorphism */}
      <div className="page-content-shell relative isolate flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-x-clip">
        {/* Soft ambient orbs — subtle depth behind glass without hurting scan speed */}
        <div className="pointer-events-none absolute inset-0 -z-10 overflow-hidden" aria-hidden>
          <div className="absolute -top-24 left-[8%] h-72 w-72 rounded-full bg-[#6D4AFF]/[.06] blur-3xl dark:bg-[#6D4AFF]/[.12]" />
          <div className="absolute top-1/3 right-[6%] h-80 w-80 rounded-full bg-emerald-500/[.045] blur-3xl dark:bg-emerald-500/[.07]" />
          <div className="absolute bottom-0 left-1/3 h-64 w-64 rounded-full bg-blue-500/[.045] blur-3xl dark:bg-blue-500/[.08]" />
        </div>

        {/* Interactive Glass KPI Strip — every tile is real data & clickable to filter */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <GlassKpiTile
            label="Total Customers"
            value={String(totalCustomers)}
            hint={`${filtered.length} shown`}
            icon={<Users size={16} />}
            tone="primary"
            active={!filtersActive}
            delay={0}
            onClick={resetFilters}
          />
          <GlassKpiTile
            label="Active Accounts"
            value={String(activeCustomers)}
            hint={totalCustomers > 0 ? `${Math.round((activeCustomers / totalCustomers) * 100)}% of base` : 'No accounts'}
            icon={<Activity size={16} />}
            tone="success"
            active={filters.status === 'ACTIVE' && !filters.overdueOnly}
            delay={0.05}
            onClick={() => {
              setFilters((f) => ({
                ...f,
                status: f.status === 'ACTIVE' ? '' : 'ACTIVE',
                overdueOnly: false,
              }));
              setPage(1);
            }}
          />
          <GlassKpiTile
            label="Total Outstanding"
            value={inrShort(totalOutstanding)}
            hint={totalOutstanding > 0 ? inr(totalOutstanding) : 'All settled'}
            icon={<IndianRupee size={16} />}
            tone="neutral"
            delay={0.1}
          />
          <GlassKpiTile
            label={overdueCustomers.length > 0 ? 'Overdue Accounts' : 'Pending KYC'}
            value={String(overdueCustomers.length > 0 ? overdueCustomers.length : pendingKycCustomers.length)}
            hint={
              overdueCustomers.length > 0 && pendingKycCustomers.length > 0
                ? `${pendingKycCustomers.length} pending KYC`
                : overdueCustomers.length > 0
                  ? 'Needs follow-up'
                  : pendingKycCustomers.length > 0
                    ? 'Awaiting verification'
                    : 'All accounts healthy'
            }
            icon={overdueCustomers.length > 0 ? <AlertCircle size={16} /> : <Clock size={16} />}
            tone={overdueCustomers.length > 0 ? 'danger' : pendingKycCustomers.length > 0 ? 'warning' : 'success'}
            active={overdueCustomers.length > 0 ? filters.overdueOnly : filters.kyc === 'PENDING'}
            delay={0.15}
            onClick={() => {
              if (overdueCustomers.length > 0) {
                setFilters((f) => ({ ...f, overdueOnly: !f.overdueOnly }));
              } else if (pendingKycCustomers.length > 0) {
                setFilters((f) => ({ ...f, kyc: f.kyc === 'PENDING' ? '' : 'PENDING' }));
              }
              setPage(1);
            }}
          />
        </div>

        {/* Frosted Glass Command Toolbar — always-ready search + quick pills + Filters drawer */}
        <div className="flex w-full min-w-0 flex-col gap-3 rounded-2xl border border-slate-200/70 bg-surface/75 p-3 shadow-[0_8px_30px_-16px_rgba(15,23,42,0.12)] backdrop-blur-xl dark:border-white/[.08] dark:bg-surface/60 dark:shadow-[0_12px_36px_-18px_rgba(0,0,0,0.65)] lg:flex-row lg:items-center lg:gap-3">
          <ExpandableSearch
            value={q}
            onChange={(v) => { setQ(v); setPage(1); }}
            onClear={() => setPage(1)}
            onEscape={() => setPage(1)}
            size="md"
            expandedClassName="w-[min(100%,18rem)] sm:w-72"
            placeholder="Name, code, mobile…"
            ariaLabel="Search customers by name, code, mobile or email"
            inputClassName="text-[13.5px]"
          />

          {/* Quick segment pills + Filters — stays compact; search expands beside, not over, this row */}
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 lg:justify-end">
            <div className="flex items-center gap-1 rounded-xl border border-slate-200/70 bg-surface2/70 p-1 dark:border-white/[.07] dark:bg-white/[.03]">
              <QuickFilterPill
                active={!filters.status && !filters.overdueOnly && !filters.kyc}
                onClick={() => {
                  setFilters((f) => ({ ...f, status: '', overdueOnly: false, kyc: '' }));
                  setPage(1);
                }}
              >
                All
              </QuickFilterPill>
              <QuickFilterPill
                active={filters.status === 'ACTIVE' && !filters.overdueOnly}
                tone="success"
                onClick={() => {
                  setFilters((f) => ({
                    ...f,
                    status: f.status === 'ACTIVE' ? '' : 'ACTIVE',
                    overdueOnly: false,
                  }));
                  setPage(1);
                }}
              >
                Active
              </QuickFilterPill>
              <QuickFilterPill
                active={filters.overdueOnly}
                tone="danger"
                count={overdueCustomers.length}
                onClick={() => {
                  setFilters((f) => ({ ...f, overdueOnly: !f.overdueOnly }));
                  setPage(1);
                }}
              >
                Overdue
              </QuickFilterPill>
              <QuickFilterPill
                active={filters.kyc === 'PENDING'}
                tone="warning"
                count={pendingKycCustomers.length}
                onClick={() => {
                  setFilters((f) => ({ ...f, kyc: f.kyc === 'PENDING' ? '' : 'PENDING' }));
                  setPage(1);
                }}
              >
                Pending KYC
              </QuickFilterPill>
            </div>

            <button
              type="button"
              onClick={openFilters}
              className={cn(
                'relative inline-flex h-10 items-center gap-2 rounded-xl border px-3.5 text-[13px] font-semibold transition-all',
                activeFilterCount > 0
                  ? 'border-primary/40 bg-primary/10 text-primary shadow-sm dark:border-primary/40 dark:bg-primary/15 dark:text-blue-300'
                  : 'border-slate-200/80 bg-surface/90 text-ink/85 hover:border-slate-300 hover:bg-surface dark:border-white/[.08] dark:bg-white/[.04] dark:hover:bg-white/[.08]',
              )}
            >
              <SlidersHorizontal size={15} />
              <span>Filters</span>
              {activeFilterCount > 0 && (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-bold text-white">
                  {activeFilterCount}
                </span>
              )}
            </button>

            {filtersActive && (
              <button
                type="button"
                onClick={resetFilters}
                title="Reset all filters"
                className="grid h-10 w-10 place-items-center rounded-xl border border-slate-200/80 bg-surface/90 text-muted transition-colors hover:border-slate-300 hover:text-ink dark:border-white/[.08] dark:bg-white/[.04] dark:hover:bg-white/[.08]"
              >
                <RotateCcw size={15} />
              </button>
            )}
          </div>
        </div>

        {/* Customer register — premium glassmorphic cards at every breakpoint */}
        <div className="flex min-h-0 flex-1 flex-col gap-4">
          {rows.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-3xl border border-slate-200/75 bg-surface/75 px-6 py-20 text-center shadow-card backdrop-blur-xl dark:border-white/[.08] dark:bg-surface/60">
              <div className="mb-4 grid h-16 w-16 place-items-center rounded-2xl border border-primary/20 bg-gradient-to-br from-primary/15 to-blue-400/10 text-primary shadow-soft">
                <Users size={28} />
              </div>
              <h3 className="font-display text-lg font-bold tracking-tight text-ink">
                {filtersActive ? 'No matching customers' : 'No customers yet'}
              </h3>
              <p className="mt-1.5 max-w-sm text-sm text-muted">
                {filtersActive
                  ? 'Try adjusting your search query or clearing active filters to see more profiles.'
                  : 'Add your first borrower profile to start managing KYC and loan accounts.'}
              </p>
              <div className="mt-6 flex items-center gap-2.5">
                {filtersActive && (
                  <Button variant="ghost" onClick={resetFilters} className="!min-h-[42px]">
                    <RotateCcw size={15} /> Reset filters
                  </Button>
                )}
                {!filtersActive && canEdit('Customers') && (
                  <Button onClick={openAdd} className="!min-h-[44px]">
                    <Plus size={16} /> Add first customer
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <div className="min-h-0 flex-1 overflow-y-auto pb-2 pt-1 pr-0.5">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 [&>*]:min-w-0">
                <AnimatePresence mode="popLayout">
                  {rows.map((c, idx) => {
                    const cLoans = loansOf(c.id);
                    const activeLoans = cLoans.filter((l) => l.status === 'ACTIVE');
                    const outstanding = cLoans.reduce((s, l) => s + d.outstandingFor(l), 0);
                    const given = cLoans.reduce((s, l) => s + cashDisbursedFor(l), 0);
                    const hasOverdue = customerIsOverdue(cLoans);
                    const activeLoan = cLoans.some((l) => l.status === 'ACTIVE');
                    return (
                      <CustomerCard
                        key={c.id}
                        customer={c}
                        outstanding={outstanding}
                        given={given}
                        loanCount={cLoans.length}
                        activeLoanCount={activeLoans.length}
                        kyc={kycOf(c)}
                        hasOverdue={hasOverdue}
                        activeLoan={activeLoan}
                        delay={Math.min(idx, 8) * 40}
                        canEdit={canEdit('Customers')}
                        onView={() => setView(c)}
                        onEdit={() => openEdit(c)}
                        onDelete={() => setConfirm(c)}
                      />
                    );
                  })}
                </AnimatePresence>
              </div>
            </div>
          )}

          {filtered.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/70 bg-surface/75 px-5 py-3.5 shadow-sm backdrop-blur-xl dark:border-white/[.08] dark:bg-surface/60">
              <p className="text-[13.5px] text-muted">
                Showing <span className="font-semibold tabular-nums text-ink">{(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, filtered.length)}</span> of{' '}
                <span className="font-semibold tabular-nums text-ink">{filtered.length}</span> customers
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                  className="grid h-9 w-9 place-items-center rounded-xl border border-slate-200/80 bg-surface/90 text-muted transition-colors hover:bg-surface2 hover:text-ink disabled:opacity-40 dark:border-white/10 dark:bg-white/[.05] dark:hover:bg-white/10"
                >
                  <ChevronLeft size={16} />
                </button>
                {pageNumbers(currentPage, totalPages).map((p, idx) =>
                  p === '…' ? (
                    <span key={`e${idx}`} className="px-1 text-muted">…</span>
                  ) : (
                    <button
                      type="button"
                      key={p}
                      onClick={() => setPage(p as number)}
                      className={cn(
                        'grid h-9 min-w-9 place-items-center rounded-xl px-2.5 text-[13.5px] font-semibold tabular-nums transition-all',
                        p === currentPage
                          ? 'bg-primary text-white shadow-sm shadow-primary/30'
                          : 'border border-slate-200/80 bg-surface/90 text-ink/75 hover:bg-surface2 dark:border-white/10 dark:bg-white/[.05] dark:hover:bg-white/10',
                      )}
                    >
                      {p}
                    </button>
                  ),
                )}
                <button
                  type="button"
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={currentPage === totalPages}
                  className="grid h-9 w-9 place-items-center rounded-xl border border-slate-200/80 bg-surface/90 text-muted transition-colors hover:bg-surface2 hover:text-ink disabled:opacity-40 dark:border-white/10 dark:bg-white/[.05] dark:hover:bg-white/10"
                >
                  <ChevronRight size={16} />
                </button>
                <div className="relative ml-1">
                  <select
                    value={pageSize}
                    onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
                    className="h-9 appearance-none rounded-xl border border-slate-200/80 bg-surface/90 pl-3 pr-8 text-[13px] font-medium text-muted outline-none [color-scheme:light] dark:border-white/10 dark:bg-white/[.05] dark:[color-scheme:dark]"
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
      </div>

      {/* Add / Edit — right-side slide-over */}
      <Drawer
        open={!!form}
        onClose={() => { setPortalPassword(''); setPortalConfirm(''); setForm(null); }}
        width="xl"
        icon={<User size={18} />}
        title={editId ? 'Edit Customer' : 'Add New Customer'}
        subtitle="Enter customer details and KYC information"
        closeOnScrimClick={false}
        footer={
          <>
            <Button variant="ghost" onClick={() => setForm(null)} disabled={saving}>Cancel</Button>
            <Button onClick={save} loading={saving}>{editId ? 'Save Changes' : 'Save Customer'}</Button>
          </>
        }
      >
        {form && (
          <div className="space-y-8">
            {/* Personal Information */}
            <section>
              <SectionHeader icon={<User size={16} />} title="Personal Information" color="blue" />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input label="Full Name *" placeholder="Enter full name" value={form.name ?? ''} onChange={(e) => set('name', e.target.value)} error={errors.name} />
                <Input label="Father's Name" placeholder="Enter father's name" value={form.fatherName ?? ''} onChange={(e) => set('fatherName', e.target.value)} error={errors.fatherName} />
                <Input label="Mobile Number *" placeholder="Enter mobile number" inputMode="numeric" maxLength={10} value={form.mobile ?? ''} onChange={(e) => setMobile('mobile', e.target.value)} error={errors.mobile} />
                <Input label="Alternate Mobile" placeholder="Enter alternate number" inputMode="numeric" maxLength={10} value={form.altMobile ?? ''} onChange={(e) => setMobile('altMobile', e.target.value)} error={errors.altMobile} />
                <Input label="Email" type="email" placeholder="Enter email address" value={form.email ?? ''} onChange={(e) => set('email', e.target.value)} error={errors.email} />
                {editId && portalLogin && (
                  <div className="sm:col-span-2 flex items-center gap-3 rounded-card border border-success/25 bg-success/5 px-4 py-3 dark:border-success/30 dark:bg-success/10">
                    <ShieldCheck size={16} className="shrink-0 text-success" aria-hidden="true" />
                    <p className="text-[12px] text-muted">
                      Portal login active for <span className="font-medium text-ink">{portalLogin.email}</span>
                    </p>
                  </div>
                )}
                {(!editId || portalLogin === null) && (form.email ?? '').trim() && (
                  <div className="sm:col-span-2 rounded-card border border-primary/20 bg-primary/5 p-4 dark:border-primary/30 dark:bg-primary/10">
                    <p className="text-[13px] font-semibold text-ink">Customer portal login</p>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {editId
                        ? 'This customer has no portal login yet. Set a password to let them sign in with this email (optional).'
                        : <>Lets the borrower sign in with this email to see their loans and payments{config.useApi ? '' : <> (creates a Settings → Users entry with role <span className="font-medium text-ink">Customer portal</span>)</>}.</>}
                    </p>
                    <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <Input
                        label={editId ? 'Portal password' : 'Portal password *'}
                        placeholder="At least 8 characters"
                        revealPassword
                        value={portalPassword}
                        onChange={(e) => {
                          setPortalPassword(e.target.value);
                          setErrors((prev) => ({ ...prev, portalPassword: undefined, portalConfirm: undefined }));
                        }}
                        error={errors.portalPassword}
                        autoComplete="new-password"
                      />
                      <Input
                        label={editId ? 'Confirm password' : 'Confirm password *'}
                        placeholder="Re-enter password"
                        revealPassword
                        value={portalConfirm}
                        onChange={(e) => {
                          setPortalConfirm(e.target.value);
                          setErrors((prev) => ({ ...prev, portalConfirm: undefined }));
                        }}
                        error={errors.portalConfirm}
                        autoComplete="new-password"
                      />
                    </div>
                  </div>
                )}
                <Input label="Occupation" placeholder="Enter occupation" value={form.occupation ?? ''} onChange={(e) => set('occupation', e.target.value)} error={errors.occupation} />
                <Input label="Monthly Income" type="number" placeholder="Enter monthly income" value={form.monthlyIncome ?? ''} onChange={(e) => set('monthlyIncome', e.target.value)} error={errors.monthlyIncome} />
                <DatePicker label="Date of Birth" value={form.dateOfBirth ?? ''} onChange={(e) => set('dateOfBirth', e.target.value)} error={errors.dateOfBirth} />
              </div>
            </section>

            {/* Address Information */}
            <section>
              <SectionHeader icon={<MapPin size={16} />} title="Address Information" color="violet" />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2"><Input label="Address *" placeholder="Enter complete address" value={form.address ?? ''} onChange={(e) => set('address', e.target.value)} error={errors.address} /></div>
                <Input label="City *" placeholder="Enter city" value={form.city ?? ''} onChange={(e) => set('city', e.target.value)} error={errors.city} />
                <div>
                  <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-muted">State *</span>
                  <select
                    value={form.state ?? ''}
                    onChange={(e) => set('state', e.target.value)}
                    className={`w-full rounded-xl border bg-white dark:bg-surface px-3 py-2.5 text-sm outline-none cursor-pointer transition-shadow focus:ring-4 ${
                      errors.state
                        ? 'border-danger focus:border-danger focus:ring-danger/10'
                        : 'border-slate-200 dark:border-white/[.08] focus:border-primary focus:ring-primary/10'
                    }`}
                  >
                    <option value="" disabled>Select state</option>
                    {INDIAN_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                  {errors.state && <span className="mt-1 block text-xs font-medium text-danger">{errors.state}</span>}
                </div>
                <Input label="Pincode *" placeholder="Enter pincode" value={form.pincode ?? ''} onChange={(e) => set('pincode', e.target.value)} error={errors.pincode} />
                <Input label="Reference Name" placeholder="Enter reference name" value={form.referenceName ?? ''} onChange={(e) => set('referenceName', e.target.value)} error={errors.referenceName} />
                <Input label="Reference Mobile" placeholder="Enter reference mobile" inputMode="numeric" maxLength={10} value={form.referenceMobile ?? ''} onChange={(e) => setMobile('referenceMobile', e.target.value)} error={errors.referenceMobile} />
              </div>
            </section>

            {/* KYC Information */}
            <section>
              <SectionHeader icon={<ShieldCheck size={16} />} title="KYC Information" color="emerald" />

              {/* Loan type first — it drives which documents are required below */}
              <div className="mb-5">
                <Select
                  label="Expected loan product (documents only)"
                  value={loanType}
                  onChange={(e) => { setLoanType(e.target.value as LoanTypeOption); setDocErrors([]); }}
                  options={LOAN_TYPE_OPTIONS}
                />
                <p className="mt-1.5 text-xs text-muted">
                  Chooses which KYC documents to collect here. This does <strong className="font-semibold text-ink/80">not</strong> create a loan — open{' '}
                  <span className="font-semibold text-ink/80">Loans → New loan</span> after the customer is saved.
                  {loanType === 'VEHICLE'
                    ? ' Vehicle files also include Driving License and RC.'
                    : loanType === 'PROPERTY'
                      ? ' Property files also include a Property document.'
                      : ' Aadhaar and PAN apply to all products.'}
                </p>
              </div>

              {/* Aadhaar / PAN toggle */}
              <div className="mb-4 flex gap-6">
                {(['AADHAAR', 'PAN'] as KycKind[]).map((kind) => (
                  <label key={kind} className="flex cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="kycKind"
                      checked={kycKind === kind}
                      onChange={() => setKycKind(kind)}
                      className="h-4 w-4 text-primary focus:ring-primary"
                    />
                    <span className="font-medium">{kind === 'AADHAAR' ? 'Aadhaar Card' : 'PAN Card'}</span>
                  </label>
                ))}
              </div>

              {kycKind === 'AADHAAR' ? (
                <Input
                  label="Aadhaar Number"
                  placeholder="XXXX XXXX XXXX"
                  value={form.aadhaar ?? ''}
                  onChange={(e) => set('aadhaar', e.target.value.replace(/\D/g, '').slice(0, 12))}
                  error={errors.aadhaar}
                />
              ) : (
                <Input
                  label="PAN Number"
                  placeholder="ABCDE1234F"
                  value={form.pan ?? ''}
                  onChange={(e) => set('pan', e.target.value.toUpperCase().slice(0, 10))}
                  error={errors.pan}
                />
              )}
              {editId && (
                <p className="mt-2 text-xs text-muted">
                  {kycKind === 'AADHAAR'
                    ? (form.hasAadhaar ? `On file: ${form.aadhaarMasked}. Leave blank to keep unchanged.` : 'No Aadhaar on file yet.')
                    : (form.hasPan ? `On file: ${form.panMasked}. Leave blank to keep unchanged.` : 'No PAN on file yet.')}
                </p>
              )}

              {/* Document uploads — required docs per loan type + optional Photo/Other */}
              <div className="mt-6">
                <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Upload Documents</div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {DOC_TILES.filter((t) => docTilesForLoan(loanType).includes(t.type)).map((tile) => (
                    <UploadTile
                      key={tile.type}
                      label={tile.label}
                      icon={tile.icon}
                      color={tile.color}
                      file={pendingDocs[tile.type] ?? null}
                      missing={docErrors.includes(tile.type)}
                      optional={OPTIONAL_DOCS.includes(tile.type)}
                      onPick={(f) => {
                        setPendingDocs((p) => {
                          const next = { ...p };
                          if (f) next[tile.type] = f;
                          else delete next[tile.type];
                          return next;
                        });
                        setDocErrors((prev) => prev.filter((t) => t !== tile.type));
                      }}
                    />
                  ))}
                </div>
                <p className="mt-2 text-xs text-muted">
                  {editId
                    ? 'Upload to add or replace a document. Photo and Other are optional. JPEG, PNG, WebP or PDF, up to 5 MB each.'
                    : 'Aadhaar/PAN (and loan-specific docs) are required; Photo and Other are optional. JPEG, PNG, WebP or PDF, up to 5 MB each.'}
                </p>
              </div>
            </section>
          </div>
        )}
      </Drawer>

      {/* Filters — rich right-side slide-over (draft, applied on button) */}
      <Drawer
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        width="md"
        icon={<SlidersHorizontal size={18} />}
        title="Filter customers"
        subtitle="Combine account, portfolio and profile criteria"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDraft(defaultFilters())}>Clear all</Button>
            <Button onClick={applyDraft}>Apply filters</Button>
          </>
        }
      >
        <div className="space-y-5">
          {/* Sticky live match preview with ratio bar */}
          <MatchPreview
            matched={draftMatchCount}
            total={d.customers.length}
            activeCount={countActive(draft)}
            itemLabel="customers"
            onClear={() => setDraft(defaultFilters())}
          />

          {/* ── Portfolio ── */}
          <FilterCard icon={<IndianRupee size={16} />} title="Portfolio" color="violet" active={numActive(draft.outstanding) || numActive(draft.loanCount) || draft.loanTypes.length > 0}>
            <div className="space-y-3">
              <NumFilterRow label="Total outstanding" unit="₹" value={draft.outstanding} onChange={(outstanding) => setDraft({ ...draft, outstanding })} />
              <NumFilterRow label="Number of loans" value={draft.loanCount} onChange={(loanCount) => setDraft({ ...draft, loanCount })} />
            </div>
            <div className="mt-4">
              <div className="mb-2 text-[12px] font-semibold text-muted">Holds loan type</div>
              <div className="flex flex-wrap gap-2">
                {LOAN_TYPE_OPTIONS.map((opt) => {
                  const on = draft.loanTypes.includes(opt.value);
                  return (
                    <CityPill
                      key={opt.value}
                      active={on}
                      onClick={() =>
                        setDraft({
                          ...draft,
                          loanTypes: on ? draft.loanTypes.filter((t) => t !== opt.value) : [...draft.loanTypes, opt.value],
                        })
                      }
                    >
                      {opt.label}
                    </CityPill>
                  );
                })}
              </div>
            </div>
          </FilterCard>

          {/* ── Account & KYC ── */}
          <FilterCard icon={<ShieldCheck size={16} />} title="Account & KYC" color="emerald" active={!!draft.status || !!draft.kyc || draft.overdueOnly}>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-2 flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wide text-muted">
                  <Activity size={13} className="text-blue-500" /> Account
                </div>
                <SegGroup>
                  <Seg active={draft.status === ''} onClick={() => setDraft({ ...draft, status: '' })}>All</Seg>
                  <Seg active={draft.status === 'ACTIVE'} onClick={() => setDraft({ ...draft, status: 'ACTIVE' })} tone="emerald">Active</Seg>
                  <Seg active={draft.status === 'INACTIVE'} onClick={() => setDraft({ ...draft, status: 'INACTIVE' })}>Inactive</Seg>
                </SegGroup>
              </div>
              <div>
                <div className="mb-2 flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-wide text-muted">
                  <ShieldCheck size={13} className="text-emerald-500" /> KYC
                </div>
                <SegGroup>
                  <Seg active={draft.kyc === ''} onClick={() => setDraft({ ...draft, kyc: '' })}>All</Seg>
                  <Seg active={draft.kyc === 'VERIFIED'} onClick={() => setDraft({ ...draft, kyc: 'VERIFIED' })} tone="emerald">Verified</Seg>
                  <Seg active={draft.kyc === 'PENDING'} onClick={() => setDraft({ ...draft, kyc: 'PENDING' })} tone="amber">Pending</Seg>
                </SegGroup>
              </div>
            </div>
            <ToggleRow
              active={draft.overdueOnly}
              onToggle={() => setDraft({ ...draft, overdueOnly: !draft.overdueOnly })}
              icon={<AlertTriangle size={16} />}
              label="Overdue only"
              hint="Customers with at least one past-due loan"
              tone="danger"
            />
          </FilterCard>

          {/* ── Profile ── */}
          <FilterCard icon={<User size={16} />} title="Profile" color="blue" active={numActive(draft.income) || !!draft.city || !!draft.state || !!draft.occupation.trim()}>
            <NumFilterRow label="Monthly income" unit="₹" value={draft.income} onChange={(income) => setDraft({ ...draft, income })} />
            <div className="mt-3.5 grid grid-cols-2 gap-3">
              <div>
                <div className="mb-1.5 text-[12px] font-semibold text-muted">City</div>
                <select value={draft.city} onChange={(e) => setDraft({ ...draft, city: e.target.value })} className={drawerSelectCls + ' w-full'}>
                  <option value="">Any city</option>
                  {cities.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <div className="mb-1.5 text-[12px] font-semibold text-muted">State</div>
                <select value={draft.state} onChange={(e) => setDraft({ ...draft, state: e.target.value })} className={drawerSelectCls + ' w-full'}>
                  <option value="">Any state</option>
                  {states.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
            </div>
            <div className="mt-3.5">
              <div className="mb-1.5 text-[12px] font-semibold text-muted">Occupation contains</div>
              <input
                value={draft.occupation}
                onChange={(e) => setDraft({ ...draft, occupation: e.target.value })}
                placeholder="e.g. Driver, Business…"
                className={drawerSelectCls + ' w-full'}
              />
            </div>
          </FilterCard>
        </div>
      </Drawer>

      {/* View detail */}
      <Dialog open={!!view} onClose={() => setView(null)} title={view?.name ?? ''} subtitle={view?.code} wide>
        {view && (() => {
          const viewLoans = loansOf(view.id);
          const activeLoans = viewLoans.filter((l) => l.status === 'ACTIVE');
          const viewOutstanding = viewLoans.reduce((s, l) => s + d.outstandingFor(l), 0);
          const viewGiven = viewLoans.reduce((s, l) => s + cashDisbursedFor(l), 0);
          const viewOverdue = customerIsOverdue(viewLoans);
          return (
            <div className="space-y-5">
              {/* Frosted summary hero inside detail modal */}
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200/70 bg-surface2/80 p-4 backdrop-blur-md dark:border-white/[.08] dark:bg-white/[.03]">
                <div className="flex items-center gap-3.5">
                  <CustomerAvatar
                    customerId={view.id}
                    name={view.name}
                    className="h-12 w-12 rounded-2xl text-[14px] ring-2 ring-white/70 shadow-sm dark:ring-white/10"
                  />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge overdue={viewOverdue} active={activeLoans.length > 0} />
                      <KycBadge status={kycOf(view)} />
                    </div>
                    <p className="mt-1 text-xs text-muted">
                      Member since <span className="font-medium text-ink">{fmtDate(view.createdAt)}</span>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-5">
                  <div className="text-right">
                    <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Disbursed</div>
                    <div className="font-display text-lg font-bold tabular-nums text-ink">{inr(viewGiven)}</div>
                  </div>
                  <div className="h-8 w-px bg-slate-200 dark:bg-white/10" />
                  <div className="text-right">
                    <div className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted">Outstanding</div>
                    <div className={cn('font-display text-lg font-bold tabular-nums', viewOverdue && viewOutstanding > 0 ? 'text-danger' : 'text-ink')}>
                      {inr(viewOutstanding)}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-x-6 gap-y-3.5 text-sm sm:grid-cols-3">
                {([['Mobile', view.mobile], ['Alt. mobile', view.altMobile], ['Occupation', view.occupation],
                   ['Monthly income', view.monthlyIncome ? inr(view.monthlyIncome) : undefined], ['City', view.city], ['State', view.state],
                   ['Pincode', view.pincode], ['Reference', view.referenceName], ['Ref. mobile', view.referenceMobile],
                   ['Address', view.address], ['Email', view.email]] as [string, string | undefined][])
                  .map(([k, v]) => (
                    <div key={k}>
                      <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">{k}</div>
                      <div className="mt-0.5 font-medium text-ink">{v || '—'}</div>
                    </div>
                  ))}
              </div>
              <div>
                <div className="mb-2.5 text-sm font-semibold text-ink">Active Loans ({activeLoans.length})</div>
                <div className="space-y-2">
                  {activeLoans.map((l) => (
                    <div key={l.id} className="flex items-center justify-between rounded-xl border border-slate-200/80 bg-surface2/50 px-3.5 py-2.5 text-sm transition-colors hover:bg-surface2 dark:border-white/[.08] dark:bg-white/[.03] dark:hover:bg-white/[.05]">
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono text-xs font-medium text-muted">{l.loanNumber}</span>
                        <Badge tone="info">{LOAN_LABELS[l.type]}</Badge>
                      </div>
                      <div className="flex items-center gap-4 tabular-nums">
                        <span className="text-muted">{inr(l.principal)}</span>
                        <span className="font-semibold text-ink">Out: {inr(d.outstandingFor(l))}</span>
                      </div>
                    </div>
                  ))}
                  {activeLoans.length === 0 && <p className="text-sm text-muted">No active loans.</p>}
                </div>
              </div>
            </div>
          );
        })()}
      </Dialog>

      {/* Delete confirm */}
      <Dialog open={!!confirm} onClose={() => setConfirm(null)} title="Delete customer?"
        subtitle={confirm ? `${confirm.name} (${confirm.code})` : ''}
        footer={<><Button variant="ghost" onClick={() => setConfirm(null)}>Cancel</Button>
          <Button variant="danger" loading={deleting} onClick={async () => {
            if (!confirm || deletingRef.current) return;
            deletingRef.current = true; setDeleting(true);
            try { await d.deleteCustomer(confirm.id, confirm.code); toast('Customer and related records deleted', 'info'); setConfirm(null); }
            catch (e) { toast(e instanceof ApiError ? e.message : 'Failed to delete customer', 'error'); }
            finally { deletingRef.current = false; setDeleting(false); }
          }}>Delete everything</Button></>}>
        {confirm && (() => {
          const custLoanList = d.loans.filter((l) => l.customerId === confirm.id);
          const loanIds = new Set(custLoanList.map((l) => l.id));
          const colCount = d.collections.filter((c) => loanIds.has(c.loanId)).length;
          const docCount = d.documents.filter((doc) => doc.customerId === confirm.id).length;
          const activeLoanCount = custLoanList.filter((l) => l.status === 'ACTIVE').length;
          const closedLoanCount = custLoanList.length - activeLoanCount;
          const loanParts: string[] = [];
          if (activeLoanCount) loanParts.push(`${activeLoanCount} active loan${activeLoanCount === 1 ? '' : 's'}`);
          if (closedLoanCount) loanParts.push(`${closedLoanCount} closed loan${closedLoanCount === 1 ? '' : 's'}`);
          const parts = [loanParts.join(', ') || `${custLoanList.length} loan${custLoanList.length === 1 ? '' : 's'}`, `${colCount} payment record${colCount === 1 ? '' : 's'}`];
          if (docCount) parts.push(`${docCount} document${docCount === 1 ? '' : 's'}`);
          return (
            <div className="space-y-2 text-sm text-slate-600">
              <p>This permanently removes <span className="font-semibold text-slate-900">{confirm.name}</span> and <span className="font-semibold text-red-600">all their linked records</span> from every screen (Loans, Collections, Documents, Reports).</p>
              <p>Will also delete: <span className="font-semibold">{parts.join(', ')}</span>.</p>
              <p className="text-xs text-slate-500">Payment records include the full history for both active and closed loans.</p>
              <p className="text-xs text-slate-500">Business expenses are not linked to customers — clear them separately on the Expenses page if needed.</p>
              <p>This cannot be undone.</p>
            </div>
          );
        })()}
      </Dialog>
    </div>
  );
}

// ─────────────── glass KPI tile & quick filter pills ───────────────
type KpiTone = 'primary' | 'success' | 'warning' | 'danger' | 'neutral';
const kpiToneStyles: Record<KpiTone, { icon: string; ring: string; glow: string }> = {
  primary: {
    icon: 'bg-[#EDE9FE] text-[#6D4AFF] dark:bg-[#6D4AFF]/20 dark:text-[#C4B5FD]',
    ring: 'border-[#6D4AFF]/45 ring-2 ring-[#6D4AFF]/15 dark:border-[#8B6DFF]/50 dark:ring-[#6D4AFF]/20',
    glow: 'from-[#6D4AFF]/15 to-transparent',
  },
  success: {
    icon: 'bg-emerald-500/15 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300',
    ring: 'border-emerald-500/45 ring-2 ring-emerald-500/15 dark:border-emerald-400/45 dark:ring-emerald-400/15',
    glow: 'from-emerald-500/15 to-transparent',
  },
  warning: {
    icon: 'bg-amber-500/15 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300',
    ring: 'border-amber-500/45 ring-2 ring-amber-500/15 dark:border-amber-400/45 dark:ring-amber-400/15',
    glow: 'from-amber-500/15 to-transparent',
  },
  danger: {
    icon: 'bg-rose-500/15 text-rose-600 dark:bg-rose-400/15 dark:text-rose-300',
    ring: 'border-rose-500/45 ring-2 ring-rose-500/15 dark:border-rose-400/45 dark:ring-rose-400/15',
    glow: 'from-rose-500/15 to-transparent',
  },
  neutral: {
    icon: 'bg-slate-500/10 text-ink/75 dark:bg-white/10 dark:text-ink/85',
    ring: 'border-slate-300/80 ring-2 ring-slate-300/20 dark:border-white/20 dark:ring-white/10',
    glow: 'from-slate-400/10 to-transparent',
  },
};

function GlassKpiTile({
  label,
  value,
  hint,
  icon,
  tone = 'neutral',
  active = false,
  delay = 0,
  onClick,
}: {
  label: string;
  value: string;
  hint: string;
  icon: React.ReactNode;
  tone?: KpiTone;
  active?: boolean;
  delay?: number;
  onClick?: () => void;
}) {
  const prefersReducedMotion = useReducedMotion();
  const styles = kpiToneStyles[tone];
  const Comp = onClick ? motion.button : motion.div;
  return (
    <Comp
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      initial={prefersReducedMotion ? false : { opacity: 0, y: 12, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { type: 'spring', stiffness: 360, damping: 28, delay }
      }
      whileHover={onClick && !prefersReducedMotion ? { y: -3, scale: 1.01 } : undefined}
      whileTap={onClick && !prefersReducedMotion ? { scale: 0.985 } : undefined}
      className={cn(
        'group relative flex flex-col justify-between overflow-hidden rounded-2xl border p-4 text-left backdrop-blur-xl transition-[border-color,box-shadow] duration-200',
        'bg-surface/75 shadow-[0_6px_24px_-14px_rgba(15,23,42,0.12)] dark:bg-surface/60 dark:shadow-[0_10px_30px_-16px_rgba(0,0,0,0.6)]',
        active
          ? styles.ring
          : 'border-slate-200/75 dark:border-white/[.08]',
        onClick && 'cursor-pointer hover:border-slate-300/90 hover:shadow-[0_12px_28px_-14px_rgba(15,23,42,0.16)] dark:hover:border-white/[.16]',
      )}
    >
      {/* Subtle corner wash */}
      <span
        aria-hidden
        className={cn(
          'pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full bg-gradient-to-br opacity-70 blur-xl transition-opacity duration-300 group-hover:opacity-100',
          styles.glow,
        )}
      />
      <div className="relative flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold uppercase tracking-[0.09em] text-muted">{label}</span>
        <span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-lg', styles.icon)}>{icon}</span>
      </div>
      <div className="relative mt-2.5 flex items-baseline justify-between gap-2">
        <span className="font-display text-2xl font-bold leading-none tracking-tight tabular-nums text-ink">{value}</span>
        <span className="truncate text-[11px] font-medium text-muted">{hint}</span>
      </div>
    </Comp>
  );
}

function QuickFilterPill({
  active,
  tone = 'neutral',
  count,
  onClick,
  children,
}: {
  active: boolean;
  tone?: 'neutral' | 'success' | 'danger' | 'warning';
  count?: number;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const activeCls = {
    neutral: 'bg-surface text-ink shadow-sm ring-1 ring-slate-200/80 dark:bg-white/15 dark:text-white dark:ring-white/15',
    success: 'bg-emerald-500/15 text-emerald-700 ring-1 ring-emerald-500/30 dark:bg-emerald-500/20 dark:text-emerald-300',
    danger: 'bg-rose-500/15 text-rose-700 ring-1 ring-rose-500/30 dark:bg-rose-500/20 dark:text-rose-300',
    warning: 'bg-amber-500/15 text-amber-800 ring-1 ring-amber-500/30 dark:bg-amber-500/20 dark:text-amber-300',
  }[tone];

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-semibold transition-all',
        active ? activeCls : 'text-muted hover:bg-surface/70 hover:text-ink dark:hover:bg-white/[.06]',
      )}
    >
      <span>{children}</span>
      {count != null && count > 0 && (
        <span
          className={cn(
            'rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums',
            tone === 'danger' && 'bg-rose-500/15 text-rose-600 dark:bg-rose-400/20 dark:text-rose-300',
            tone === 'warning' && 'bg-amber-500/15 text-amber-700 dark:bg-amber-400/20 dark:text-amber-300',
            tone !== 'danger' && tone !== 'warning' && 'bg-slate-200/80 text-ink/70 dark:bg-white/10 dark:text-ink/80',
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}

function pageNumbers(current: number, total: number): (number | '…')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const out: (number | '…')[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) out.push('…');
  for (let p = start; p <= end; p++) out.push(p);
  if (end < total - 1) out.push('…');
  out.push(total);
  return out;
}

/** Premium glassmorphic customer card — tactile depth, crisp hierarchy, light & dark adaptive. */
function CustomerCard({
  customer,
  outstanding,
  given,
  loanCount,
  activeLoanCount,
  kyc,
  hasOverdue,
  activeLoan,
  delay = 0,
  canEdit,
  onView,
  onEdit,
  onDelete,
}: {
  customer: Customer;
  outstanding: number;
  given: number;
  loanCount: number;
  activeLoanCount: number;
  kyc: 'VERIFIED' | 'PENDING' | 'REJECTED';
  hasOverdue: boolean;
  activeLoan: boolean;
  delay?: number;
  canEdit: boolean;
  onView: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const kycStat = {
    VERIFIED: {
      badge: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-500/15 dark:text-emerald-300',
      dot: 'bg-emerald-500',
      label: 'KYC Verified',
    },
    PENDING: {
      badge: 'border-amber-500/25 bg-amber-500/10 text-amber-800 dark:border-amber-400/25 dark:bg-amber-500/15 dark:text-amber-300',
      dot: 'bg-amber-500',
      label: 'KYC Pending',
    },
    REJECTED: {
      badge: 'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:border-rose-400/25 dark:bg-rose-500/15 dark:text-rose-300',
      dot: 'bg-rose-500',
      label: 'KYC Rejected',
    },
  }[kyc];

  const topAccent = hasOverdue
    ? 'from-rose-500/90 via-rose-400/50 to-transparent'
    : activeLoan
      ? 'from-[#6D4AFF]/80 via-blue-500/55 to-transparent'
      : 'from-slate-400/40 via-slate-300/20 to-transparent dark:from-white/25 dark:via-white/10';

  const ambientGlow = hasOverdue
    ? 'bg-rose-500/[.09] dark:bg-rose-500/[.14]'
    : activeLoan
      ? 'bg-[#6D4AFF]/[.07] dark:bg-[#6D4AFF]/[.14]'
      : 'bg-slate-400/[.06] dark:bg-white/[.04]';

  const prefersReducedMotion = useReducedMotion();
  const mouseX = useMotionValue(-200);
  const mouseY = useMotionValue(-200);

  const spotlightColor = hasOverdue
    ? 'rgba(244, 63, 94, 0.11)'
    : activeLoan
      ? 'rgba(109, 74, 255, 0.11)'
      : 'rgba(148, 163, 184, 0.10)';
  const spotlightBg = useMotionTemplate`radial-gradient(280px circle at ${mouseX}px ${mouseY}px, ${spotlightColor}, transparent 70%)`;

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (prefersReducedMotion) return;
    const rect = e.currentTarget.getBoundingClientRect();
    mouseX.set(e.clientX - rect.left);
    mouseY.set(e.clientY - rect.top);
  };

  return (
    <motion.article
      layout={prefersReducedMotion ? false : 'position'}
      initial={prefersReducedMotion ? false : { opacity: 0, y: 18, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={prefersReducedMotion ? undefined : { opacity: 0, y: -8, scale: 0.96 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : {
              type: 'spring',
              stiffness: 330,
              damping: 27,
              mass: 0.85,
              delay: delay / 1000,
              layout: { type: 'spring', stiffness: 360, damping: 32 },
            }
      }
      whileHover={
        prefersReducedMotion
          ? undefined
          : { y: -5, scale: 1.008, transition: { type: 'spring', stiffness: 420, damping: 28 } }
      }
      whileTap={
        prefersReducedMotion
          ? undefined
          : { scale: 0.994, transition: { duration: 0.1 } }
      }
      onPointerMove={handlePointerMove}
      className={cn(
        'group relative flex h-full flex-col overflow-hidden rounded-[22px] border backdrop-blur-md transition-[border-color,box-shadow] duration-300',
        'bg-surface/90 shadow-[0_6px_26px_-14px_rgba(15,23,42,0.11),inset_0_1px_0_rgba(255,255,255,0.85)]',
        'dark:bg-surface/80 dark:shadow-[0_14px_38px_-18px_rgba(0,0,0,0.68),inset_0_1px_0_rgba(255,255,255,0.08)]',
        'hover:shadow-[0_22px_46px_-20px_rgba(109,74,255,0.24),inset_0_1px_0_rgba(255,255,255,0.95)]',
        'dark:hover:shadow-[0_24px_52px_-20px_rgba(0,0,0,0.82),inset_0_1px_0_rgba(255,255,255,0.14)]',
        hasOverdue
          ? 'border-rose-300/70 hover:border-rose-400/80 dark:border-rose-500/30 dark:hover:border-rose-400/50'
          : 'border-slate-200/85 hover:border-[#6D4AFF]/35 dark:border-white/[.09] dark:hover:border-[#8B6DFF]/35',
      )}
    >
      {/* Interactive cursor-following glass sheen spotlight */}
      {!prefersReducedMotion && (
        <motion.div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
          style={{ background: spotlightBg }}
        />
      )}
      {/* Top specular accent rim */}
      <div
        aria-hidden
        className={cn('pointer-events-none absolute inset-x-0 top-0 h-[2.5px] bg-gradient-to-r', topAccent)}
      />

      {/* Ambient corner glass glow */}
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full blur-2xl opacity-75 transition-all duration-500 group-hover:scale-110 group-hover:opacity-100',
          ambientGlow,
        )}
      />

      {/* Clickable Identity Header */}
      <button
        type="button"
        onClick={onView}
        className="relative flex w-full items-start gap-3.5 px-5 pb-3.5 pt-5 text-left transition-colors"
      >
        <CustomerAvatar
          customerId={customer.id}
          name={customer.name}
          className="h-12 w-12 rounded-2xl text-[14px] shadow-md ring-2 ring-white/80 dark:ring-white/10"
        >
          {(hasOverdue || kyc === 'PENDING') && (
            <span
              className={cn(
                'absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-surface',
                hasOverdue && 'animate-pulse',
              )}
              style={{ background: hasOverdue ? 'rgb(var(--danger))' : 'rgb(var(--warning))' }}
            />
          )}
        </CustomerAvatar>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <h3 className="truncate font-display text-[15.5px] font-bold leading-snug tracking-tight text-ink transition-colors group-hover:text-primary">
                {customer.name}
              </h3>
              <ArrowUpRight
                size={14}
                className="shrink-0 -translate-x-1 text-primary opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100"
                aria-hidden
              />
            </div>
            <div className="shrink-0">
              <StatusBadge overdue={hasOverdue} active={activeLoan} />
            </div>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-muted">
            <span className="inline-flex items-center rounded-md border border-slate-200/80 bg-surface2/80 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-ink/80 dark:border-white/[.08] dark:bg-white/[.05] dark:text-ink/85">
              {customer.code}
            </span>
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Phone size={11} className="shrink-0 opacity-65" />
              {customer.mobile}
            </span>
            {customer.city && (
              <span className="inline-flex min-w-0 items-center gap-1">
                <MapPin size={11} className="shrink-0 opacity-65" />
                <span className="truncate max-w-[110px]">{customer.city}</span>
              </span>
            )}
          </div>
        </div>
      </button>

      {/* Frosted Inner Financial Vault */}
      <div className="relative px-4 pb-3.5">
        <div
          className={cn(
            'relative overflow-hidden rounded-2xl border px-4 py-3.5 backdrop-blur-md transition-colors',
            hasOverdue
              ? 'border-rose-200/70 bg-rose-50/45 dark:border-rose-500/20 dark:bg-rose-500/[.06]'
              : 'border-slate-200/70 bg-surface2/75 dark:border-white/[.07] dark:bg-white/[.03]',
          )}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
              Outstanding Balance
            </span>
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold',
                kycStat.badge,
              )}
            >
              <span className={cn('h-1.5 w-1.5 rounded-full', kycStat.dot)} aria-hidden />
              {kycStat.label}
            </span>
          </div>

          <div className="mt-2 flex items-baseline justify-between gap-2">
            <p
              className={cn(
                'font-display text-[28px] font-bold leading-none tracking-tight tabular-nums',
                outstanding > 0 && hasOverdue ? 'text-danger' : 'text-ink',
              )}
            >
              {inr(outstanding)}
            </p>
            {hasOverdue && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-danger/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-danger dark:bg-danger/20">
                <AlertTriangle size={10} aria-hidden />
                Past due
              </span>
            )}
          </div>

          {/* Sub-metrics inside frosted strip */}
          <div className="mt-3.5 grid grid-cols-2 gap-2 border-t border-slate-200/60 pt-3 dark:border-white/[.06]">
            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-surface/90 text-muted shadow-xs ring-1 ring-slate-200/70 dark:bg-white/[.06] dark:ring-white/[.08]">
                <Wallet size={14} />
              </span>
              <div className="min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">Disbursed</div>
                <div className="truncate font-display text-[14px] font-bold leading-tight tabular-nums text-ink">
                  {given > 0 ? inr(given) : '₹0'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-surface/90 text-muted shadow-xs ring-1 ring-slate-200/70 dark:bg-white/[.06] dark:ring-white/[.08]">
                <Layers size={14} />
              </span>
              <div className="min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted">Loans</div>
                <div className="flex items-center gap-1.5">
                  <span className="font-display text-[14px] font-bold leading-tight tabular-nums text-ink">
                    {loanCount}
                  </span>
                  {activeLoanCount > 0 ? (
                    <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-[10px] font-bold leading-none text-primary dark:bg-blue-400/15 dark:text-blue-300">
                      {activeLoanCount} active
                    </span>
                  ) : (
                    <span className="text-[10.5px] font-medium text-muted">none active</span>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Floating Glass Action Footer */}
      <div className="relative mt-auto border-t border-slate-200/60 bg-surface2/45 px-3 py-2.5 backdrop-blur-md dark:border-white/[.06] dark:bg-white/[.02]">
        <div className={cn('grid gap-1.5', canEdit ? 'grid-cols-3' : 'grid-cols-1')}>
          <CardAction icon={<Eye size={14} />} label="View" onClick={onView} variant="primary" />
          {canEdit && (
            <>
              <CardAction icon={<Pencil size={14} />} label="Edit" onClick={onEdit} />
              <CardAction icon={<Trash2 size={14} />} label="Delete" onClick={onDelete} variant="danger" />
            </>
          )}
        </div>
      </div>
    </motion.article>
  );
}

function CardAction({
  icon,
  label,
  onClick,
  variant,
}: {
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
  variant?: 'primary' | 'danger';
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-[12px] font-semibold transition-all duration-150',
        variant === 'primary' &&
          'bg-primary/[.08] text-primary hover:bg-primary hover:text-white hover:shadow-sm hover:shadow-primary/25 dark:bg-blue-500/15 dark:text-blue-300 dark:hover:bg-primary dark:hover:text-white',
        variant === 'danger' &&
          'text-muted hover:bg-danger/10 hover:text-danger dark:hover:bg-danger/15 dark:hover:text-rose-300',
        !variant &&
          'text-ink/80 hover:bg-surface hover:text-ink hover:shadow-xs hover:ring-1 hover:ring-slate-200/80 dark:hover:bg-white/[.08] dark:hover:text-white dark:hover:ring-white/10',
      )}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

function KycBadge({ status }: { status: 'VERIFIED' | 'PENDING' | 'REJECTED' }) {
  const map = {
    VERIFIED: { cls: 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-500/15 dark:text-emerald-300', dot: 'bg-emerald-500', label: 'KYC Verified' },
    PENDING: { cls: 'border-amber-500/25 bg-amber-500/10 text-amber-800 dark:border-amber-400/25 dark:bg-amber-500/15 dark:text-amber-300', dot: 'bg-amber-500', label: 'KYC Pending' },
    REJECTED: { cls: 'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:border-rose-400/25 dark:bg-rose-500/15 dark:text-rose-300', dot: 'bg-rose-500', label: 'KYC Rejected' },
  }[status];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold ${map.cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${map.dot}`} /> {map.label}
    </span>
  );
}

function StatusBadge({ overdue, active }: { overdue: boolean; active: boolean }) {
  const map = overdue
    ? { cls: 'border-rose-500/25 bg-rose-500/10 text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/15 dark:text-rose-300', dot: 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.75)]', label: 'Overdue' }
    : active
      ? { cls: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-500/15 dark:text-emerald-300', dot: 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.75)]', label: 'Active' }
      : { cls: 'border-slate-300/60 bg-slate-100/80 text-slate-600 dark:border-white/10 dark:bg-white/[.08] dark:text-slate-300', dot: 'bg-slate-400', label: 'Inactive' };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold backdrop-blur-sm ${map.cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${map.dot}`} /> {map.label}
    </span>
  );
}

type SectionColor = 'blue' | 'violet' | 'emerald' | 'amber';
const sectionColorClasses: Record<SectionColor, string> = {
  blue: 'bg-blue-100 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400',
  violet: 'bg-blue-100 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400',
  emerald: 'bg-emerald-100 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400',
  amber: 'bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400',
};

/** Section divider with a colored icon chip, used inside the customer slide-over. */
function SectionHeader({ icon, title, color }: { icon: React.ReactNode; title: string; color: SectionColor }) {
  return (
    <div className="mb-4 flex items-center gap-2.5 border-b border-slate-100 dark:border-white/[.06] pb-2">
      <span className={`grid h-8 w-8 place-items-center rounded-lg ${sectionColorClasses[color]}`}>{icon}</span>
      <h4 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-white">{title}</h4>
    </div>
  );
}

/** A single click-to-upload tile. Opens a file picker and shows the chosen
 *  file's name with a remove button. `missing` highlights it red when a
 *  required document was not provided on save. */
function UploadTile({
  label,
  icon,
  color,
  file,
  missing,
  optional,
  onPick,
}: {
  label: string;
  icon: React.ReactNode;
  color: SectionColor;
  file: File | null;
  missing?: boolean;
  optional?: boolean;
  onPick: (f: File | null) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const picked = !!file;
  return (
    <div
      className={`rounded-xl border px-4 py-3 transition-colors ${
        picked
          ? 'border-emerald-300 bg-emerald-50/50 dark:border-emerald-500/30 dark:bg-emerald-500/10'
          : missing
            ? 'border-danger bg-danger/5'
            : 'border-dashed border-slate-300 dark:border-white/[.12] hover:border-primary hover:bg-primary-50/40'
      }`}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="hidden"
        onChange={(e) => onPick(e.target.files?.[0] ?? null)}
      />
      <button type="button" className="flex w-full items-center gap-3 text-left" onClick={() => inputRef.current?.click()}>
        <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${sectionColorClasses[color]}`}>
          {picked ? <Check size={18} /> : icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-slate-900 dark:text-white">
            {label}
            {optional && <span className="ml-1.5 text-[11px] font-normal text-muted">(Optional)</span>}
          </div>
          <div className={`truncate text-xs ${missing ? 'text-danger' : 'text-muted'}`}>
            {picked ? file!.name : missing ? 'Required — click to upload' : optional ? 'Optional — click to upload' : 'Click to upload'}
          </div>
        </div>
        {picked ? (
          <span
            role="button"
            tabIndex={0}
            onClick={(e) => { e.stopPropagation(); onPick(null); if (inputRef.current) inputRef.current.value = ''; }}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-muted hover:bg-red-100 hover:text-red-600"
            title="Remove"
          >
            <X size={15} />
          </span>
        ) : (
          <Upload size={16} className="shrink-0 text-muted" />
        )}
      </button>
    </div>
  );
}
