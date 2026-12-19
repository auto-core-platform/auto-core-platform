import { useTranslation } from 'react-i18next'
import { stripLeadingNoBrand } from '@/lib/part-line-text'

/** The mechanic's own request text, kept when the line links a catalog article with another name (AUT-2309). */
export function RequestedTextNote({
  requestedText,
  description,
}: {
  requestedText?: string | null
  description?: string | null
}) {
  const { t } = useTranslation('workshop')
  const text = requestedText?.trim()
  if (!text || text.toLowerCase() === stripLeadingNoBrand(description ?? '').trim().toLowerCase()) return null
  return (
    <div data-testid='requested-text-note' className='text-xs italic text-muted-foreground'>
      {t('pick.requests.requestedText', { text })}
    </div>
  )
}
