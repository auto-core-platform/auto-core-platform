import { generatePath, Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { InventoryTransaction } from '@/api/types'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

type LedgerReferenceData = NonNullable<InventoryTransaction['reference']>

const DOCUMENT_ROUTES: Partial<Record<LedgerReferenceData['kind'], string>> = {
  PURCHASE_ORDER: APP_ROUTE_PATHS.purchaseOrderDetail,
  STOCK_TRANSFER: APP_ROUTE_PATHS.stockTransferDetail,
  INVENTORY_COUNT: APP_ROUTE_PATHS.inventoryCountDetail,
  INVOICE: APP_ROUTE_PATHS.salesInvoiceDetail,
  WORK_ORDER: APP_ROUTE_PATHS.workshopOrderDetail,
  CREDIT_NOTE: APP_ROUTE_PATHS.creditNoteDetail,
  SALES_DELIVERY: APP_ROUTE_PATHS.salesOrderDetail,
}

/** Translated, human-readable ledger reference; never shows raw codes or internal ids. */
export function LedgerReference({ reference }: { reference?: LedgerReferenceData }) {
  const { t } = useTranslation('inventory')
  if (!reference) return null
  const label = t(`ledger.reference.${reference.kind}`, { number: reference.number ?? '' }).trim()
  const route = DOCUMENT_ROUTES[reference.kind]
  if (route && reference.document_id) {
    return (
      <Link
        to={generatePath(route, { id: reference.document_id })}
        className="inline-flex min-h-11 items-center text-primary underline-offset-2 hover:underline sm:min-h-0"
      >
        {label}
      </Link>
    )
  }
  return <>{label}</>
}
