import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { InfoHint } from '@/components/ui/info-hint'
import { isValidTenantSlug, slugifyTenantName } from './tenant-slug'

/** Slug state for the create dialog: follows the name until the user edits it, and flags invalid input. */
export function useTenantSlugSuggestion(slug: string) {
  const [touched, setTouched] = React.useState(false)
  const trimmed = slug.trim()
  return {
    invalid: trimmed !== '' && !isValidTenantSlug(trimmed),
    slugForName: (name: string, current: string) => (touched ? current : slugifyTenantName(name)),
    markEdited: () => setTouched(true),
    reset: () => setTouched(false),
  }
}

type TenantSlugFieldProps = {
  value: string
  invalid: boolean
  onChange: (value: string) => void
}

export function TenantSlugField({ value, invalid, onChange }: TenantSlugFieldProps) {
  const { t } = useTranslation('platform')
  return (
    <div className='space-y-2'>
      <div className='flex items-center gap-1'>
        <Label htmlFor='tenant-slug'>{t('tenants.form.slug')}</Label>
        <InfoHint label={t('tenants.form.slugHintLabel')}>{t('tenants.form.slugHint')}</InfoHint>
      </div>
      <Input
        id='tenant-slug'
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t('tenants.createDialog.slugPlaceholder')}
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
