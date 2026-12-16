import type { LoanType } from '@/mock/DataContext';
import { LOAN_LABELS } from '@/mock/DataContext';

/** Fixed order for Settings form and validation (all six product types). */
export const LOAN_TYPE_UPI_ORDER: LoanType[] = [
  'DAILY_COLLECTION',
  'DAILY_INTEREST',
  'MONTHLY_INTEREST',
  'FLEXIBLE',
  'VEHICLE',
  'PROPERTY',
];

export interface LoanTypeUpiRow {
  payeeVpa: string;
  payeeName: string;
  bankName: string;
  accountNo: string;
  ifsc: string;
}

export type LoanTypeUpiMap = Record<LoanType, LoanTypeUpiRow>;

/** NPCI-style VPA: user@psp (letters, digits, dot, hyphen, underscore). */
export const UPI_VPA_PATTERN = /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z]{2,}$/;

export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;

export const ACCOUNT_NO_PATTERN = /^[0-9]{9,18}$/;

export function emptyLoanTypeUpiRow(): LoanTypeUpiRow {
  return { payeeVpa: '', payeeName: '', bankName: '', accountNo: '', ifsc: '' };
}

export function emptyLoanTypeUpiMap(): LoanTypeUpiMap {
  const map = {} as LoanTypeUpiMap;
  for (const t of LOAN_TYPE_UPI_ORDER) {
    map[t] = emptyLoanTypeUpiRow();
  }
  return map;
}

export function mergeLoanTypeUpiMap(partial: Partial<LoanTypeUpiMap>): LoanTypeUpiMap {
  const base = emptyLoanTypeUpiMap();
  for (const t of LOAN_TYPE_UPI_ORDER) {
    const row = partial[t];
    if (row) {
      base[t] = {
        payeeVpa: row.payeeVpa ?? '',
        payeeName: row.payeeName ?? '',
        bankName: row.bankName ?? '',
        accountNo: row.accountNo ?? '',
        ifsc: row.ifsc ?? '',
      };
    }
  }
  return base;
}

export function validateUpiVpa(vpa: string): string | null {
  const v = vpa.trim().toLowerCase();
  if (!v) return 'UPI ID is required';
  if (v.length > 256) return 'UPI ID is too long';
  if (!UPI_VPA_PATTERN.test(v)) return 'Enter a valid UPI ID (e.g. name@ybl)';
  return null;
}

export function validatePayeeName(name: string): string | null {
  const n = name.trim();
  if (!n) return 'Payee name is required';
  if (n.length < 2) return 'Payee name is too short';
  if (n.length > 80) return 'Payee name is too long';
  return null;
}

export function validateBankName(name: string): string | null {
  const n = name.trim();
  if (!n) return 'Bank name is required';
  if (n.length < 2) return 'Bank name is too short';
  if (n.length > 80) return 'Bank name is too long';
  return null;
}

export function validateAccountNo(accountNo: string): string | null {
  const a = accountNo.replace(/\s/g, '');
  if (!a) return 'Account number is required';
  if (!ACCOUNT_NO_PATTERN.test(a)) return 'Enter 9–18 digit account number';
  return null;
}

export function validateIfsc(ifsc: string): string | null {
  const code = ifsc.trim().toUpperCase();
  if (!code) return 'IFSC is required';
  if (!IFSC_PATTERN.test(code)) return 'Enter a valid 11-character IFSC (e.g. HDFC0001234)';
  return null;
}

export type LoanTypeUpiField =
  | 'payeeVpa'
  | 'payeeName'
  | 'bankName'
  | 'accountNo'
  | 'ifsc';

export type LoanTypeUpiFieldErrors = Partial<
  Record<LoanType, Partial<Record<LoanTypeUpiField, string>>>
>;

function validateRow(row: LoanTypeUpiRow | undefined) {
  const r = row ?? emptyLoanTypeUpiRow();
  // Bank fields are optional display extras stored in localStorage.
  // Validate them only when the user has started filling them in
  // (at least one bank field non-empty) so a VPA-only row is fully valid.
  const anyBank = !!(r.bankName.trim() || r.accountNo.trim() || r.ifsc.trim());
  return {
    payeeVpa: validateUpiVpa(r.payeeVpa),
    payeeName: validatePayeeName(r.payeeName),
    bankName: anyBank ? validateBankName(r.bankName) : null,
    accountNo: anyBank ? validateAccountNo(r.accountNo) : null,
    ifsc: anyBank ? validateIfsc(r.ifsc) : null,
  };
}

