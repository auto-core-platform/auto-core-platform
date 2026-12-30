import { useTranslation } from 'react-i18next'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { customerPaymentId } from '@/features/actions/customer-payment-actions'
import type { CustomerPayment } from './use-customer-payment'

export function CustomerPaymentButton({ customerId, payment }: { customerId: string; payment: Pick<CustomerPayment, 'access' | 'definitions' | 'record' | 'context'> }) {
  const { t } = useTranslation('finance')
  return (
    <RegistryActionByIdButton
      className="min-h-11"
      variant="outline"
      definitions={payment.definitions}
      actionId={customerPaymentId(customerId)}
      label={t('receivables.customerPayment.action')}
      record={payment.record}
      runContext={payment.context}
      access={payment.access}
    />
  )
}
