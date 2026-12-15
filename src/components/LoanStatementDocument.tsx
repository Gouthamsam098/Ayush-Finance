import { Fragment, useMemo } from 'react';
import type { Loan } from '@/mock/DataContext';
import { behavesInterestOnly, useData } from '@/mock/DataContext';
import { fmtDate, inr, initials } from '@/lib/format';
import { buildStatementModel, type ScheduleRowStatus, type StatementModel } from '@/lib/statement/statementModel';
import { STMT } from '@/lib/statement/statementTheme';
import { readLoanTypeUpiMap } from '@/lib/loanTypeUpiStore';

const PAGE1_ROWS = 18;

function StatusBadge({ status }: { status: ScheduleRowStatus }) {
  if (status === 'paid' || status === 'settled') {
    return (
      <span
        className="inline-block rounded-[10px] px-[7px] py-[2px] text-[7.5px] font-bold tracking-wide"
        style={{ background: STMT.greenBg, color: STMT.green }}
      >
        {status === 'settled' ? 'SETTLED' : 'PAID'}
      </span>
    );
  }
  if (status === 'next') {
    return (
      <span
        className="inline-block rounded-[10px] px-[7px] py-[2px] text-[7.5px] font-bold tracking-wide text-white"
        style={{ background: STMT.teal }}
      >
        NEXT DUE
      </span>
    );
  }
  return (
    <span
      className="inline-block rounded-[10px] border px-[6px] py-[1px] text-[7.5px] font-bold tracking-wide"
      style={{ borderColor: '#CBD2DC', color: '#7A8594' }}
    >
      UPCOMING
    </span>
  );
}

function ScheduleTable({
  rows,
  instalmentHeader,
  showTotal,
  model,
}: {
  rows: StatementModel['schedule'];
  instalmentHeader: string;
  showTotal?: boolean;
  model: StatementModel;
}) {
  let prevYear: number | null = null;
  return (
    <table className="w-full min-w-[640px] border-collapse text-[9.5px] tabular-nums" style={{ color: STMT.ink }}>
      <thead>
        <tr>
          {['#', 'Due Date', 'Opening', instalmentHeader, 'Principal', 'Interest', 'Closing', 'Status'].map((h, i) => (
            <th
              key={h}
              className="px-2 py-[7px] text-[8.5px] font-semibold uppercase tracking-wide text-white"
              style={{
                background: STMT.navy,
                textAlign: i === 0 || i === 7 ? 'center' : i === 1 ? 'left' : 'right',
                borderRadius: i === 0 ? '6px 0 0 0' : i === 7 ? '0 6px 0 0' : undefined,
              }}
            >
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ row, status, paidOn, year }) => {
          const showYear = year !== prevYear;
          prevYear = year;
          const paid = status === 'paid' || status === 'settled';
          const isNext = status === 'next';
          return (
            <Fragment key={row.sn}>
              {showYear && (
                <tr>
                  <td
                    colSpan={8}
                    className="border-b px-2 py-[7px] text-[8px] font-bold uppercase tracking-wide"
                    style={{ color: STMT.teal, borderColor: STMT.teal, background: '#fff' }}
                  >
                    {year}
                  </td>
                </tr>
              )}
              <tr
                style={{
                  background: isNext ? STMT.tealBg : row.sn % 2 === 0 ? '#FAFBFC' : undefined,
                  fontWeight: isNext ? 700 : undefined,
                }}
              >
                <td
                  className="border-b px-2 py-[5.4px] text-center"
                  style={{
                    borderColor: '#EEF1F5',
                    color: STMT.mute,
                    boxShadow: isNext ? `inset 3px 0 0 ${STMT.teal}` : undefined,
                  }}
                >
                  {row.sn}
                </td>
                <td className="border-b px-2 py-[5.4px] text-left" style={{ borderColor: '#EEF1F5', color: paid ? '#8A93A0' : STMT.ink }}>
                  {fmtDate(row.dueDate)}
                  {paid && paidOn && (
                    <span className="mt-0.5 block text-[7.5px] font-medium" style={{ color: STMT.green }}>
                      Paid {fmtDate(paidOn)}
                    </span>
                  )}
                </td>
                <td className="border-b px-2 py-[5.4px] text-right" style={{ borderColor: '#EEF1F5', color: paid ? '#8A93A0' : undefined }}>
                  {inr(row.opening)}
                </td>
                <td className="border-b px-2 py-[5.4px] text-right font-semibold" style={{ borderColor: '#EEF1F5', color: paid ? '#8A93A0' : undefined }}>
                  {inr(row.instalment)}
                </td>
                <td className="border-b px-2 py-[5.4px] text-right" style={{ borderColor: '#EEF1F5', color: paid ? '#8A93A0' : undefined }}>
                  {inr(row.principal)}
                </td>
                <td className="border-b px-2 py-[5.4px] text-right" style={{ borderColor: '#EEF1F5', color: paid ? '#8A93A0' : undefined }}>
                  {inr(row.interest)}
                </td>
                <td className="border-b px-2 py-[5.4px] text-right font-bold" style={{ borderColor: '#EEF1F5', color: paid ? '#8A93A0' : undefined }}>
                  {inr(row.closing)}
                </td>
                <td className="border-b px-2 py-[5.4px] text-center" style={{ borderColor: '#EEF1F5' }}>
                  <StatusBadge status={status} />
                </td>
              </tr>
            </Fragment>
          );
        })}
        {showTotal && (
          <tr>
            {['', 'TOTAL', '', inr(model.totals.instalment), inr(model.totals.principal), inr(model.totals.interest), '', ''].map((cell, i) => (
              <td
                key={i}
                className="px-2 py-2 text-[10.5px] font-bold"
                style={{
                  color: STMT.navy,
                  borderTop: `2px solid ${STMT.navy}`,
                  borderBottom: `3px double ${STMT.navy}`,
                  textAlign: i === 1 ? 'left' : 'right',
                  background: '#fff',
                }}
              >
                {cell}
              </td>
            ))}
          </tr>
        )}
      </tbody>
    </table>
  );
}

