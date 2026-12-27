import { useTranslation } from 'react-i18next'
import type { WorkshopTask } from '@/api/types'
import type { SafetyDefect } from './safety-answer'

/** The open safety defects with their task, in the mechanic's words. */
export function SafetyDefectList({ defects, tasks }: { defects: SafetyDefect[]; tasks?: WorkshopTask[] }) {
  const { t } = useTranslation('workshop')
  const taskTitle = (taskId: string) => tasks?.find((task) => task.id === taskId)?.title
  return (
    <ul className='mt-1 list-disc space-y-0.5 pl-5'>
      {defects.map((defect) => (
        <li key={defect.id} className='whitespace-pre-wrap break-words'>
          {[taskTitle(defect.workshop_task_id), defect.finding_text].filter(Boolean).join(': ')}
          {defect.customer_informed === false ? (
            <span className='block text-xs'>{t('safetyDefect.notInformed')}</span>
          ) : null}
        </li>
      ))}
    </ul>
  )
}
