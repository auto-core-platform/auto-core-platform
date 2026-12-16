import { useTranslation } from 'react-i18next'

/** Shown under the line table when the server refused the order total; the typed values stay in their fields. */
export function LineSumTooLargeNote({ show }: { show: boolean }) {
  const { t } = useTranslation('workshop')
  if (!show) return null
  return (
    <p role='alert' className='text-xs text-destructive'>
      {t('taskLineEditor.sumTooLarge')}
    </p>
  )
}
