import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Loader2, Undo2 } from 'lucide-react'
import type { BankTransactionAllocation } from '@/api/useBankReconciliation'
import { Button } from '@/components/ui/button'
import { formatCurrency, formatDateTime } from '@/lib/format'

export function BankAllocationList({
  allocations,
  canUndo,
  isUndoing,
  onRequestUndo,
}: {
  allocations: readonly BankTransactionAllocation[]
  canUndo: boolean
  isUndoing: boolean
  onRequestUndo: (allocation: BankTransactionAllocation) => void
}) {
  const { t } = useTranslation('finance')
  if (allocations.length === 0) return null

  return (
    <section className="space-y-2" data-testid="bank-allocation-list">
      <h3 className="text-sm font-medium text-foreground">{t('bankReconciliation.allocations.heading')}</h3>
      <ul className="divide-y divide-border rounded-md border border-border">
        {allocations.map((allocation) => (
          <li
            key={allocation.id}
            className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
            data-allocation-id={allocation.id}
          >
            <div className="min-w-0 space-y-0.5 text-sm">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Link
                  to={`/sales/invoices/${allocation.invoice_id}`}
                  className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-2 hover:underline sm:min-h-0"
                >
                  {allocation.invoice_number ?? t('bankReconciliation.allocations.invoiceFallback')}
                </Link>
                <span className="font-semibold tabular-nums">{formatCurrency(Number(allocation.amount))}</span>
              </div>
              {allocation.customer_name ? (
                <p className="truncate text-muted-foreground">{allocation.customer_name}</p>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {allocation.confirmed_by_name
                  ? t('bankReconciliation.allocations.confirmedBy', {
                      name: allocation.confirmed_by_name,
                      date: formatDateTime(allocation.confirmed_at),
                    })
                  : t('bankReconciliation.allocations.confirmedAt', {
                      date: formatDateTime(allocation.confirmed_at),
                    })}
              </p>
            </div>
            {canUndo ? (
              <Button
                variant="outline"
                size="sm"
                className="min-h-11 sm:min-h-0"
                disabled={isUndoing}
                onClick={() => onRequestUndo(allocation)}
              >
                {isUndoing ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Undo2 className="mr-2 h-4 w-4" aria-hidden="true" />
                )}
                {t('bankReconciliation.allocations.undo')}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  )
}
