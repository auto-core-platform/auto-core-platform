import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { UnbilledDeliveries } from '@/api/invoice-backlog'
import { deSales } from '@/test/de-sales'
import { registerGermanUiForTests } from '@/test/german-ui'
import { UnbilledDeliveriesPanel } from './UnbilledDeliveriesPanel'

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

afterEach(cleanup)

describe('UnbilledDeliveriesPanel (AUT-4530)', () => {
  it('WHEN deliveries wait THEN each row names customer, site, month, count, age and amounts', () => {
    render(<UnbilledDeliveriesPanel rows={[row(), row({ month: '2026-11', delivery_count: 1, age_days: 1, month_finished: false })]} />)

    const [finished, running] = screen.getAllByRole('listitem')
    for (const text of ['Muster GmbH', 'Wien', 'Monat 10/2026', '3 Lieferungen', 'seit 28 Tagen', '150,00', '180,00', T.monthFinished]) {
      expect(finished).toHaveTextContent(text)
    }
    expect(running).toHaveTextContent('1 Lieferung · seit 1 Tag')
    expect(within(running).queryByText(T.monthFinished)).toBeNull()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
