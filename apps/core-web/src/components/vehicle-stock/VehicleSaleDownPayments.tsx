import { DownPaymentsCard } from '@/components/down-payments/DownPaymentsCard'

type VehicleSaleDownPaymentsProps = {
  /** Null until the draft is saved; there is nothing to ask a down payment for before that. */
  saleId: string | null | undefined
  isDraft: boolean
  deposit: { rest: unknown; restUnknown?: boolean; amount: unknown } | null | undefined
}

/** AUT-3338: the down payments of a vehicle sale; a deposit that still counts can be taken over. */
export function VehicleSaleDownPayments({ saleId, isDraft, deposit }: VehicleSaleDownPaymentsProps) {
  if (!saleId) return null
  return (
    <DownPaymentsCard
      source={{ vehicleSaleId: saleId }}
      canRequest={isDraft}
      heldDeposit={deposit && (deposit.rest !== null || deposit.restUnknown) ? String(deposit.amount) : null}
    />
  )
}
