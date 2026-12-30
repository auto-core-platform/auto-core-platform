import { expect, type Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import { mockBankTransactionSummary } from '../pom/bank-reconciliation-mocks'
import { mockHrLeave } from '../fixtures/hr-leave'
import { kpiEmptyTurnover, kpiRow, kpiSite } from '../helpers/workshop-kpi-mock'
import { A11Y_SMOKE_IDS } from './a11y-smoke-route-paths'
import { A11Y_SMOKE_ROUTES, type A11ySmokeRoute } from './a11y-smoke-routes'
import { mockAccountingExportReadiness } from './accounting-export-readiness-mocks'
import { mockCursorList } from './cursor-list-mock'
import { mockGewaehrleistungDueRow } from './gewaehrleistung-due-rows'
import { mockEmployeesApi } from './hr-employee-mocks'
import { mockInventoryPageChrome } from './inventory-chrome-mock'
import {
  createMockCreditNote,
  createMockCustomer,
  createMockEmployee,
  createMockFinanceSettings,
  createMockInventoryItem,
  createMockListResponse,
  createMockPurchaseBill,
  createMockPurchaseOrder,
  createMockSalesOrder,
  createMockStockTransfer,
  createMockVehicleListItem,
  createMockVehicleStockRow,
  createMockVendor,
  createMockWorkshopOrder,
} from './mock-factories'
import { createPlatformMockTenant, mockPlatformTenants } from './platform-tenants-mock'
import { mockPurchaseInvoiceSummary } from './purchase-invoice-summary-mock'
import { mockVehicleDetailRoutes } from './start-service-mocks'
import { mockVehicleStockReports } from './vehicle-stock-reports-mocks'
import { mockVehicleOrders } from './vehicle-order-mocks'
import { mockVendorDetailApi } from './vendor-detail-mocks'
import { mockWorkshopOrderPage } from './workshop-order-page-mocks'
import { mockSetupStatus } from './tenant-setup-mock'
import { createMockPickListResponse } from './pick-list-rows'

/** A page of the central phone check: its mocks answer every request, with at least one row in every list. */
export type PhoneRoute = Pick<A11ySmokeRoute, 'name' | 'path' | 'mock' | 'ready'>

type Answers = readonly (readonly [path: string | RegExp, body: unknown])[]

async function answer(page: Page, answers: Answers) {
  for (const [path, body] of answers) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => (route.request().method() === 'GET' ? route.fulfill({ json: body }) : route.fallback()))
  }
}

const EMPTY = { data: [] }

/** Side panels of several pages. A route that needs content registers its own answer later, which wins. */
const SIDE_PANELS: Answers = [
  ['/api/finance/settings', createMockFinanceSettings()],
  ['/api/legacy-documents', { data: [], next_cursor: null }],
  ['/api/settings/catalog-providers', EMPTY],
  ['/api/workshop/resources', { mechanics: [], bays: [] }],
  ['/api/workshop/holidays', EMPTY],
  ['/api/labor/packages', { items: [], nextCursor: null }],
  ['/api/labor/price-groups', EMPTY],
  ['/api/parts-price-groups', { status: 200, contentType: 'application/json', body: '[]' }],
  ['/api/vendors/payables', []],
  ['/api/brands', createMockListResponse([])],
  ['/api/inventory/locations', []],
  ['/api/tenant-members', createMockListResponse([])],
  [/\/api\/tyre-sets\/by-(vehicle|customer)\/[^/]+$/, []],
]

const row = async (page: Page) => {
  await expect(page.locator('[data-table-row="true"]:visible').first()).toBeVisible()
}
const text = (value: string | RegExp) => async (page: Page) => {
  await expect(page.locator('main').getByText(value).filter({ visible: true }).first()).toBeVisible()
}
const h1 = async (page: Page) => {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
}
const list = (path: string, rows: unknown[]) => async (page: Page) => {
  await mockCursorList(page, { path, rows })
}

