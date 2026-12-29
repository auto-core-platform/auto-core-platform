import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { can } from '@/access/access'
import type { WorkshopOrder } from '@/api/types'
import { orderFileStore } from '@/api/workshop/order-files'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { ORDER_FILE_PERMISSIONS } from '@/features/actions/order-document-actions'
import { useActionAccess } from '@/features/actions/use-action-access'
import type { FileArea } from '@/features/documents/file-area'
import { FilePanel } from '@/features/documents/FilePanel'

/** AUT-4038: reports, insurance approvals and photos of an order. Internal; no customer document shows them. */
export function OrderDocumentsCard({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const area = useMemo<FileArea>(
    () => ({
      store: orderFileStore(order.id),
      entity: 'workshop_order',
      id: order.id,
      label: order.order_number ?? order.id,
      permissions: ORDER_FILE_PERMISSIONS,
    }),
    [order.id, order.order_number],
  )
  if (!can(access, 'workshop.order.read')) return null
  return (
    <Card data-testid="order-documents-card">
      <CardHeader className="flex flex-row items-center gap-2 space-y-0 pb-3">
        <CardTitle className="text-base">{t('orderDocuments.title')}</CardTitle>
        <Badge variant="secondary">{t('orderDocuments.internal')}</Badge>
      </CardHeader>
      <CardContent>
        <FilePanel area={area} />
      </CardContent>
    </Card>
  )
}
