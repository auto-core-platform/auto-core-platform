import { useState } from 'react'
import { isLegacyOwner } from '@/access/legacy-roles'
import { useTranslation } from 'react-i18next'
import { useAuthSession } from '@/api/auth-session'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { CustomerBlockBadge } from './CustomerBlockBadge'

interface CustomerBlockOverrideControlProps {
  blockLevel?: string | null
  blockReason?: string | null
  isOwner: boolean
  overrideEnabled: boolean
  onOverrideEnabledChange: (enabled: boolean) => void
  overrideReason: string
  onOverrideReasonChange: (reason: string) => void
  /** Keeps checkbox ids unique when more than one control is on the page. */
  idPrefix?: string
}

export function CustomerBlockOverrideControl({
  blockLevel,
  blockReason,
  isOwner,
  overrideEnabled,
  onOverrideEnabledChange,
  overrideReason,
  onOverrideReasonChange,
  idPrefix = 'customer-block-override',
}: CustomerBlockOverrideControlProps) {
  const { t } = useTranslation('customers')
  const checkboxId = `${idPrefix}-checkbox`
  const reasonId = `${idPrefix}-reason`

  return (
    <div className="rounded-md border border-destructive/30 bg-card p-3 space-y-2">
      <CustomerBlockBadge blockLevel={blockLevel} blockReason={blockReason} />
      {isOwner ? (
        <div className="space-y-2 pt-1">
          <div className="flex min-h-11 items-center gap-2">
            <Checkbox
              id={checkboxId}
              checked={overrideEnabled}
              onCheckedChange={(checked) => onOverrideEnabledChange(checked === true)}
            />
            <Label htmlFor={checkboxId} className="flex min-h-11 items-center text-sm font-normal">
              {t('block.overrideCheckbox')}
            </Label>
          </div>
          {overrideEnabled ? (
            <div className="space-y-1">
              <Label htmlFor={reasonId} className="text-xs">
                {t('block.overrideReasonLabel')}
              </Label>
              <Input
                id={reasonId}
                value={overrideReason}
                onChange={(e) => onOverrideReasonChange(e.target.value)}
                placeholder={t('block.overrideReasonPlaceholder')}
                maxLength={500}
                className="min-h-11"
              />
            </div>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-destructive">{t('block.overrideOwnerOnly')}</p>
      )}
    </div>
  )
}

export type CustomerBlockOverridePayload = {
  overrideCustomerBlock: true
  blockOverrideReason: string
}

/** The order response includes the customer row, so these columns are present even when the summary type omits them. */
export function customerBlockOf(customer: object | null | undefined): {
  blockLevel?: string | null
  blockReason?: string | null
} {
  if (!customer) return {}
  const row = customer as { block_level?: string | null; block_reason?: string | null }
  return { blockLevel: row.block_level, blockReason: row.block_reason }
}

export function useCustomerBlockOverrideDraft() {
  const isOwner = isLegacyOwner(useAuthSession().data?.activeRole)
  const [overrideEnabled, setOverrideEnabled] = useState(false)
  const [overrideReason, setOverrideReason] = useState('')

  const payloadFor = (blocked: boolean): CustomerBlockOverridePayload | undefined =>
    blocked && overrideEnabled
      ? { overrideCustomerBlock: true, blockOverrideReason: overrideReason.trim() }
      : undefined

  const blocksSubmit = (blocked: boolean) =>
    blocked && (!isOwner || !overrideEnabled || overrideReason.trim().length === 0)

  return {
    isOwner,
    overrideEnabled,
    setOverrideEnabled,
    overrideReason,
    setOverrideReason,
    payloadFor,
    blocksSubmit,
  }
}
