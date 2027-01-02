import { describe, expect, it } from 'vitest';
import { purchaseInvoiceSearchConditions } from './purchase-invoice-search.js';

const insensitive = (contains: string) => ({ contains, mode: 'insensitive' });

describe('purchaseInvoiceSearchConditions (AUT-3272)', () => {
  it('WHEN two words are typed THEN each word gets its own condition (AND)', () => {
    const conditions = purchaseInvoiceSearchConditions('t1', 'parts  hella');
    expect(conditions).toHaveLength(2);
    expect(conditions[0].OR).toContainEqual({
      vendor: { name: insensitive('parts') },
    });
    expect(conditions[1].OR).toContainEqual({
      vendor: { name: insensitive('hella') },
    });
  });

  it('WHEN a word is typed THEN line text and order number are searched inside the tenant', () => {
    const [{ OR }] = purchaseInvoiceSearchConditions('t1', 'Scheibe');
    expect(OR).toContainEqual({
      lines: {
        some: { tenant_id: 't1', description: insensitive('Scheibe') },
      },
    });
    expect(OR).toContainEqual({
      lines: {
        some: {
          tenant_id: 't1',
          purchase_order_item: {
            is: {
              tenant_id: 't1',
              purchase_order: {
                is: {
                  tenant_id: 't1',
                  order_number: insensitive('Scheibe'),
                },
              },
            },
          },
        },
      },
    });
    expect(JSON.stringify(OR)).not.toContain('_search');
  });

  it.each([
    ['BO4711', 'BO4711'],
    ['bo/4711', 'bo4711'],
    ['ER20260003', 'ER20260003'],
    ['PO-2026-0008', 'PO20260008'],
  ])(
    'WHEN %s is typed THEN numbers are also matched without separators',
    (search, identifier) => {
      const [{ OR }] = purchaseInvoiceSearchConditions('t1', search);
      expect(OR).toContainEqual({ number_search: insensitive(identifier) });
      expect(JSON.stringify(OR)).toContain(
        `"order_number_search":{"contains":"${identifier}"`,
      );
    },
  );

  it.each(['20.12.2026', '20.12.26', '2026-12-20'])(
    'WHEN the date %s is typed THEN bill date and due date of that day match',
    (search) => {
      const range = {
        gte: new Date('2026-12-20T00:00:00.000Z'),
        lt: new Date('2026-12-21T00:00:00.000Z'),
      };
      const [{ OR }] = purchaseInvoiceSearchConditions('t1', search);
      expect(OR).toContainEqual({ invoice_date: range });
      expect(OR).toContainEqual({ due_date: range });
      expect(JSON.stringify(OR)).not.toContain('_search');
    },
  );

  it.each(['31.02.2026', '2026-13-01'])(
    'WHEN %s is no real day THEN no date is matched',
    (search) => {
      const [{ OR }] = purchaseInvoiceSearchConditions('t1', search);
      expect(JSON.stringify(OR)).not.toContain('invoice_date');
    },
  );

  it('WHEN a decimal amount is typed THEN its digits do not match unrelated numbers', () => {
    const [{ OR }] = purchaseInvoiceSearchConditions('t1', '412,80');
    expect(JSON.stringify(OR)).not.toContain('_search');
  });

  it('WHEN a number and an amount are typed THEN they stay two words', () => {
    expect(purchaseInvoiceSearchConditions('t1', '4711 412,80')).toHaveLength(
      2,
    );
  });

  it('WHEN very many words are pasted THEN only ten are used', () => {
    expect(
      purchaseInvoiceSearchConditions('t1', 'a '.repeat(30).trim()),
    ).toHaveLength(10);
  });
});
