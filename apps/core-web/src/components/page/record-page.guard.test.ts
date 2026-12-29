import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(__dirname, '..', '..')

/**
 * Pages of one record that still build their own header. Shrink only: convert the page to `RecordPage` and delete its
 * line. A new page never goes in here. How to convert: docs/internal/03-Component-Specs/record-page.md
 */
const RECORD_PAGES_TO_CONVERT = [
  'features/purchase-bills/components/PurchaseBillPageHeader.tsx',
  'pages/customers/CustomerDetail.tsx',
  'pages/finance/credit-note-detail-page-content.tsx',
  'pages/inventory-counts/InventoryCountDetail.tsx',
  'pages/purchase-bills/PurchaseBillSummaryCard.tsx',
  'pages/purchase-orders/PurchaseOrderCreate.tsx',
  'pages/purchase-orders/PurchaseOrderHeader.tsx',
  'pages/sales-orders/SalesOrderCreate.tsx',
  'pages/sales/InvoiceDetailHeader.tsx',
  'pages/sales/InvoiceDraftHeader.tsx',
  'pages/sales/InvoiceDraftStatus.tsx',
  'pages/stock-transfers/StockTransferDetailHeader.tsx',
  'pages/supplier-returns/SupplierReturnDetail.tsx',
  'pages/tyre-storage/TyreSetDetailPage.tsx',
  'pages/vehicle-orders/VehicleOrderPage.tsx',
  'pages/vehicle-stock/VehicleListingEditorPage.tsx',
  'pages/vehicle-stock/VehiclePurchasePage.tsx',
  'pages/vehicle-stock/VehicleSaleHeader.tsx',
  'pages/vehicle-stock/stock-detail-header.tsx',
  'pages/vehicles/VehicleDetail.tsx',
  'pages/vendors/VendorDetail.tsx',
  'pages/workshop/WorkshopOrderDetails.tsx',
  'pages/workshop/components/WorkshopOrderHeader.tsx',
]

