import { useTranslation } from 'react-i18next'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { formatQuantityLocalized } from '@/lib/format/display'
import type { PickStagingProgress } from '../pick-progress'

function useProgressText({ done, total, started, quantity }: PickStagingProgress): string {
  const { t, i18n } = useTranslation('workshop')
  if (quantity) {
    return t('pick.queue.progress.quantity', {
      picked: formatQuantityLocalized(quantity.picked, i18n.language),
      required: formatQuantityLocalized(quantity.required, i18n.language),
    })
  }
  if (started > 0) return t('pick.queue.progress.started', { done, total, started })
  return t('pick.queue.progress.done', { done, total })
}

/** "Teilweise" (AUT-4093) and how far the box of one pick queue row is filled. */
export function PickProgressBadges({ progress }: { progress: PickStagingProgress }) {
  const { t } = useTranslation('workshop')
  const text = useProgressText(progress)

  return (
    <>
      {progress.state === 'partial' ? <StatusBadge status='PARTIAL' label={t('pick.queue.progress.state.partial')} /> : null}
      <Badge variant='outline' className='text-right tabular-nums sm:text-left'>{text}</Badge>
    </>
  )
}