function StmtHeader({
  model,
  compact,
}: {
  model: StatementModel;
  compact?: boolean;
}) {
  const letter = initials(model.companyName).slice(0, 1) || 'A';
  return (
    <div className="flex items-start justify-between border-b-2 pb-3.5" style={{ borderColor: STMT.navy }}>
      <div className="flex items-center gap-2.5">
        <div
          className="relative grid h-[38px] w-[38px] place-items-center rounded-[9px] text-[17px] font-bold text-white"
          style={{ background: STMT.navy }}
        >
          {letter}
          <span
            className="absolute bottom-1.5 right-1.5 h-2 w-2 rounded-full"
            style={{ background: STMT.teal }}
          />
        </div>
        <div>
          <div className="text-[15px] font-bold" style={{ color: STMT.navy }}>{model.companyName}</div>
          <div className="mt-0.5 text-[9.5px]" style={{ color: STMT.mute }}>
            {compact ? `${model.borrower} · ${model.loanNumber}` : model.companySubtitle}
          </div>
        </div>
      </div>
      <div className="text-right">
        <h1 className="text-[17px] font-bold tracking-[1.5px]" style={{ color: STMT.navy }}>
          {model.documentTitle}
        </h1>
        <p className="mt-0.5 text-[9.5px]" style={{ color: STMT.mute }}>
          {compact
            ? 'Repayment schedule (continued)'
            : `${model.loanTypeLabel} · Generated ${model.generatedAt}`}
        </p>
      </div>
    </div>
  );
}

function PrincipalDonut({ model }: { model: StatementModel }) {
  const p = Math.max(0, Math.min(100, model.principalPct));
  const circ = 2 * Math.PI * 15.9;
  const principalLen = (p / 100) * circ;
  const interestLen = circ - principalLen;
  return (
    <div className="flex items-center gap-3.5">
      <svg width="92" height="92" viewBox="0 0 42 42" aria-hidden>
        <circle cx="21" cy="21" r="15.9" fill="none" stroke="#E9EDF2" strokeWidth="6" />
        <circle
          cx="21" cy="21" r="15.9" fill="none" stroke={STMT.navy} strokeWidth="6"
          strokeDasharray={`${principalLen} ${circ - principalLen}`}
          strokeDashoffset={circ * 0.25}
        />
        <circle
          cx="21" cy="21" r="15.9" fill="none" stroke={STMT.teal} strokeWidth="6"
          strokeDasharray={`${interestLen} ${circ - interestLen}`}
          strokeDashoffset={circ * 0.25 - principalLen}
        />
      </svg>
      <div className="text-[10px] leading-[1.9]">
        <div>
          <span className="mr-1.5 inline-block h-2 w-2 rounded-[2px]" style={{ background: STMT.navy }} />
          Principal <b>{inr(model.loanAmount)}</b> · {model.principalPct}%
        </div>
        <div>
          <span className="mr-1.5 inline-block h-2 w-2 rounded-[2px]" style={{ background: STMT.teal }} />
          Interest <b>{inr(model.totalInterest)}</b> · {model.interestPct}%
        </div>
      </div>
    </div>
  );
}

function StatementPage({
  children,
  footer,
  className = '',
}: {
  children: React.ReactNode;
  footer: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`relative mx-auto mb-6 overflow-hidden bg-white shadow-card ${className}`}
      style={{ maxWidth: 794, minHeight: 600, padding: '44px 48px 56px', color: STMT.ink }}
    >
      {children}
      <div
        className="absolute bottom-[22px] left-12 right-12 flex justify-between border-t pt-2 text-[8px]"
        style={{ borderColor: STMT.line, color: STMT.mute }}
      >
        {footer}
      </div>
    </div>
  );
}

