import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ComponentProps } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { EntityActionConfirmHost } from '@/features/actions/action-confirm-host'
import { deSales } from '@/test/de-sales'
import { InvoiceDraftHeader } from './InvoiceDraftHeader'

const discardMock = vi.hoisted(() => ({ discard: vi.fn(), isPending: false }))
vi.mock('./useDiscardSalesDraft', () => ({ useDiscardSalesDraft: () => discardMock }))

type HeaderProps = ComponentProps<typeof InvoiceDraftHeader>

const headerProps = (overrides: Partial<HeaderProps> = {}): HeaderProps => ({
  invoice: { id: 'inv-1', status: 'DRAFT', invoice_number: null, draft_number: 'RE-D-14', sales_order_id: 'so-1' },
  access: accessForRole('SALES'),
  saveStatus: 'idle',
  salesOrderStatus: 'CONFIRMED',
  salesOrderBlocksFinalize: false,
  isValid: true,
  isFinalizeBusy: false,
  onFinalize: vi.fn(),
  onPreview: vi.fn(),
  isPreviewBusy: false,
  onBeforeDiscard: vi.fn(),
  ...overrides,
})

const renderHeader = (overrides: Partial<HeaderProps> = {}) =>
  render(
    <MemoryRouter>
      <InvoiceDraftHeader {...headerProps(overrides)} />
    </MemoryRouter>,
  )

describe('InvoiceDraftHeader', () => {
  it('links back to the sales order and titles the page', () => {
    renderHeader()

    expect(screen.getByRole('link', { name: deSales.invoices.draft.backToOrderAria })).toHaveAttribute(
      'href',
      '/sales-orders/so-1',
    )
    expect(screen.getByRole('heading', { name: new RegExp(deSales.invoices.draft.title.replace('{{number}}', '.+')) })).toBeInTheDocument()
  })

  it('shows the draft number and links to the originating sales order', () => {
    renderHeader({ salesOrderNumber: 'SO-2026-3' })

    expect(screen.getByRole('heading', { name: deSales.invoices.draft.title.replace('{{number}}', 'RE-D-14') })).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: deSales.invoices.draft.fromOrder.replace('{{orderNumber}}', 'SO-2026-3') }),
    ).toHaveAttribute('href', '/sales-orders/so-1')
  })

  it('shows no order on a free invoice and goes back to the list (AUT-3333)', () => {
    renderHeader({
      invoice: {
        id: 'inv-1',
        status: 'DRAFT',
        invoice_number: null,
        draft_number: 'RE-D-14',
        sales_order_id: 'so-1',
        sales_order: { order_number: 'FREE-x', invoice_only: true },
      },
      salesOrderNumber: 'FREE-x',
    })

    expect(screen.getByRole('link', { name: deSales.invoices.draft.backToListAria })).toHaveAttribute('href', '/sales/invoices')
    expect(screen.queryByText(/FREE-x/)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: deSales.invoices.draft.backToOrderAria })).not.toBeInTheDocument()
  })

  it('omits the order link while the sales order number is unknown', () => {
    renderHeader()

    expect(screen.queryByRole('link', { name: new RegExp(deSales.invoices.draft.fromOrder.split('{{')[0]) })).not.toBeInTheDocument()
  })

  it('hands the finalize click to the caller', () => {
    const onFinalize = vi.fn()
    renderHeader({ onFinalize })

    fireEvent.click(screen.getByRole('button', { name: deSales.invoices.draft.finalize }))

    expect(onFinalize).toHaveBeenCalledTimes(1)
  })

  it('disables finalize while the draft is not valid', () => {
    renderHeader({ isValid: false })

    expect(screen.getByRole('button', { name: deSales.invoices.draft.finalize })).toBeDisabled()
  })

  it('disables finalize with a spinner while finalize is running', () => {
    renderHeader({ isFinalizeBusy: true })

    const finalizeButton = screen.getByRole('button', { name: deSales.invoices.draft.finalize })
    expect(finalizeButton).toBeDisabled()
    expect(finalizeButton.querySelector('.animate-spin')).not.toBeNull()
  })

  it('blocks finalize and explains why when the sales order is already invoiced', () => {
    renderHeader({ salesOrderStatus: 'INVOICED', salesOrderBlocksFinalize: true })

    const finalizeButton = screen.getByRole('button', { name: deSales.invoices.draft.finalize })
    expect(finalizeButton).toBeDisabled()
    expect(finalizeButton).toHaveAttribute('title', deSales.finalize.salesOrderBlocked)
    expect(screen.getByText(deSales.finalize.salesOrderBlocked)).toBeInTheDocument()
  })
})

