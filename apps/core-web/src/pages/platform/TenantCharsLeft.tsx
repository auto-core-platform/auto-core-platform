import { useTranslation } from 'react-i18next'

/** Remaining-characters hint under a length-limited input. */
export function TenantCharsLeft({ id, length, max }: { id: string; length: number; max: number }) {
  const { t } = useTranslation('platform')
  return (
    <p id={id} className='text-xs text-muted-foreground'>
      {t('tenants.form.charsLeft', { count: Math.max(0, max - length) })}
    </p>
  )
}
