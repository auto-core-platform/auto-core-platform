// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseGlobalSearchRecordRef } from './global-search-record-route'

describe('parseGlobalSearchRecordRef', () => {
  it.each(['/sales/invoices/inv-1', '/sales/invoices/inv-1/edit'])(
    'reads the invoice record on %s',
    (pathname) => {
      expect(parseGlobalSearchRecordRef(pathname)).toEqual({ entity: 'invoice', id: 'inv-1' })
    },
  )

  it.each(['/sales/invoices/new', '/sales/invoices/collective'])('leaves %s outside the current record group', (pathname) => {
    expect(parseGlobalSearchRecordRef(pathname)).toBeNull()
  })

  it('reads tyre set detail routes but not the list or nested paths', () => {
    expect(parseGlobalSearchRecordRef('/workshop/tyre-storage/set-1')).toEqual({
      entity: 'tyre_set',
      id: 'set-1',
    })
    expect(parseGlobalSearchRecordRef('/workshop/tyre-storage')).toBeNull()
    expect(parseGlobalSearchRecordRef('/workshop/tyre-storage/set-1/events')).toBeNull()
  })

  it('reads stock transfer detail routes but not the list', () => {
    expect(parseGlobalSearchRecordRef('/stock-transfers/tr-1')).toEqual({
      entity: 'stock_transfer',
      id: 'tr-1',
    })
    expect(parseGlobalSearchRecordRef('/stock-transfers')).toBeNull()
  })

  it.each([
    ['/customers', 'customer'],
    ['/vehicles', 'vehicle'],
    ['/settings/hours', 'workshop_holiday'],
    ['/settings/data-import', 'import_job'],
  ])('uses the focused row on %s', (pathname, entity) => {
    expect(parseGlobalSearchRecordRef(pathname, 'record-1')).toEqual({ entity, id: 'record-1' })
  })

  it('reads workshop order, customer and vehicle detail routes', () => {
    expect(parseGlobalSearchRecordRef('/workshop/orders/order-1')).toEqual({
      entity: 'workshop_order',
      id: 'order-1',
    })
    expect(parseGlobalSearchRecordRef('/customers/cust-1')).toEqual({
      entity: 'customer',
      id: 'cust-1',
    })
    expect(parseGlobalSearchRecordRef('/vehicles/veh-1')).toEqual({
      entity: 'vehicle',
      id: 'veh-1',
    })
  })

  it('reads the focused estimate list row on the estimates list only', () => {
    expect(parseGlobalSearchRecordRef('/workshop/estimates', 'ver-1')).toEqual({ entity: 'estimate', id: 'ver-1' })
    expect(parseGlobalSearchRecordRef('/workshop/estimates', null)).toBeNull()
    expect(parseGlobalSearchRecordRef('/workshop/orders', 'ver-1')).toBeNull()
  })

  it('reads the credit note detail route but not the list', () => {
    expect(parseGlobalSearchRecordRef('/finance/credit-notes/cn-1')).toEqual({
      entity: 'credit_note',
      id: 'cn-1',
    })
    expect(parseGlobalSearchRecordRef('/finance/credit-notes')).toBeNull()
  })

  it('reads the loaner booking protocol print route', () => {
    expect(parseGlobalSearchRecordRef('/workshop/loaner-bookings/booking-1/print')).toEqual({
      entity: 'loaner_booking',
      id: 'booking-1',
    })
  })

  it('reads sales order detail and focused list rows but not create or list-only paths', () => {
    expect(parseGlobalSearchRecordRef('/sales-orders/so-1')).toEqual({
      entity: 'sales_order',
      id: 'so-1',
    })
    expect(parseGlobalSearchRecordRef('/sales-orders', 'so-2')).toEqual({
      entity: 'sales_order',
      id: 'so-2',
    })
    expect(parseGlobalSearchRecordRef('/sales-orders/new')).toBeNull()
    expect(parseGlobalSearchRecordRef('/sales-orders')).toBeNull()
  })

  it('recognises vehicle stock detail, purchase detail, and sale detail routes', () => {
    expect(parseGlobalSearchRecordRef('/vehicle-stock/veh-1')).toEqual({
      entity: 'vehicle_stock',
      id: 'veh-1',
    })
    expect(parseGlobalSearchRecordRef('/vehicle-stock/purchases/pur-1')).toEqual({
      entity: 'vehicle_purchase',
      id: 'pur-1',
    })
    expect(parseGlobalSearchRecordRef('/vehicle-stock/sales/sale-1')).toEqual({
      entity: 'vehicle_sale',
      id: 'sale-1',
    })
    expect(parseGlobalSearchRecordRef('/vehicle-stock')).toBeNull()
    expect(parseGlobalSearchRecordRef('/vehicle-stock', 'draft-1')).toEqual({
      entity: 'vehicle_stock_list',
      id: 'draft-1',
    })
    expect(parseGlobalSearchRecordRef('/hr/leave')).toBeNull()
    expect(parseGlobalSearchRecordRef('/hr/leave', 'leave-1')).toEqual({
      entity: 'hr_leave',
      id: 'leave-1',
    })
    expect(parseGlobalSearchRecordRef('/vehicle-stock/reports')).toBeNull()
    expect(parseGlobalSearchRecordRef('/vehicle-stock/purchases/new')).toBeNull()
    expect(parseGlobalSearchRecordRef('/vehicle-stock/sales/new')).toBeNull()
    expect(parseGlobalSearchRecordRef('/vehicle-stock/veh-1/listing')).toEqual({
      entity: 'vehicle_listing',
      id: 'veh-1',
    })
  })

  it('reads purchase order detail and focused list rows but not create or list-only paths', () => {
    expect(parseGlobalSearchRecordRef('/purchase-orders/po-1')).toEqual({
      entity: 'purchase_order',
      id: 'po-1',
    })
    expect(parseGlobalSearchRecordRef('/purchase-orders', 'po-2')).toEqual({
      entity: 'purchase_order',
      id: 'po-2',
    })
    expect(parseGlobalSearchRecordRef('/purchase-orders/new')).toBeNull()
    expect(parseGlobalSearchRecordRef('/purchase-orders/shortages')).toBeNull()
    expect(parseGlobalSearchRecordRef('/purchase-orders')).toBeNull()
  })

  it('reads vendor detail and focused list rows but not list-only path', () => {
    expect(parseGlobalSearchRecordRef('/vendors/vendor-1')).toEqual({
      entity: 'vendor',
      id: 'vendor-1',
    })
    expect(parseGlobalSearchRecordRef('/vendors', 'vendor-2')).toEqual({
      entity: 'vendor',
      id: 'vendor-2',
    })
    expect(parseGlobalSearchRecordRef('/vendors')).toBeNull()
  })

  it('reads the purchase bill form (new and draft) as page-level record', () => {
    expect(parseGlobalSearchRecordRef('/purchase-bills/new')).toEqual({ entity: 'purchase_bill', id: 'new' })
    expect(parseGlobalSearchRecordRef('/purchase-bills/bill-1')).toEqual({ entity: 'purchase_bill', id: 'bill-1' })
    expect(parseGlobalSearchRecordRef('/purchase-bills')).toBeNull()
  })

  it('ignores list routes and nested workshop paths', () => {
    expect(parseGlobalSearchRecordRef('/workshop/orders')).toBeNull()
    expect(parseGlobalSearchRecordRef('/workshop/orders/order-1/check-in')).toBeNull()
    expect(parseGlobalSearchRecordRef('/vehicles/pickerl-due')).toBeNull()
    expect(parseGlobalSearchRecordRef('/vehicles/old-payers')).toBeNull()
    expect(parseGlobalSearchRecordRef('/dashboard')).toBeNull()
  })
})
