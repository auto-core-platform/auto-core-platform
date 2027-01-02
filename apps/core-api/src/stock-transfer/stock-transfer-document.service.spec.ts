import { describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, StockTransferStatus } from '@prisma/client';
import type { TypstBlock, TypstDocument } from '../pdf-typst/typst-document.js';
import { StockTransferDocumentService } from './stock-transfer-document.service.js';

const FROM = 'site-from';
const TO = 'site-to';

function transfer(status: StockTransferStatus) {
  return {
    id: 't1',
    transfer_number: 'UML-1',
    from_site_id: FROM,
    to_site_id: TO,
    status,
    createdAt: new Date('2026-03-02T09:00:00Z'),
    from_site: { name: 'Wien' },
    to_site: { name: 'Graz' },
    lines: [
      {
        catalog_item: { sku: 'A-1', name: 'Ölfilter' },
        source_location_id: 'bin1',
        dest_location_id: null,
        approved_qty: new Prisma.Decimal(2),
        shipped_qty: new Prisma.Decimal(0),
      },
    ],
  };
}

function build(options: {
  found: ReturnType<typeof transfer> | null;
  sites: string[];
  stocks?: unknown[];
}) {
  const findFirst = vi.fn().mockResolvedValue(options.found);
  const prisma = {
    stockTransfer: { findFirst },
    storageLocation: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'bin1', code: 'A-07', name: 'Regal' },
        { id: 'bin2', code: 'A-08', name: 'Regal' },
      ]),
    },
    inventoryStock: {
      findMany: vi.fn().mockResolvedValue(options.stocks ?? []),
    },
    stockTransferReservation: { findMany: vi.fn().mockResolvedValue([]) },
    tenant: {
      findFirst: vi.fn().mockResolvedValue({ default_locale: 'de' }),
    },
  };
  const access = {
    loadCallerAccess: vi.fn().mockResolvedValue({
      userId: 'u1',
      tenantId: 'tenant-1',
      isAdmin: false,
      accessBySite: new Map(options.sites.map((s) => [s, 'SALES'])),
    }),
  };
  const render = vi.fn().mockResolvedValue(Buffer.from('%PDF-1'));
  const service = new StockTransferDocumentService(
    prisma as never,
    access as never,
    { render } as never,
  );
  const document = () => render.mock.calls[0][0] as TypstDocument;
  const table = () =>
    document().snapshot.blocks.find(
      (block) => block.type === 'table',
    ) as Extract<TypstBlock, { type: 'table' }>;
  /** The quantity and bin cells of every printed line. */
  const quantityAndBin = () =>
    table().rows.map((row) => [row.cells[3], row.cells[4]]);
  return { service, findFirst, render, document, table, quantityAndBin };
}

describe('StockTransferDocumentService', () => {
  it('renders the packing slip for an approved transfer, tenant-scoped, with bins', async () => {
    const { service, findFirst, render, quantityAndBin, table } = build({
      found: transfer(StockTransferStatus.APPROVED),
      sites: [FROM],
    });
    const result = await service.render('t1', 'packing-slip');
    expect(result.filename).toBe('packing-slip-UML-1.pdf');
    expect(result.pdf.toString()).toBe('%PDF-1');
    expect(findFirst.mock.calls[0][0].where.tenant_id).toBe('tenant-1');
    expect(render.mock.calls[0][0].tenantId).toBe('tenant-1');
    expect(quantityAndBin()).toEqual([['2', 'A-07']]);
    expect(table().rows[0].cells).toContain('Ölfilter');
  });

  it('renders the delivery note with shipped quantities after shipping', async () => {
    const shipped = transfer(StockTransferStatus.SHIPPED);
    shipped.lines[0].shipped_qty = new Prisma.Decimal(2);
    const { service, document } = build({ found: shipped, sites: [TO] });
    const result = await service.render('t1', 'delivery-note');
    expect(result.filename).toBe('delivery-note-UML-1.pdf');
    const printed = JSON.stringify(document().snapshot);
    expect(printed).toContain('Lieferschein Umlagerung');
    expect(printed).not.toContain('A-07');
  });

  it('limits the lookup to the tenant and to the caller sites', async () => {
    const { service, findFirst } = build({
      found: transfer(StockTransferStatus.SHIPPED),
      sites: [FROM, TO],
    });
    await service.render('t1', 'delivery-note');
    expect(findFirst.mock.calls[0][0].where).toEqual({
      id: 't1',
      tenant_id: 'tenant-1',
      OR: [
        { from_site_id: { in: [FROM, TO] } },
        { to_site_id: { in: [FROM, TO] } },
      ],
    });
  });

  it('404s without membership on either site', async () => {
    const { service } = build({ found: null, sites: ['other'] });
    await expect(service.render('t1', 'packing-slip')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('403s the packing slip for a destination-only member', async () => {
    const { service } = build({
      found: transfer(StockTransferStatus.APPROVED),
      sites: [TO],
    });
    await expect(service.render('t1', 'packing-slip')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it.each([
    ['packing-slip', StockTransferStatus.REQUESTED],
    ['packing-slip', StockTransferStatus.COMPLETED],
    ['delivery-note', StockTransferStatus.APPROVED],
  ] as const)(
    'rejects the %s for a transfer in status %s',
    async (kind, status) => {
      const { service } = build({ found: transfer(status), sites: [FROM] });
      await expect(service.render('t1', kind)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    },
  );

  const stock = (id: string, code: string, onHand: number) => ({
    catalog_item_id: 'item-1',
    location_id: id,
    quantity_on_hand: onHand,
    quantity_reserved: 0,
    location: { code, name: code },
  });

  it('names both bins with their quantity on the packing slip of an approved split (AUT-3547)', async () => {
    const approved = transfer(StockTransferStatus.APPROVED);
    Object.assign(approved.lines[0], {
      id: 'line-1',
      catalog_item_id: 'item-1',
      source_location_id: null,
      approved_qty: new Prisma.Decimal(5),
    });
    const { service, quantityAndBin } = build({
      found: approved,
      sites: [FROM],
      stocks: [stock('a', 'A01', 3), stock('b', 'A02', 3)],
    });
    await service.render('t1', 'packing-slip');
    expect(quantityAndBin()).toEqual([
      ['3', 'A01'],
      ['2', 'A02'],
    ]);
  });

  it.each(['packing-slip', 'delivery-note'] as const)(
    'names both shipped bins on the %s (AUT-3547)',
    async (kind) => {
      const shipped = transfer(StockTransferStatus.SHIPPED);
      shipped.lines[0].shipped_qty = new Prisma.Decimal(5);
      Object.assign(shipped.lines[0], {
        source_bins: [
          { locationId: 'bin1', quantity: '3', returnedQty: '0' },
          { locationId: 'bin2', quantity: '2', returnedQty: '0' },
        ],
      });
      const { service, quantityAndBin } = build({
        found: shipped,
        sites: [FROM],
      });
      await service.render('t1', kind);
      expect(quantityAndBin()).toEqual([
        ['3', 'A-07'],
        ['2', 'A-08'],
      ]);
    },
  );

  it('prints shipped quantities on the packing slip once shipped', async () => {
    const shipped = transfer(StockTransferStatus.SHIPPED);
    shipped.lines[0].shipped_qty = new Prisma.Decimal(1);
    const { service, quantityAndBin } = build({
      found: shipped,
      sites: [FROM],
    });
    await service.render('t1', 'packing-slip');
    expect(quantityAndBin()).toEqual([['1', 'A-07']]);
  });
});
