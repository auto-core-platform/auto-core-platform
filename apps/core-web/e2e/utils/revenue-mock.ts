const amounts = (net: string, vat: string, gross: string) => ({ net, vat, gross })

const document = (id: string, number: string, source: string, customer: string, values: ReturnType<typeof amounts>, kind = 'invoice') => ({
  id,
  kind,
  source,
  number,
  date: '2026-12-01',
  customer_name: customer,
  ...values,
})

/** One day with a workshop, car and counter invoice and a credit note. */
export const REVENUE_STATEMENT = {
  period: { from: '2026-12-01', to: '2026-12-01' },
  site_id: 'e2e-site-id',
  totals: amounts('10140.00', '2028.00', '12168.00'),
  invoiced: amounts('10150.00', '2030.00', '12180.00'),
  credited: amounts('-10.00', '-2.00', '-12.00'),
  by_source: [
    { source: 'workshop', ...amounts('100.00', '20.00', '120.00') },
    { source: 'vehicle_sales', ...amounts('10000.00', '2000.00', '12000.00') },
    { source: 'other', ...amounts('40.00', '8.00', '48.00') },
  ],
  by_revenue_group: [{ revenue_group_id: null, name: 'Ohne Erlösgruppe', ...amounts('10140.00', '2028.00', '12168.00') }],
  documents: [
    document('rev-cn', 'GS-2026-0001', 'other', 'Erika Muster', amounts('-10.00', '-2.00', '-12.00'), 'credit_note'),
    document('rev-car', 'RE-2026-0002', 'vehicle_sales', 'Nordstern Fahrzeughandel GmbH', amounts('10000.00', '2000.00', '12000.00')),
    document('rev-counter', 'RE-2026-0003', 'other', 'Erika Muster', amounts('50.00', '10.00', '60.00')),
    document('rev-workshop', 'RE-2026-0001', 'workshop', 'Max Muster', amounts('100.00', '20.00', '120.00')),
  ],
}
