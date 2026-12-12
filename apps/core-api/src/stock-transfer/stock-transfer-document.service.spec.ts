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
}) {
  const findFirst = jest.fn().mockResolvedValue(options.found);
  const prisma = {
    stockTransfer: { findFirst },
    storageLocation: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: 'bin1', code: 'A-07', name: 'Regal' }]),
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

  it('rejects a document the status does not allow', async () => {
    const { service } = build({
      found: transfer(StockTransferStatus.APPROVED),
      sites: [FROM],
    });
    await expect(service.render('t1', 'delivery-note')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    const requested = build({
      found: transfer(StockTransferStatus.REQUESTED),
      sites: [FROM],
    });
    await expect(
      requested.service.render('t1', 'packing-slip'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
