import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { useLegacyOpenItemOverdueFlag } from '@/api/useLegacyOpenItems'
import { Badge } from '@/components/ui/badge'
import { formatDateShort } from '@/lib/format'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { canSeeLegacyOverdueFlag } from '@/lib/legacy-open-items-access'

/** "Something is overdue, ask accounting" for roles without finance access: legacy items and ACP invoices in one, no amounts, blocks nothing. */
export function OverdueInvoicesHint({ customerId }: { customerId: string | undefined }) {
  const { t } = useTranslation('customers')
  useEffect(() => {
    void ensureNamespaceLoaded('customers')
  }, [])
  const access = useAccess()
  const flag = useLegacyOpenItemOverdueFlag(customerId ?? '', Boolean(customerId) && canSeeLegacyOverdueFlag(access))
  if (!flag.data?.has_overdue) return null
  const asOf = flag.data.as_of
  return (
    <Badge variant='destructive' className='w-fit max-w-full whitespace-normal' data-testid='overdue-invoices-hint'>
      {t('detail.overdueInvoicesHint')}
      {asOf ? ` · ${t('detail.overdueInvoicesHintAsOf', { date: formatDateShort(asOf) })}` : ''}
    </Badge>
  )
}
