import type { Loan } from '@/mock/DataContext';
import { LoanStatementDocument, useStatementModel } from '@/components/LoanStatementDocument';

/** Navy/teal loan statement — matches on-screen layout and PDF export. */
export function StatementView({ loan }: { loan: Loan }) {
  const model = useStatementModel(loan);
  if (model.schedule.length === 0) {
    return (
      <p className="rounded-xl border-[0.5px] border-slate-200/70 bg-slate-50/50 p-8 text-center text-sm text-muted dark:border-white/[.06] dark:bg-white/[.02]">
        No instalment schedule for this loan type.
      </p>
    );
  }
  return <LoanStatementDocument model={model} />;
}
