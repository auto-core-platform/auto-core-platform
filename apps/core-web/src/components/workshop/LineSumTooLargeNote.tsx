import { useTranslation } from 'react-i18next'

/** Shown under the line table while the server refuses the order total; the refused lines stay in their fields. */
export function LineSumTooLargeNote({ show }: { show: boolean }) {
  const { t } = useTranslation('workshop')
  if (!show) return null
  return (
    <p role='alert' className='text-xs text-destructive'>
      {t('taskLineEditor.sumTooLarge')}
    </p>
  )
}
