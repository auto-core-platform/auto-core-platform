import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { usePartCancellations } from '@/api/part-cancellations'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { CancellationEntry } from './CancellationEntry'
import { useCancellationTexts } from './use-cancellation-texts'

/**
 * The parts department's list of parts on order that are no longer needed; on a purchase order, every sent line
 * that can still be cancelled and what became of the others.
 */
export function PartCancellationsCard({ purchaseOrderId }: { purchaseOrderId?: string }) {
  const { t } = useCancellationTexts()
  const access = useAccess()
  const cancellations = usePartCancellations(purchaseOrderId, can(access, 'parts.requisition.purchase'))
  const entries = cancellations.data ?? []

  if (cancellations.isError) {
    return <p role="alert" className="text-sm text-destructive">{t('partCancellation.loadFailed')}</p>
  }
  if (entries.length === 0) return null

  return (
    <Card data-testid="part-cancellations">
      <CardHeader>
        <CardTitle className="text-base font-semibold">
          {t(purchaseOrderId ? 'partCancellation.orderTitle' : 'partCancellation.listTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {entries.map((entry) => (
            <CancellationEntry key={entry.purchaseOrderItemId} entry={entry} showOrder={!purchaseOrderId} />
          ))}
        </ul>
      </CardContent>
    </Card>
  )
}
