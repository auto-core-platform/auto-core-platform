import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import type { useRecordPickerlOrderLink } from './useRecordPickerlOrderLink'

type PickerlOpenOrderProps = {
  link: Pick<
    ReturnType<typeof useRecordPickerlOrderLink>,
    'openOrder' | 'canMarkDone' | 'markTaskDone' | 'setMarkTaskDone'
  >
}

/** AUT-1808: names the open §57a order (with link) and offers to complete its task. */
export function PickerlOpenOrder({ link }: PickerlOpenOrderProps) {
  const { openOrder, canMarkDone, markTaskDone, setMarkTaskDone } = link
  const { t } = useTranslation('vehicles')
  if (!openOrder) return null
  return (
    <div className='grid gap-2 rounded-md border p-3' data-testid='pickerl-open-order'>
      <p className='text-sm'>
        {t('recordPickerlDialog.openOrder')}{' '}
        <Link className='font-medium underline' to={`/workshop/orders/${openOrder.id}`}>
          {openOrder.order_number}
        </Link>
      </p>
      {canMarkDone && (
        <div className='flex min-h-11 items-center gap-2'>
          <Checkbox
            id='pickerl-mark-task-done'
            checked={markTaskDone}
            onCheckedChange={(checked) => setMarkTaskDone(checked === true)}
          />
          <Label htmlFor='pickerl-mark-task-done'>
            {t('recordPickerlDialog.markTaskDone', { order: openOrder.order_number })}
          </Label>
        </div>
      )}
    </div>
  )
}
