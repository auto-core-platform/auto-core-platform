import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { TenantCharsLeft } from './TenantCharsLeft'
import { isValidTenantSlug, slugifyTenantName, TENANT_SLUG_INPUT_PATTERN, TENANT_SLUG_MAX_LENGTH } from './tenant-slug'
import type { SlugTaken } from './tenant-slug-taken'

type TenantSlugFieldProps = {
  id: string
  value: string
  placeholder?: string
  taken: SlugTaken | null
  /** Tenant name the slug is suggested from until the user edits the slug; omit to disable the suggestion. */
  suggestFrom?: string
  onChange: (value: string) => void
}

/**
 * Slug input: optionally follows the name until edited (AUT-1506); invalid input is marked and blocks submit
 * natively; shows the inline "already taken" error with a one-tap free suggestion (AUT-1508).
 */
export function TenantSlugField({ id, value, placeholder, taken, suggestFrom, onChange }: TenantSlugFieldProps) {
  const { t } = useTranslation('platform')
  const [touched, setTouched] = React.useState(false)
  const errorId = `${id}-error`
  const suggestion = suggestFrom === undefined ? null : slugifyTenantName(suggestFrom)
  // Only the create dialog (suggestFrom set) checks the format client-side; submit lowercases, so case is accepted.
  const checked = suggestFrom !== undefined
  const invalid = checked && value !== '' && !isValidTenantSlug(value.toLowerCase())
  const marked = taken !== null || invalid

  React.useEffect(() => {
    if (!touched && suggestion !== null && suggestion !== value) onChange(suggestion)
  }, [touched, suggestion, value, onChange])

  const edit = (next: string) => {
    setTouched(true)
    onChange(next)
  }

  return (
    <div className='space-y-2'>
      <div className='flex items-center gap-1'>
        <Label htmlFor={id}>{t('tenants.form.slug')}</Label>
        <InfoHint label={t('tenants.form.slugHintLabel')}>{t('tenants.form.slugHint')}</InfoHint>
      </div>
      <Input
        id={id}
        value={value}
        onChange={(event) => edit(event.target.value)}
        placeholder={placeholder}
        maxLength={TENANT_SLUG_MAX_LENGTH}
        pattern={checked ? TENANT_SLUG_INPUT_PATTERN : undefined}
        aria-invalid={marked ? true : undefined}
        aria-describedby={marked ? errorId : `${id}-count`}
        required
      />
      <TenantCharsLeft id={`${id}-count`} length={value.length} max={TENANT_SLUG_MAX_LENGTH} />
      {taken ? (
        <div id={errorId} role='alert' className='space-y-2 text-sm text-destructive'>
          <p>{taken.message}</p>
          {taken.suggestedSlug ? (
            <Button
              type='button'
              variant='outline'
              className='min-h-11'
              onClick={() => edit(taken.suggestedSlug ?? '')}
            >
              {t('tenants.form.useSuggestedSlug', { slug: taken.suggestedSlug })}
            </Button>
          ) : null}
        </div>
      ) : invalid ? (
        <p id={errorId} role='alert' className='text-sm text-destructive'>
          {t('tenants.form.slugInvalid')}
        </p>
      ) : null}
    </div>
  )
}
