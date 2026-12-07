import type { Collection, Loan } from '@/mock/DataContext';
import type { ReportTxSort } from '@/lib/agentCollectionReport';

export function cmpTransactionDate(
  aDate: string,
  aId: number | string,
  bDate: string,
  bId: number | string,
  sort: ReportTxSort,
): number {
  if (aDate !== bDate) {
    return sort === 'NEWEST' ? (aDate < bDate ? 1 : -1) : (aDate < bDate ? -1 : 1);
  }
  if (typeof aId === 'number' && typeof bId === 'number') {
    return sort === 'NEWEST' ? bId - aId : aId - bId;
  }
  const as = String(aId);
  const bs = String(bId);
  return sort === 'NEWEST' ? bs.localeCompare(as) : as.localeCompare(bs);
}

export function sortByTransactionDate<T>(
  items: T[],
  getDate: (item: T) => string,
  getId: (item: T) => number | string,
  sort: ReportTxSort,
): T[] {
  return [...items].sort((a, b) => cmpTransactionDate(getDate(a), getId(a), getDate(b), getId(b), sort));
}

export function lastCollectionDateByLoan(collections: Collection[]): Map<number, string> {
  const m = new Map<number, string>();
  for (const c of collections) {
    const prev = m.get(c.loanId) ?? '';
    if (c.date > prev) m.set(c.loanId, c.date);
  }
  return m;
}

/** Latest recorded collection date, or loan date if none yet. */
export function loanListTransactionDate(loan: Loan, lastByLoan: Map<number, string>): string {
  return lastByLoan.get(loan.id) || loan.loanDate;
}