import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useQueryClient } from '@tanstack/react-query'
import { authSessionKeys } from '@/api/auth-session'
import { useDunningSettings } from '@/api/dunning'
import { useFinanceSettings, useUpdateFinanceSettings } from '@/api/useFinance'
import { SettingsSectionHeading } from '@/components/settings/SettingsSectionHeading'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { DunningLevelsForm } from './dunning-levels-form'

/** Owner/Admin: switches dunning on for the business and sets its levels and fees. */
export function DunningSettingsCard({ canEdit }: { canEdit: boolean }) {
  return canEdit ? <DunningSettings /> : null
}

function DunningSettings() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const queryClient = useQueryClient()
  const { data: finance } = useFinanceSettings()
  const update = useUpdateFinanceSettings()
  const enabled = finance?.dunning_enabled === true
  const settings = useDunningSettings(enabled)

  const toggle = async (next: boolean) => {
    try {
      await update.mutateAsync({ dunning_enabled: next })
      // Route, navigation and columns follow the session flag.
      await queryClient.invalidateQueries({ queryKey: authSessionKeys.all })
      toast.success(t('dunning.settings.saved'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('dunning.settings.saveFailed')))
    }
  }

  return (
    <div className='space-y-4 rounded-lg border bg-card p-6 shadow-sm' data-testid='dunning-settings'>
      <div className='flex items-center gap-1'>
        <SettingsSectionHeading title={t('dunning.settings.title')} />
        <InfoHint label={t('dunning.settings.title')}>{t('dunning.settings.info')}</InfoHint>
      </div>
      <div className='flex min-h-11 items-center gap-3'>
        <Checkbox
          id='dunning-enabled'
          checked={enabled}
          disabled={!finance || update.isPending}
          onCheckedChange={(checked) => void toggle(checked === true)}
        />
        <Label htmlFor='dunning-enabled' className='flex min-h-11 items-center'>
          {t('dunning.settings.enable')}
        </Label>
      </div>
      {enabled && settings.isPending ? <Skeleton className='h-24 w-full' /> : null}
      {enabled && settings.isError ? (
        <p role='alert' className='text-sm'>
          {getErrorMessage(settings.error, t('dunning.settings.loadFailed'))}
        </p>
      ) : null}
      {enabled && settings.data ? <DunningLevelsForm settings={settings.data} /> : null}
    </div>
  )
}
