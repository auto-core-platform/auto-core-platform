import { describe, expect, it, vi } from 'vitest';
import { CostBearer, InvoiceStatus, Prisma } from '@prisma/client';
import {
  guardBilledLines,
  assertNewLineNotBilled,
  assertNoLineMissingOnIssuedInvoices,
} from './workshop-billed-lines.js';

/** AUT-4050: which lines and cost bearers an issued invoice locks. */
describe('workshop billed lines', () => {
  const invoice = (cost_bearer: CostBearer, ...lineIds: string[]) => ({
    cost_bearer,
    items: lineIds.map((id) => ({ workshop_task_line_item_id: id })),
  });

  function fakeTx(invoices: unknown[], taskBearer: CostBearer = 'CUSTOMER') {
    const findMany = vi.fn().mockResolvedValue(invoices);
    const findTask = vi.fn().mockResolvedValue({ cost_bearer: taskBearer });
    const tx = {
      invoice: { findMany },
      workshopTask: { findFirst: findTask },
    } as unknown as Prisma.TransactionClient;
    return { tx, findMany, findTask };
  }

  const code = (value: string) => ({ response: { code: value } });

  it('reads only the billing invoices of the tenant', async () => {
    const { tx, findMany } = fakeTx([]);
    await assertNewLineNotBilled(tx, 't-1', 'task-1');
    expect(findMany.mock.calls[0]?.[0]).toMatchObject({
      where: {
        tenant_id: 't-1',
        status: {
          notIn: [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED],
        },
        workshop_order: { tasks: { some: { id: 'task-1' } } },
      },
    });
  });

  it('allows everything while no invoice is issued', async () => {
    const { tx } = fakeTx([]);
    await expect(
      assertNewLineNotBilled(tx, 't-1', 'task-1'),
    ).resolves.toBeUndefined();
  });

  const storedPart = {
    id: 'l-1',
    type: 'PART',
    item_no: 'P-1',
    description: 'Brake pads',
    quantity: 1,
    unit_price: 40,
  };

  /** A guarded change of a task whose stored lines go from `before` to `after`. */
  function change(invoices: unknown[], before: object[], after: object[]) {
    const { tx, findTask } = fakeTx(invoices);
    findTask
      .mockResolvedValueOnce({ line_items: before })
      .mockResolvedValueOnce({ line_items: after });
    return guardBilledLines(tx, 't-1', 'task-1', () => Promise.resolve());
  }

  it.each([
    ['removed', []],
    ['renamed', [{ ...storedPart, description: 'Other pads' }]],
    ['moved to warranty', [{ ...storedPart, cost_bearer: 'WARRANTY' }]],
  ])('refuses a billed part line that is %s', async (_name, after) => {
    await expect(
      change([invoice('CUSTOMER', 'l-1')], [storedPart], after),
    ).rejects.toMatchObject(code('WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED'));
  });

  it('keeps an unchanged billed line and answers a new one for its bearer with its own code', async () => {
    const billed = [invoice('CUSTOMER', 'l-1')];
    await expect(
      change(billed, [storedPart], [storedPart]),
    ).resolves.toBeUndefined();
    await expect(
      change(billed, [storedPart], [storedPart, { ...storedPart, id: 'l-2' }]),
    ).rejects.toMatchObject(code('WORKSHOP_COST_BEARER_BILLED'));
  });

  it.each([
    ['task default customer', 'CUSTOMER', {}, true],
    ['warranty task', 'WARRANTY', {}, false],
    ['internal line', 'CUSTOMER', { cost_bearer: 'INTERNAL' }, false],
    [
      'goodwill with a customer share',
      'WARRANTY',
      { cost_bearer: 'GOODWILL', customer_share_pct: 20 },
      true,
    ],
    [
      'goodwill without a customer share',
      'WARRANTY',
      { cost_bearer: 'GOODWILL', customer_share_pct: 0 },
      false,
    ],
  ] as const)(
    'new line while the customer invoice is issued: %s',
    async (_name, taskBearer, line, refused) => {
      const { tx } = fakeTx([invoice('CUSTOMER')], taskBearer);
      const attempt = assertNewLineNotBilled(tx, 't-1', 'task-1', line);
      if (refused) {
        await expect(attempt).rejects.toMatchObject(
          code('WORKSHOP_COST_BEARER_BILLED'),
        );
      } else {
        await expect(attempt).resolves.toBeUndefined();
      }
    },
  );

  it('allows new lines in the next billing round, the billed ones stay locked (AUT-4049)', async () => {
    const earlier = [
      {
        ...invoice('CUSTOMER', 'l-1'),
        billing_round: 0,
        workshop_order: { billing_round: 1 },
      },
    ];
    await expect(
      change(earlier, [storedPart], [storedPart, { ...storedPart, id: 'l-2' }]),
    ).resolves.toBeUndefined();
    await expect(change(earlier, [storedPart], [])).rejects.toMatchObject(
      code('WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED'),
    );
  });

  it('locks nothing for a fully credited invoice (AUT-4049)', async () => {
    const credited = [
      { ...invoice('CUSTOMER', 'l-1'), fully_credited_at: new Date() },
    ];
    await expect(change(credited, [storedPart], [])).resolves.toBeUndefined();
  });

  describe('assertNoLineMissingOnIssuedInvoices', () => {
    const goodwill = {
      id: 'g-1',
      description: 'Goodwill work',
      quantity: 1,
      unit_price: 100,
      cost_bearer: CostBearer.GOODWILL,
      customer_share_pct: 50,
    };
    const order = (...line_items: object[]) =>
      ({
        id: 'o-1',
        invoices: [{ status: InvoiceStatus.ISSUED }],
        tasks: [{ cost_bearer: CostBearer.CUSTOMER, line_items }],
      }) as unknown as Parameters<
        typeof assertNoLineMissingOnIssuedInvoices
      >[2];

    it('refuses a goodwill line whose customer part is on no invoice', async () => {
      const { tx } = fakeTx([invoice('CUSTOMER', 'other')]);
      await expect(
        assertNoLineMissingOnIssuedInvoices(tx, 't-1', order(goodwill)),
      ).rejects.toMatchObject(code('INVOICE_ORDER_HAS_UNBILLED_LINES'));
    });

    it('passes billed and cancelled lines', async () => {
      const { tx } = fakeTx([invoice('CUSTOMER', 'g-1')]);
      await expect(
        assertNoLineMissingOnIssuedInvoices(
          tx,
          't-1',
          order(goodwill, {
            id: 'c-1',
            description: 'Cancelled',
            part_execution_status: 'CANCELLED',
          }),
        ),
      ).resolves.toBeUndefined();
    });
  });
});
