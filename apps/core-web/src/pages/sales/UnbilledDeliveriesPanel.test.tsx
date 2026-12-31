import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { UnbilledDeliveries } from '@/api/invoice-backlog'
import { deSales } from '@/test/de-sales'
import { registerGermanUiForTests } from '@/test/german-ui'
import { UnbilledDeliveriesPanel } from './UnbilledDeliveriesPanel'

const auth = vi.hoisted(() => ({ role: 'ACCOUNTING' as 'ACCOUNTING' | 'SALES' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))

registerGermanUiForTests()

const T = deSales.invoices.list.delivered
const row = (overrides: Partial<UnbilledDeliveries> = {}): UnbilledDeliveries => ({
  recipient_customer_id: 'cust-1',
  customer_name: 'Muster GmbH',
  site_id: 'site-1',
  site_name: 'Wien',
  month: '2026-10',
  delivery_count: 3,
  net: '150.00',
  gross: '180.00',
  oldest_delivery_date: '2026-10-05',
  age_days: 28,
  month_finished: true,
  ...overrides,
})

const show = (rows: UnbilledDeliveries[]) =>
  render(
    <MemoryRouter>
      <UnbilledDeliveriesPanel rows={rows} />
    </MemoryRouter>,
  )

beforeEach(() => {
  auth.role = 'ACCOUNTING'
})
afterEach(cleanup)

describe('UnbilledDeliveriesPanel (AUT-4530)', () => {
  it('WHEN deliveries wait THEN each row names customer, site, month, count, age and amounts', () => {
    show([row(), row({ month: '2026-11', delivery_count: 1, age_days: 1, month_finished: false })])

    const [finished, running] = screen.getAllByRole('listitem')
    for (const text of ['Muster GmbH', 'Wien', 'Monat 10/2026', '3 Lieferungen', 'seit 28 Tagen', '150,00', '180,00', T.monthFinished]) {
      expect(finished).toHaveTextContent(text)
    }
    expect(running).toHaveTextContent('1 Lieferung · seit 1 Tag')
    expect(within(running).queryByText(T.monthFinished)).toBeNull()
  })

  it('WHEN the member may issue collective invoices THEN each row leads to its preview (AUT-4537)', () => {
    show([row(), row({ month: '2026-11' })])
    const links = screen.getAllByRole('link', { name: /^Sammelrechnung für Muster GmbH, Wien/ })
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/sales/invoices/collective?customer=cust-1&site=site-1&month=2026-10',
      '/sales/invoices/collective?customer=cust-1&site=site-1&month=2026-11',
    ])
  })

  it('WHEN the member may not issue them THEN the rows only inform', () => {
    auth.role = 'SALES'
    show([row()])
    expect(screen.getByRole('listitem')).toHaveTextContent('Muster GmbH')
    expect(screen.queryByRole('link')).toBeNull()
  })
})
