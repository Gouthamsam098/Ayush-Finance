/** Navy / teal loan-statement palette — matches the approved HTML template. */
export const STMT = {
  navy: '#0B2545',
  teal: '#13A89E',
  tealBg: '#E6F6F4',
  ink: '#1A2433',
  mute: '#6B7686',
  line: '#E3E7EE',
  soft: '#F6F8FB',
  green: '#1E8E4E',
  greenBg: '#E7F5EC',
} as const;

export const STATEMENT_COMPANY = {
  legalName: (import.meta.env.VITE_COMPANY_LEGAL_NAME as string) || 'Anush Finserv',
  regLine: (import.meta.env.VITE_COMPANY_REG_LINE as string) || 'Loan services',
  supportEmail: (import.meta.env.VITE_SUPPORT_EMAIL as string) || '',
  supportPhone: (import.meta.env.VITE_SUPPORT_PHONE as string) || '',
};

export function companySubtitle(): string {
  const parts = [STATEMENT_COMPANY.regLine];
  if (STATEMENT_COMPANY.supportEmail) parts.push(STATEMENT_COMPANY.supportEmail);
  if (STATEMENT_COMPANY.supportPhone) parts.push(STATEMENT_COMPANY.supportPhone);
  return parts.filter(Boolean).join(' · ');
}

export function supportContactLine(): string {
  const parts: string[] = [];
  if (STATEMENT_COMPANY.supportEmail) parts.push(STATEMENT_COMPANY.supportEmail);
  if (STATEMENT_COMPANY.supportPhone) parts.push(`${STATEMENT_COMPANY.supportPhone} (Mon–Sat, 9 AM–6 PM)`);
  return parts.length ? parts.join(' or ') : 'your branch office';
}