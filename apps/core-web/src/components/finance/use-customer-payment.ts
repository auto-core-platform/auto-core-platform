import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { createCustomerPaymentAction } from '@/features/actions/customer-payment-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import type { PayingCustomer } from './CustomerTransferDialog'

/** The buttons of the list and Cmd+K run the same definition and open the same dialog. */
export function useCustomerPayment(customers: PayingCustomer[]) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const [paying, setPaying] = useState<PayingCustomer | null>(null)
  const definitions = useMemo(() => [createCustomerPaymentAction(t)], [t])
  const record = useMemo(() => ({ customers }), [customers])
  const context = useMemo(() => ({ openPayment: setPaying }), [])
  usePublishPageActions(definitions, record, context, access)
  return { access, definitions, record, context, paying, close: () => setPaying(null) }
}

export type CustomerPayment = ReturnType<typeof useCustomerPayment>
