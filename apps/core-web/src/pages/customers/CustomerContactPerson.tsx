import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import type { CustomerDetailResponse } from './customer-detail-model'

/**
 * The contact person of a company (AUT-2994). Without one the card says so and offers to add it; the name fields
 * only open on request. Without `customer.update` there is nothing to add.
 */
export function CustomerContactPerson({
  customer,
  readOnly,
  children,
}: {
  customer: CustomerDetailResponse
  readOnly: boolean
  children: ReactNode
}) {
  const { t } = useTranslation('customers')
  const [adding, setAdding] = useState(false)
  const fieldsRef = useRef<HTMLDivElement>(null)
  const missing = !customer.first_name?.trim() && !customer.last_name?.trim()

  // The button is gone once the fields show: the focus moves on to the first of them.
  useEffect(() => {
    if (adding) fieldsRef.current?.querySelector<HTMLElement>('button')?.focus()
  }, [adding])

  if (missing && !adding) {
    return (
      <div className='flex flex-wrap items-center justify-between gap-2' data-testid='customer-no-contact'>
        <span className='text-sm text-muted-foreground'>{t('detail.noContactPerson')}</span>
        {readOnly ? null : (
          <Button type='button' variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={() => setAdding(true)}>
            {t('detail.addContactPerson')}
          </Button>
        )}
      </div>
    )
  }
  return <div ref={fieldsRef}>{children}</div>
}
