import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { isLegacyOwner } from '@/access/legacy-roles'
import { useAuthSession } from '@/api/auth-session'
import { useFinanceSettings, useUpdateFinanceSettings } from '@/api/useFinance'
import { CostBearerPayersPanel } from '@/components/settings/cost-bearer-payers-panel'
import { SettingsSectionHeading } from '@/components/settings/SettingsSectionHeading'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { getErrorMessage } from '@/lib/error-utils'

/** AUT-640: tenant flag for split invoicing (OWNER only) and the payers of warranty/goodwill lines. */
export function SplitInvoicingSettings() {
  const { t } = useTranslation(['settings', 'common'])
  const { data: settings } = useFinanceSettings()
  const update = useUpdateFinanceSettings()
  const isOwner = isLegacyOwner(useAuthSession().data?.activeRole)
  const enabled = settings?.split_invoicing_enabled === true

  const toggle = async (next: boolean) => {
    try {
      await update.mutateAsync({ split_invoicing_enabled: next })
      toast.success(t('finance.toast.updated'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('finance.toast.updateFailed')))
    }
  }

  return (
    <div className="space-y-6 rounded-lg border bg-card p-6 shadow-sm" data-testid="split-invoicing-settings">
      <div className="flex items-center gap-1">
        <SettingsSectionHeading title={t('finance.splitInvoicing.title')} />
        <InfoHint label={t('finance.splitInvoicing.title')}>{t('finance.splitInvoicing.toggleHint')}</InfoHint>
      </div>
      <div className="flex min-h-11 items-center gap-3">
        <Checkbox
          id="split-invoicing-enabled"
          checked={enabled}
          disabled={!isOwner || update.isPending || !settings}
          onCheckedChange={(checked) => void toggle(checked === true)}
        />
        <Label htmlFor="split-invoicing-enabled" className="flex min-h-11 items-center">{t('finance.splitInvoicing.toggle')}</Label>
        {!isOwner ? <span className="text-xs text-muted-foreground">{t('finance.splitInvoicing.ownerOnly')}</span> : null}
      </div>
      {enabled ? <CostBearerPayersPanel /> : null}
    </div>
  )
}
