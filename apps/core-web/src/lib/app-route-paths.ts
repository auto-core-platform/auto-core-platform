import { matchPath, matchRoutes, type RouteObject } from 'react-router-dom'

export const LOGIN_PATH = '/login' as const

/** Optional dedicated finish route; behaves the same as {@link LOGIN_PATH}. */
export const LANDING_DEMO_SIGN_IN_FINISH_ALT_PATH = '/login/email-link' as const

export const APP_ROUTE_PATHS = {
  home: '/',
  inventory: '/inventory',
  inventoryLedger: '/inventory/:itemId/ledger',
  dashboard: '/dashboard',
  customers: '/customers',
  customerDetail: '/customers/:id',
  vehicles: '/vehicles',
  vehicleDetail: '/vehicles/:id',
  vehiclePickerlDue: '/vehicles/pickerl-due',
  vehicleGewaehrleistungDue: '/vehicles/gewaehrleistung-due',
  vehicleOpenCampaigns: '/vehicles/open-campaigns',
  vehicleOldPayers: '/vehicles/old-payers',
  vehicleStockAlias: '/vehicles/stock',
  vehicleStock: '/vehicle-stock',
  vehicleStockReports: '/vehicle-stock/reports',
  vehicleStockArrival: '/vehicle-stock/arrival',
  vehicleStockTransportDamages: '/vehicle-stock/transport-damages',
  vehicleOrders: '/vehicle-stock/orders',
  vehicleOrderNew: '/vehicle-stock/orders/new',
  vehicleOrderDetail: '/vehicle-stock/orders/:id',
  workshopKpiReports: '/workshop/reports/kpis',
  workshopEstimates: '/workshop/estimates',
  workshopWarrantyClaims: '/workshop/warranty-claims',
  vehicleStockPurchaseNew: '/vehicle-stock/purchases/new',
  vehicleStockPurchaseDetail: '/vehicle-stock/purchases/:id',
  vehicleStockSaleNew: '/vehicle-stock/sales/new',
  vehicleStockSaleDetail: '/vehicle-stock/sales/:id',
  vehicleStockListing: '/vehicle-stock/:vehicleId/listing',
  vehicleStockDetail: '/vehicle-stock/:vehicleId',
  vehicleTestDrivePrint: '/vehicle-stock/test-drives/:id/print',
  salesOrders: '/sales-orders',
  salesOrderNew: '/sales-orders/new',
  salesOrderDetail: '/sales-orders/:id',
  vendors: '/vendors',
  vendorDetail: '/vendors/:id',
  purchaseOrders: '/purchase-orders',
  purchaseOrderNew: '/purchase-orders/new',
  purchaseOrderWithoutOrder: '/purchase-orders/without-order',
  purchaseOrderDelivery: '/purchase-orders/delivery',
  purchaseOrderShortages: '/purchase-orders/shortages',
  purchaseOrderDetail: '/purchase-orders/:id',
  supplierReturns: '/supplier-returns',
  supplierReturnDetail: '/supplier-returns/:id',
  inventoryValue: '/inventory-value',
  inventoryCounts: '/inventory-counts',
  inventoryCountDetail: '/inventory-counts/:id',
  stockTransfers: '/stock-transfers',
  stockTransferDetail: '/stock-transfers/:id',
  purchaseBills: '/purchase-bills',
  purchaseBillNew: '/purchase-bills/new',
  purchaseBillDetail: '/purchase-bills/:id',
  salesInvoices: '/sales/invoices',
  salesInvoiceNew: '/sales/invoices/new',
  salesInvoiceCollective: '/sales/invoices/collective',
  salesInvoiceEdit: '/sales/invoices/:id/edit',
  salesInvoiceDetail: '/sales/invoices/:id',
  financeInvoices: '/finance/invoices',
  invoicesLegacy: '/invoices',
  creditNotes: '/finance/credit-notes',
  creditNoteDetail: '/finance/credit-notes/:id',
  accountingExportReadiness: '/finance/accounting-export-readiness',
  legacyOpenItems: '/finance/legacy-open-items',
  receivables: '/finance/receivables',
  dunning: '/finance/dunning',
  collectiveInvoices: '/finance/collective-invoices',
  revenue: '/finance/revenue',
  grossProfit: '/finance/gross-profit',
  paymentJournal: '/finance/payment-journal',
  cashBook: '/finance/cash-book',
  recapitulativeStatement: '/finance/recapitulative-statement',
  payables: '/finance/payables',
  bankReconciliation: '/finance/bank-reconciliation',
  purchaseInvoiceNew: '/purchase-invoices/new',
  settings: '/settings',
  settingsSection: '/settings/:section',
  settingsLegalEntitySection: '/settings/legal-entities/:entityId/:entitySection',
  hr: '/hr',
  hrEmployees: '/hr/employees',
  hrClock: '/hr/clock',
  hrLeave: '/hr/leave',
  platformTenants: '/platform/tenants',
  workshopIntake: '/workshop/intake',
  workshopOrders: '/workshop/orders',
  workshopPick: '/workshop/pick',
  workshopPickList: '/workshop/pick-list',
  workshopPickToteSlip: '/workshop/pick-list/:orderId/tote-slip',
  workshopBoard: '/workshop/board',
  workshopPlanner: '/workshop/planner',
  workshopPlannerDayList: '/workshop/planner/day-list',
  workshopCapacity: '/workshop/capacity',
  workshopBookingRequests: '/workshop/booking-requests',
  workshopLoanerVehicles: '/workshop/loaner-vehicles',
  workshopLoanerBookingPrint: '/workshop/loaner-bookings/:id/print',
  workshopLoanerWhoHad: '/workshop/loaner-vehicles/who-had',
  workshopOrderDetail: '/workshop/orders/:id',
  workshopOrderCheckIn: '/workshop/orders/:id/check-in',
  workshopOrderWarrantyClaims: '/workshop/orders/:id/garantie-kulanz',
  tyreStorage: '/workshop/tyre-storage',
  tyreStoragePrepare: '/workshop/tyre-storage/prepare',
  tyreStoragePreparePrint: '/workshop/tyre-storage/prepare/print',
  tyreStorageDetail: '/workshop/tyre-storage/:id',
  agentSupervision: '/agent/supervision',
} as const

