import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import de from '../../../../../../locales/de/workshop.json'
import { accessForRole } from '@/access/test-access'
import { OrderStockTransfers } from './OrderStockTransfers'

const mocks = vi.hoisted(() => ({ role: 'ADMIN', query: {} as { data?: unknown[]; isError?: boolean }, useStockTransfers: vi.fn() }))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role as Parameters<typeof accessForRole>[0]) }))
vi.mock('@/api/stock-transfers', () => ({
  useStockTransfers: (params: unknown) => {
    mocks.useStockTransfers(params)
    return mocks.query
  },
}))
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values: Record<string, string> = {}) => {
      const text = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], de) as string
      return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => values[name])
    },
  }),
}))

const transfer = (status: string, receivedQty = '0', toBinCode: string | null = null) => ({
  id: `transfer-${status}`,
  transferNumber: `TR-${status}`,
  status,
  fromSiteName: 'Wien',
  neededBy: '2026-12-15',
  lines: [{ receivedQty, toBinCode }],
})

const renderCard = () =>
  render(
    <MemoryRouter>
      <OrderStockTransfers orderId="order-1" />
    </MemoryRouter>,
  )

describe('OrderStockTransfers (AUT-3546)', () => {
  beforeEach(() => {
    mocks.role = 'ADMIN'
    mocks.query = { data: [] }
    mocks.useStockTransfers.mockClear()
  })

  it('WHEN a transfer is on the way THEN number, status, needed-by and link are shown', () => {
    mocks.query = { data: [transfer('SHIPPED')] }
    renderCard()

    expect(mocks.useStockTransfers).toHaveBeenCalledWith({ workshopOrderId: 'order-1' })
    expect(screen.getByRole('link', { name: 'TR-SHIPPED' })).toHaveAttribute('href', '/stock-transfers/transfer-SHIPPED')
    expect(screen.getByText('Unterwegs aus Wien')).toBeInTheDocument()
    expect(screen.getByText(/^Benötigt bis .*15/)).toBeInTheDocument()
  })

  it('WHEN the part was received THEN the bin is named', () => {
    mocks.query = { data: [transfer('COMPLETED', '2', 'A01')] }
    renderCard()

    expect(screen.getByText('Da, Fach A01')).toBeInTheDocument()
  })

  it('WHEN a completed transfer received nothing THEN it does not claim the part is there', () => {
    mocks.query = { data: [transfer('COMPLETED')] }
    renderCard()

    expect(screen.getByText(de.orderTransfers.status.NOTHING_ARRIVED)).toBeInTheDocument()
  })

  it('WHEN the order has no transfer THEN nothing is shown', () => {
    const { container } = renderCard()
    expect(container).toBeEmptyDOMElement()
  })

  it('WHEN loading fails THEN it says so', () => {
    mocks.query = { isError: true }
    renderCard()
    expect(screen.getByText(de.orderTransfers.loadFailed)).toBeInTheDocument()
  })

  it('WHEN the role cannot read transfers THEN nothing is loaded or shown', () => {
    mocks.role = 'TECH'
    const { container } = renderCard()
    expect(container).toBeEmptyDOMElement()
    expect(mocks.useStockTransfers).not.toHaveBeenCalled()
  })
})
