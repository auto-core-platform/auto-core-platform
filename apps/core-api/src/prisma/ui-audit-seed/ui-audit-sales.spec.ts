import { describe, expect, it, vi } from 'vitest';
import { InvoiceStatus, SalesOrderStatus } from '@prisma/client';
import type { UiAuditSeedContext } from './ui-audit-context.js';
import { overdueInvoiceDate, viennaDate, viennaDay } from './ui-audit-dates.js';
import type { UiAuditMasterData } from './ui-audit-master-data.js';
import { seedUiAuditSales } from './ui-audit-sales.js';

type OrderRow = { id: string; status: SalesOrderStatus };
type InvoiceRow = { id: string; status: InvoiceStatus };
type NoteRow = { id: string; status: string; version: number };

const NOW = new Date('2026-12-06T10:00:00.000Z');
const NOON_MS = 12 * 60 * 60 * 1000;

const master = {
  customers: new Proxy({}, { get: (_t, key) => `customer-${String(key)}` }),
} as unknown as UiAuditMasterData;

function buildContext(existing: {
  orders?: Record<string, OrderRow>;
  invoice?: InvoiceRow | null;
  note?: NoteRow | null;
  /** Payment term the invoice service applies when it issues. */
  paymentDays?: number;
  /** Due date of the issued row; by default the service's: issue day plus term. */
  issuedDueDate?: Date;
}) {
  const paymentDays = existing.paymentDays ?? 14;
  const issuedRow = {
    date_day: viennaDay(0, NOW),
    due_date:
      existing.issuedDueDate ??
      new Date(viennaDay(paymentDays, NOW).getTime() + NOON_MS),
    snapshot: { number: 'RE-1', date: viennaDate(0, NOW) },
  };
  const orders = {
    create: vi.fn().mockResolvedValue({ id: 'order-new' }),
    update: vi.fn().mockResolvedValue({}),
    createInvoiceFromOrder: vi.fn().mockResolvedValue({ id: 'invoice-new' }),
  };
  const sales = { finalize: vi.fn().mockResolvedValue({}) };
  const credits = {
    createFromInvoice: vi
      .fn()
      .mockResolvedValue({ id: 'note-new', version: 1 }),
    finalize: vi.fn().mockResolvedValue({}),
  };
  const byName: Record<string, unknown> = {
    SalesOrderService: orders,
    SalesService: sales,
    CreditNotesService: credits,
  };
  const prisma = {
    salesOrder: {
      findFirst: vi.fn(
        ({ where }: { where: { notes?: { startsWith: string } } }) =>
          Promise.resolve(
            existing.orders?.[where.notes?.startsWith ?? ''] ?? null,
          ),
      ),
      findFirstOrThrow: vi.fn(({ where }: { where: { id: string } }) =>
        Promise.resolve(
          Object.values(existing.orders ?? {}).find(
            (order) => order.id === where.id,
          ) ?? { status: SalesOrderStatus.DRAFT },
        ),
      ),
    },
    catalogItem: { findFirst: vi.fn().mockResolvedValue(null) },
    invoice: {
      findFirst: vi.fn((args: { select: Record<string, unknown> }) =>
        Promise.resolve(
          'date_day' in args.select ? issuedRow : (existing.invoice ?? null),
        ),
      ),
      findFirstOrThrow: vi
        .fn()
        .mockResolvedValue(existing.invoice ?? { id: 'invoice-new' }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    creditNote: {
      findFirst: vi.fn().mockResolvedValue(existing.note ?? null),
    },
  };
  const ctx = {
    app: {
      get: vi.fn((token: { name: string }) => byName[token.name]),
    },
    prisma,
    tenantId: 'tenant-1',
    sites: { main: 'site-main', graz: 'site-graz' },
    admin: { firebaseUid: 'admin', email: 'admin@x', role: 'ADMIN' },
    log: vi.fn(),
  } as unknown as UiAuditSeedContext;
  return { ctx, orders, sales, credits, prisma };
}

const allOrders = (status: SalesOrderStatus) =>
  Object.fromEntries(
    Array.from({ length: 9 }, (_, index) => {
      const key = `UIA-SO-0${index + 1}`;
      return [key, { id: `order-${key}`, status }];
    }),
  );

describe('seedUiAuditSales: overdue invoice (AUT-1277)', () => {
  it('moves the issued invoice and its snapshot so that it is overdue', async () => {
    const { ctx, sales, prisma } = buildContext({ paymentDays: 30 });

    await seedUiAuditSales(ctx, master, NOW);

    // Exactly one invoice (UIA-SO-07) is moved, and only after it was issued.
    expect(prisma.invoice.updateMany).toHaveBeenCalledTimes(1);
    const movedAt = prisma.invoice.updateMany.mock.invocationCallOrder[0];
    expect(
      sales.finalize.mock.invocationCallOrder.some((order) => order < movedAt),
    ).toBe(true);

    // 14 days overdue with the 30-day term: issued 44 days ago, due 14 days ago.
    const { data } = prisma.invoice.updateMany.mock.calls[0][0];
    expect(data.date).toEqual(overdueInvoiceDate(30, 14, NOW));
    expect(data.due_date.getTime()).toBeLessThan(viennaDay(0, NOW).getTime());
    expect(data.due_date.toISOString().slice(0, 10)).toBe(viennaDate(-14, NOW));
    expect(data.snapshot).toEqual({
      number: 'RE-1',
      date: viennaDate(-44, NOW),
      due_date: viennaDate(-14, NOW),
      supply_date_from: viennaDate(-44, NOW),
      supply_date_to: viennaDate(-44, NOW),
    });
  });

  it('moves an invoice that an interrupted run issued but did not back-date', async () => {
    const { ctx, sales, prisma } = buildContext({
      orders: allOrders(SalesOrderStatus.INVOICED),
      invoice: { id: 'invoice-1', status: InvoiceStatus.FINALIZED },
      note: { id: 'note-1', status: 'FINALIZED', version: 2 },
    });

    await seedUiAuditSales(ctx, master, NOW);

    expect(sales.finalize).not.toHaveBeenCalled();
    expect(prisma.invoice.updateMany).toHaveBeenCalledTimes(1);
  });
});

describe('seedUiAuditSales: continue a stopped run (AUT-1277)', () => {
  it('finalizes a draft invoice and credit note that an interrupted run left behind', async () => {
    const orders = allOrders(SalesOrderStatus.INVOICED);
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
      orders: allOrders(SalesOrderStatus.INVOICED),
      invoice: { id: 'invoice-1', status: InvoiceStatus.FINALIZED },
      note: { id: 'note-1', status: 'FINALIZED', version: 2 },
      issuedDueDate: viennaDay(-14, NOW),
    });

    await seedUiAuditSales(ctx, master, NOW);

    expect(orders.create).not.toHaveBeenCalled();
    expect(orders.update).not.toHaveBeenCalled();
    expect(orders.createInvoiceFromOrder).not.toHaveBeenCalled();
    expect(sales.finalize).not.toHaveBeenCalled();
    expect(credits.finalize).not.toHaveBeenCalled();
    expect(prisma.invoice.updateMany).not.toHaveBeenCalled();
  });
});
