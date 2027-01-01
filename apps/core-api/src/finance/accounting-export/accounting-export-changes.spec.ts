import { describe, expect, it, jest } from '@jest/globals';
import { Prisma, PurchaseTaxCode } from '@prisma/client';
import { DEFAULT_DE_PROFILE_CODE } from '../accounting-profile/accounting-profile.codes.js';
import {
  diffExportManifest,
  loadAccountingExportChanges,
  type AccountingExportRunForChanges,
  withOverlapChanges,
} from './accounting-export-changes.js';
import { readManifest } from './accounting-export-manifest.js';
import { loadExportedDocuments } from './accounting-export-exported-documents.js';
import type { AccountingExportCandidate } from './accounting-export.types.js';

const SITES = new Set(['site-1']);

function candidate(
  id: string,
  extra: Partial<AccountingExportCandidate> = {},
): AccountingExportCandidate {
  return {
    id,
    kind: 'INVOICE',
    number: `RE-${id}`,
    date: '2026-11-10',
    siteId: 'site-1',
    snapshotHash: `hash-${id}`,
    rows: [],
    blockers: [],
    ...extra,
  };
}

const entry = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  kind: 'INVOICE',
  number: `RE-${id}`,
  date: '2026-11-10',
  snapshotHash: `hash-${id}`,
  ...extra,
});

const ids = (documents: { id: string }[]) => documents.map((row) => row.id);

describe('AUT-2888: diffExportManifest', () => {
  it('reports nothing when the documents are unchanged', () => {
    expect(diffExportManifest([entry('1')], [candidate('1')], SITES)).toEqual({
      added: [],
      changed: [],
      cancelled: [],
    });
  });

  it('reports new, changed and cancelled documents', () => {
    const changes = diffExportManifest(
      [
        entry('same'),
        entry('edited'),
        entry('cancelled-invoice'),
        entry('gone', { kind: 'PURCHASE_INVOICE' }),
      ],
      [
        candidate('same'),
        candidate('edited', { snapshotHash: 'other' }),
        candidate('cancelled-invoice', {
          blockers: [{ code: 'CANCELLED_DOCUMENT', message: 'x' }],
        }),
        candidate('fresh'),
      ],
      SITES,
    );

    expect(ids(changes.added)).toEqual(['fresh']);
    expect(ids(changes.changed)).toEqual(['edited']);
    expect(ids(changes.cancelled)).toEqual(['cancelled-invoice', 'gone']);
  });

  it('AUT-4672: names a cancellation once, until its counter booking is in a file', () => {
    const cancelled = candidate('1', {
      blockers: [{ code: 'CANCELLED_DOCUMENT', message: 'x' }],
    });
    const counter = candidate('1:reversal');

    const open = diffExportManifest([entry('1')], [cancelled, counter], SITES);
    const booked = diffExportManifest(
      [entry('1')],
      [cancelled, { ...counter, alreadyExported: true }],
      SITES,
    );

    expect(ids(open.cancelled)).toEqual(['1']);
    expect(open.added).toEqual([]);
    expect(booked).toEqual({ added: [], changed: [], cancelled: [] });
  });

  it('does not count left-out documents or other sites as new', () => {
    const changes = diffExportManifest(
      [],
      [
        candidate('left-out', {
          blockers: [{ code: 'CANCELLED_DOCUMENT', message: 'x' }],
        }),
        candidate('other-site', { siteId: 'site-2' }),
        candidate('no-site', { siteId: '' }),
      ],
      SITES,
    );

    expect(ids(changes.added)).toEqual(['no-site']);
  });

  it('skips the content comparison for entries without a stored hash', () => {
    const changes = diffExportManifest(
      [entry('1', { snapshotHash: undefined })],
      [candidate('1')],
      SITES,
    );

    expect(changes.changed).toEqual([]);
  });

  it('reads a missing or malformed manifest as empty', () => {
    expect(readManifest(null)).toEqual([]);
    expect(readManifest({})).toEqual([]);
    expect(readManifest([null, { id: 1 }])).toEqual([]);
  });
});

