import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as orderFileApi from '@/api/order-files'
import type { OrderFileGroup } from '@/api/order-files'
import type { PurchaseOrder } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { OrderFilesCard } from './order-files/OrderFilesCard'
import { usePurchaseOrderSteps } from './use-purchase-order-steps'

registerGermanUiForTests()
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/order-files')
vi.mock('@/api/purchase-orders', () => ({ useDeletePurchaseOrder: () => ({ mutateAsync: vi.fn() }), fetchPurchaseOrderPdf: vi.fn() }))
afterEach(cleanup)

const file = (settingId: string, name: string, more: Partial<OrderFileGroup> = {}): OrderFileGroup => ({
  settingId, method: 'FILE', brandNames: [name], formatName: 'CSV', portalUrl: null,
  lines: [{ lineNumber: 1, partNumber: '000123', quantity: '2', description: 'Filter' }],
  issues: [], downloadCount: 0, needsDownload: true, alreadyOrdered: false, uploadedAt: null, portalOrderNumber: null, changed: false,
  ...more,
})
const downloaded = { downloadCount: 1, needsDownload: false }
const uploaded = { ...downloaded, uploadedAt: '2026-12-01T09:00:00.000Z' }

const handlers = { onSend: vi.fn(), onCancel: vi.fn(), onReceive: vi.fn(), onMarkAsSent: vi.fn() }
const beforeAction = () => undefined

function Page({ po }: { po: PurchaseOrder }) {
  const { actions, setFileActions } = usePurchaseOrderSteps(po, { unbilledCount: 0, isMarkingSent: false, handlers })
  return (
    <>
      <OrderFilesCard po={po} beforeAction={beforeAction} onActions={setFileActions} />
      <ul>{actions.map(({ id, place, label }) => <li key={id} data-testid={`place-${place}`}>{label}</li>)}</ul>
    </>
  )
}

function show(files: OrderFileGroup[], status: PurchaseOrder['status'] = 'DRAFT') {
  vi.mocked(orderFileApi.useOrderFiles).mockReturnValue({
    data: { perFile: true, orderType: null, orderTypes: [], backOrderAllowed: true, asksBackOrder: false, missingBrands: [], notAtSupplier: false, files },
  } as never)
  const po = { id: 'po-1', order_number: 'PO-1', vendor_id: 'v-1', status, createdAt: '2026-12-01T09:00:00.000Z', items: [{ id: 'i-1', quantity: 2, quantity_received: 0 }] }
  render(<MemoryRouter><Page po={po as unknown as PurchaseOrder} /></MemoryRouter>)
}
const at = (place: string) => screen.queryAllByTestId(`place-${place}`).map((entry) => entry.textContent)

describe('steps of an order that goes out file by file (AUT-4579)', () => {
  beforeEach(() => {
    const mutation = { mutateAsync: vi.fn(), mutate: vi.fn(), isPending: false } as never
    vi.mocked(orderFileApi.useDownloadOrderFile).mockReturnValue(mutation)
    vi.mocked(orderFileApi.useConfirmOrderUpload).mockReturnValue(mutation)
    vi.mocked(orderFileApi.useSetOrderType).mockReturnValue(mutation)
    vi.mocked(orderFileApi.useFreshOrderFiles).mockReturnValue(vi.fn())
  })

  it('WHEN no file is out THEN the first download is the main button and the other files are papers', () => {
    show([file('a', 'Marke A'), file('b', 'Marke B')])
    expect(at('main')).toEqual(['Bestelldatei herunterladen'])
    expect(at('documents')).toEqual(expect.arrayContaining(['PDF ansehen', 'Bestelldatei herunterladen: Marke B']))
    expect(at('status')).toEqual([])
  })

  it('WHEN the first file is downloaded THEN reporting its upload comes next', () => {
    show([file('a', 'Marke A', downloaded), file('b', 'Marke B')])
    expect(at('main')).toEqual(['Als hochgeladen melden'])
    expect(at('documents')).toEqual(expect.arrayContaining(['Bestelldatei herunterladen: Marke A', 'Bestelldatei herunterladen: Marke B']))
  })

  it('WHEN the order is sent THEN booking the receipt is the main button and the files stay papers', () => {
    show([file('a', 'Marke A', uploaded)], 'SENT')
    expect(at('main')).toEqual(['Wareneingang buchen'])
    expect(at('documents')).toContain('Bestelldatei herunterladen: Marke A')
  })
})
