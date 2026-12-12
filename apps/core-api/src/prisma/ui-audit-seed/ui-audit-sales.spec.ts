import { InvoiceStatus, SalesOrderStatus } from '@prisma/client';
import type { UiAuditSeedContext } from './ui-audit-context.js';
import { overdueInvoiceDate } from './ui-audit-dates.js';
import type { UiAuditMasterData } from './ui-audit-master-data.js';
import { seedUiAuditSales } from './ui-audit-sales.js';

type OrderRow = { id: string; status: SalesOrderStatus };
type InvoiceRow = { id: string; status: InvoiceStatus };
type NoteRow = { id: string; status: string; version: number };

const NOW = new Date('2026-12-06T10:00:00.000Z');

const master = {
  customers: new Proxy({}, { get: (_t, key) => `customer-${String(key)}` }),
} as unknown as UiAuditMasterData;

function buildContext(existing: {
  orders?: Record<string, OrderRow>;
  invoice?: InvoiceRow | null;
  note?: NoteRow | null;
  customerTerms?: number | null;
}) {
  const orders = {
    create: jest.fn().mockResolvedValue({ id: 'order-new' }),
    update: jest.fn().mockResolvedValue({}),
    createInvoiceFromOrder: jest.fn().mockResolvedValue({ id: 'invoice-new' }),
  };
  const sales = { finalize: jest.fn().mockResolvedValue({}) };
  const credits = {
    createFromInvoice: jest
      .fn()
      .mockResolvedValue({ id: 'note-new', version: 1 }),
    finalize: jest.fn().mockResolvedValue({}),
  };
  const byName: Record<string, unknown> = {
    SalesOrderService: orders,
    SalesService: sales,
    CreditNotesService: credits,
  };
  const prisma = {
    salesOrder: {
      findFirst: jest.fn(
        ({ where }: { where: { notes?: { startsWith: string } } }) =>
          Promise.resolve(
            existing.orders?.[where.notes?.startsWith ?? ''] ?? null,
          ),
      ),
      findFirstOrThrow: jest.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(
          Object.values(existing.orders ?? {}).find(
            (order) => order.id === where.id,
          ) ?? { status: SalesOrderStatus.DRAFT },
        ),
      ),
    },
    catalogItem: { findFirst: jest.fn().mockResolvedValue(null) },
    invoice: {
      findFirst: jest.fn((args: { select: Record<string, unknown> }) =>
        Promise.resolve(
          'customer' in args.select
            ? {
                customer: {
                  payment_terms_days: existing.customerTerms ?? null,
                },
                legal_entity: { payment_terms_days: 14 },
              }
            : (existing.invoice ?? null),
        ),
      ),
      findFirstOrThrow: jest
        .fn()
        .mockResolvedValue(existing.invoice ?? { id: 'invoice-new' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    creditNote: {
      findFirst: jest.fn().mockResolvedValue(existing.note ?? null),
    },
  };
  const ctx = {
    app: {
      get: jest.fn((token: { name: string }) => byName[token.name]),
    },
    prisma,
    tenantId: 'tenant-1',
    sites: { main: 'site-main', graz: 'site-graz' },
    admin: { firebaseUid: 'admin', email: 'admin@x', role: 'ADMIN' },
    log: jest.fn(),
  } as unknown as UiAuditSeedContext;
  return { ctx, orders, sales, credits, prisma };
}

describe('seedUiAuditSales: overdue invoice (AUT-1277)', () => {
  it('dates the draft back before finalize so snapshot, PDF and list share one due date', async () => {
    const { ctx, sales, prisma } = buildContext({ customerTerms: 30 });

    await seedUiAuditSales(ctx, master, NOW);

    // Overdue by 14 days with a 30-day term: only the invoice date moves, never the due date.
    const update = prisma.invoice.updateMany.mock.calls.find(
      ([args]) => args.data.date,
    )?.[0];
    expect(update.data).toEqual({
      date: expect.any(Date),
    });
    expect(update.data.date.getTime()).toBe(
      overdueInvoiceDate(30, 14, NOW).getTime(),
    );
    expect(update.data).not.toHaveProperty('due_date');
    // Exactly one invoice (UIA-SO-07) is backdated, and its finalize follows the backdate.
    expect(prisma.invoice.updateMany).toHaveBeenCalledTimes(1);
    const backdatedAt = prisma.invoice.updateMany.mock.invocationCallOrder[0];
    expect(
      sales.finalize.mock.invocationCallOrder.some(
        (order) => order > backdatedAt,
      ),
    ).toBe(true);
  });

  it('falls back to the legal entity payment term when the customer has none', async () => {
    const { ctx, prisma } = buildContext({ customerTerms: null });

    await seedUiAuditSales(ctx, master, NOW);

    const update = prisma.invoice.updateMany.mock.calls[0][0];
    expect(update.data.date.getTime()).toBe(
      overdueInvoiceDate(14, 14, NOW).getTime(),
    );
  });
});

describe('seedUiAuditSales: continue a stopped run (AUT-1277)', () => {
  const allExisting = (status: SalesOrderStatus) =>
    Object.fromEntries(
      Array.from({ length: 9 }, (_, index) => {
        const key = `UIA-SO-0${index + 1}`;
        return [key, { id: `order-${key}`, status }];
      }),
    );

  it('finalizes a draft invoice and credit note that an interrupted run left behind', async () => {
    const orders = allExisting(SalesOrderStatus.INVOICED);
    const { ctx, sales, credits } = buildContext({
      orders,
      invoice: { id: 'invoice-1', status: InvoiceStatus.DRAFT },
      note: { id: 'note-1', status: 'DRAFT', version: 3 },
    });

    await seedUiAuditSales(ctx, master);

    expect(sales.finalize).toHaveBeenCalledWith('invoice-1');
    expect(credits.createFromInvoice).not.toHaveBeenCalled();
    expect(credits.finalize).toHaveBeenCalledWith(
      'note-1',
      expect.objectContaining({ expectedVersion: 3 }),
    );
  });

  it('changes nothing on a second run once every record is complete', async () => {
    const { ctx, orders, sales, credits, prisma } = buildContext({
      orders: allExisting(SalesOrderStatus.INVOICED),
      invoice: { id: 'invoice-1', status: InvoiceStatus.FINALIZED },
      note: { id: 'note-1', status: 'FINALIZED', version: 2 },
    });

    await seedUiAuditSales(ctx, master);

    expect(orders.create).not.toHaveBeenCalled();
    expect(orders.update).not.toHaveBeenCalled();
    expect(orders.createInvoiceFromOrder).not.toHaveBeenCalled();
    expect(sales.finalize).not.toHaveBeenCalled();
    expect(credits.finalize).not.toHaveBeenCalled();
    expect(prisma.invoice.updateMany).not.toHaveBeenCalled();
  });
});
