import { describe, expect, it } from 'vitest';
import { DATEV_ALLOCATION_RULES } from './accounting-export-allocation-rules.js';
import { buildInvoiceRows } from './accounting-export-booking-rows.js';

const allocation = (sourceCategoryKey: string, revenueAccount: string) => ({
  profileCode: 'ACP-DATEV-DE-EUR-1',
  profileVersion: 1,
  sourceCategoryKey,
  sourceCategoryLabel: sourceCategoryKey,
  revenueAccount,
  debtorAccount: '10000',
  taxMode: 'STANDARD',
  taxRate: '19.00',
  taxTreatment: 'automatic',
  buKey: null,
  countryIso: 'DE',
  currency: 'EUR',
});

const lines = [
  {
    id: 'part',
    net: '400.00',
    tax: '76.00',
    gross: '476.00',
    accounting: allocation('revenue_group:1', '8400'),
  },
  {
    id: 'core',
    net: '50.00',
    tax: '9.50',
    gross: '59.50',
    accounting: allocation('core_charge', '8405'),
  },
  {
    id: 'altteil',
    net: '0.00',
    tax: '7.60',
    gross: '7.60',
    accounting: allocation('altteil_vat', '8410'),
  },
];

describe('AUT-644 export of core lines', () => {
  const rows = buildInvoiceRows(
    {
      id: 'inv-1',
      invoice_number: 'RE-1',
      items: lines.map(({ id, accounting }) => ({
        id,
        accounting_snapshot: accounting,
      })),
      snapshot: {
        schema_version: 2,
        document_kind: 'INVOICE',
        site_id: 'site-1',
        legal_entity_id: 'le-1',
        currency: 'EUR',
        seller: { name: 'Garage GmbH' },
        total_net: '450.00',
        total_tax: '93.10',
        total_gross: '543.10',
        snapshot_created_at: '2026-09-20T10:00:00.000Z',
        tax_mode: 'STANDARD',
        items: lines.map(({ id, net, tax, gross }) => ({
          id,
          net,
          tax,
          gross,
        })),
        tax_breakdown: [
          {
            rate: '19.00',
            net: '450.00',
            tax: '93.10',
            gross: '543.10',
            core_tax: '7.60',
          },
        ],
      },
    },
    '2026-09-20',
    DATEV_ALLOCATION_RULES,
  );

  it('books each line to its own account', () => {
    expect(
      rows.map((row) => [row.lineId, row.revenueAccount, row.gross]),
    ).toEqual([
      ['part', '8400', '476.00'],
      ['core', '8405', '59.50'],
      ['altteil', '8410', '7.60'],
    ]);
  });

  it('does not spread the Altteil VAT over the net-bearing rows', () => {
    expect(rows.map((row) => row.tax)).toEqual(['76.00', '9.50', '7.60']);
  });
});
