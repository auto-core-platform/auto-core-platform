import { useState } from 'react'
import { usePartCancellations, type PartCancellationEntry } from '@/api/part-cancellations'
import { useAccess } from '@/access/use-access'
import { can } from '@/access/access'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { AnswerDialog, type SupplierAnswer } from './AnswerDialog'
import { PartCancellationRow } from './PartCancellationRow'
import { ReassignDialog } from './ReassignDialog'
import { RequestDialog } from './RequestDialog'
import { usePartCancelTexts } from './use-part-cancel-texts'

/**
 * Parts on order whose job or customer order is gone, for the parts department. With `purchaseOrderId` the open
 * lines of that order, so the supplier can be asked from there too. Nothing to show renders nothing.
 */
export function PartCancellationSection({ purchaseOrderId }: { purchaseOrderId?: string }) {
  const { t } = usePartCancelTexts()
  const access = useAccess()
  const mayAct = can(access, 'parts.requisition.purchase')
  const list = usePartCancellations(purchaseOrderId, mayAct)
  const [requesting, setRequesting] = useState<PartCancellationEntry | null>(null)
  const [reassigning, setReassigning] = useState<PartCancellationEntry | null>(null)
  const [answering, setAnswering] = useState<{ entry: PartCancellationEntry; answer: SupplierAnswer } | null>(null)
  const entries = list.data ?? []

  if (!mayAct) return null
  if (list.isError) return <p role="alert" className="text-sm text-destructive">{t('partCancel.loadFailed')}</p>
  if (entries.length === 0) return null

  return (
    <Card data-testid="part-cancellations">
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('partCancel.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {entries.map((entry) => (
            <PartCancellationRow
              key={entry.purchaseOrderItemId ?? entry.partLabel}
              entry={entry}
              onRequest={setRequesting}
              onReassign={setReassigning}
              onAnswer={(target, answer) => setAnswering({ entry: target, answer })}
            />
          ))}
        </ul>
      </CardContent>
      <RequestDialog entry={requesting} onClose={() => setRequesting(null)} />
      <ReassignDialog entry={reassigning} onClose={() => setReassigning(null)} />
      <AnswerDialog pending={answering} onClose={() => setAnswering(null)} />
    </Card>
  )
}
