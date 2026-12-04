import { useEffect } from 'react'
import { isCustomerBlocked } from '@/components/customers/CustomerBlockBadge'
import {
  CustomerBlockOverrideControl,
  useCustomerBlockOverrideDraft,
  type CustomerBlockOverridePayload,
} from '@/components/customers/CustomerBlockOverrideControl'

/** Owner override for issuing a workshop invoice when the customer is blocked. */
export function InvoiceIssueBlockControl({
  blockLevel,
  blockReason,
  onChange,
}: {
  blockLevel?: string | null
  blockReason?: string | null
  onChange: (payload: CustomerBlockOverridePayload | undefined) => void
}) {
  const override = useCustomerBlockOverrideDraft()
  useEffect(() => {
    return () => onChange(undefined)
  }, [onChange])
  if (!isCustomerBlocked(blockLevel)) return null

  const publish = (enabled: boolean, reason: string) => {
    const trimmed = reason.trim()
    onChange(enabled && trimmed ? { overrideCustomerBlock: true, blockOverrideReason: trimmed } : undefined)
  }

  return (
    <div className='mb-3'>
      <CustomerBlockOverrideControl
        idPrefix='invoice-issue'
        blockLevel={blockLevel}
        blockReason={blockReason}
        isOwner={override.isOwner}
        overrideEnabled={override.overrideEnabled}
        onOverrideEnabledChange={(enabled) => {
          override.setOverrideEnabled(enabled)
          publish(enabled, override.overrideReason)
        }}
        overrideReason={override.overrideReason}
        onOverrideReasonChange={(reason) => {
          override.setOverrideReason(reason)
          publish(override.overrideEnabled, reason)
        }}
      />
    </div>
  )
}
