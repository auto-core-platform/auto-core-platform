const figures = (
  revenue: string,
  cost: string | null,
  grossProfit: string,
  percent: string | null,
  withoutCost = '0.00',
  soldHours: string | null = null,
) => ({
  revenue,
  cost,
  gross_profit: grossProfit,
  percent,
  revenue_without_cost: withoutCost,
  sold_hours: soldHours,
})

const zero = figures('0.00', '0.00', '0.00', null)

/** A month with every row, one of them with revenue of unknown cost. */
export const GROSS_PROFIT_REPORT = {
  month: '2026-12',
  range: 'month' as const,
  site_id: 'e2e-site-id',
  period: { from: '2026-12-01', to: '2026-12-25' },
  previous_period: { from: '2025-12-01', to: '2025-12-25' },
  rows: [
    { row: 'labour', current: figures('12400.00', null, '12400.00', null, '0.00', '124.00'), previous: figures('11000.00', null, '11000.00', null, '0.00', '110.00') },
    { row: 'parts_workshop', current: figures('8000.00', '4800.00', '3200.00', '40.0'), previous: figures('7500.00', '4600.00', '2900.00', '38.7') },
    { row: 'parts_counter', current: figures('1150.00', '300.00', '600.00', '66.7', '250.00'), previous: zero },
    { row: 'external', current: zero, previous: zero },
    { row: 'cars', current: figures('150000.00', '80000.00', '20000.00', '20.0', '50000.00'), previous: figures('90000.00', '75000.00', '15000.00', '16.7') },
    { row: 'other', current: figures('100.00', '0.00', '0.00', null, '100.00'), previous: zero },
  ],
  total: {
    current: figures('171650.00', '85100.00', '36200.00', '29.8', '50350.00'),
    previous: figures('108500.00', '79600.00', '28900.00', '26.6'),
  },
  imported: { current: 0, previous: 12 },
}

export const GROSS_PROFIT_DOCUMENTS = [
  { id: 'gp-inv', kind: 'invoice', number: 'RE-2026-0101', date: '2026-12-03', customer_name: 'Max Muster', revenue: '120.00', cost: '40.00', gross_profit: '80.00', revenue_without_cost: '0.00' },
  { id: 'gp-cn', kind: 'credit_note', number: 'GS-2026-0007', date: '2026-12-04', customer_name: 'Max Muster', revenue: '-30.00', cost: null, gross_profit: '0.00', revenue_without_cost: '-30.00' },
]
