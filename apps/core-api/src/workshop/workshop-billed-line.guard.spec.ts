import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InvoiceStatus, Prisma, WorkshopLineItemType } from '@prisma/client';
import {
  assertLinesNotBilled,
  WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED,
} from './workshop-billed-line.guard.js';
import { WorkshopPartLineActionsService } from './workshop-part-line-actions.service.js';
import { repricedOrRemovedPartLineIds } from './workshop-task-line-items.helpers.js';

describe('assertLinesNotBilled (AUT-4393)', () => {
  const findFirst = vi.fn<(args: unknown) => Promise<unknown>>();
  const tx = { invoiceItem: { findFirst } } as never;

  beforeEach(() => {
    findFirst.mockReset();
  });

  it('looks only at issued invoices that were not credited in full', async () => {
    findFirst.mockResolvedValue(null);

    await assertLinesNotBilled(tx, 'tenant-1', ['li-1']);

    expect(findFirst.mock.calls[0][0]).toMatchObject({
      where: {
        tenant_id: 'tenant-1',
        workshop_task_line_item_id: { in: ['li-1'] },
        invoice: {
          fully_credited_at: null,
          status: { notIn: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED] },
        },
      },
    });
  });

  it('answers 409 with its own code for a billed line', async () => {
    findFirst.mockResolvedValue({ id: 'item-1' });

    await expect(
      assertLinesNotBilled(tx, 'tenant-1', ['li-1']),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED },
    });
  });

  it('asks nothing when no line is affected', async () => {
    await assertLinesNotBilled(tx, 'tenant-1', []);

    expect(findFirst).not.toHaveBeenCalled();
  });
});

describe('repricedOrRemovedPartLineIds (AUT-4393)', () => {
  const line = (id: string, type: WorkshopLineItemType) => ({
    id,
    type,
    quantity: new Prisma.Decimal(2),
    unit_price: new Prisma.Decimal('33.33'),
    gross_unit_price: null as Prisma.Decimal | null,
  });
  const item = (id: string, change: Record<string, unknown> = {}) => ({
    id,
    type: WorkshopLineItemType.PART,
    itemNo: 'P-1',
    description: 'Pad',
    qty: 2,
    unitPrice: 33.33,
    ...change,
  });
  const part = line('p', WorkshopLineItemType.PART);

  it.each([
    ['removed', []],
    ['with another quantity', [item('p', { qty: 1 })]],
    ['with another net price', [item('p', { unitPrice: 30 })]],
    ['with another gross price', [item('p', { grossUnitPrice: 36 })]],
    ['with another VAT rate', [item('p', { taxRate: 10 })]],
  ])('names a part line %s', (_label, items) => {
    expect(repricedOrRemovedPartLineIds([part], items)).toEqual(['p']);
  });

  it('names a changed stored gross price even when the rounded net is the same', () => {
    const stored = {
      ...part,
      unit_price: new Prisma.Decimal('33.33'),
      gross_unit_price: new Prisma.Decimal('40.00'),
    };

    expect(
      repricedOrRemovedPartLineIds(
        [stored],
        [item('p', { grossUnitPrice: 39.99 })],
      ),
    ).toEqual(['p']);
  });

  it('leaves an unchanged part line, a new line and labour alone', () => {
    const labor = line('l', WorkshopLineItemType.LABOR);

    expect(
      repricedOrRemovedPartLineIds(
        [part, labor],
        [item('p', { description: 'Pad, front' }), item('new')],
      ),
    ).toEqual([]);
  });
});

describe('WorkshopPartLineActionsService billed lines (AUT-4393)', () => {
  const tx = {
    $queryRaw: vi.fn<() => Promise<unknown[]>>().mockResolvedValue([]),
    invoiceItem: {
      findFirst: vi
        .fn<(...args: unknown[]) => Promise<unknown>>()
        .mockResolvedValue({ id: 'item-1' }),
    },
    workshopTaskLineItem: {
      findFirst: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
  };
  const service = new WorkshopPartLineActionsService(
    {
      $transaction: (fn: (t: typeof tx) => unknown) => fn(tx),
    } as never,
    {
      getTenantId: () => Promise.resolve('tenant-1'),
      getAuthenticatedUser: () => ({ role: 'SALES' }),
    } as never,
    { getSiteId: () => Promise.resolve('site-1') } as never,
    {} as never,
    {} as never,
    {} as never,
  );

  it.each(['IN_PROGRESS', 'COMPLETED', 'INVOICED', 'CANCELLED'])(
    'refuses undo-issue and return-staged with the credit note code on a %s order',
    async (status) => {
      tx.workshopTaskLineItem.findFirst.mockResolvedValue({
        id: 'li-1',
        workshop_task: { workshop_order: { status } },
      });
      const refused = {
        response: { code: 'WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED' },
      };

      await expect(
        service.undoIssue('wo-1', 'task-1', 'li-1'),
      ).rejects.toMatchObject(refused);
      await expect(
        service.returnStaged('wo-1', 'task-1', 'li-1', {
          returnLocationId: 'bin-1',
          stillNeeded: false,
        }),
      ).rejects.toMatchObject(refused);
    },
  );
});