/** The parts demand with only the missing parts of this workshop order (AUT-4406). */
export function partsDemandForOrderPath(orderId: string): string {
  return `${APP_ROUTE_PATHS.purchaseOrderShortages}?order=${encodeURIComponent(orderId)}`
}

/** Redirect only. Kept out of {@link APP_ROUTE_PATHS} so the a11y route guard does not treat it as a page. */
export const INVENTORY_ITEM_ALIAS_PATH = '/inventory/:itemId' as const

export const MECHANIC_ROUTE_PATHS = {
  queue: '/mechanic/queue',
  leave: '/mechanic/leave',
  times: '/mechanic/times',
  taskDetail: '/mechanic/tasks/:taskId',
  root: '/mechanic',
} as const

const KNOWN_APP_ROUTE_PATHS = [
  ...Object.values(APP_ROUTE_PATHS),
  ...Object.values(MECHANIC_ROUTE_PATHS),
] as const

const APP_ROUTE_OBJECTS: RouteObject[] = KNOWN_APP_ROUTE_PATHS.map((path) => ({ path }))

export function matchKnownAppRoutePattern(pathname: string): string | null {
  return matchRoutes(APP_ROUTE_OBJECTS, pathname)?.[0]?.route.path ?? null
}

export function isKnownAppPath(pathname: string) {
  return (
    matchKnownAppRoutePattern(pathname) !== null ||
    matchPath({ path: INVENTORY_ITEM_ALIAS_PATH, end: true }, pathname) !== null
  )
}
