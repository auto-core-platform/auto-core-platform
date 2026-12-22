import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, StockTransferStatus } from '@prisma/client';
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
  const findFirst = jest.fn().mockResolvedValue(options.found);
  const prisma = {
    stockTransfer: { findFirst },
    storageLocation: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'bin1', code: 'A-07', name: 'Regal' },
        { id: 'bin2', code: 'A-08', name: 'Regal' },
      ]),
    },
    inventoryStock: {
      findMany: jest.fn().mockResolvedValue(options.stocks ?? []),
    },
    tenant: {
      findFirst: jest.fn().mockResolvedValue({ default_locale: 'de' }),
    },
  };
  const access = {
    loadCallerAccess: jest.fn().mockResolvedValue({
      userId: 'u1',
      tenantId: 'tenant-1',
      isAdmin: false,
      accessBySite: new Map(options.sites.map((s) => [s, 'SALES'])),
    }),
  };
  const page = {
    route: jest.fn().mockResolvedValue(undefined),
    setContent: jest.fn().mockResolvedValue(undefined),
    pdf: jest.fn().mockResolvedValue(Buffer.from('%PDF-1')),
    close: jest.fn().mockResolvedValue(undefined),
  };
  const browserService = {
    getBrowser: jest.fn().mockResolvedValue({
      newPage: jest.fn().mockResolvedValue(page),
    }),
    withTimeout: jest.fn((promise: Promise<unknown>) => promise),
  };
  const service = new StockTransferDocumentService(
    prisma as never,
    access as never,
    browserService as never,
  );
  return { service, findFirst, page };
}

describe('StockTransferDocumentService', () => {
  it('renders the packing slip for an approved transfer, tenant-scoped, with bins', async () => {
    const { service, findFirst, page } = build({
      found: transfer(StockTransferStatus.APPROVED),
      sites: [FROM],
    });
    const result = await service.render('t1', 'packing-slip');
    expect(result.filename).toBe('packing-slip-UML-1.pdf');
    expect(result.pdf.toString()).toBe('%PDF-1');
    expect(findFirst.mock.calls[0][0].where.tenant_id).toBe('tenant-1');
    const html = page.setContent.mock.calls[0][0] as string;
    expect(html).toContain('A-07');
    expect(html).toContain('Ölfilter');
  });

  it('renders the delivery note with shipped quantities after shipping', async () => {
    const shipped = transfer(StockTransferStatus.SHIPPED);
    shipped.lines[0].shipped_qty = new Prisma.Decimal(2);
    const { service, page } = build({ found: shipped, sites: [TO] });
    const result = await service.render('t1', 'delivery-note');
    expect(result.filename).toBe('delivery-note-UML-1.pdf');
    const html = page.setContent.mock.calls[0][0] as string;
    expect(html).toContain('Lieferschein Umlagerung');
    expect(html).not.toContain('A-07');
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
    const { service, page } = build({
      found: approved,
      sites: [FROM],
      stocks: [stock('a', 'A01', 3), stock('b', 'A02', 3)],
    });
    await service.render('t1', 'packing-slip');
    const html = page.setContent.mock.calls[0][0] as string;
    expect(html).toMatch(/<td class="num">3<\/td><td>A01<\/td>/);
    expect(html).toMatch(/<td class="num">2<\/td><td>A02<\/td>/);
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
      const { service, page } = build({ found: shipped, sites: [FROM] });
      await service.render('t1', kind);
      const html = page.setContent.mock.calls[0][0] as string;
      expect(html).toMatch(/<td class="num">3<\/td><td>A-07<\/td>/);
      expect(html).toMatch(/<td class="num">2<\/td><td>A-08<\/td>/);
    },
  );

  it('prints shipped quantities on the packing slip once shipped', async () => {
    const shipped = transfer(StockTransferStatus.SHIPPED);
    shipped.lines[0].shipped_qty = new Prisma.Decimal(1);
    const { service, page } = build({ found: shipped, sites: [FROM] });
    await service.render('t1', 'packing-slip');
    expect(page.setContent.mock.calls[0][0] as string).toContain(
      '<td class="num">1</td>',
    );
  });
});
