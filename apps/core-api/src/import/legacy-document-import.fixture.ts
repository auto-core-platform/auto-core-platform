/** Synthetic canonical legacy history rows (made-up numbers, no real data). */
export const LEGACY_DOC_MAPPING: Record<string, string> = Object.fromEntries(
  [
    'external_id',
    'doc_type',
    'origin',
    'doc_no',
    'doc_date',
    'order_no',
    'legal_entity_code',
    'site_code',
    'customer_external_id',
    'bill_to_customer_external_id',
    'vehicle_external_id',
    'vin_snapshot',
    'mileage',
    'currency',
    'net_total',
    'vat_total',
    'gross_total',
    'vat_breakdown',
    'detail_level',
    'summary_text',
    'pdf_asset_name',
    'legal_hold',
  ].map((h) => [h, h]),
);

export const LEGACY_LINE_MAPPING: Record<string, string> = Object.fromEntries(
  [
    'external_id',
    'document_external_id',
    'line_no',
    'line_type',
    'job_no',
    'job_text',
    'code',
    'description',
    'quantity',
    'unit',
    'unit_price',
    'discount_pct',
    'net',
    'vat_rate',
    'vat',
    'gross',
    'tax_code',
    'vat_note',
    'cost_bearer_label',
  ].map((h) => [h, h]),
);

export function legacyDocRecord(
  overrides: Record<string, string> = {},
): Record<string, string> {
  return {
    external_id: 'H001',
    doc_type: 'INVOICE',
    origin: 'SOURCE',
    doc_no: 'OLD-001',
    doc_date: '2026-09-30',
    order_no: '',
    legal_entity_code: 'seller-a',
    site_code: 'S1',
    customer_external_id: 'C001',
    bill_to_customer_external_id: '',
    vehicle_external_id: 'V001',
    vin_snapshot: '',
    mileage: '10000',
    currency: 'EUR',
    net_total: '100.00',
    vat_total: '20.00',
    gross_total: '120.00',
    vat_breakdown:
      '[{"tax_code":"VAT20","vat_rate":"20.00","vat_note":null,"net":"100.00","vat":"20.00","gross":"120.00"}]',
    detail_level: 'LINES',
    summary_text: '',
    pdf_asset_name: '',
    legal_hold: 'false',
    ...overrides,
  };
}

export function legacyLineRecord(
  overrides: Record<string, string> = {},
): Record<string, string> {
  return {
    external_id: 'HL001',
    document_external_id: 'H001',
    line_no: '1',
    line_type: 'LABOR',
    job_no: 'J1',
    job_text: 'Service',
    code: 'OP1',
    description: 'Service labor',
    quantity: '1.000',
    unit: 'h',
    unit_price: '100.00',
    discount_pct: '0.00',
    net: '100.00',
    vat_rate: '20.00',
    vat: '20.00',
    gross: '120.00',
    tax_code: 'VAT20',
    vat_note: '',
    cost_bearer_label: 'CUSTOMER',
    ...overrides,
  };
}