const customer = createMockCustomer({ id: 'cust-phone-1', first_name: 'Maximiliane', last_name: 'Musterfrau-Beispiel', phone: '+43 1 234567' })
const vehicle = { ...createMockVehicleListItem({ id: 'veh-phone-1', customer }), sales_orders: [], workshop_orders: [], invoices: [] }
const vendor = createMockVendor({ id: 'vendor-phone', name: 'Nordstern Ersatzteile GmbH' })
const workshopOrder = createMockWorkshopOrder({ id: 'wo-phone-1', order_number: 'WO-2026-0001', customer })
const { customer: customerId, workshopOrder: workshopOrderId } = A11Y_SMOKE_IDS

/** The invoice behind the credit note of the mock: one of two lines is credited, so a second one can be added. */
const CREDITED_INVOICE = {
  id: 'invoice-1',
  invoice_number: 'RE-2026-0042',
  status: 'FINALIZED',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_mode: 'STANDARD',
  customer_id: customer.id,
  customer,
  customer_credit_amount: '25.00',
  items: ['invoice-item-1', 'invoice-item-2'].map((id, index) => ({
    id, description: ['Bremsscheibe vorne', 'Bremsscheibe hinten'][index], quantity: '1', unit_price: '50', tax_rate: '20', line_discount_type: null, line_discount_value: null, line_total: '50',
  })),
}

/** No branding set yet. */
const BRANDING = {
  revision: 1,
  activeRevision: 1,
  activeTheme: {
    schemaVersion: 1,
    presetId: 'standard-v1',
    logoAssetId: null,
    primaryColor: '#111827',
    secondaryColor: '#E5E7EB',
    fontId: 'acp-sans-v1',
    headerBand: 'none',
    footerBand: 'none',
    headerText: '',
    footerText: '',
  },
  draftTheme: null,
  confirmedAt: null,
  confirmedByUserId: null,
  capabilities: {
    extractionAvailable: false,
    theme: { decorativeTextMaxCodePoints: 120 },
    uploads: {
      logo: { maxBytes: 2097152, mimeTypes: ['image/png'], accept: 'image/png', requirementLabel: 'PNG' },
      source: { maxBytes: 10485760, mimeTypes: ['application/pdf'], accept: 'application/pdf', requirementLabel: 'PDF' },
    },
  },
  draftSourceAssetId: null,
  draftSourceAsset: null,
}

/** The a11y crawl renders some lists empty and leaves side requests open. Here they get a row and an answer. */
const A11Y_ROUTE_CONTENT: Record<string, { mock: PhoneRoute['mock']; ready?: PhoneRoute['ready'] }> = {
  'customer detail': {
    mock: (page) =>
      answer(page, [
        [`/api/customers/${customerId}/notes`, EMPTY],
        [`/api/customers/${customerId}/activity`, { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }],
        ['/api/finance/receivables/summary', { referenceDate: '2026-12-07', totalOutstanding: '0.00', totalOverdue: '0.00', invoiceCount: 0, nonEurInvoiceCount: 0, buckets: [] }],
        [`/api/finance/legacy-open-items/customers/${customerId}/summary`, { count: 0, overdue_count: 0, net_open_amount: '0.00', currency: 'EUR' }],
      ]),
  },
  'workshop order detail': {
    mock: async (page) => {
      await mockWorkshopOrderPage(page, workshopOrderId, 'WO-2026-0901')
      await answer(page, [[`/api/workshop/orders/${workshopOrderId}`, { ...workshopOrder, id: workshopOrderId, order_number: 'WO-2026-0901', customer_id: customer.id }]])
    },
  },
  'customers list with add customer dialog open': { mock: list('/api/customers', [customer]), ready: row },
  'sales orders list': { mock: list('/api/sales-orders', [createMockSalesOrder({ customer })]), ready: row },
  'purchase orders list': { mock: list('/api/purchase-orders', [createMockPurchaseOrder({ vendor })]), ready: row },
  'vehicle stock list': { mock: list('/api/vehicle-stock', [createMockVehicleStockRow()]), ready: row },
  'vendors list': { mock: list('/api/vendors', [vendor]), ready: row },
  'vehicle order list': { mock: mockVehicleOrders, ready: row },
  'vehicle order new': { mock: mockVehicleOrders },
  'vehicle order detail': { mock: mockVehicleOrders, ready: text('VO-2026-0001') },
  'inventory list': {
    mock: async (page) => {
      await mockInventoryPageChrome(page)
      await mockCursorList(page, { path: '/api/inventory', rows: [createMockInventoryItem()] })
    },
    ready: row,
  },
  'booking requests': {
    mock: (page) =>
      answer(page, [
        [
          '/api/online-booking/requests',
          {
            items: [
              {
                id: 'req-a11y-1',
                customerName: 'Erika Muster',
                email: 'erika@example.com',
                plate: 'W 123 AB',
                phone: null,
                vehicleLabel: 'VW Golf',
                message: null,
                appointmentTypeName: 'Service',
                bayName: 'Bay 1',
                slotStartAt: '2026-12-10T09:00:00.000Z',
                slotEndAt: '2026-12-10T10:00:00.000Z',
                holdExpiresAt: '2026-12-09T09:00:00.000Z',
                match: { customerStatus: 'NEW', customer: null, candidates: [], vehicleStatus: 'NEW', vehicle: null },
              },
            ],
          },
        ],
      ]),
  },
  'settings: legal entity accounting': {
    mock: (page) => answer(page, [[/\/api\/legal-entities\/[^/]+\/document-branding$/, BRANDING]]),
  },
  'bank reconciliation': {
    mock: async (page) => {
      await mockBankTransactionSummary(page)
      await answer(page, [['/api/bank-reconciliation/imports/accounts', EMPTY]])
    },
  },
}

