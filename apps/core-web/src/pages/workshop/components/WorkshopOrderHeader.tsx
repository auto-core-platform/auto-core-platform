import { ArrowLeft } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { CatalogProviderOemConcern, WorkshopOrder } from '@/api/types'
import { DocumentSaveIndicator } from '@/components/document-save/DocumentSaveIndicator'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { VehicleKindBadges } from '@/components/vehicles/VehicleKindBadges'
import { CatalogSourceBanner } from '@/components/workshop/CatalogSourceBanner'
import type { CatalogSearchSession } from '@/features/workshop/catalog-source-copy'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { useWorkshopSaveStatus } from '../hooks/useWorkshopSaveStatus'
import { OrderCancelledLine } from './OrderCancelledLine'
import { OrderOnlineRequestBadge } from './OrderOnlineRequestBadge'
import { OrderStatusMenu } from './OrderStatusMenu'
import { WorkshopOrderDocumentsMenu, WorkshopOrderMoreMenu } from './WorkshopOrderMenus'

type CatalogProps = {
  catalogSearchSession?: CatalogSearchSession
  oemConcernCode?: CatalogProviderOemConcern['code'] | null
}

/** Where the parts and labor of the last fitment search came from. */
function CatalogBanners({ catalogSearchSession, oemConcernCode }: CatalogProps) {
  const sources = [catalogSearchSession?.parts, catalogSearchSession?.labor].filter((source) => source != null)
  if (sources.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {sources.map((metadata, index) => (
        <CatalogSourceBanner key={index} metadata={metadata} oemConcernCode={oemConcernCode} compact />
      ))}
    </div>
  )
}

/** Header of the work order: number, status with its steps, save state, documents and "⋯". The main action is in the footer. */
export function WorkshopOrderHeader({
  order,
  checkInHref,
  onRequestCancel,
  onRequestAbort,
  onRequestIntakeUndo,
  onRequestReopenCancelled,
  ...catalog
}: CatalogProps & {
  order: WorkshopOrder
  checkInHref: string | null
  /** Opens the cancel confirmation of the page (status menu). */
  onRequestCancel: () => void
  onRequestAbort: () => void
  onRequestIntakeUndo: () => void
  onRequestReopenCancelled: () => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <PageHeader
      className="mb-0 gap-2"
      leading={
        <Button variant="ghost" size="icon" className="max-sm:min-h-11 max-sm:min-w-11" asChild>
          <Link to={APP_ROUTE_PATHS.workshopOrders} aria-label={t('orderPage.back')}>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </Link>
        </Button>
      }
      title={order.order_number ?? `#${order.id}`}
      badge={
        <>
          <OrderStatusMenu order={order} onRequestCancel={onRequestCancel} onRequestAbort={onRequestAbort} onRequestIntakeUndo={onRequestIntakeUndo} onRequestReopenCancelled={onRequestReopenCancelled} />
          <VehicleKindBadges vehicle={order.vehicle} />
          <OrderOnlineRequestBadge order={order} />
        </>
      }
      actions={
        <>
          <DocumentSaveIndicator status={useWorkshopSaveStatus()} />
          <WorkshopOrderDocumentsMenu order={order} />
          <WorkshopOrderMoreMenu order={order} checkInHref={checkInHref} />
        </>
      }
    >
      <OrderCancelledLine order={order} />
      <CatalogBanners {...catalog} />
    </PageHeader>
  )
}
