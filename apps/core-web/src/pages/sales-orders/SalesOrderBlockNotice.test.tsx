import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SalesOrderBlockNotice } from './SalesOrderBlockNotice'

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key }),
}))

describe('SalesOrderBlockNotice (AUT-3361)', () => {
  it.each([
    ['ALL', 'orders.block.noNewOrder'],
    ['INVOICING', 'orders.block.invoiceRefused'],
  ])('WHEN the block is %s THEN reason and consequence show', (level, consequence) => {
    render(<SalesOrderBlockNotice blockLevel={level} blockReason="Zahlungsverzug" />)
    expect(screen.getByText('Zahlungsverzug')).toBeInTheDocument()
    expect(screen.getByText(consequence)).toBeInTheDocument()
  })

  it('WHEN the customer is not blocked THEN nothing renders', () => {
    const { container } = render(<SalesOrderBlockNotice blockLevel="NONE" blockReason={null} />)
    expect(container).toBeEmptyDOMElement()
  })
})
