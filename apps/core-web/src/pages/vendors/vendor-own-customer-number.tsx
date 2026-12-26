import { useTranslation } from 'react-i18next'
import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { z } from 'zod'
import { InlineEdit } from '@/components/inline-edit/InlineEdit'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { Vendor } from '@/api/types'
import { VENDOR_ACCOUNT_NUMBER_MAX_LENGTH } from './vendor-fields'

/** Our own customer number at the supplier (AUT-1831): optional, editable inline, one-tap copy for phone orders and portals. */
export function VendorOwnCustomerNumber({
  vendor,
  canEdit,
  onSave,
}: {
  vendor: Vendor
  canEdit: boolean
  onSave: (value: string) => Promise<void> | void
}) {
  const { t } = useTranslation('finance')
  const value = vendor.own_customer_number ?? ''
  const schema = z
    .string()
    .trim()
    .max(VENDOR_ACCOUNT_NUMBER_MAX_LENGTH, t('vendors.detail.ownCustomerNumber.tooLong', { max: VENDOR_ACCOUNT_NUMBER_MAX_LENGTH }))

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      toast.success(t('vendors.detail.ownCustomerNumber.copied'))
    } catch {
      toast.error(t('vendors.detail.ownCustomerNumber.copyFailed'))
    }
  }

  return (
    <div className='pt-2 border-t'>
      <span className='text-sm font-medium'>{t('vendors.detail.ownCustomerNumber.label')}</span>
      <div className='mt-1 flex items-center gap-2'>
        <div className='min-w-0 flex-1'>
          <InlineEdit
            value={value}
            onSave={(nextValue) => onSave(nextValue)}
            schema={schema}
            maxLength={VENDOR_ACCOUNT_NUMBER_MAX_LENGTH}
            placeholder={t('vendors.detail.ownCustomerNumber.placeholder')}
            emptyText={t('vendors.detail.ownCustomerNumber.add')}
            ariaLabel={t('vendors.detail.ownCustomerNumber.aria')}
            readOnly={!canEdit}
          />
        </div>
        {value ? (
          // Plain button: copying is a utility, not an entity action of the Cmd+K registry.
          <button
            type='button'
            className={cn(buttonVariants({ variant: 'outline', size: 'icon' }), 'min-h-11 min-w-11 shrink-0')}
            aria-label={t('vendors.detail.ownCustomerNumber.copy')}
            onClick={() => void copy()}
          >
            <Copy className='h-4 w-4' aria-hidden='true' />
          </button>
        ) : null}
      </div>
    </div>
  )
}
