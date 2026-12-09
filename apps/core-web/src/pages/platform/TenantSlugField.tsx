import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { SlugTaken } from './tenant-slug-taken'

type TenantSlugFieldProps = {
  id: string
  value: string
  placeholder?: string
  taken: SlugTaken | null
  onChange: (value: string) => void
}

/** Slug input with the inline "already taken" error and a one-tap free suggestion (AUT-1508). */
export function TenantSlugField({ id, value, placeholder, taken, onChange }: TenantSlugFieldProps) {
  const { t } = useTranslation('platform')
  const errorId = `${id}-error`
  return (
    <div className='space-y-2'>
      <Label htmlFor={id}>{t('tenants.form.slug')}</Label>
      <Input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-invalid={taken ? true : undefined}
        aria-describedby={taken ? errorId : undefined}
        required
      />
      {taken ? (
        <div id={errorId} role='alert' className='space-y-2 text-sm text-destructive'>
          <p>{taken.message}</p>
          {taken.suggestedSlug ? (
            <Button
              type='button'
              variant='outline'
              className='min-h-11'
              onClick={() => onChange(taken.suggestedSlug ?? '')}
            >
              {t('tenants.form.useSuggestedSlug', { slug: taken.suggestedSlug })}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
