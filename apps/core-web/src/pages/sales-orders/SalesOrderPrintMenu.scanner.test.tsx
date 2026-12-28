import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { SalesOrder } from '@/api/types'
import { deSales } from '@/test/de-sales'
import { SalesOrderPrintMenu } from './SalesOrderPrintMenu'

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('SALES') }))

const order = (overrides: Partial<SalesOrder>) =>
  ({ id: 'so-1', status: 'CONFIRMED', items: [{ id: 'l', is_labor: true }], ...overrides }) as unknown as SalesOrder

const trigger = () => screen.queryByRole('button', { name: deSales.orders.detail.print.menu })
const open = () => fireEvent.keyDown(trigger()!, { key: 'Enter' })

describe('Scanner code in the documents menu (AUT-1205, AUT-4741)', () => {
  afterEach(cleanup)

  it('shows a QR code of the scanner number with the number as text, below the documents', () => {
    render(<SalesOrderPrintMenu order={order({ scanner_number: 'S:SO-2026-0001' })} />)
    open()

    expect(screen.getByRole('menuitem', { name: deSales.orders.detail.print.orderConfirmation })).toBeInTheDocument()
    expect(screen.getByText(deSales.orders.detail.scannerCode)).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'S:SO-2026-0001' })).toHaveAttribute('data-qr-value', 'S:SO-2026-0001')
    expect(screen.getByText('S:SO-2026-0001', { selector: 'div' })).toBeInTheDocument()
  })

  it('stays when there is no document to print', () => {
    render(<SalesOrderPrintMenu order={order({ status: 'CANCELLED', scanner_number: 'S:SO-2026-0001' })} />)
    open()

    expect(screen.queryAllByRole('menuitem')).toEqual([])
    expect(screen.getByRole('img', { name: 'S:SO-2026-0001' })).toBeInTheDocument()
  })

  it.each([undefined, 'S:AUFTRAG-Ä'])('shows no code for the scanner number %s', (scanner_number) => {
    render(<SalesOrderPrintMenu order={order({ scanner_number })} />)
    open()
    expect(screen.queryByTestId('sales-order-barcode')).not.toBeInTheDocument()
    cleanup()

    const { container } = render(<SalesOrderPrintMenu order={order({ status: 'CANCELLED', scanner_number })} />)
    expect(container).toBeEmptyDOMElement()
  })
})