describe('AUT-2888: tenant-scoped loads', () => {
  const emptyPrisma = () => ({
    siteMembership: {
      findMany: jest.fn<(args: unknown) => Promise<unknown[]>>(async () => [
        { site_id: 'site-1' },
      ]),
    },
    accountingExport: {
      findMany: jest.fn<(args: unknown) => Promise<unknown[]>>(async () => []),
    },
  });

  const run = {
    id: 'run-1',
    legal_entity_id: 'le-1',
    date_from: new Date('2026-11-01'),
    date_to: new Date('2026-11-30'),
    document_manifest: [],
    site_ids: ['site-2'],
  };

  it('gives no result for a run with a site the user does not cover', async () => {
    const prisma = emptyPrisma();

    const changes = await loadAccountingExportChanges(
      prisma as never,
      'tenant-1',
      'user-1',
      [run],
    );

    expect(changes.size).toBe(0);
    expect(prisma.siteMembership.findMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', user_id: 'user-1', is_active: true },
      select: { site_id: true },
    });
  });

  it('loads each legal entity once, however many periods are listed', async () => {
    type Find = (args: {
      where: Record<string, unknown>;
    }) => Promise<unknown[]>;
    const table = (rows: unknown[] = []) => ({
      findMany: jest.fn<Find>(async () => rows),
    });
    const prisma = {
      siteMembership: table(),
      legalEntityAccountingProfile: table(),
      legalEntity: table([{ id: 'le-1' }, { id: 'le-2' }]),
      invoice: table(),
      invoiceDownPayment: { findMany: jest.fn(async () => []) },
      creditNote: table(),
      inventoryTransaction: table(),
      purchaseInvoice: table(),
      invoiceWriteOff: table(),
      vendorCreditNote: table(),
      site: table(),
      vehiclePurchase: table(),
      vehiclePurchasePayment: table(),
      accountingExport: table(),
      vehicleTradeInRevaluation: table(),
      vehicleSale: table(),
      vehicleLedgerEntry: table(),
      payment: table(),
    };
    const month = (
      entity: string,
      number: number,
      documentId: string,
    ): AccountingExportRunForChanges => ({
      id: `${entity}-${number}`,
      legal_entity_id: entity,
      date_from: new Date(Date.UTC(2026, number - 1, 1)),
      date_to: new Date(Date.UTC(2026, number, 0)),
      document_manifest: [entry(documentId)],
      site_ids: [],
    });

    const changes = await loadAccountingExportChanges(
      prisma as never,
      'tenant-1',
      'user-1',
      [month('le-1', 3, 'a'), month('le-1', 1, 'b'), month('le-2', 2, 'c')],
    );

    expect(changes.size).toBe(3);
    expect(prisma.legalEntityAccountingProfile.findMany).toHaveBeenCalledTimes(
      1,
    );
    expect(prisma.invoice.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.creditNote.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.inventoryTransaction.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.purchaseInvoice.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.invoiceWriteOff.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.vendorCreditNote.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.invoice.findMany.mock.calls[0]?.[0].where).toMatchObject({
      tenant_id: 'tenant-1',
      legal_entity_id: 'le-1',
      date: {
        gte: new Date('2026-01-01'),
        lt: new Date('2026-04-01'),
      },
    });
  });

  it('counts a late-posted bill as new in its posting month only (AUT-4613)', async () => {
    const table = (rows: unknown[] = []) => ({
      findMany: jest.fn(async () => rows),
    });
    const lateBill = {
      id: 'late-bill',
      vendor_invoice_number: 'LR-4613',
      invoice_date: new Date('2026-01-28T00:00:00.000Z'),
      posting_date: new Date('2026-02-01T00:00:00.000Z'),
      total_amount: new Prisma.Decimal('119.00'),
      legal_entity_id: 'le-1',
      vendor: { id: 'v-1', name: 'Teile GmbH', account_number: '70001' },
      lines: [
        {
          id: 'line-1',
          quantity: new Prisma.Decimal('1'),
          unit_price: new Prisma.Decimal('100.00'),
          tax_rate: new Prisma.Decimal('19'),
          tax_code: PurchaseTaxCode.DOMESTIC,
          line_total: new Prisma.Decimal('119.00'),
          purchase_order_item: null,
        },
      ],
    };
    const prisma = {
      siteMembership: table(),
      // A profile that carries incoming bills; without one the bill is left out.
      legalEntityAccountingProfile: table([
        {
          legal_entity_id: 'le-1',
          profile_code: DEFAULT_DE_PROFILE_CODE,
          serializer_params: { purchaseExpenseAccount: '3400' },
        },
      ]),
      legalEntity: table([{ id: 'le-1' }]),
      invoice: table(),
      creditNote: table(),
      inventoryTransaction: table(),
      purchaseInvoice: table([lateBill]),
      invoiceDownPayment: table(),
      invoiceWriteOff: table(),
      vendorCreditNote: table(),
      site: table(),
      vehiclePurchase: table(),
      vehiclePurchasePayment: table(),
      vehicleLedgerEntry: table(),
      accountingExport: table(),
      vehicleTradeInRevaluation: table(),
      vehicleSale: table(),
      payment: table(),
    };
    const month = (id: string, number: number) => ({
      id,
      legal_entity_id: 'le-1',
      date_from: new Date(Date.UTC(2026, number - 1, 1)),
      date_to: new Date(Date.UTC(2026, number, 0)),
      document_manifest: [],
      site_ids: [],
    });

    // Both runs share one candidate load over January and February.
    const changes = await loadAccountingExportChanges(
      prisma as never,
      'tenant-1',
      'user-1',
      [month('january', 1), month('february', 2)],
    );

    expect(changes.get('january')?.added).toEqual([]);
    expect(ids(changes.get('february')?.added ?? [])).toEqual(['late-bill']);
  });

  it('reads nothing for no runs or overlaps', async () => {
    const prisma = emptyPrisma();

    await loadAccountingExportChanges(prisma as never, 't', 'u', []);
    expect(await withOverlapChanges(prisma as never, 't', 'u', [])).toEqual([]);
    expect(prisma.siteMembership.findMany).not.toHaveBeenCalled();
  });

  it('loads overlapping runs and exported documents by tenant', async () => {
    const prisma = emptyPrisma();

    const overlaps = await withOverlapChanges(
      prisma as never,
      'tenant-1',
      'user-1',
      [{ id: 'run-1' }],
    );
    await loadExportedDocuments(
      prisma as never,
      'tenant-1',
      'le-1',
      run.date_from,
      run.date_to,
    );

    expect(overlaps).toEqual([{ id: 'run-1', changesSinceRun: null }]);
    for (const [args] of prisma.accountingExport.findMany.mock.calls) {
      expect(args).toMatchObject({ where: { tenant_id: 'tenant-1' } });
    }
  });

  it('keeps the latest run per exported document', async () => {
    const prisma = emptyPrisma();
    prisma.accountingExport.findMany.mockResolvedValue([
      {
        createdAt: new Date('2026-12-01T08:00:00.000Z'),
        document_manifest: [entry('1', { snapshotHash: 'old' })],
      },
      {
        createdAt: new Date('2026-12-05T08:00:00.000Z'),
        document_manifest: [entry('1')],
      },
    ]);

    const exported = await loadExportedDocuments(
      prisma as never,
      'tenant-1',
      'le-1',
      run.date_from,
      run.date_to,
    );

    expect(exported.get('INVOICE:1')).toEqual({
      exportedAt: '2026-12-05T08:00:00.000Z',
      snapshotHash: 'hash-1',
    });
  });
});
