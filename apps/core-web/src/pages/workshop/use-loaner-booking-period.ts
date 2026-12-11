import { useState } from 'react'
import {
  assessLoanerPeriod,
  defaultLoanerPeriod,
  loanerPeriodFromOrder,
  quickLoanerPeriod,
  type LoanerPeriod,
  type LoanerQuickRange,
} from './loaner-datetime'

type OrderTimes = { id: string; scheduled_start_at?: string | null; scheduled_end_at?: string | null }

/** Period state of the loaner booking dialog: prefill from the order, quick ranges and the plausibility check. */
export function useLoanerBookingPeriod(orders: OrderTimes[], selectedOrderId: string, initial?: LoanerPeriod) {
  const [period, setPeriod] = useState<LoanerPeriod>(() => initial ?? defaultLoanerPeriod())
  const selectedOrder = orders.find((order) => order.id === selectedOrderId)

  return {
    period,
    setPeriod,
    issue: assessLoanerPeriod(period.from, period.to),
    canUseOrderEnd: Boolean(selectedOrder?.scheduled_end_at),
    resetToDefault: () => setPeriod(defaultLoanerPeriod()),
    prefillFromOrder: (orderId: string) =>
      setPeriod(loanerPeriodFromOrder(orders.find((order) => order.id === orderId))),
    applyQuickRange: (kind: LoanerQuickRange) => {
      const range = quickLoanerPeriod(kind, period.from, selectedOrder?.scheduled_end_at)
      if (range) setPeriod(range)
    },
  }
}
