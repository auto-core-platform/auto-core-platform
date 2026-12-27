import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Alert } from '@/components/ui/alert'
import type { WorkshopOrder } from '@/api/types'
import { SafetyDefectList } from './SafetyDefectList'

/** AUT-3197: open safety defects at the top of the order. */
export function SafetyDefectWarning({ order }: { order: Pick<WorkshopOrder, 'openSafetyDefects' | 'tasks'> }) {
  const { t } = useTranslation('workshop')
  const defects = order.openSafetyDefects ?? []
  if (defects.length === 0) return null
  return (
    <Alert variant='destructive' data-testid='safety-defect-warning'>
      <AlertTriangle className='h-4 w-4' aria-hidden />
      <div>
        <h2 className='font-semibold'>{t('safetyDefect.title', { count: defects.length })}</h2>
        <SafetyDefectList defects={defects} tasks={order.tasks} />
      </div>
    </Alert>
  )
}
