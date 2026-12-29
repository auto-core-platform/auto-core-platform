import { useTranslation } from 'react-i18next'
import type { WorkshopOrder } from '@/api/types'
import { formatQuantity } from '@/lib/format/display'
import { getFreePartLines } from '../free-part-lines'
import { partRequestLabel } from './part-request-label'

/** AUT-4089: parts of the order that have no catalog article yet, so nobody takes the pick as complete. */
export function PickDrawerFreeParts({ order }: { order: WorkshopOrder | null | undefined }) {
  const { t } = useTranslation('workshop')
  const lines = getFreePartLines(order)
  if (lines.length === 0) return null
  return (
    <div
      role='status'
      data-testid='pick-free-parts'
      className='rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm'
    >
      <p className='font-medium text-warning'>{t('pick.drawer.noArticle')}</p>
      <ul>
        {lines.map((line) => (
          <li key={line.lineItemId} className='break-words'>
            {partRequestLabel(line.itemNo, line.description)} × {formatQuantity(line.quantity)}
            <span className='text-muted-foreground'> · {line.taskTitle}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
