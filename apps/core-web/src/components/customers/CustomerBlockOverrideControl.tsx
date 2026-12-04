import { useTranslation } from 'react-i18next'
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
}

export function CustomerBlockOverrideControl({
  blockLevel,
  blockReason,
  isOwner,
  overrideEnabled,
  onOverrideEnabledChange,
  overrideReason,
  onOverrideReasonChange,
}: CustomerBlockOverrideControlProps) {
  const { t } = useTranslation('customers')

  return (
    <div className="rounded-md border border-destructive/30 bg-card p-3 space-y-2">
      <CustomerBlockBadge blockLevel={blockLevel} blockReason={blockReason} />
      {isOwner ? (
        <div className="space-y-2 pt-1">
          <div className="flex items-center gap-2">
            <Checkbox
              id="customer-block-override-checkbox"
              checked={overrideEnabled}
              onCheckedChange={(checked) => onOverrideEnabledChange(checked === true)}
            />
            <Label htmlFor="customer-block-override-checkbox" className="text-sm font-normal">
              {t('block.overrideCheckbox')}
            </Label>
          </div>
          {overrideEnabled ? (
            <div className="space-y-1">
              <Label htmlFor="customer-block-override-reason" className="text-xs">
                {t('block.overrideReasonLabel')}
              </Label>
              <Input
                id="customer-block-override-reason"
                value={overrideReason}
                onChange={(e) => onOverrideReasonChange(e.target.value)}
                placeholder={t('block.overrideReasonPlaceholder')}
                maxLength={500}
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
