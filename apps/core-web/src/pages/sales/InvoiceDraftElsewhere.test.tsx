import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import type { Invoice } from '@/api/types'
import { deSales } from '@/test/de-sales'
import { InvoiceDraftElsewhere } from './InvoiceDraftElsewhere'

const copy = deSales.invoices.draft
const back = { to: '/sales/invoices', label: copy.backToListAria }

const show = (invoice: Partial<Invoice>) =>
  render(
    <MemoryRouter>
      <InvoiceDraftElsewhere invoice={{ id: 'inv-1', draft_number: 'RE-D-14', ...invoice } as Invoice} back={back} />
    </MemoryRouter>,
  )
/** Text and target of every link except the way back. */
const ways = () => screen.getAllByRole('link').filter((link) => link.textContent).map((link) => [link.textContent, link.getAttribute('href')])
const toInvoice = [copy.viewInvoice, '/sales/invoices/inv-1']

describe('InvoiceDraftElsewhere', () => {
  it.each([
    ['a workshop draft', { status: 'DRAFT', workshop_order_id: 'wo-9' }, copy.unsupportedWorkshopTitle, copy.unsupportedWorkshopDescription, [[copy.openWorkshopOrder, '/workshop/orders/wo-9'], toInvoice]],
    ['a vehicle sale draft', { status: 'DRAFT', vehicle_sale_id: 'vs-3' }, copy.unsupportedVehicleSaleTitle, copy.unsupportedVehicleSaleDescription, [[copy.openVehicleSale, '/vehicle-stock/sales/vs-3'], toInvoice]],
    ['a draft without any order', { status: 'DRAFT' }, copy.unsupportedTitle, copy.unsupportedDescription, [toInvoice]],
    ['an issued workshop invoice', { status: 'ISSUED', workshop_order_id: 'wo-9' }, copy.unsupportedTitle, copy.unsupportedDescription, [toInvoice]],
    ['an issued invoice of a sales order', { status: 'FINALIZED', sales_order_id: 'so-1' }, copy.notEditableTitle, copy.notEditableDescription, [toInvoice]],
  ] as const)('WHEN %s is opened in the editor THEN the page says why and leads to where it is edited', (_case, invoice, title, description, links) => {
    show(invoice as Partial<Invoice>)

    expect(screen.getByText(title)).toBeInTheDocument()
    expect(screen.getByText(description)).toBeInTheDocument()
    expect(ways()).toEqual(links)
    expect(screen.getByRole('heading', { level: 1, name: 'RE-D-14' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: back.label })).toHaveAttribute('href', back.to)
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByTestId('document-totals')).not.toBeInTheDocument()
  })
})