export function LoanStatementDocument({ model }: { model: StatementModel }) {
  const page1 = model.schedule.slice(0, PAGE1_ROWS);
  const page2 = model.schedule.slice(PAGE1_ROWS);
  const totalPages = model.schedule.length > 0 ? 2 : 1;
  const progressPct = model.progressTotal > 0
    ? Math.max(0, Math.min(100, (model.progressPaid / model.progressTotal) * 100))
    : 0;
  const dueLine = model.nextDueInDays != null
    ? model.nextDueInDays < 0
      ? <>Overdue by <b style={{ color: '#5FE0D4' }}>{Math.abs(model.nextDueInDays)} days</b></>
      : model.nextDueInDays === 0
        ? <>Due <b style={{ color: '#5FE0D4' }}>today</b></>
        : <>Due on <b style={{ color: '#5FE0D4' }}>{model.nextDueDate}</b> · in {model.nextDueInDays} days</>
    : <>Due on <b style={{ color: '#5FE0D4' }}>{model.nextDueDate}</b></>;

  return (
    <div className="max-h-[78vh] overflow-y-auto rounded-xl border-[0.5px] border-slate-200/80 dark:border-white/[.08]" style={{ background: '#d9dde3' }}>
      <StatementPage
        footer={
          <>
            <span>{model.companyName} · Confidential</span>
            <span>{model.loanNumber} · Page 1 of {totalPages}</span>
          </>
        }
      >
        <StmtHeader model={model} />
        <div
          className="mt-[18px] grid grid-cols-1 gap-0 rounded-lg p-3.5 sm:grid-cols-2 sm:gap-x-7"
          style={{ background: STMT.soft }}
        >
          <div className="grid grid-cols-3 gap-x-3.5 gap-y-2.5">
            {[
              ['Borrower', model.borrower],
              ['Mobile', model.mobileMasked],
              ['Loan Ref.', model.loanNumber],
              ['Loan Amount', inr(model.loanAmount)],
              [model.instalmentLabel, inr(model.instalmentAmount)],
              ['Disbursed On', model.disbursedOn],
            ].map(([l, v]) => (
              <Field key={l} label={l} value={v} />
            ))}
          </div>
          <div className="grid grid-cols-3 gap-x-3.5 gap-y-2.5 border-l pl-[22px] max-sm:mt-3 max-sm:border-l-0 max-sm:pl-0" style={{ borderColor: STMT.line }}>
            {[
              ['Loan Type', model.loanTypeLabel],
              ['Tenure', model.tenureLabel],
              ['Frequency', model.frequency],
              ['Interest', model.interestRateLabel],
              ['First due', model.firstDue],
              ['Last due', model.lastDue],
            ].map(([l, v]) => (
              <Field key={l} label={l} value={v} />
            ))}
          </div>
        </div>

        {model.schedule.length > 0 && (
          <>
            <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-[1.5fr_1fr_1fr_1fr]">
              <div className="relative overflow-hidden rounded-[10px] p-3.5 text-white" style={{ background: STMT.navy }}>
                <div className="text-[8px] font-semibold uppercase tracking-wide text-[#9FB3CC]">
                  Next · Instalment {model.nextOfTotal}
                </div>
                <div className="mt-1 text-[25px] font-bold">{inr(model.nextAmount)}</div>
                <div className="mt-1 text-[10px] text-[#D5E0EE]">{dueLine}</div>
              </div>
              {[
                ['Outstanding', inr(model.outstanding), 'Balance remaining'],
                ['Total Interest', inr(model.totalInterest), `${model.interestRateLabel.split(' ')[0]} of principal`],
                ['Total Payable', inr(model.totalPayable), 'Principal + interest'],
              ].map(([l, v, s]) => (
                <div key={l} className="rounded-[10px] border p-3.5" style={{ borderColor: STMT.line }}>
                  <div className="text-[8px] font-semibold uppercase tracking-wide" style={{ color: STMT.mute }}>{l}</div>
                  <div className="mt-1.5 text-base font-bold" style={{ color: STMT.navy }}>{v}</div>
                  <div className="mt-1 text-[9px]" style={{ color: STMT.mute }}>{s}</div>
                </div>
              ))}
            </div>

            <div className="mt-4">
              <div className="mb-1.5 flex justify-between text-[9.5px]" style={{ color: STMT.mute }}>
                <span>
                  <b style={{ color: STMT.ink }}>{model.progressPaid} of {model.progressTotal}</b>
                  {' '}instalments paid · {inr(model.progressReceived)} received
                </span>
                <span><b style={{ color: STMT.ink }}>{model.progressPrincipalPct}%</b> of principal repaid</span>
              </div>
              <div className="h-2 overflow-hidden rounded-md" style={{ background: '#E9EDF2' }}>
                <div
                  className="h-full rounded-md"
                  style={{
                    width: `${progressPct}%`,
                    background: `linear-gradient(90deg, ${STMT.teal}, #2BC4B8)`,
                  }}
                />
              </div>
            </div>

            <div className="mb-2 mt-5 flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-[12.5px] font-semibold" style={{ color: STMT.navy }}>Repayment Schedule</h2>
              <div className="flex gap-2.5">
                <StatusBadge status="paid" />
                <StatusBadge status="next" />
                <StatusBadge status="upcoming" />
              </div>
            </div>
            <div className="overflow-x-auto">
              <ScheduleTable
                rows={page1}
                instalmentHeader={model.tableInstalmentHeader}
                showTotal={page2.length === 0}
                model={model}
              />
            </div>
          </>
        )}
      </StatementPage>

      {model.schedule.length > 0 && (
        <StatementPage
          footer={
            <>
              <span>{model.companyName} · Confidential</span>
              <span>{model.loanNumber} · Page 2 of {totalPages}</span>
            </>
          }
        >
          <StmtHeader model={model} compact />
          <div className="h-3.5" />
          {page2.length > 0 && (
            <div className="mb-5 overflow-x-auto">
              <ScheduleTable rows={page2} instalmentHeader={model.tableInstalmentHeader} showTotal model={model} />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <PayBox model={model} />
            <div className="rounded-[10px] border p-4" style={{ borderColor: STMT.line }}>
              <h3 className="mb-2.5 text-[11px] font-semibold" style={{ color: STMT.navy }}>Principal vs interest</h3>
              <PrincipalDonut model={model} />
            </div>
          </div>

          <div className="mt-3.5 rounded-[10px] border p-4" style={{ borderColor: STMT.line }}>
            <h3 className="mb-2.5 text-[11px] font-semibold" style={{ color: STMT.navy }}>Notes</h3>
            <ul className="list-disc pl-3.5 text-[9.2px] leading-relaxed text-[#3A4555]">
              {model.notes.map((n) => <li key={n.slice(0, 24)}>{n}</li>)}
            </ul>
          </div>
          <p className="mt-[18px] text-center text-[8.5px] italic" style={{ color: STMT.mute }}>
            This is a computer-generated statement and does not require a signature.
          </p>
        </StatementPage>
      )}
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-[8px] font-semibold uppercase tracking-wide" style={{ color: STMT.mute }}>{label}</div>
      <div className="mt-0.5 text-[11.5px] font-semibold">{value}</div>
    </div>
  );
}

function PayBox({ model }: { model: StatementModel }) {
  return (
    <div className="rounded-[10px] border p-4" style={{ borderColor: STMT.line }}>
      <h3 className="mb-2.5 text-[11px] font-semibold" style={{ color: STMT.navy }}>How to pay</h3>
      <div className="grid grid-cols-[auto_1fr] gap-x-3.5 gap-y-1.5 text-[10px]">
        <span style={{ color: STMT.mute }}>UPI ID</span><b>{model.pay.upiId}</b>
        <span style={{ color: STMT.mute }}>Bank</span><b>{model.pay.bankName}</b>
        <span style={{ color: STMT.mute }}>Account No.</span><b>{model.pay.accountNo}</b>
        <span style={{ color: STMT.mute }}>IFSC</span><b>{model.pay.ifsc}</b>
        <span style={{ color: STMT.mute }}>Account Name</span><b>{model.pay.accountName}</b>
      </div>
      <div className="mt-2.5 rounded-md px-2.5 py-2 text-[9px]" style={{ background: STMT.tealBg, color: '#0E5F59' }}>
        Mention <b>{model.loanNumber}</b> as the payment remark so your EMI is credited correctly.
      </div>
    </div>
  );
}

export function useStatementModel(loan: Loan): StatementModel {
  const d = useData();
  const cust = d.customers.find((c) => c.id === loan.customerId);
  const interestOnly = behavesInterestOnly(loan);
  const collected = useMemo(() => {
    if (!interestOnly) return d.collectedFor(loan.id);
    return d.collections
      .filter((c) => c.loanId === loan.id && c.kind !== 'PRINCIPAL')
      .reduce((s, c) => s + c.amount, 0);
  }, [d.collections, d, loan.id, interestOnly]);

  return useMemo(
    () => buildStatementModel({
      loan,
      customerName: cust?.name ?? '—',
      customerMobile: loan.contact || cust?.mobile || '',
      collections: d.collections,
      collected,
      outstanding: d.outstandingFor(loan),
      loanTypeUpiMap: readLoanTypeUpiMap(),
    }),
    [loan, cust, d.collections, collected, d],
  );
}