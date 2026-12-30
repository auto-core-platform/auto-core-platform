import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { downloadTradeInStatement } from '@/api/vehicle-sale-trade-in-value'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { useTradeInAction } from './use-trade-in-action'

/** After the invoice its printed trade-in value is old: the open amount and a statement to hand over. */
export function TradeInStatement({
  saleId,
  invoiceNumber,
  openAmount,
  loanAmountMissing,
}: {
  saleId: string
  invoiceNumber: string
  openAmount: string | null
  /** AUT-4791: then there is no open amount to show and no statement to print. */
  loanAmountMissing: boolean
}) {
  const { t } = useTranslation('vehicleStock')

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
      {openAmount === null ? null : (
        <p className="text-sm font-medium" data-testid="trade-in-open-amount">
          {t('tradeInValue.statement.openAmount', { invoice: invoiceNumber, amount: formatCurrency(openAmount) })}
        </p>
      )}
      {loanAmountMissing ? (
        <p className="text-sm font-medium">{t('sale.tradeIn.restUnknown')}</p>
      ) : (
        <StatementButton saleId={saleId} invoiceNumber={invoiceNumber} />
      )}
    </div>
  )
}

function StatementButton({ saleId, invoiceNumber }: { saleId: string; invoiceNumber: string }) {
  const { t } = useTranslation('vehicleStock')
  const run = useCallback(() => {
    downloadTradeInStatement(saleId, `aufstellung-${invoiceNumber.replace(/[^a-z0-9]/gi, '_')}`).catch((error) =>
      toast.error(getErrorMessage(error, t('tradeInValue.downloadFailed'))),
    )
  }, [saleId, invoiceNumber, t])
  const button = useTradeInAction(saleId, 'statement', true, run)

  return <RegistryActionButton {...button} className="min-h-11" />
}
