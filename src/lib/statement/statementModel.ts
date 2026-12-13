import type { Collection, Loan } from '@/mock/DataContext';
import {
  LOAN_LABELS, behavesEmi, behavesInterestOnly, isDailyLoan,
} from '@/mock/DataContext';
import { buildSchedule, type ScheduleRow } from '@/lib/loanSchedule';
import { addDays, fmtDate, todayISO } from '@/lib/format';
import { config } from '@/lib/config';
import { payDetailsForLoanType, type LoanTypeUpiMap } from '@/lib/loanTypeUpi';
import { companySubtitle, STATEMENT_COMPANY, supportContactLine } from './statementTheme';

export type ScheduleRowStatus = 'paid' | 'next' | 'upcoming' | 'settled';

export interface StatementScheduleRow {
  row: ScheduleRow;
  status: ScheduleRowStatus;
  paidOn?: string;
  year: number;
}

export interface StatementModel {
  companyName: string;
  companySubtitle: string;
  documentTitle: string;
  generatedAt: string;
  loanTypeLabel: string;
  borrower: string;
  mobileMasked: string;
  loanNumber: string;
  loanAmount: number;
  instalmentLabel: string;
  instalmentAmount: number;
  disbursedOn: string;
  tenureLabel: string;
  frequency: string;
  interestRateLabel: string;
  firstDue: string;
  lastDue: string;
  nextSn: number;
  nextOfTotal: string;
  nextAmount: number;
  nextDueDate: string;
  nextDueInDays: number | null;
  outstanding: number;
  totalInterest: number;
  totalPayable: number;
  progressPaid: number;
  progressTotal: number;
  progressReceived: number;
  progressPrincipalPct: number;
  schedule: StatementScheduleRow[];
  totals: { instalment: number; principal: number; interest: number };
  principalPct: number;
  interestPct: number;
  pay: { upiId: string; payeeName: string; bankName: string; accountNo: string; ifsc: string; accountName: string };
  notes: string[];
  tableInstalmentHeader: string;
}

export function maskMobile(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 4) return raw || '—';
  return `******${digits.slice(-4)}`;
}

function daysBetween(fromIso: string, toIso: string): number {
  const [y1, m1, d1] = fromIso.split('-').map(Number);
  const [y2, m2, d2] = toIso.split('-').map(Number);
  const a = new Date(y1, m1 - 1, d1).getTime();
  const b = new Date(y2, m2 - 1, d2).getTime();
  return Math.round((b - a) / 86400000);
}

/** FIFO attribution of collection receipt dates to schedule instalments. */
export function fifoPaidDates(
  schedule: ScheduleRow[],
  collections: Collection[],
  interestOnly: boolean,
): Map<number, string> {
  const colls = collections
    .filter((c) => (!interestOnly || c.kind !== 'PRINCIPAL'))
  .slice()
    .sort((a, b) => (a.date === b.date ? a.id - b.id : a.date < b.date ? -1 : 1));
  const map = new Map<number, string>();
  let ci = 0;
  let pool = 0;
  for (const row of schedule) {
    if (row.settled) continue;
    let need = row.instalment;
    let paidDate: string | null = null;
    while (need > 0.001 && ci < colls.length) {
      if (pool <= 0.001) pool = colls[ci].amount;
      const applied = Math.min(pool, need);
      paidDate = colls[ci].date;
      pool -= applied;
      need -= applied;
      if (pool <= 0.001) {
        ci++;
        pool = 0;
      }
    }
    if (paidDate && need <= 0.001) map.set(row.sn, paidDate);
  }
  return map;
}

export interface BuildStatementInput {
  loan: Loan;
  customerName: string;
  customerMobile: string;
  collections: Collection[];
  collected: number;
  outstanding: number;
  loanTypeUpiMap?: LoanTypeUpiMap;
}

