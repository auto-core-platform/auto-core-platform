import { useTranslation } from 'react-i18next'

/** AUT-4369: marks a labor line, whose quantity is hours. */
export function LaborLineMark({ isLabor }: { isLabor?: boolean }) {
  const { t } = useTranslation('sales')
  if (!isLabor) return null
  return <p className="mt-1 text-xs text-muted-foreground">{t('orders.create.laborMark')}</p>
}
