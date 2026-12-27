import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { deSales } from '@/test/de-sales'
import { InvoiceFinalizeDialog } from './InvoiceFinalizeDialog'

const renderDialog = (unbilledLines: Parameters<typeof InvoiceFinalizeDialog>[0]['unbilledLines']) =>
  render(
    <MemoryRouter>
      <InvoiceFinalizeDialog
        open
        onOpenChange={vi.fn()}
        isFinalizing={false}
        errorMessage={null}
        onConfirm={vi.fn()}
        unbilledLines={unbilledLines}
      />
    </MemoryRouter>,
  )

describe('InvoiceFinalizeDialog (AUT-4437)', () => {
  it('names each part with the missing quantity and asks to drop the rest', async () => {
    renderDialog([{ itemNo: 'BF-100', description: 'Bremsbelag', ordered: '2.5', missing: '1.5' }])

    expect(await screen.findByText('BF-100 · Bremsbelag: 1,5 von 2,5 fehlen')).toBeInTheDocument()
    expect(screen.getByText(deSales.invoiceEditor.finalizeDialog.unbilled.title)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: deSales.invoiceEditor.finalizeDialog.unbilled.confirm }),
    ).toHaveClass('max-sm:min-h-11')
  })

  it('shows the plain confirmation when everything is billed', async () => {
    renderDialog(null)

    expect(
      await screen.findByRole('button', { name: deSales.invoiceEditor.finalizeDialog.confirm }),
    ).toBeInTheDocument()
    expect(screen.queryByText(deSales.invoiceEditor.finalizeDialog.unbilled.title)).not.toBeInTheDocument()
  })
})

describe('InvoiceFinalizeDialog (AUT-3328)', () => {
  it('names each unusual date again', async () => {
    render(
      <MemoryRouter>
        <InvoiceFinalizeDialog
          open
          onOpenChange={vi.fn()}
          isFinalizing={false}
          errorMessage={null}
          onConfirm={vi.fn()}
          unusualDates={[{ field: 'supplyDate', date: new Date(2028, 0, 5), note: 'supplyFuture' }]}
        />
      </MemoryRouter>,
    )

    expect(await screen.findByTestId('invoice-unusual-dates')).toHaveTextContent(
      `${deSales.invoices.draft.supplyDate} 05.01.2028: ${deSales.invoices.draft.dateNotes.supplyFuture}`,
    )
  })
})

describe('InvoiceFinalizeDialog (AUT-3329)', () => {
  it('links to the customer beside the refusal, and only when it is fixed there', async () => {
    const dialog = (customerFixPath?: string) => (
      <MemoryRouter>
        <InvoiceFinalizeDialog
          open
          onOpenChange={vi.fn()}
          isFinalizing={false}
          errorMessage="Kundendaten unvollständig"
          customerFixPath={customerFixPath}
          onConfirm={vi.fn()}
        />
      </MemoryRouter>
    )
    const view = render(dialog('/customers/cust-1'))

    expect(await screen.findByRole('link', { name: deSales.invoices.draft.editCustomer })).toHaveAttribute(
      'href',
      '/customers/cust-1',
    )

    view.rerender(dialog())
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
