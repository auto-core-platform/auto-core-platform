import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { useLegacyOpenItemOverdueFlag } from '@/api/useLegacyOpenItems'
import { Badge } from '@/components/ui/badge'
import { formatDateShort } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { canSeeLegacyOverdueFlag, canSeeLegacyOverdueFlagAtIntake } from '@/lib/legacy-open-items-access'

/** The payment hint itself: no amounts, blocks nothing. `asOf` dates overdue legacy items. */
export function PaymentHintBadge({ asOf }: { asOf?: string | null }) {
  const { t } = useTranslation('customers')
  useEffect(() => {
    void ensureNamespaceLoaded('customers')
  }, [])
  return (
    <Badge variant='destructive' className='w-fit max-w-full whitespace-normal' data-testid='overdue-invoices-hint'>
      {t('detail.overdueInvoicesHint')}
      {asOf ? ` · ${t('detail.overdueInvoicesHintAsOf', { date: formatDateShort(asOf) })}` : ''}
    </Badge>
  )
}

/** "Something is overdue, ask accounting" for roles without finance access: legacy items and ACP invoices in one. */
export function OverdueInvoicesHint({ customerId }: { customerId: string | undefined }) {
  const access = useAccess()
  return <CustomerPaymentHint customerId={customerId} allowed={canSeeLegacyOverdueFlag(access)} />
}

/** The same hint for the customer picked while an order is created. */
export function IntakePaymentHint({ customer }: { customer: { id: string } | null | undefined }) {
  const access = useAccess()
  return <CustomerPaymentHint customerId={customer?.id} allowed={canSeeLegacyOverdueFlagAtIntake(access)} />
}

function CustomerPaymentHint({ customerId, allowed }: { customerId: string | undefined; allowed: boolean }) {
  useEffect(() => {
    void ensureNamespaceLoaded('customers')
  }, [])
  const flag = useLegacyOpenItemOverdueFlag(customerId ?? '', Boolean(customerId) && allowed)
  return flag.data?.has_overdue ? <PaymentHintBadge asOf={flag.data.as_of} /> : null
}
