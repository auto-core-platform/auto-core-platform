import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initI18n } from '@/lib/i18n'
import { deWorkshop } from '@/test/de-workshop'
import type { Invoice } from '@/api/types'
import { IssueInvoiceConfirmDialog } from './IssueInvoiceConfirmDialog'

const item = (id: string, unit_price: string, extra = {}) => ({
  id, description: `Position ${id}`, quantity: '1', unit_price, tax_rate: 20, ...extra,
})

function renderDialog(gross: number, items = [item('a', '0.00'), item('b', '50.00')], open = true) {
  const onConfirm = vi.fn()
  const props = {
    open,
    invoice: { items } as unknown as Invoice,
    totals: { discount: 0, net: gross, tax: 0, gross },
    isIssuing: false,
    onCancel: vi.fn(),
    onConfirm,
  }
  const view = render(<IssueInvoiceConfirmDialog {...props} />, { wrapper: MemoryRouter })
  return { onConfirm, rerender: (next: boolean) => view.rerender(<IssueInvoiceConfirmDialog {...props} open={next} />) }
}

const issueButton = () => screen.getByRole('button', { name: deWorkshop.checkoutSummary.issue })

describe('IssueInvoiceConfirmDialog at € 0,00 (AUT-4066)', () => {
  beforeEach(async () => {
    await initI18n()
  })
  afterEach(cleanup)

  it('WHEN a line costs nothing THEN it is listed before issuing', () => {
    renderDialog(50, [item('a', '0.00'), item('b', '50.00'), item('s', '0.00', { is_shop_supplies: true })])
    const note = screen.getByTestId('issue-confirm-unpriced-lines')
    expect(note).toHaveTextContent('1 Position ohne Preis')
    expect(note).toHaveTextContent('Position a')
    expect(note).not.toHaveTextContent('Position s')
    expect(screen.queryByTestId('issue-confirm-zero-total')).not.toBeInTheDocument()
    expect(issueButton()).toBeEnabled()
  })

  it('WHEN the total is 0 THEN issuing needs its own confirmation', () => {
    const { onConfirm } = renderDialog(0)
    expect(issueButton()).toBeDisabled()
    expect(issueButton()).toHaveAccessibleDescription(deWorkshop.issueConfirm.zeroTotalMissing)
    fireEvent.click(screen.getByTestId('issue-confirm-zero-total'))
    fireEvent.click(issueButton())
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })

  it('WHEN the dialog is reopened THEN the confirmation is asked again', () => {
    const { rerender } = renderDialog(0)
    fireEvent.click(screen.getByTestId('issue-confirm-zero-total'))
    rerender(false)
    rerender(true)
    expect(issueButton()).toBeDisabled()
  })
})
