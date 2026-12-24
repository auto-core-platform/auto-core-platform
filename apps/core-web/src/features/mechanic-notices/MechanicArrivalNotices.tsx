import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useMechanicQueue, type MechanicQueueItem } from '@/api/mechanic'
import { getMechanicQueueNews } from './mechanic-queue-news'

/**
 * AUT-3186: a short notice for newly assigned work and staged parts, on every mechanic page. It watches the queue,
 * which the live connection reloads, so the queue stays active while a task is open.
 */
export function MechanicArrivalNotices() {
  const { t } = useTranslation('common')
  const items = useMechanicQueue().data?.data
  const previous = React.useRef<readonly MechanicQueueItem[] | undefined>(undefined)

  React.useEffect(() => {
    // No baseline (first load, or the cache was dropped on a site switch): nothing is "new".
    const before = previous.current
    previous.current = items
    if (!before || !items) return
    for (const { kind, taskId, title } of getMechanicQueueNews(before, items)) {
      const text =
        kind === 'newWork' ? t('shell.mechanicNotices.newWork', { title }) : t('shell.mechanicNotices.partsReady', { title })
      toast.info(text, { id: `mechanic-${kind}-${taskId}` })
    }
  }, [items, t])

  return null
}
