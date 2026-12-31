import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import {
  loadCollectiveSource,
  MAX_DELIVERIES,
  MAX_LINES,
  requirePart,
  splitDeliveries,
} from './collective-invoice-source.js';
import {
  d,
  deliveryRow,
  lineRow,
  recipientRow,
  SCOPE,
  sourceDb,
} from './collective-source.spec.support.js';

type Db = Parameters<typeof loadCollectiveSource>[0];

const load = (options: Parameters<typeof sourceDb>[0] = {}, scope = SCOPE) =>
  loadCollectiveSource(sourceDb(options) as unknown as Db, scope);

const fingerprintOf = async (
  options: Parameters<typeof sourceDb>[0] = {},
  scope = SCOPE,
) => (await load(options, scope)).parts[0].fingerprint;

const withLine = (line: object) => ({
  deliveries: [deliveryRow({ lines: [lineRow(line)] })],
});

describe('source of a collective invoice (AUT-4537)', () => {
  it('reads the month of one site and recipient, by date and number', async () => {
    const db = sourceDb();
    await loadCollectiveSource(
      db as unknown as Db,
      { ...SCOPE, month: '2026-12' },
      ['order-9'],
    );

    expect(db.salesDelivery.findMany.mock.calls[0][0]).toMatchObject({
      where: {
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        legal_entity_id: 'entity-1',
        recipient_customer_id: 'customer-1',
        delivery_date: {
          gte: new Date('2026-12-01T00:00:00.000Z'),
          lt: new Date('2027-01-01T00:00:00.000Z'),
        },
        sales_order: {
          OR: [{ status: 'DELIVERED' }, { id: { in: ['order-9'] } }],
        },
      },
      orderBy: [{ delivery_date: 'asc' }, { delivery_number: 'asc' }],
    });
  });

  it('refuses an unknown recipient', async () => {
    const db = sourceDb();
    db.customer.findFirst = jest.fn(async () => null) as never;
    await expect(
      loadCollectiveSource(db as unknown as Db, SCOPE),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('keeps the open quantity only and leaves out what came back', async () => {
    const back = (quantity: number) => ({
      net_amount: d('10.00'),
      quantity: d(3),
      returns: [{ quantity: d(quantity) }],
    });
    const { parts } = await load({
      deliveries: [
        deliveryRow({
          lines: [
            lineRow({ id: 'partly', ...back(1) }),
            lineRow({ id: 'all', ...back(3) }),
          ],
        }),
        deliveryRow({ id: 'empty', lines: [lineRow(back(3))] }),
      ],
    });

    expect(parts).toHaveLength(1);
    expect(parts[0].deliveries.map((row) => row.id)).toEqual(['delivery-1']);
    const [line, ...others] = parts[0].deliveries[0].lines;
    expect(others).toEqual([]);
    expect(line.id).toBe('partly');
    expect(line.openQuantity.toString()).toBe('2');
    // Case 7: 3 for 10.00, one back.
    expect(line.openNet.toFixed(2)).toBe('6.67');
    // 3.33 of the line that is billed and 10.00 of the one that is left out.
    expect(parts[0].deliveries[0].returnedNet.toFixed(2)).toBe('13.33');
  });

  it('has no part when nothing is open', async () => {
    const source = await load({ deliveries: [] });
    expect(source.parts).toEqual([]);
    expect(() => requirePart(source, 'a'.repeat(64))).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code: 'COLLECTIVE_PREVIEW_STALE' }),
      }),
    );
  });
});

describe('split of a large group (AUT-4537)', () => {
  const deliveries = (count: number, lines: number) =>
    Array.from({ length: count }, () => ({ lines: Array(lines).fill(0) }));
  const sizes = (rows: { lines: unknown[] }[]) =>
    splitDeliveries(rows).map((part) => part.length);

  it('starts a new part after the limit of deliveries', () => {
    expect(sizes(deliveries(MAX_DELIVERIES, 1))).toEqual([MAX_DELIVERIES]);
    expect(sizes(deliveries(MAX_DELIVERIES + 1, 1))).toEqual([
      MAX_DELIVERIES,
      1,
    ]);
  });

  it('never divides a delivery', () => {
    const half = MAX_LINES / 2;
    expect(sizes(deliveries(2, half))).toEqual([2]);
    expect(sizes(deliveries(2, half + 1))).toEqual([1, 1]);
    expect(
      sizes([...deliveries(1, MAX_LINES + 1), ...deliveries(1, 1)]),
    ).toEqual([1, 1]);
  });
});

describe('fingerprint of a part (AUT-4537)', () => {
  it('is stable and has 64 hex characters', async () => {
    const first = await fingerprintOf();
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(await fingerprintOf()).toBe(first);
  });

  it.each([
    ['quantity', withLine({ quantity: d(5) })],
    ['net', withLine({ net_amount: d('49.99') })],
    ['VAT rate', withLine({ tax_rate: d(10) })],
    [
      'address of the recipient',
      { recipient: recipientRow({ address_street: 'Neue Gasse 1' }) },
    ],
    [
      'another delivery',
      { deliveries: [deliveryRow(), deliveryRow({ id: 'delivery-2' })] },
    ],
  ])('changes with: %s', async (_name, options) => {
    expect(await fingerprintOf(options)).not.toBe(await fingerprintOf());
  });

  it('changes with the month', async () => {
    expect(await fingerprintOf({}, { ...SCOPE, month: '2026-12' })).not.toBe(
      await fingerprintOf(),
    );
  });
});
