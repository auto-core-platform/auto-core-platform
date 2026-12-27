import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { CustomerMark } from './vehicle-customer-mark'

/** Name and mark below the number of a document that is not the holder's. */
export function CustomerMarkLine({ mark }: { mark: CustomerMark | null }) {
  const { t } = useTranslation('vehicles')
  if (!mark) return null
  return (
    <span data-testid='vehicle-document-customer' className='flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-normal text-muted-foreground'>
      {mark.name ? <span className='break-words'>{mark.name}</span> : null}
      <Badge variant='outline'>
        {t(mark.previousOwner ? 'detail.documentCustomer.previousOwner' : 'detail.documentCustomer.otherCustomer')}
      </Badge>
    </span>
  )
}

export function CustomerAmount({ mark, revealed, children }: { mark: CustomerMark | null; revealed: boolean; children: ReactNode }) {
  const { t } = useTranslation('vehicles')
  if (!mark?.hideAmount || revealed) return <>{children}</>
  return (
    <span>
      <span aria-hidden='true'>•••</span>
      <span className='sr-only'>{t('detail.documentCustomer.amountHidden')}</span>
    </span>
  )
}

export function AmountRevealToggle({ revealed, onToggle }: { revealed: boolean; onToggle: () => void }) {
  const { t } = useTranslation('vehicles')
  return (
    <Button
      type='button'
      variant='outline'
      size='sm'
      className='mt-2 min-h-11'
      data-action-exempt='ui-state'
      aria-pressed={revealed}
      onClick={onToggle}
    >
      {t(revealed ? 'detail.documentCustomer.hideAmounts' : 'detail.documentCustomer.showAmounts')}
    </Button>
  )
}