export function isLoanTypeUpiRowEmpty(row: LoanTypeUpiRow | undefined): boolean {
  const r = row ?? emptyLoanTypeUpiRow();
  return (
    !r.payeeVpa.trim()
    && !r.payeeName.trim()
    && !r.bankName.trim()
    && !r.accountNo.trim()
    && !r.ifsc.trim()
  );
}

/** Validates only loan types with at least one field filled; empty rows are skipped. */
export function validateLoanTypeUpiMap(map: LoanTypeUpiMap): LoanTypeUpiFieldErrors | null {
  const errors: LoanTypeUpiFieldErrors = {};
  let any = false;
  for (const t of LOAN_TYPE_UPI_ORDER) {
    const row = map[t];
    if (isLoanTypeUpiRowEmpty(row)) continue;
    const rowErr = validateRow(row);
    const fields: Partial<Record<LoanTypeUpiField, string>> = {};
    (Object.keys(rowErr) as LoanTypeUpiField[]).forEach((k) => {
      const msg = rowErr[k];
      if (msg) fields[k] = msg;
    });
    if (Object.keys(fields).length) {
      errors[t] = fields;
      any = true;
    }
  }
  return any ? errors : null;
}

export function isLoanTypeUpiRowComplete(row: LoanTypeUpiRow): boolean {
  if (isLoanTypeUpiRowEmpty(row)) return false;
  const e = validateRow(row);
  // Bank fields (bankName/accountNo/ifsc) are optional display-only extras stored
  // in localStorage. Only the server-side fields (VPA + payee name) gate availability.
  return !e.payeeVpa && !e.payeeName;
}

export function configuredLoanTypeUpiCount(map: LoanTypeUpiMap): number {
  return LOAN_TYPE_UPI_ORDER.filter((t) => isLoanTypeUpiRowComplete(map[t])).length;
}

/** At least one loan type has full UPI + bank details (portal / settings “ready”). */
export function hasAnyLoanTypeUpiConfigured(map: LoanTypeUpiMap): boolean {
  return configuredLoanTypeUpiCount(map) > 0;
}

/** Every loan type is fully configured (optional coverage). */
export function isEveryLoanTypeUpiConfigured(map: LoanTypeUpiMap): boolean {
  return LOAN_TYPE_UPI_ORDER.every((t) => isLoanTypeUpiRowComplete(map[t]));
}

/** @deprecated Use {@link hasAnyLoanTypeUpiConfigured} or {@link isEveryLoanTypeUpiConfigured}. */
export function isLoanTypeUpiComplete(map: LoanTypeUpiMap): boolean {
  return isEveryLoanTypeUpiConfigured(map);
}

/** Normalized pay details for a loan product (portal, recovery, statement). */
export function payDetailsForLoanType(map: LoanTypeUpiMap, type: LoanType): LoanTypeUpiRow | null {
  const row = map[type];
  if (!row || !isLoanTypeUpiRowComplete(row)) return null;
  return {
    payeeVpa: row.payeeVpa.trim().toLowerCase(),
    payeeName: row.payeeName.trim(),
    bankName: row.bankName.trim(),
    accountNo: row.accountNo.replace(/\s/g, ''),
    ifsc: row.ifsc.trim().toUpperCase(),
  };
}

/** @deprecated Use {@link payDetailsForLoanType} — kept for existing imports. */
export function upiForLoanType(map: LoanTypeUpiMap, type: LoanType): LoanTypeUpiRow | null {
  return payDetailsForLoanType(map, type);
}

export function loanTypeUpiLabel(type: LoanType): string {
  return LOAN_LABELS[type];
}

export function normalizeLoanTypeUpiMap(map: LoanTypeUpiMap): LoanTypeUpiMap {
  const normalized = emptyLoanTypeUpiMap();
  for (const t of LOAN_TYPE_UPI_ORDER) {
    const row = map[t];
    normalized[t] = {
      payeeVpa: row.payeeVpa.trim().toLowerCase(),
      payeeName: row.payeeName.trim(),
      bankName: row.bankName.trim(),
      accountNo: row.accountNo.replace(/\s/g, ''),
      ifsc: row.ifsc.trim().toUpperCase(),
    };
  }
  return normalized;
}