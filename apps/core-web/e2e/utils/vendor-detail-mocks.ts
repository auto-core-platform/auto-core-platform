import type { Page } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import { mockCursorList } from './cursor-list-mock'

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

type VendorRow = { id: string; is_active?: boolean } & Record<string, unknown>

type VendorDetailApiOptions = {
  /** `refuse`: DELETE answers VENDOR_HAS_LINKED_RECORDS (400); `remove`: DELETE drops the row. */
  deleteMode: 'refuse' | 'remove'
  /** Hides inactive vendors from the list unless `includeInactive=true`; `onlyInactive=true` lists only them. Both apply a name `search`. */
  hideInactive?: boolean
  /** Sent as `linked_records_count` on the vendor detail. */
  linkedRecordsCount?: number
}

function filterVendors(rows: VendorRow[], params: URLSearchParams) {
  const search = params.get('search')?.toLowerCase() ?? ''
  const found = rows.filter((row) => String(row.name).toLowerCase().includes(search))
  if (params.get('onlyInactive') === 'true') return found.filter((row) => !row.is_active)
  return params.get('includeInactive') === 'true' ? found : found.filter((row) => row.is_active)
}

/** Stateful vendor list + detail API (detail sub-resources empty); PUT flips `is_active`. */
export async function mockVendorDetailApi(page: Page, rows: VendorRow[], options: VendorDetailApiOptions) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) => route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 25, totalPages: 1 } })))
  await mockCursorList(page, {
    path: '/api/vendors',
    rows,
    filterRows: options.hideInactive ? filterVendors : undefined,
  })
  await page.route(/\/api\/vendors\/vendor-[a-z]+$/, async (route) => {
    const id = route.request().url().split('/').pop()
    const index = rows.findIndex((row) => row.id === id)
    const vendor = rows[index]
    const method = route.request().method()
    if (!vendor) return route.fulfill(json({}, 404))
    if (method === 'DELETE') {
      if (options.deleteMode === 'remove') {
        rows.splice(index, 1)
        return route.fulfill(json({}))
      }
      return route.fulfill(
        json(
          { statusCode: 400, code: 'VENDOR_HAS_LINKED_RECORDS', message: 'linked', purchaseOrders: '1', purchaseInvoices: '2', vehiclePurchases: '0', vendorArticles: '0' },
          400,
        ),
      )
    }
    if (method === 'PUT') {
      const body = route.request().postDataJSON() as { isActive?: boolean }
      if (body.isActive !== undefined) vendor.is_active = body.isActive
    }
    const linked = options.linkedRecordsCount === undefined ? {} : { linked_records_count: options.linkedRecordsCount }
    return route.fulfill(json({ ...vendor, purchase_orders: [], purchase_invoices: [], ...linked }))
  })
  await page.route(/\/api\/vendors\/vendor-[a-z]+\/(articles|unbilled-receipts)(\?.*)?$/, (route) => route.fulfill(json([])))
  await page.route(/\/api\/vendors\/vendor-[a-z]+\/bank-history$/, (route) => route.fulfill(json([])))
  await page.route(/\/api\/vendors\/vendor-[a-z]+\/payables$/, (route) => route.fulfill(json({ open_amount: '0.00', overdue_amount: '0.00', open_count: 0, overdue_count: 0 })))
  await page.route(/\/api\/vendors\/vendor-[a-z]+\/invoices$/, (route) => route.fulfill(json({ data: [], meta: { total: 0, page: 1, pageSize: 10, pageCount: 0 } })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors/payables'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/vendors\/vendor-[a-z]+\/open-orders(\?.*)?$/, (route) => route.fulfill(json({ data: [], meta: { page: 1, pageSize: 20, totalCount: 0, pageCount: 0, hasMore: false } })))
}
