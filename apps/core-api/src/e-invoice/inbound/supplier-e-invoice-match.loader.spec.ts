import { describe, expect, it } from '@jest/globals';
import { Prisma, PurchaseOrderStatus } from '@prisma/client';
import { isOpen, walkChain } from './supplier-e-invoice-match.loader.js';

const row = (
  status: PurchaseOrderStatus,
  quantity: number,
  received: number,
  invoiced: number,
  own = 0,
) => ({
  quantity: new Prisma.Decimal(quantity),
  quantity_received: new Prisma.Decimal(received),
  quantity_invoiced: new Prisma.Decimal(invoiced),
  purchase_order: { status },
  purchase_invoice_lines: own ? [{ quantity: new Prisma.Decimal(own) }] : [],
});

describe('isOpen (AUT-4302)', () => {
  it.each([
    ['sent, nothing delivered', row('SENT', 5, 0, 0), true],
    ['sent and billed in full', row('SENT', 5, 0, 5), false],
    ['partly delivered and billed', row('PARTIAL', 5, 3, 3), true],
    ['delivered and not billed', row('COMPLETED', 5, 5, 2), true],
    ['delivered and billed', row('COMPLETED', 5, 5, 5), false],
    ['billed only by this bill', row('COMPLETED', 5, 5, 5, 5), true],
    ['a draft order', row('DRAFT', 5, 0, 0), false],
    ['a cancelled order', row('CANCELLED', 5, 0, 0), false],
  ])('%s: %#', (_name, line, expected) => {
    expect(isOpen(line)).toBe(expected);
  });
});

describe('walkChain (AUT-4302)', () => {
  const links = (pairs: Record<string, string>) => (ids: string[]) =>
    Promise.resolve(
      ids.flatMap((id) => (pairs[id] ? [[id, pairs[id]] as const] : [])),
    );

  it('collects every part behind the start and stops on a circle', async () => {
    const found = await walkChain(
      ['a', 'x'],
      links({ a: 'b', b: 'c', c: 'a' }),
    );
    expect([...(found.get('a') ?? [])]).toEqual(['b', 'c']);
    expect(found.get('x')?.size).toBe(0);
  });

  it('stops after ten steps', async () => {
    const pairs = Object.fromEntries(
      Array.from({ length: 20 }, (_, index) => [
        String(index),
        String(index + 1),
      ]),
    );
    const found = await walkChain(['0'], links(pairs));
    expect(found.get('0')?.size).toBe(10);
  });
});
