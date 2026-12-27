import { useTranslation } from 'react-i18next'
import type { CashReport } from '@/api/cash-closing'
import { formatCurrency } from '@/lib/format'

export const money = (amount: string) => formatCurrency(Number(amount))

export function Rows({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3">
          <dt className="min-w-0 break-words">{label}</dt>
          <dd className="whitespace-nowrap tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Totals per payment kind, business case and user, and what the TSE did not sign. */
export function ClosingTotals({ totals }: { totals: CashReport['totals'] }) {
  const { t } = useTranslation('finance')
  return (
    <div className="space-y-2">
      <Rows rows={[[t('closing.cash'), money(totals.cash)], [t('closing.card'), money(totals.card)]]} />
      <Rows rows={totals.businessCases.map((row) => [t(`closing.cases.${row.businessCase}`), money(row.amount)])} />
      <Rows
        rows={totals.users.map((user) => [
          user.name ?? t('closing.unknownUser'),
          `${money(user.cash)} / ${money(user.card)}`,
        ])}
      />
      <Rows rows={[[t('closing.unsigned'), String(totals.unsignedCount)]]} />
    </div>
  )
}
