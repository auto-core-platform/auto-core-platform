import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { createWorkOrderDetailActions } from '@/features/actions/work-order-detail-actions'
import { i18n } from '@/lib/i18n'
import { registerGermanUiForTests } from '@/test/german-ui'
import { CheckoutSummary, type CheckoutActionBindingProps, type CheckoutSummaryProps } from './CheckoutSummary'

registerGermanUiForTests()

afterEach(cleanup)

function renderCheckout(invoiceStatus: 'DRAFT' | 'ISSUED', previewDraftInvoice: () => void) {
  const t = i18n.getFixedT(null, 'workshop') as TFunction<'workshop'>
  const props = {
    isLocked: false,
    activeInvoiceId: 'inv-1',
    fetchedInvoice: { id: 'inv-1', status: invoiceStatus, items: [] },
    canIssueInvoiceInCheckout: false,
    groupedCheckoutTasks: [],
    expandedTaskGroups: {},
    taskDiscountOverrides: {},
    totals: { subtotal: 0, discountTotal: 0, net: 0, tax: 0, gross: 0, shopSupplies: null },
    actionBinding: {
      definitions: createWorkOrderDetailActions(t),
      record: { id: 'wo-1', status: 'COMPLETED', invoice: { id: 'inv-1' }, invoiceStatus },
      access: accessForRole('SALES'),
      draft: { page: { previewDraftInvoice }, pending: false },
    },
  } as unknown as CheckoutSummaryProps & CheckoutActionBindingProps
  render(
    <MemoryRouter>
      <CheckoutSummary {...props} onClose={vi.fn()} />
    </MemoryRouter>,
  )
}

const previewButton = () => screen.queryByRole('button', { name: 'Vorschau' })

describe('checkout draft preview (AUT-3336)', () => {
  it('WHEN the order has a draft THEN "Vorschau" runs the preview, also while the draft cannot be changed', () => {
    const preview = vi.fn()
    renderCheckout('DRAFT', preview)

    fireEvent.click(previewButton()!)

    expect(preview).toHaveBeenCalledTimes(1)
  })

  it('WHEN the invoice is issued THEN the checkout offers no draft preview', () => {
    renderCheckout('ISSUED', vi.fn())

    expect(previewButton()).not.toBeInTheDocument()
  })
})
