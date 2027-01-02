import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useAccess } from '@/access/use-access'
import type { WorkshopOrder } from '@/api/types'
import { fetchRepairOrderFile, type RepairOrderDocument, type RepairOrderState } from '@/api/workshop-repair-order'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PublishedActionButton } from '@/features/actions/PublishedActionButton'
import {
  createOpenRepairOrderPdfAction,
  createOpenRepairOrderScanAction,
  createSignRepairOrderAction,
  createUploadRepairOrderScanAction,
} from '@/features/actions/repair-order-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatDateTime } from '@/lib/format'
import { openDocumentInNewTab } from '@/lib/open-document'
import { RepairOrderScanDialog } from './RepairOrderScanDialog'
import { useRepairOrderParam } from './repair-order-param'
import { canSignRepairOrder, useOrderRepairOrder } from './use-order-repair-order'

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png' }

type RowProps = {
  orderId: string
  orderNumber: string
  document: RepairOrderDocument
  /** False without the right to read customer data: the files name the customer. */
  readable: boolean
  onUpload: (id: string) => void
}

function DocumentFacts({ document }: { document: RepairOrderDocument }) {
  const { t } = useTranslation('workshop')
  const signed = document.status === 'SIGNED'
  const price =
    document.upperLimitCents === null
      ? t(`repairOrder.mode.${document.priceMode}`)
      : t('repairOrder.mode.limit', { amount: formatCurrency(document.upperLimitCents / 100) })
  return (
    <div className="min-w-0 space-y-1 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <Badge variant={signed ? 'secondary' : 'outline'}>{t(`repairOrder.status.${document.status}`)}</Badge>
        <span>{formatDateTime(document.signedAt ?? document.createdAt)}</span>
      </p>
      <p className="break-words text-muted-foreground">{[document.signedByName, price].filter(Boolean).join(', ')}</p>
    </div>
  )
}

function DocumentRow({ orderId, orderNumber, document, readable, onUpload }: RowProps) {
  const { t } = useTranslation('workshop')
  const open = useCallback(
    async (kind: 'pdf' | 'scan') => {
      try {
        await openDocumentInNewTab(
          () => fetchRepairOrderFile(orderId, document.id, kind),
          // A scan may be a photo: the file name follows its type.
          (blob) => `${t('repairOrder.fileName')}-${orderNumber}.${EXTENSIONS[blob.type] ?? 'pdf'}`,
        )
      } catch (error) {
        toast.error(getErrorMessage(error, t('repairOrder.fileFailed')))
      }
    },
    [orderId, orderNumber, document.id, t],
  )
  const openPdf = useCallback(() => void open('pdf'), [open])
  const openScan = useCallback(() => void open('scan'), [open])
  const upload = useCallback(() => onUpload(document.id), [onUpload, document.id])
  // Cmd+K names the document, since an order can hold several.
  const name = `${t(`repairOrder.status.${document.status}`)} ${formatDateTime(document.signedAt ?? document.createdAt)}`
  const button = { t, subject: { id: document.id, name }, size: 'sm' as const, showIcon: true }
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid="repair-order-document">
      <DocumentFacts document={document} />
      {readable ? (
        <div className="flex flex-wrap gap-2">
          <PublishedActionButton {...button} createAction={createOpenRepairOrderPdfAction} onRun={openPdf} />
          {document.hasScan ? <PublishedActionButton {...button} createAction={createOpenRepairOrderScanAction} onRun={openScan} /> : null}
          {document.status === 'PRINTED' ? (
            <PublishedActionButton {...button} createAction={createUploadRepairOrderScanAction} onRun={upload} />
          ) : null}
        </div>
      ) : null}
    </li>
  )
}

function SignNewButton({ orderId, status, state }: { orderId: string; status: string; state: RepairOrderState }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const [, open] = useRepairOrderParam()
  const action = useMemo(() => createSignRepairOrderAction(t), [t])
  if (!canSignRepairOrder(state, status)) return null
  return (
    <RegistryActionButton
      action={action}
      record={{ id: orderId, enabled: true }}
      runContext={{ run: () => open('tablet') }}
      access={access}
      label={t('repairOrder.signNew')}
      size="sm"
      className="min-h-11"
    />
  )
}

/** The repair orders of the order; older ones stay when a new one is signed. */
export function RepairOrderCard({ order }: { order: Pick<WorkshopOrder, 'id' | 'order_number' | 'status'> }) {
  const { t } = useTranslation('workshop')
  const { data } = useOrderRepairOrder(order.id)
  const [uploadId, setUploadId] = useState<string | null>(null)
  if (!data?.documents?.length) return null
  return (
    <Card data-testid="repair-order-card">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-1">
        <CardTitle className="text-base">{t('repairOrder.cardTitle')}</CardTitle>
        <SignNewButton orderId={order.id} status={order.status} state={data} />
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {data.documents.map((document) => (
            <DocumentRow
              key={document.id}
              orderId={order.id}
              orderNumber={order.order_number}
              document={document}
              readable={data.draft !== null}
              onUpload={setUploadId}
            />
          ))}
        </ul>
      </CardContent>
      {uploadId ? (
        <RepairOrderScanDialog
          orderId={order.id}
          documentId={uploadId}
          signerName={data.draft?.customer?.name ?? ''}
          onClose={() => setUploadId(null)}
        />
      ) : null}
    </Card>
  )
}