const CLOCKED_IN = { state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] }
const DAY_SUMMARY = { workMinutes: 0, pauseMinutes: 0, doctorMinutes: 0, runningSince: null, breakMissing: false }

const mechanicTask = {
  taskId: 'task-phone-1',
  taskTitle: 'Bremsen prüfen',
  taskStatus: 'IN_PROGRESS',
  orderId: 'order-1',
  orderNumber: 'WO-2026-0004',
  reportedComplaint: null,
  vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, plate: 'W-12345AB' },
  bay: { id: 'bay-1', name: 'Bay 01' },
  sequence: 1,
  scheduledDate: '2026-12-07',
  partLines: [],
  updatedAt: '2026-12-07T10:00:00.000Z',
}

const task = {
  ...mechanicTask,
  hasOpenLaborEntry: true,
  mechanicNotes: '',
  odometer: 80000,
  vehicle: { ...mechanicTask.vehicle, vin: 'VIN123' },
  lineItems: [{ id: 'line-1', type: 'PART', description: 'Ölfilter', qty: 2, partExecutionStatus: 'PENDING_PICK' }],
  createdAt: '2026-12-07T10:00:00.000Z',
}

const kpiReport = {
  data: [kpiRow('m1', 'Lukas Hofer')],
  totals: kpiRow('total', null),
  meta: { from: '2026-12-01', to: '2026-12-07', timezone: 'Europe/Vienna', unassigned_mechanic_count: 0, unassigned_mechanics: [], unassigned_orders: [], groupBy: 'mechanic' },
  throughput: { periods: [], totals: { period: 'Gesamt', completed_orders: 0, avg_lead_time_hours: null, avg_ready_to_invoice_days: null }, longest_orders: [] },
  parts_turnover: kpiEmptyTurnover,
  open_labor_entries: [],
}

const estimate = {
  version_id: 'ver-1',
  estimate_number: 'KV-2026-0001',
  version: 1,
  status: 'SENT',
  order_id: 'order-1',
  order_number: 'WO-2026-0001',
  customer_id: customer.id,
  customer_name: 'Muster Karosserie GmbH',
  vehicle_plate: 'W-123AB',
  sent_at: '2026-10-01T08:00:00.000Z',
  valid_until: '2026-10-15T08:00:00.000Z',
  decided_at: null,
  total_gross: '1234.50',
}

const loaner = {
  id: 'loaner-1',
  siteId: 'site-1',
  vehicleId: 'veh-loaner-1',
  displayName: 'Golf Ersatz',
  status: 'AVAILABLE',
  dailyRateCents: null,
  insuranceNote: null,
  active: true,
  prepareAfterReturn: false,
  createdAt: '2026-10-01T10:00:00.000Z',
  updatedAt: '2026-10-01T10:00:00.000Z',
  vehicle: { id: 'veh-loaner-1', make: 'VW', model: 'Golf', year: 2021, plate: 'W-LOAN 1', vin: null },
}

