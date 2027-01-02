import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import type { AccountingExportAllocationRules } from './accounting-export-allocation-rules.js';
import {
  buildWriteOffRows,
  loadWriteOffExportEntries,
} from './accounting-export-write-offs.js';
import { withRzlFileIssues } from './rzl-fibu-import.checks.js';

const DAY = 24 * 60 * 60 * 1000;
const day = (offset: number) =>
  new Date(Math.floor(Date.now() / DAY + offset) * DAY);

const rules = {
  marginScheme: { enabled: true, vatAccount: '1770' },
} as unknown as AccountingExportAllocationRules;

function writeOff(overrides: {
  margin?: boolean;
  reversed_on?: Date | null;
  exported_at?: Date | null;
}) {
  return {
    id: 'wo-1',
    invoice_id: 'inv-1',
    site_id: 'site-1',
    reason: 'SKONTO',
    amount: new Prisma.Decimal('60.00'),
    booked_on: day(-10),
    reversed_on: overrides.reversed_on ?? null,
    exported_at: overrides.exported_at ?? null,
    invoice: { invoice_number: 'RE-1', snapshot: null },
    tax_lines: [
      {
        rate: '20.00',
        net: '50.00',
        tax: '10.00',
        gross: '60.00',
        margin: overrides.margin === true,
        allocation: {
          revenueAccount: '4000',
          debtorAccount: '10000',
          taxMode: 'STANDARD',
          taxRate: '20.00',
          countryIso: 'DE',
        },
      },
    ],
  };
}

async function entries(row: ReturnType<typeof writeOff>) {
  const prisma = {
    invoiceWriteOff: { findMany: vi.fn(() => Promise.resolve([row])) },
  } as unknown as Parameters<typeof loadWriteOffExportEntries>[0];
  return loadWriteOffExportEntries(prisma, 't', 'e', day(-20), day(0));
}

describe('write-off export (AUT-2915)', () => {
  it('books a reduction of revenue and VAT', async () => {
    const [entry] = await entries(writeOff({}));
    expect(buildWriteOffRows(entry, rules)).toEqual([
      expect.objectContaining({
        polarity: 'H',
        gross: '60.00',
        net: '50.00',
        tax: '10.00',
        bookingText: 'Skonto RE-1',
      }),
    ]);
  });

  it('keeps the VAT ID of an intra-community invoice, so RZL can book the write-off', async () => {
    const row = writeOff({});
    const [line] = row.tax_lines;
    const [entry] = await entries({
      ...row,
      tax_lines: [
        {
          ...line,
          rate: '0.00',
          net: '60.00',
          tax: '0.00',
          allocation: {
            ...line.allocation,
            taxRate: '0.00',
            sourceCategoryKey: 'tax_case:IC_SUPPLY',
          },
        },
      ],
      invoice: {
        invoice_number: 'RE-1',
        snapshot: { tax_case: { customer_vat_id: 'DE123456789' } },
      },
    } as never);
    const rows = buildWriteOffRows(entry, rules);

    expect(rows).toEqual([
      expect.objectContaining({
        taxCase: 'IC_SUPPLY',
        customerVatId: 'DE123456789',
      }),
    ]);
    const candidate = {
      id: entry.id,
      kind: rows[0].documentKind,
      number: entry.invoiceNumber,
      date: entry.date,
      siteId: entry.siteId,
      snapshotHash: 'hash',
      blockers: [],
      rows,
    };
    expect(withRzlFileIssues(candidate, { icSupply: '2' }).blockers).toEqual(
      [],
    );
  });

  it('takes an account added to the invoice after the write-off (AUT-2899)', async () => {
    const row = writeOff({});
    const [line] = row.tax_lines;
    const [entry] = await entries({
      ...row,
      tax_lines: [{ ...line, allocation: null }],
      invoice: {
        invoice_number: 'RE-1',
        items: [{ id: 'line-1', accounting_snapshot: line.allocation }],
        snapshot: {
          schema_version: 2,
          document_kind: 'INVOICE',
          site_id: 'site-1',
          legal_entity_id: 'e',
          currency: 'EUR',
          seller: { name: 'Seller' },
          tax_mode: 'STANDARD',
          items: [{ id: 'line-1', gross: '120.00' }],
          tax_breakdown: [],
          total_net: '100.00',
          total_tax: '20.00',
          total_gross: '120.00',
          snapshot_created_at: day(-30).toISOString(),
        },
      },
    } as never);
    expect(buildWriteOffRows(entry, rules)).toEqual([
      expect.objectContaining({ revenueAccount: '4000', gross: '60.00' }),
    ]);
  });

  it.each([
    ['exported before the undo', day(-5)],
    ['not exported before the undo (AUT-4612)', null],
  ])('books entry and counter entry of a write-off %s', async (_case, at) => {
    const found = await entries(
      writeOff({ reversed_on: day(-1), exported_at: at }),
    );
    expect(found.map(({ date }) => date)).toEqual(
      [day(-10), day(-1)].map((value) => value.toISOString().slice(0, 10)),
    );
    expect(found.map(({ id }) => id)).toEqual(['wo-1', 'wo-1:reversal']);
    expect(buildWriteOffRows(found[1], rules)[0]).toMatchObject({
      polarity: 'S',
      bookingText: 'Storno Skonto RE-1',
    });
  });

  it('leaves out a write-off booked and undone on the same day before any export', async () => {
    expect(await entries(writeOff({ reversed_on: day(-10) }))).toEqual([]);
  });

  it('books the margin VAT of a margin-scheme rest to the margin VAT account', async () => {
    const [entry] = await entries(writeOff({ margin: true }));
    const rows = buildWriteOffRows(entry, rules);
    expect(JSON.stringify(rows)).toContain('1770');
  });
});
