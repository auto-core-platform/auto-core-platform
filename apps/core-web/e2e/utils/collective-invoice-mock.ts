const line = (id: string, description: string, quantity: string, unitPrice: string, net: string) => ({
  id, part_number: 'OF-1025', description, quantity, unit: 'pcs', unit_price: unitPrice, line_discount_type: null, line_discount_value: null, net_amount: net, tax_rate: '20.00',
});

/** AUT-4537: the preview of one collective invoice with two delivery notes; the page never adds up itself. */
export const COLLECTIVE_INVOICE_PREVIEW = {
  recipient: { id: 'cust-1', name: 'Muster GmbH' },
  site: { id: 'site-1', name: 'Wien' },
  month: '2026-02',
  month_finished: true,
  vat_may_belong_to_old_month: false,
  parts: [
    {
      fingerprint: 'a'.repeat(64),
      delivery_count: 2,
      line_count: 2,
      total_net: '150.00',
      total_tax: '30.00',
      total_gross: '180.00',
      vat: [{ rate: '20.00', net: '150.00', tax: '30.00' }],
      blocked_customers: [],
      problems: [],
      deliveries: [
        {
          id: 'd-1', delivery_number: 'LS-2026-000001', delivery_date: '2026-02-05', sales_order_id: 'so-1', order_number: 'SO-2026-1001',
          ordering_customer_name: null, picked_up_by: 'Max Muster', net: '50.00', lines: [line('dl-1', 'Ölfilter', '4.000', '12.50', '50.00')],
        },
        {
          id: 'd-2', delivery_number: 'LS-2026-000002', delivery_date: '2026-02-12', sales_order_id: 'so-2', order_number: 'SO-2026-1002',
          ordering_customer_name: 'Muster Filiale GmbH', picked_up_by: null, net: '100.00', lines: [line('dl-2', 'Bremsscheibe', '2.000', '50.00', '100.00')],
        },
      ],
    },
  ],
};

/** Without an own site the overview page has no company to ask for. */
export const COLLECTIVE_INVOICE_SITES = [{ id: 'e2e-site-id', code: 'W', name: 'Wien', legalEntityId: 'le-1', legalEntityName: 'Muster Handel GmbH' }];

const overviewRow = (id: string, name: string, fingerprint: string) => ({
  recipient: { id, name },
  site: { id: 'site-1', name: 'Wien' },
  part_number: 1,
  part_count: 1,
  returned_net: '0.00',
  month_finished: true,
  vat_may_belong_to_old_month: false,
  fingerprint,
  delivery_count: 2,
  line_count: 2,
  total_net: '150.00',
  total_tax: '30.00',
  total_gross: '180.00',
  vat: [{ rate: '20.00', net: '150.00', tax: '30.00' }],
  blocked_customers: [],
  problems: [],
});

/** AUT-4540: two customers of one month; the second one cannot be issued before its address is complete. */
export const COLLECTIVE_INVOICE_OVERVIEW = {
  month: '2026-02',
  page: 1,
  page_count: 1,
  group_count: 2,
  rows: [
    overviewRow('cust-1', 'Muster GmbH', 'a'.repeat(64)),
    { ...overviewRow('cust-2', 'Probe KG', 'b'.repeat(64)), returned_net: '72.00', problems: [{ code: 'CUSTOMER_IDENTITY_INCOMPLETE', missing_fields: ['address_street'] }] },
  ],
};

/** The invoice issued from that preview, as the invoice page reads it. */
export const COLLECTIVE_INVOICE = {
  id: 'inv-collective',
  invoice_number: 'RE-2026-0042',
  status: 'FINALIZED',
  origin: 'COLLECTIVE_COUNTER',
  sales_order_id: null,
  customer_id: 'cust-1',
  customer: { id: 'cust-1', type: 'COMPANY', company_name: 'Muster GmbH', first_name: 'Max', last_name: 'Muster' },
  date: '2026-03-01T12:00:00.000Z',
  due_date: '2026-03-15T12:00:00.000Z',
  total_net: '150.00',
  total_tax: '30.00',
  total_gross: '180.00',
  collective_deliveries: COLLECTIVE_INVOICE_PREVIEW.parts[0]!.deliveries.map(({ id, delivery_number, delivery_date, sales_order_id, order_number }) => ({
    id, number: delivery_number, date: delivery_date, sales_order_id, order_number,
  })),
  items: [
    { id: 'item-1', delivery_id: 'd-1', description: 'Ölfilter', quantity: '4', unit_price: '12.50', tax_rate: 20, net_amount: '50.00' },
    { id: 'item-2', delivery_id: 'd-2', description: 'Bremsscheibe', quantity: '2', unit_price: '50.00', tax_rate: 20, net_amount: '100.00' },
  ],
};
