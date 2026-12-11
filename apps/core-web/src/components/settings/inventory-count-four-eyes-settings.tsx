import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { isLegacyOwner } from '@/access/legacy-roles'
import { useAuthSession } from '@/api/auth-session'
import { useFinanceSettings, useUpdateFinanceSettings } from '@/api/useFinance'
import { SettingsSectionHeading } from '@/components/settings/SettingsSectionHeading'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'

/** AUT-2122: tenant flag (OWNER only): the user who completed a stocktake may not post it. */
export function InventoryCountFourEyesSettings() {
  const { t } = useTranslation(['settings', 'common'])
  const { data: settings } = useFinanceSettings()
  const update = useUpdateFinanceSettings()
  const isOwner = isLegacyOwner(useAuthSession().data?.activeRole)
  const enabled = settings?.inventory_count_four_eyes === true

  const toggle = async (next: boolean) => {
    try {
      await update.mutateAsync({ inventory_count_four_eyes: next })
      toast.success(t('finance.toast.updated'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('finance.toast.updateFailed')))
    }
  }

  return (
    <div className="space-y-6 rounded-lg border bg-card p-6 shadow-sm" data-testid="inventory-count-four-eyes-settings">
      <div className="flex items-center gap-1">
        <SettingsSectionHeading title={t('finance.inventoryFourEyes.title')} />
        <InfoHint label={t('finance.inventoryFourEyes.title')}>{t('finance.inventoryFourEyes.toggleHint')}</InfoHint>
      </div>
      <div className="flex min-h-11 items-center gap-3">
        <Checkbox
          id="inventory-count-four-eyes"
          checked={enabled}
          disabled={!isOwner || update.isPending || !settings}
          onCheckedChange={(checked) => void toggle(checked === true)}
        />
        <Label htmlFor="inventory-count-four-eyes" className="flex min-h-11 items-center">{t('finance.inventoryFourEyes.toggle')}</Label>
        {!isOwner ? <span className="text-xs text-muted-foreground">{t('finance.inventoryFourEyes.ownerOnly')}</span> : null}
      </div>
    </div>
  )
}
