/**
 * Per-loan-type UPI settings: the UPI ID (and payee name) borrowers pay to.
 *
 * Demo mode (VITE_USE_API off): localStorage, as before.
 * API mode: stored on the server — staff read / admin save at
 * /settings/loan-type-upi, the borrower reads /portal/loan-type-upi and a
 * recovery agent /agent/loan-type-upi — so the portal on a borrower's own phone
 * shows what the admin saved. (Kept only in the admin's browser, it never
 * reached them.) Reads stay synchronous: they return an in-memory copy that
 * `refreshLoanTypeUpi()` loads, and every change fires LOAN_TYPE_UPI_CHANGED,
 * which the screens already listen to.
 */

import {
  LOAN_TYPE_UPI_ORDER,
  emptyLoanTypeUpiMap,
  hasAnyLoanTypeUpiConfigured,
  loanTypeUpiLabel,
  mergeLoanTypeUpiMap,
  normalizeLoanTypeUpiMap,
  validateLoanTypeUpiMap,
  type LoanTypeUpiMap,
  type LoanTypeUpiRow,
} from '@/lib/loanTypeUpi';
import type { LoanType } from '@/mock/DataContext';
import { config } from '@/lib/config';
import { api, ApiError } from '@/lib/api';
import { tokenStore } from '@/lib/tokenStore';
import { store } from '@/store';

const STORAGE_KEY = 'anush.settings.loanTypeUpi';
/** Bank fields are UI-only until the API supports them — merged on read in API mode. */
const BANK_EXTRAS_KEY = 'anush.settings.loanTypeUpi.bankExtras';

export const LOAN_TYPE_UPI_CHANGED = 'anush:loan-type-upi-changed';

function notify() {
  window.dispatchEvent(new Event(LOAN_TYPE_UPI_CHANGED));
}

function formatLoanTypeUpiApiError(e: ApiError): string {
  const entries = Object.entries(e.fields ?? {}).filter(([, msg]) => msg);
  if (entries.length > 0) {
    const [key, msg] = entries[0];
    const typeKey = key.split('.')[0] as LoanType;
    const label = LOAN_TYPE_UPI_ORDER.includes(typeKey) ? loanTypeUpiLabel(typeKey) : typeKey;
    if (e.message.includes('every loan type')) {
      return 'The server still requires all loan types (restart the backend after updating). For now, finish or clear the other products, or rebuild with: cd backend && docker compose up --build.';
    }
    return `${label}: ${msg}`;
  }
  return e.message;
}

type BankExtras = Partial<Record<string, Pick<LoanTypeUpiRow, 'bankName' | 'accountNo' | 'ifsc'>>>;

function readBankExtras(): BankExtras {
  try {
    const raw = localStorage.getItem(BANK_EXTRAS_KEY);
    return raw ? (JSON.parse(raw) as BankExtras) : {};
  } catch {
    return {};
  }
}

function writeBankExtras(map: LoanTypeUpiMap) {
  const extras: BankExtras = {};
  for (const t of LOAN_TYPE_UPI_ORDER) {
    extras[t] = {
      bankName: map[t].bankName,
      accountNo: map[t].accountNo,
      ifsc: map[t].ifsc,
    };
  }
  localStorage.setItem(BANK_EXTRAS_KEY, JSON.stringify(extras));
}

function mergeBankExtras(map: LoanTypeUpiMap): LoanTypeUpiMap {
  const extras = readBankExtras();
  const next = mergeLoanTypeUpiMap(map);
  for (const t of LOAN_TYPE_UPI_ORDER) {
    const ex = extras[t];
    if (ex) {
      next[t] = {
        ...next[t],
        bankName: ex.bankName ?? next[t].bankName,
        accountNo: ex.accountNo ?? next[t].accountNo,
        ifsc: ex.ifsc ?? next[t].ifsc,
      };
    }
  }
  return next;
}

function readLocalMap(): LoanTypeUpiMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return mergeBankExtras(emptyLoanTypeUpiMap());
    const parsed = JSON.parse(raw) as Partial<LoanTypeUpiMap>;
    return mergeBankExtras(mergeLoanTypeUpiMap(parsed));
  } catch {
    return mergeBankExtras(emptyLoanTypeUpiMap());
  }
}

// ── API mode (backend) ───────────────────────────────────────────────────────

interface Wire {
  loan_types: Record<string, { payee_vpa: string; payee_name: string }>;
  complete: boolean;
}

/** Re-read from the server after this long, so an admin's change reaches open pages. */
const STALE_MS = 60_000;

const remote = {
  owner: '',
  map: emptyLoanTypeUpiMap(),
  /** A load has finished (successfully or not) since sign-in. */
  settled: false,
  fetchedAt: 0,
  inflight: null as Promise<void> | null,
};

