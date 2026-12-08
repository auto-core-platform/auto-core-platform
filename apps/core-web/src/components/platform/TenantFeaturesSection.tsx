import * as React from 'react'
import { useTranslation } from 'react-i18next'

import type { PlatformTenant } from '@/api/platform-tenants'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'

export type TenantFeatureKey = 'customFieldsEnabled' | 'publicApiWriteEnabled'

const FEATURE_KEYS: TenantFeatureKey[] = ['customFieldsEnabled', 'publicApiWriteEnabled']

type TenantFeaturesSectionProps = {
  tenant: PlatformTenant
  isPending: boolean
  onConfirm: (feature: TenantFeatureKey, enabled: boolean) => Promise<boolean>
}

/** Per-tenant feature switches; every change is confirmed and only sent for the selected tenant. */
export function TenantFeaturesSection({ tenant, isPending, onConfirm }: TenantFeaturesSectionProps) {
  const { t } = useTranslation('platform')
  const [pending, setPending] = React.useState<{ feature: TenantFeatureKey; enabled: boolean } | null>(null)

  const handleConfirm = async () => {
    if (!pending) return
    if (await onConfirm(pending.feature, pending.enabled)) setPending(null)
  }

  return (
    <section className='mt-6 space-y-3 border-t border-border pt-6' data-testid='platform-tenant-features'>
      <div className='flex items-center gap-2'>
        <h3 className='text-sm font-semibold'>{t('tenants.features.title')}</h3>
        <InfoHint label={t('tenants.features.hintLabel')}>{t('tenants.features.scopeInfo')}</InfoHint>
      </div>
      {FEATURE_KEYS.map((feature) => (
        <div key={feature} className='flex items-start gap-3 py-1 max-sm:min-h-11'>
          <Checkbox
            id={`tenant-feature-${feature}`}
            checked={tenant[feature]}
            disabled={isPending}
            onCheckedChange={(next) => setPending({ feature, enabled: next === true })}
            className='mt-0.5'
          />
          <div className='space-y-0.5'>
            <Label htmlFor={`tenant-feature-${feature}`}>{t(`tenants.features.${feature}.label`)}</Label>
            <p className='text-xs text-muted-foreground'>{t(`tenants.features.${feature}.description`)}</p>
          </div>
        </div>
      ))}

      <Dialog open={pending !== null} onOpenChange={(open) => (open ? undefined : setPending(null))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {pending
                ? t(pending.enabled ? 'tenants.features.enableTitle' : 'tenants.features.disableTitle', {
                    feature: t(`tenants.features.${pending.feature}.label`),
                  })
                : ''}
            </DialogTitle>
            <DialogDescription className='sr-only'>{t('tenants.features.srDescription')}</DialogDescription>
          </DialogHeader>
          <p className='text-sm'>{t('tenants.features.confirmDescription', { name: tenant.name })}</p>
          <DialogFooter>
            <Button type='button' variant='outline' className='min-h-11 sm:min-h-9' onClick={() => setPending(null)}>
              {t('tenants.statusDialog.cancel')}
            </Button>
            <Button
              type='button'
              className='min-h-11 sm:min-h-9'
              disabled={isPending}
              onClick={() => void handleConfirm()}
            >
              {t('tenants.features.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
