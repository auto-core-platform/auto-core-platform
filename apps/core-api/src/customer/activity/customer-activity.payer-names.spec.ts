import { describe, expect, it, vi } from 'vitest';
import { withPayerNames } from './customer-activity.payer-names.js';

describe('withPayerNames (AUT-4447)', () => {
  const payer = (id: string, company_name: string) => ({
    id,
    type: 'COMPANY',
    company_name,
    first_name: '',
    last_name: '',
  });
  const prisma = (erased: string[] = []) => ({
    auditLog: {
      findMany: vi
        .fn()
        .mockResolvedValue(erased.map((entity_id) => ({ entity_id }))),
    },
    customer: {
      findMany: vi
        .fn()
        .mockResolvedValue([payer('a', 'Leasing A'), payer('b', 'Flotte B')]),
    },
  });
  const change = (from: string | null, to: string | null) => ({
    phone: { from: '1', to: '2' },
    default_bill_to_customer_id: { from, to },
  });
  const run = (
    mock: ReturnType<typeof prisma>,
    from: string | null,
    to: string | null,
  ) => withPayerNames(mock as never, 't', [change(from, to)]);

  it('names old and new payer, none stays none', async () => {
    const mock = prisma();

    expect(await run(mock, 'a', 'b')).toEqual([
      {
        phone: { from: '1', to: '2' },
        default_bill_to_customer_id: { from: 'Leasing A', to: 'Flotte B' },
      },
    ]);
    expect(
      (await run(mock, null, 'b'))[0]?.default_bill_to_customer_id,
    ).toEqual({ from: null, to: 'Flotte B' });
    expect(mock.customer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 't', id: { in: ['a', 'b'] } },
      }),
    );
  });

  it.each([
    ['erased', ['a'], 'a'],
    ['gone', [], 'x'],
  ])('keeps no payer values when one is %s', async (_case, erased, from) => {
    expect(await run(prisma(erased), from, 'b')).toEqual([
      { phone: { from: '1', to: '2' } },
    ]);
  });

  it('asks nothing when no payer changed', async () => {
    const mock = prisma();

    await withPayerNames(mock as never, 't', [undefined]);

    expect(mock.customer.findMany).not.toHaveBeenCalled();
  });
});