/** Pages the a11y crawl does not visit. */
const MORE_ROUTES: PhoneRoute[] = [
  { name: 'vehicles list', path: '/vehicles', mock: list('/api/vehicles', [vehicle]), ready: row },
  { name: 'vehicle detail', path: `/vehicles/${vehicle.id}`, mock: (page) => mockVehicleDetailRoutes(page, { ...vehicle, customer }), ready: text('Musterfrau-Beispiel') },
  {
    name: 'vendor detail',
    path: `/vendors/${vendor.id}`,
    mock: (page) => mockVendorDetailApi(page, [{ ...vendor, is_active: true }], { deleteMode: 'refuse' }),
    ready: text('Nordstern Ersatzteile GmbH'),
  },
  { name: 'workshop orders list', path: '/workshop/orders', mock: list('/api/workshop/orders', [workshopOrder]), ready: row },
  { name: 'estimates list', path: '/workshop/estimates', mock: list('/api/workshop/estimates', [estimate]), ready: row },
  { name: 'credit notes list', path: '/finance/credit-notes', mock: list('/api/credit-notes', [createMockCreditNote()]), ready: row },
  {
    name: 'credit note detail',
    path: '/finance/credit-notes/credit-note-1',
    mock: (page) =>
      answer(page, [
        ['/api/credit-notes/credit-note-1', createMockCreditNote()],
        ['/api/sales/invoices/invoice-1', CREDITED_INVOICE],
      ]),
    ready: text('Bremsscheibe vorne'),
  },
  {
    name: 'sales invoices list',
    path: '/sales/invoices',
    mock: list('/api/sales/invoices', [
      { id: 'inv-1', invoice_number: 'RE-2026-0001', status: 'ISSUED', outstanding_amount: '120.00', total_gross: '120.00', date: '2026-11-01T00:00:00.000Z', due_date: '2026-11-15T00:00:00.000Z', customer },
    ]),
    ready: row,
  },
  {
    name: 'purchase bills list',
    path: '/purchase-bills',
    mock: async (page) => {
      await mockCursorList(page, { path: '/api/purchase-invoices', rows: [createMockPurchaseBill({ vendor })] })
      await mockPurchaseInvoiceSummary(page)
    },
    ready: row,
  },
  { name: 'stock transfers list', path: '/stock-transfers', mock: (page) => answer(page, [['/api/stock-transfers', [createMockStockTransfer()]]]), ready: text('TR-2026-0001') },
  { name: 'pickerl due list', path: '/vehicles/pickerl-due', mock: (page) =>
      answer(page, [
        [
          '/api/vehicles/pickerl-due',
          createMockListResponse([
            { ...vehicle, pickerl_due: { status: 'UNKNOWN', due_month: null, last_inspected_on: null, rule_id: 'm1-legacy-pre-2027', warnings: [] } },
          ]),
        ],
      ]), ready: text('TY-2021-COR') },
  {
    name: 'loaner vehicles',
    path: '/workshop/loaner-vehicles',
    mock: (page) =>
      answer(page, [
        ['/api/workshop/loaner-vehicles', { data: [loaner] }],
        ['/api/workshop/loaner-vehicles/availability', { from: '', to: '', asOf: '2026-12-07T09:00:00.000Z', data: [{ vehicle: loaner, available: true }] }],
        ['/api/workshop/loaner-bookings', EMPTY],
        ['/api/workshop/loaner-bookings/overdue', EMPTY],
        ['/api/workshop/loaner-bookings/not-picked-up', EMPTY],
        ['/api/workshop/loaner-fees', EMPTY],
      ]),
    ready: text('Golf Ersatz'),
  },
  {
    name: 'pick list',
    path: '/workshop/pick-list',
    mock: (page) =>
      answer(page, [
        ['/api/workshop/pick-shortages', { shortageOrderIds: [] }],
        ['/api/workshop/part-requests', EMPTY],
        [
          '/api/workshop/pick-list',
          createMockPickListResponse([
            {
              ...workshopOrder,
              status: 'IN_PROGRESS',
              tasks: [
                {
                  ...workshopOrder.tasks[0],
                  lineItems: [{ id: 'l1', type: 'PART', catalogItemId: 'c1', itemNo: 'OF-1007', description: 'Ölfilter', qty: 2, unitPrice: 10, partExecutionStatus: 'PENDING_PICK' }],
                },
              ],
            },
          ]),
        ],
      ]),
    ready: text('WO-2026-0001'),
  },
  {
    name: 'employees',
    path: '/hr/employees',
    mock: async (page) => {
      await mockEmployeesApi(page, { employee: { ...createMockEmployee({ id: 'emp-phone-1', name: 'Lukas Hofer' }) } })
    },
    ready: text('Lukas Hofer'),
  },
  {
    name: 'leave',
    path: '/hr/leave',
    mock: async (page) => {
      await mockHrLeave(page, { cancelled: false, cancelStatus: 200, from: '2026-12-01', ownStart: '2026-12-21' }, 'own')
      await answer(page, [['/api/employees', createMockListResponse([createMockEmployee({ id: 'emp-phone-1', name: 'Lukas Hofer' })])]])
    },
    ready: text(/^Rest \d{4}:/),
  },
  { name: 'platform tenants', path: '/platform/tenants', mock: async (page) => void (await mockPlatformTenants(page, [createPlatformMockTenant()])), ready: row },
  { name: 'vehicle stock reports', path: '/vehicle-stock/reports', mock: (page) => mockVehicleStockReports(page), ready: h1 },
  {
    name: 'accounting export readiness',
    path: '/finance/accounting-export-readiness',
    mock: async (page) => {
      await mockAccountingExportReadiness(page, { documents: [{ id: 'doc-1', number: 'RE-2026-0001', partyName: 'Muster GmbH', grossTotal: '120.00', status: 'BLOCKED' }] })
    },
    ready: text('RE-2026-0001'),
  },
  {
    name: 'mechanic queue',
    path: '/mechanic/queue',
    mock: (page) =>
      answer(page, [
        ['/api/mechanic/queue', { data: [mechanicTask] }],
        ['/api/hr/me/clock', CLOCKED_IN],
      ]),
    ready: text('Bremsen prüfen'),
  },
  {
    name: 'mechanic task',
    path: `/mechanic/tasks/${task.taskId}`,
    mock: (page) =>
      answer(page, [
        [`/api/mechanic/tasks/${task.taskId}`, task],
        ['/api/mechanic/queue', { data: [mechanicTask] }],
        ['/api/hr/me/clock', CLOCKED_IN],
        [`/api/vehicles/${task.vehicle.id}/notices`, { data: [], open_count: 0 }],
      ]),
    ready: text('Ölfilter'),
  },
  {
    name: 'time clock',
    path: '/hr/clock',
    mock: async (page) => {
      await mockHrLeave(page, { cancelled: false, cancelStatus: 200, from: '2026-12-01', empty: true }, 'own')
      await answer(page, [
        ['/api/hr/me/clock', { ...CLOCKED_IN, state: 'CLOCKED_OUT', summary: DAY_SUMMARY }],
        [/\/api\/hr\/attendance\/[^/]+\/clock$/, { ...CLOCKED_IN, state: 'CLOCKED_OUT', summary: DAY_SUMMARY }],
        ['/api/hr/attendance', []],
        ['/api/hr/attendance/day-totals', []],
        ['/api/hr/attendance/summary', DAY_SUMMARY],
        ['/api/employees', createMockListResponse([createMockEmployee({ id: 'emp-phone-1', name: 'Lukas Hofer' })])],
      ])
    },
    ready: async (page) => expect(page.getByRole('button', { name: 'Kommen' })).toBeVisible(),
  },
  { name: 'warranty due list', path: '/vehicles/gewaehrleistung-due', mock: list('/api/vehicle-stock/gewaehrleistung-due', [mockGewaehrleistungDueRow(1)]), ready: text('GW-101') },
  {
    name: 'tyre storage list',
    path: '/workshop/tyre-storage',
    mock: async (page) => {
      await mockCursorList(page, { path: '/api/tyre-sets', rows: [] })
      await answer(page, [['/api/tyre-sets/due-for-swap', EMPTY]])
    },
    ready: async (page) => expect(page.getByTestId('tyre-filters-toggle')).toBeVisible(),
  },
  {
    name: 'intake',
    path: '/workshop/intake',
    mock: (page) =>
      answer(page, [
        ['/api/workshop/orders', createMockListResponse([workshopOrder])],
        ['/api/workshop/planner/intake-day', { timezone: 'Europe/Vienna', orders: [] }],
        ['/api/workshop/planner', { timezone: 'Europe/Vienna', slotMinutes: 30, range: { from: '', to: '' }, bays: [], openings: [], holidays: [], bookings: [] }],
      ]),
    ready: h1,
  },
  { name: 'new sales order', path: '/sales-orders/new', mock: (page) => answer(page, [['/api/customers', createMockListResponse([customer])], ['/api/inventory', createMockListResponse([createMockInventoryItem()])]]), ready: h1 },
  { name: 'new purchase order', path: '/purchase-orders/new', mock: (page) => answer(page, [['/api/vendors', createMockListResponse([vendor])], ['/api/inventory', createMockListResponse([])]]), ready: h1 },
  {
    name: 'workshop report',
    path: '/workshop/reports/kpis',
    mock: (page) =>
      answer(page, [
        ['/api/me/sites', [kpiSite]],
        ['/api/reports/workshop-kpi-targets', { siteId: kpiSite.id, utilisationTargetPercent: null, productivityTargetPercent: null }],
        [/\/api\/reports\/workshop-kpis(\/mechanics)?(\?.*)?$/, kpiReport],
      ]),
    ready: text('Lukas Hofer'),
  },
  {
    name: 'dashboard',
    path: '/dashboard',
    mock: async (page) => {
      await answer(page, [
        [
          '/api/dashboard-widgets',
          {
            data: [
              { id: 'w1', name: 'Werkstattaufträge', sourceKey: 'workshop-orders', sourceLabel: 'Werkstattaufträge', href: '/workshop/orders', displayType: 'list', createdAt: '2026-11-01T00:00:00.000Z' },
              { id: 'w2', name: 'Aufträge gesamt', sourceKey: 'workshop-orders', sourceLabel: 'Werkstattaufträge', href: '/workshop/orders', displayType: 'metric', metricCalculation: 'count', createdAt: '2026-11-01T00:00:00.000Z' },
            ],
            defaultsOffered: true,
          },
        ],
        ['/api/vehicles/pickerl-due', { data: [], meta: { total: 4 } }],
        ['/api/vehicle-stock/reports/stock-age', { data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } }],
        ['/api/reports/workshop-kpi-targets', null],
        ['/api/reports/workshop-kpis', null],
        // Nothing created yet, so the onboarding checklist is part of the page.
        ['/api/tenant-setup/status', mockSetupStatus(['site', 'team'])],
        ['/api/customers', createMockListResponse([])],
        ['/api/vehicles', createMockListResponse([])],
        ['/api/inventory', createMockListResponse([])],
      ])
      await mockCursorList(page, { path: '/api/vehicle-stock/gewaehrleistung-due', rows: [] })
      await mockCursorList(page, { path: '/api/workshop/orders', rows: [workshopOrder] })
    },
    ready: text('WO-2026-0001'),
  },
]

/** Every page the central phone check visits. A new page belongs here, not into a phone spec of its own. */
export const PHONE_LAYOUT_ROUTES: PhoneRoute[] = [
  // `open` is left out: a dialog is not part of the page layout.
  ...A11Y_SMOKE_ROUTES.map(({ name, path, mock, ready }) => {
    const content = A11Y_ROUTE_CONTENT[name]
    if (!content) return { name, path, mock, ready }
    return {
      name: name.replace(' with add customer dialog open', ''),
      path,
      mock: async (page: Page) => {
        await mock(page)
        await content.mock(page)
      },
      ready: content.ready ?? ready,
    }
  }),
  ...MORE_ROUTES,
].map((route) => ({
  ...route,
  mock: async (page: Page) => {
    await answer(page, SIDE_PANELS)
    await route.mock(page)
  },
}))