export function buildStatementModel(input: BuildStatementInput): StatementModel {
  const { loan, customerName, customerMobile, collections, collected, outstanding } = input;
  const interestOnly = behavesInterestOnly(loan);
  const emi = behavesEmi(loan);
  const loanColls = collections.filter((c) => c.loanId === loan.id);
  const lastPay = loanColls.length
    ? loanColls.reduce((a, b) => (b.id > a.id ? b : a))
    : null;
  const scheduleCollected = interestOnly
    ? loanColls.filter((c) => c.kind !== 'PRINCIPAL').reduce((s, c) => s + c.amount, 0)
    : collected;

  const schedule = buildSchedule(loan, {
    collected: scheduleCollected,
    settlement: lastPay ? { amount: lastPay.amount, date: lastPay.date } : null,
  });

  const instalment = loan.dailyAmount ?? 0;
  const paidCount = instalment > 0 ? Math.floor(scheduleCollected / instalment) : 0;
  const totalTerm = loan.numDays ?? schedule.length;
  const paidDates = fifoPaidDates(schedule, loanColls, interestOnly);

  let nextMarked = false;
  const scheduleDecorated: StatementScheduleRow[] = schedule.map((row) => {
    const year = Number(row.dueDate.slice(0, 4));
    if (row.settled) {
      return { row, status: 'settled', paidOn: lastPay?.date, year };
    }
    if (row.sn <= paidCount) {
      const iso = paidDates.get(row.sn);
      return { row, status: 'paid', paidOn: iso, year };
    }
    if (!nextMarked) {
      nextMarked = true;
      return { row, status: 'next', year };
    }
    return { row, status: 'upcoming', year };
  });

  const nextRow = scheduleDecorated.find((r) => r.status === 'next')?.row
    ?? scheduleDecorated.find((r) => r.status === 'upcoming')?.row;
  const nextSn = nextRow?.sn ?? Math.min(paidCount + 1, totalTerm || 1);
  const nextDueDate = nextRow?.dueDate ?? loan.loanDate;
  const today = todayISO();
  const nextDueInDays = nextRow ? daysBetween(today, nextDueDate) : null;

  const principalRemaining = schedule.length
    ? (nextRow?.opening ?? schedule[schedule.length - 1]?.closing ?? 0)
    : Math.max(0, loan.principal - (emi ? 0 : collected));

  const totalPrincipal = schedule.reduce((s, r) => s + r.principal, 0);
  const totalInterest = schedule.reduce((s, r) => s + r.interest, 0);
  const totalInstal = schedule.reduce((s, r) => s + r.instalment, 0);
  const totalPayable = emi || interestOnly ? loan.principal + loan.interest : loan.principal;

  const principalRepaid = emi
    ? Math.max(0, loan.principal - principalRemaining)
    : interestOnly
      ? 0
      : Math.min(loan.principal, collected);
  const progressPrincipalPct = loan.principal > 0
    ? Math.round((principalRepaid / loan.principal) * 1000) / 10
    : 0;

  const freq = isDailyLoan(loan.type)
    ? 'Daily'
    : loan.type === 'DAILY_INTEREST'
      ? 'Daily'
      : loan.type === 'FLEXIBLE'
        ? 'Flexible cycle'
        : 'Monthly';

  const tenureLabel = interestOnly
    ? (loan.type === 'FLEXIBLE'
      ? `${loan.numDays ?? 30} days / cycle`
      : loan.type === 'DAILY_INTEREST'
        ? 'Open-ended (daily)'
        : 'Open-ended (monthly)')
    : `${totalTerm} ${isDailyLoan(loan.type) ? 'days' : 'months'}`;

  const firstDue = schedule[0]?.dueDate ?? addDays(loan.loanDate, isDailyLoan(loan.type) ? 1 : 30);
  const lastDue = schedule.length ? schedule[schedule.length - 1].dueDate : '—';

  const rateLabel = `${(loan.rate ?? 0).toFixed(2)}% flat`;

  const map = input.loanTypeUpiMap;
  const typePay = map ? payDetailsForLoanType(map, loan.type) : null;
  const rowPay = map?.[loan.type];
  const pay = {
    upiId: typePay?.payeeVpa || rowPay?.payeeVpa?.trim() || config.merchantUpiVpa,
    payeeName: typePay?.payeeName || rowPay?.payeeName?.trim() || config.merchantPayeeName,
    bankName: typePay?.bankName || rowPay?.bankName?.trim()
      || (import.meta.env.VITE_STATEMENT_BANK_NAME as string) || '—',
    accountNo: typePay?.accountNo || rowPay?.accountNo?.trim()
      || (import.meta.env.VITE_STATEMENT_BANK_ACCOUNT as string) || '—',
    ifsc: typePay?.ifsc || rowPay?.ifsc?.trim()
      || (import.meta.env.VITE_STATEMENT_BANK_IFSC as string) || '—',
    accountName: typePay?.payeeName || rowPay?.payeeName?.trim()
      || (import.meta.env.VITE_STATEMENT_BANK_ACCOUNT_NAME as string) || STATEMENT_COMPANY.legalName,
  };

  const instalmentLabel = interestOnly ? 'Interest / period' : emi ? 'Monthly EMI' : 'Instalment';

  const notes = [
    emi
      ? 'Interest is charged on a flat basis on the original principal for the full tenure.'
      : interestOnly
        ? 'Each period due is interest on the outstanding principal; principal is repaid at settlement.'
        : 'Interest was deducted upfront at disbursement; each instalment repays principal.',
    'The final instalment may be adjusted slightly to correct rounding on earlier instalments.',
    'Payments received after the due date may attract late payment charges as per your loan agreement.',
    `For queries, contact ${supportContactLine()}.`,
  ];

  const generatedAt = new Date().toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });

  const interestShare = totalPayable > 0 ? (loan.interest / totalPayable) * 100 : 0;

  return {
    companyName: STATEMENT_COMPANY.legalName,
    companySubtitle: companySubtitle(),
    documentTitle: 'LOAN STATEMENT',
    generatedAt,
    loanTypeLabel: LOAN_LABELS[loan.type],
    borrower: customerName,
    mobileMasked: maskMobile(customerMobile),
    loanNumber: loan.loanNumber,
    loanAmount: loan.principal,
    instalmentLabel,
    instalmentAmount: instalment,
    disbursedOn: fmtDate(loan.loanDate),
    tenureLabel,
    frequency: freq,
    interestRateLabel: rateLabel,
    firstDue: fmtDate(firstDue),
    lastDue: typeof lastDue === 'string' && lastDue.includes('-') ? fmtDate(lastDue) : String(lastDue),
    nextSn,
    nextOfTotal: `${nextSn} of ${totalTerm || schedule.length}`,
    nextAmount: nextRow?.instalment ?? instalment,
    nextDueDate: fmtDate(nextDueDate),
    nextDueInDays,
    outstanding: emi || interestOnly ? outstanding : principalRemaining,
    totalInterest: emi ? loan.interest : totalInterest || loan.interest,
    totalPayable,
    progressPaid: paidCount,
    progressTotal: interestOnly
      ? Math.max(schedule.filter((r) => !r.settled).length, paidCount)
      : totalTerm,
    progressReceived: scheduleCollected,
    progressPrincipalPct,
    schedule: scheduleDecorated,
    totals: { instalment: totalInstal, principal: totalPrincipal, interest: totalInterest },
    principalPct: Math.round((100 - interestShare) * 10) / 10,
    interestPct: Math.round(interestShare * 10) / 10,
    pay,
    notes,
    tableInstalmentHeader: emi ? 'EMI' : interestOnly ? 'Due' : 'Instalment',
  };
}