function apiSession(): { path: string; owner: string } | null {
  if (!config.useApi || !tokenStore.get()) return null;
  const { accessToken, user } = store.getState().auth;
  if (!accessToken || !user) return null;
  const path = user.role === 'CUSTOMER'
    ? '/portal/loan-type-upi'
    : user.role === 'RECOVERY_AGENT'
      ? '/agent/loan-type-upi'
      : '/settings/loan-type-upi';
  return { path, owner: `${user.role}:${user.id}` };
}

function fromWire(w: Wire | null | undefined): LoanTypeUpiMap {
  const partial: Partial<LoanTypeUpiMap> = {};
  for (const t of LOAN_TYPE_UPI_ORDER) {
    const row = w?.loan_types?.[t];
    if (row) {
      partial[t] = {
        payeeVpa: row.payee_vpa,
        payeeName: row.payee_name,
        bankName: '',
        accountNo: '',
        ifsc: '',
      };
    }
  }
  return mergeBankExtras(mergeLoanTypeUpiMap(partial));
}

function setRemoteMap(next: LoanTypeUpiMap) {
  const changed = JSON.stringify(next) !== JSON.stringify(remote.map) || !remote.settled;
  remote.map = next;
  remote.settled = true;
  remote.fetchedAt = Date.now();
  if (changed) notify();
}

/** Load the settings from the server (API mode); resolves when done. */
export function refreshLoanTypeUpi(): Promise<void> {
  const s = apiSession();
  if (!s) return Promise.resolve();
  if (remote.owner !== s.owner) {
    remote.owner = s.owner;
    remote.map = emptyLoanTypeUpiMap();
    remote.settled = false;
    remote.fetchedAt = 0;
    remote.inflight = null;
  }
  if (remote.inflight) return remote.inflight;
  const owner = s.owner;
  const run = api.get<Wire>(s.path)
    .then((w) => {
      if (remote.owner === owner) setRemoteMap(fromWire(w));
    })
    .catch(() => {
      // Keep the last copy; the next read retries. Until something loads, the
      // portal says UPI is unavailable — which, right now, it is.
      if (remote.owner === owner && !remote.settled) {
        remote.settled = true;
        remote.fetchedAt = Date.now();
        notify();
      }
    })
    .finally(() => {
      if (remote.inflight === run) remote.inflight = null;
    });
  remote.inflight = run;
  return run;
}

function apiMap(): LoanTypeUpiMap {
  const s = apiSession();
  if (s && (remote.owner !== s.owner || Date.now() - remote.fetchedAt > STALE_MS)) void refreshLoanTypeUpi();
  return remote.map;
}

// ── public API (same signatures in both modes) ───────────────────────────────

export function readLoanTypeUpiMap(): LoanTypeUpiMap {
  return config.useApi ? apiMap() : readLocalMap();
}

/** False only while the first server load is still in flight (API mode). */
export function isLoanTypeUpiSettled(): boolean {
  if (!config.useApi) return true;
  const s = apiSession();
  return !!s && remote.owner === s.owner && remote.settled;
}

/**
 * Settings saved in THIS browser before they moved to the server, when the
 * server has none yet — offered to the admin to save, never applied silently.
 */
export function readLegacyLocalLoanTypeUpiMap(): LoanTypeUpiMap | null {
  if (!config.useApi) return null;
  const local = readLocalMap();
  return hasAnyLoanTypeUpiConfigured(local) && validateLoanTypeUpiMap(local) === null ? local : null;
}

/** Saves configured rows; empty loan types stay unset. Resolves to null on success, or a message for a toast. */
export async function saveLoanTypeUpiMap(map: LoanTypeUpiMap): Promise<string | null> {
  const errors = validateLoanTypeUpiMap(map);
  if (errors) {
    return 'Complete every field for loan types you started, or clear those rows.';
  }
  if (!hasAnyLoanTypeUpiConfigured(map)) {
    return 'Add UPI and bank details for at least one loan type.';
  }
  const normalized = normalizeLoanTypeUpiMap(map);
  if (config.useApi) {
    const loanTypes: Wire['loan_types'] = {};
    for (const t of LOAN_TYPE_UPI_ORDER) {
      loanTypes[t] = { payee_vpa: normalized[t].payeeVpa, payee_name: normalized[t].payeeName };
    }
    try {
      writeBankExtras(normalized);
      setRemoteMap(fromWire(await api.put<Wire>('/settings/loan-type-upi', { loan_types: loanTypes })));
      return null;
    } catch (e) {
      if (e instanceof ApiError) return formatLoanTypeUpiApiError(e);
      return 'Could not reach the server. Check your connection and try again.';
    }
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  writeBankExtras(normalized);
  notify();
  return null;
}

export const LOAN_TYPE_UPI_STORAGE_KEYS = [STORAGE_KEY, BANK_EXTRAS_KEY] as const;

export function isPortalLoanTypeUpiReady(): boolean {
  return hasAnyLoanTypeUpiConfigured(readLoanTypeUpiMap());
}
