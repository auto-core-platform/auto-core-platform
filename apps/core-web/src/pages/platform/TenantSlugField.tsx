import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { InfoHint } from '@/components/ui/info-hint'
import { isValidTenantSlug, slugifyTenantName, TENANT_SLUG_INPUT_PATTERN } from './tenant-slug'

type TenantSlugFieldProps = {
  /** Tenant name the slug is suggested from until the user edits the slug. */
  name: string
  value: string
  onChange: (value: string) => void
}

/** Slug input of the create dialog: follows the name until edited; invalid input is marked and blocks submit natively. */
export function TenantSlugField({ name, value, onChange }: TenantSlugFieldProps) {
  const { t } = useTranslation('platform')
  const [touched, setTouched] = React.useState(false)
  const suggestion = slugifyTenantName(name)
  const invalid = value.trim() !== '' && !isValidTenantSlug(value.trim())

  React.useEffect(() => {
    if (!touched && suggestion !== value) onChange(suggestion)
  }, [touched, suggestion, value, onChange])

  return (
    <div className='space-y-2'>
      <div className='flex items-center gap-1'>
        <Label htmlFor='tenant-slug'>{t('tenants.form.slug')}</Label>
        <InfoHint label={t('tenants.form.slugHintLabel')}>{t('tenants.form.slugHint')}</InfoHint>
      </div>
      <Input
        id='tenant-slug'
        value={value}
        onChange={(event) => {
          setTouched(true)
          onChange(event.target.value)
        }}
        placeholder={t('tenants.createDialog.slugPlaceholder')}
        pattern={TENANT_SLUG_INPUT_PATTERN}
        aria-invalid={invalid}
        aria-describedby={invalid ? 'tenant-slug-error' : undefined}
        required
      />
      {invalid ? (
        <p id='tenant-slug-error' role='alert' className='text-sm text-destructive'>
          {t('tenants.form.slugInvalid')}
        </p>
      ) : null}
    </div>
  )
}
