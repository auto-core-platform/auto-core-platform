import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import type { AlreadyOrderedLine } from './already-ordered'

/** Stays on the page after the refetch removed the ordered lines, with a link to each existing order. */
export function AlreadyOrderedNotice({ lines }: { lines: AlreadyOrderedLine[] }) {
  const { t } = useTranslation('finance')
  const notice = useRef<HTMLDivElement>(null)
  // The clicked button may be far below: bring the notice into view.
  useEffect(() => {
    notice.current?.scrollIntoView?.({ block: 'nearest' })
  }, [lines])
  if (lines.length === 0) return null
  return (
    <Alert ref={notice} variant="destructive" data-testid="already-ordered">
      <AlertDescription>
        <ul>
          {lines.map((line) => (
            <li key={`${line.purchaseOrderId}:${line.itemNo}:${line.workshopOrderNumber}`} className="flex flex-wrap items-center gap-x-2 break-words">
              <span>{t('shortages.alreadyOrdered', { item: line.itemNo, order: line.workshopOrderNumber })}</span>
              <Link to={`/purchase-orders/${line.purchaseOrderId}`} className="inline-flex min-h-11 items-center font-medium underline">
                {line.orderNumber}
              </Link>
            </li>
          ))}
        </ul>
        <p>{t('shortages.ownOrderNotCreated')}</p>
      </AlertDescription>
    </Alert>
  )
}
