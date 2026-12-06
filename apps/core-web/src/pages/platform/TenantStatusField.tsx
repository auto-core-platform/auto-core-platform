import { useTranslation } from 'react-i18next'

import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export type TenantStatus = 'ACTIVE' | 'INACTIVE'

type TenantStatusFieldProps = {
  value: TenantStatus
  onChange: (next: TenantStatus) => void
  /** The tenant the signed-in super admin works in: it cannot be deactivated. */
  isOwnTenant: boolean
}

export function TenantStatusField({ value, onChange, isOwnTenant }: TenantStatusFieldProps) {
  const { t } = useTranslation('platform')

  return (
    <div className='space-y-2'>
      <div className='flex items-center gap-2'>
        <Label htmlFor='tenant-edit-status'>{t('tenants.form.status')}</Label>
        {isOwnTenant ? (
          <InfoHint label={t('tenants.form.ownTenantHintLabel')}>{t('tenants.form.ownTenantHint')}</InfoHint>
        ) : null}
      </div>
      <Select value={value} onValueChange={(next) => onChange(next as TenantStatus)}>
        <SelectTrigger id='tenant-edit-status'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value='ACTIVE'>{t('tenants.form.statusActive')}</SelectItem>
          <SelectItem value='INACTIVE' disabled={isOwnTenant}>
            {t('tenants.form.statusInactive')}
          </SelectItem>
        </SelectContent>
      </Select>
    </div>
  )
}