/** Own header on purpose, because the page does not show one record: lists, reports, guided steps, print sheets, public and mechanic pages. */
const NOT_A_RECORD_PAGE = [
  'features/mechanic-task-detail/components/TaskHeader.tsx',
  'features/site-setup/NoSiteEntry.tsx',
  'features/tyre-prepare/TyrePrepareHeader.tsx',
  'features/workshop/check-in/WorkshopCheckInFlow.tsx',
  'pages/DashboardPage.tsx',
  'pages/InventoryList.tsx',
  'pages/agent/AgentSupervisionPage.tsx',
  'pages/customers/CustomerList.tsx',
  'pages/finance/AccountingExportReadinessPage.tsx',
  'pages/finance/BankReconciliationPage.tsx',
  'pages/finance/CashBookPage.tsx',
  'pages/finance/CreditNotesPage.tsx',
  'pages/finance/DunningPage.tsx',
  'pages/finance/GrossProfitPage.tsx',
  'pages/finance/LegacyOpenItemsPage.tsx',
  'pages/finance/PayablesPage.tsx',
  'pages/finance/PaymentJournalPage.tsx',
  'pages/finance/RecapitulativeStatementPage.tsx',
  'pages/finance/ReceivablesPage.tsx',
  'pages/finance/RevenuePage.tsx',
  'pages/hr/HrLayout.tsx',
  'pages/inventory-counts/InventoryCountList.tsx',
  'pages/inventory-counts/InventoryCountPrintSheet.tsx',
  'pages/inventory-counts/InventoryCountProtocolSheet.tsx',
  'pages/inventory-value/InventoryValuePage.tsx',
  'pages/login/LoginMarketingPanel.tsx',
  'pages/mechanic/MechanicLeavePage.tsx',
  'pages/mechanic/MechanicOrderTasks.tsx',
  'pages/mechanic/MechanicQueuePage.tsx',
  'pages/mechanic/MechanicTimesPage.tsx',
  'pages/platform/PlatformTenantsPage.tsx',
  'pages/public/PublicBookingPage.tsx',
  'pages/purchase-bills/PurchaseBillsPage.tsx',
  'pages/purchase-orders/DeliveryReceiptPage.tsx',
  'pages/purchase-orders/PartsShortageQueue.tsx',
  'pages/purchase-orders/PurchaseOrderList.tsx',
  'pages/purchase-orders/without-order/DirectReceiptPage.tsx',
  'pages/reports/WorkshopKpiReportsPage.tsx',
  'pages/sales-orders/SalesOrderList.tsx',
  'pages/sales/InvoiceListPage.tsx',
  'pages/settings-page-content.tsx',
  'pages/stock-transfers/StockTransferList.tsx',
  'pages/supplier-returns/SupplierReturnList.tsx',
  'pages/tyre-storage/MechanicTyreSearchPage.tsx',
  'pages/tyre-storage/TyrePreparePrintPage.tsx',
  'pages/tyre-storage/TyreStorageListPage.tsx',
  'pages/vehicle-orders/VehicleOrderList.tsx',
  'pages/vehicle-stock/VehicleStockList.tsx',
  'pages/vehicle-stock/VehicleStockReportsPage.tsx',
  'pages/vehicle-stock/arrival/ArrivalCheckPage.tsx',
  'pages/vehicle-stock/arrival/TransportDamagesPage.tsx',
  'pages/vehicle-stock/test-drive/TestDrivePrintPage.tsx',
  'pages/vehicles/GewaehrleistungDueList.tsx',
  'pages/vehicles/OldPayersList.tsx',
  'pages/vehicles/OpenCampaignsList.tsx',
  'pages/vehicles/PickerlDueList.tsx',
  'pages/vehicles/VehicleList.tsx',
  'pages/vendors/VendorList.tsx',
  'pages/workshop/BookingRequestsPage.tsx',
  'pages/workshop/IntakeDashboard.tsx',
  'pages/workshop/LoanerBookingPrintPage.tsx',
  'pages/workshop/LoanerVehiclesPage.tsx',
  'pages/workshop/LoanerWhoHadPage.tsx',
  'pages/workshop/WorkshopBoard.tsx',
  'pages/workshop/WorkshopCapacityPage.tsx',
  'pages/workshop/WorkshopEstimateList.tsx',
  'pages/workshop/WorkshopOrderList.tsx',
  'pages/workshop/WorkshopOrderWarrantyClaims.tsx',
  'pages/workshop/WorkshopPickList.tsx',
  'pages/workshop/WorkshopPickToteSlipPage.tsx',
  'pages/workshop/WorkshopPlannerPage.tsx',
]

const hasOwnHeader = (text: string) => /<(PageHeader|DocumentPageLayout|h1)\b/.test(text)

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return name.endsWith('.tsx') && !/\.(test|spec)\.tsx$/.test(name) ? [path] : []
  })
}

const withOwnHeader = ['pages', 'features']
  .flatMap((dir) => sourceFiles(join(SRC, dir)))
  .filter((path) => hasOwnHeader(readFileSync(path, 'utf8')))
  .map((path) => relative(SRC, path).replaceAll('\\', '/'))

describe('record page guard', () => {
  it.each([
    ['PageHeader with a back button', '<PageHeader leading={back} title={title} />', true],
    ['PageHeader alone', '<PageHeader\n  title={title}\n/>', true],
    ['a plain heading', '<h1 className="text-2xl">{number}</h1>', true],
    ['the layout by hand', '<DocumentPageLayout header={header}>', true],
    ['the page kit', '<RecordPage back={back} title={title}>', false],
    ['a smaller heading', '<h2>{title}</h2>', false],
  ])('recognises %s', (_name, source, own) => {
    expect(hasOwnHeader(source)).toBe(own)
  })

  it('a new page of one record uses RecordPage instead of its own header', () => {
    const known = [...RECORD_PAGES_TO_CONVERT, ...NOT_A_RECORD_PAGE]
    expect(withOwnHeader.filter((path) => !known.includes(path))).toEqual([])
  })

  it('a converted or deleted page leaves its list', () => {
    const known = [...RECORD_PAGES_TO_CONVERT, ...NOT_A_RECORD_PAGE]
    expect(known.filter((path) => !withOwnHeader.includes(path))).toEqual([])
  })
})
