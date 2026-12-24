import { useTranslation } from 'react-i18next'
import { AlertTriangle } from 'lucide-react'
import type { BankImportAccount, BankStatementImportItem } from '@/api/useBankReconciliation'
import { Alert } from '@/components/ui/alert'
import { formatCurrency, formatIsoDateOnly } from '@/lib/format'
import { hasBalanceDifference } from './bank-balance-difference'

/** Opening and closing balance of one import, with what does not add up (AUT-2926). */
export function ImportBalances({ item }: { item: BankStatementImportItem }) {
  const { t } = useTranslation('finance')
  return (
    <>
      {item.opening_balance ? (
        <p className="text-muted-foreground">
          {t('bankReconciliation.imports.openingBalance', { amount: formatCurrency(item.opening_balance) })}
        </p>
      ) : null}
      {item.closing_balance ? (
        <p className="text-muted-foreground">
          {t('bankReconciliation.imports.closingBalance', { amount: formatCurrency(item.closing_balance) })}
        </p>
      ) : null}
      {hasBalanceDifference(item.balance_difference) ? (
        <p className="font-medium text-destructive">
          {t('bankReconciliation.imports.difference', { amount: formatCurrency(item.balance_difference) })}
        </p>
      ) : null}
      {item.balance_break ? (
        <p className="font-medium text-destructive">
          {t('bankReconciliation.imports.missing', { amount: formatCurrency(item.balance_break) })}
        </p>
      ) : null}
    </>
  )
}

export function BalanceWarning({ account }: { account: BankImportAccount }) {
  const { t } = useTranslation('finance')
  if (account.balance_issues.length === 0) return null
  return (
    <Alert variant="destructive" className="mt-2 flex items-start gap-2" data-testid="bank-import-balance-issue">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <ul>
        {account.balance_issues.map((issue) => (
          <li key={`${issue.import_id}-${issue.kind}`}>
            {t(
              issue.kind === 'DIFFERENCE'
                ? 'bankReconciliation.imports.issueDifference'
                : 'bankReconciliation.imports.issueMissing',
              {
                date: issue.booking_from ? formatIsoDateOnly(issue.booking_from) : '',
                amount: formatCurrency(issue.amount),
              },
            )}
          </li>
        ))}
      </ul>
    </Alert>
  )
}
