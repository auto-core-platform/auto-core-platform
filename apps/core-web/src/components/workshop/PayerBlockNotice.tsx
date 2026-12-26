import { useTranslation } from 'react-i18next'

import { BillToCustomerPicker } from '@/components/customers/BillToCustomerPicker'
import { CustomerBlockOverrideControl } from '@/components/customers/CustomerBlockOverrideControl'
import type { PayerBlock } from '@/features/workshop/use-payer-block'

/**
 * AUT-4624: names the blocked payer and offers "other payer"; the owner may give a reason instead.
 * `offerPicker` is off where the payer picker is already on screen.
 */
export function PayerBlockNotice({ block, offerPicker = true }: { block: PayerBlock; offerPicker?: boolean }) {
  const { t } = useTranslation('workshop')
  if (!block.refusal) return null

  return (
    <div className='space-y-2' data-testid='payer-block'>
      <p role='alert' className='text-sm text-destructive'>{block.refusal.message}</p>
      {offerPicker && (
        <div className='space-y-1'>
          <div className='text-sm text-muted-foreground'>{t('orderParties.otherPayer')}</div>
          <BillToCustomerPicker
            value={block.otherPayer}
            excludeId={block.customerId}
            onChange={block.setOtherPayer}
            labels={{
              none: t('orderParties.choosePayer'),
              search: t('orderParties.search'),
              loading: t('orderParties.loading'),
              empty: t('orderParties.empty'),
              clear: t('orderParties.clear'),
              ariaLabel: t('orderParties.otherPayer'),
            }}
          />
        </div>
      )}
      {block.needsException && (
        <CustomerBlockOverrideControl
          idPrefix='payer-block-override'
          blockLevel='ALL'
          blockReason={block.refusal.reason}
          isOwner={block.override.isOwner}
          overrideEnabled={block.override.overrideEnabled}
          onOverrideEnabledChange={block.override.setOverrideEnabled}
          overrideReason={block.override.overrideReason}
          onOverrideReasonChange={block.override.setOverrideReason}
        />
      )}
    </div>
  )
}
