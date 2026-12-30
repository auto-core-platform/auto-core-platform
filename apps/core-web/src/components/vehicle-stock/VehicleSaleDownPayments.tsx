import { useTranslation } from 'react-i18next'
import type { TaxCase } from '@/api/tax-case'
import { DownPaymentsCard } from '@/components/down-payments/DownPaymentsCard'
import { isTaxFreeCase } from '@/components/tax-case/tax-case-state'

type VehicleSaleDownPaymentsProps = {
  /** Null until the draft is saved; there is nothing to ask a down payment for before that. */
  saleId: string | null | undefined
  isDraft: boolean
  deposit: { rest: unknown; restUnknown?: boolean; amount: unknown } | null | undefined
  sale: { tax_case?: string } | undefined
}

/** AUT-3338: the down payments of a vehicle sale; a deposit that still counts can be taken over. */
export function VehicleSaleDownPayments({ saleId, isDraft, deposit, sale }: VehicleSaleDownPaymentsProps) {
  const { t } = useTranslation('sales')
  if (!saleId) return null
  return (
    <DownPaymentsCard
      source={{ vehicleSaleId: saleId }}
      canRequest={isDraft}
      blockedReason={isTaxFreeCase(sale?.tax_case as TaxCase | undefined) ? t('downPayments.taxFree') : undefined}
      heldDeposit={deposit && (deposit.rest !== null || deposit.restUnknown) ? String(deposit.amount) : null}
    />
  )
}