describe('InvoiceDraftHeader preview (AUT-3336)', () => {
  const previewButton = () => screen.queryByRole('button', { name: deSales.invoices.detail.preview })

  it('hands the click to the caller, also while issuing is blocked', () => {
    const onPreview = vi.fn()
    renderHeader({ onPreview, isValid: false, salesOrderBlocksFinalize: true })

    fireEvent.click(previewButton()!)

    expect(onPreview).toHaveBeenCalledTimes(1)
  })

  it('is busy while the draft is being saved', () => {
    renderHeader({ isPreviewBusy: true })

    expect(previewButton()).toBeDisabled()
    expect(previewButton()).toHaveAttribute('aria-busy', 'true')
  })

  it('offers no preview without invoice read', () => {
    renderHeader({ access: accessForRole('TECH') })

    expect(previewButton()).not.toBeInTheDocument()
  })
})

describe('InvoiceDraftHeader discard (AUT-3316)', () => {
  const discardButton = () => screen.queryByRole('button', { name: deSales.invoices.draft.discard })

  beforeEach(() => {
    discardMock.discard.mockReset()
    discardMock.isPending = false
  })

  it('asks before it drops the pending save and discards the draft', async () => {
    const onBeforeDiscard = vi.fn()
    renderHeader({ onBeforeDiscard })
    render(<EntityActionConfirmHost />)

    fireEvent.click(discardButton()!)

    expect(discardMock.discard).not.toHaveBeenCalled()
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: deSales.invoices.draft.discard }))
    expect(onBeforeDiscard).toHaveBeenCalledTimes(1)
    expect(discardMock.discard).toHaveBeenCalledWith(expect.objectContaining({ id: 'inv-1' }))
  })

  it('offers no discard to a read role', () => {
    renderHeader({ access: accessForRole('ACCOUNTING') })

    expect(discardButton()).not.toBeInTheDocument()
  })

  it('offers no discard for an issued invoice', () => {
    renderHeader({
      invoice: { id: 'inv-1', status: 'FINALIZED', invoice_number: 'RE-1', draft_number: 'RE-D-14', sales_order_id: 'so-1' },
    })

    expect(discardButton()).not.toBeInTheDocument()
  })

  it('disables discard while it runs', () => {
    discardMock.isPending = true
    renderHeader()

    expect(discardButton()).toBeDisabled()
  })
})

describe('InvoiceDraftHeader disabled reason (AUT-2379)', () => {
  it('shows the block reason under the disabled finalize button and hides it when enabled', () => {
    const reason = deSales.invoices.draft.blockReason.quantity.replace('{{position}}', '1')
    const { rerender } = renderHeader({ isValid: false, blockReason: reason })

    const button = screen.getByRole('button', { name: deSales.invoices.draft.finalize })
    expect(button).toBeDisabled()
    expect(screen.getByTestId('disabled-reason')).toHaveTextContent(reason)
    expect(button).toHaveAttribute('aria-describedby', 'invoice-finalize-reason')

    rerender(
      <MemoryRouter>
        <InvoiceDraftHeader {...headerProps({ isValid: true, blockReason: null })} />
      </MemoryRouter>,
    )
    expect(screen.queryByTestId('disabled-reason')).not.toBeInTheDocument()
  })
})
