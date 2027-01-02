import { describe, expect, it, vi } from 'vitest';
import { CustomFieldEntity, CustomFieldType } from '@prisma/client';
import {
  applyOptionChange,
  loadCustomFieldUsage,
} from './custom-field-options.js';
import { CUSTOM_FIELD_CONVERSION_BATCH_SIZE } from './custom-fields.constants.js';

type Row = { id: string; custom_fields: Record<string, string> };

type Where = {
  id?: { in: string[] };
  custom_fields?: { equals?: string };
};

/** In-memory customer table that counts every query sent to it. */
function fakeTx(rows: Row[]) {
  const matching = ({ id, custom_fields }: Where) =>
    rows.filter(
      (row) =>
        (!id || id.in.includes(row.id)) &&
        (custom_fields?.equals === undefined ||
          row.custom_fields.card === custom_fields.equals),
    );
  const customer = {
    findMany: vi.fn(async (args: { where: Where; take?: number }) =>
      matching(args.where)
        .slice(0, args.take)
        .map((row) => ({ ...row })),
    ),
    count: vi.fn(
      async (args: { where: Where }) => matching(args.where).length,
    ),
    updateMany: vi.fn(
      async (args: {
        where: Where;
        data: { custom_fields?: Record<string, string> };
      }) => {
        const found = matching(args.where);
        for (const row of found) {
          row.custom_fields = args.data.custom_fields ?? row.custom_fields;
        }
        return { count: found.length };
      },
    ),
  };
  const queries = () =>
    customer.findMany.mock.calls.length +
    customer.count.mock.calls.length +
    customer.updateMany.mock.calls.length;
  return { tx: { customer } as never, customer, queries };
}

const target = {
  tenantId: 'tenant-1',
  entity: CustomFieldEntity.CUSTOMER,
  key: 'card',
};
const previous = { options: ['Gold', 'Silber'], retired_options: null };
const replacements = [{ from: 'Gold', to: 'Silber' }];

const goldRows = (length: number): Row[] =>
  Array.from({ length }, (_, i) => ({
    id: `c-${i}`,
    custom_fields: { card: 'Gold', site: `s-${i % 3}` },
  }));

describe('custom field option conversion', () => {
  it('converts several hundred records with a bounded number of queries', async () => {
    const rows = goldRows(400);
    const { tx, queries } = fakeTx(rows);

    const change = await applyOptionChange(
      tx,
      target,
      previous,
      ['Silber'],
      replacements,
    );

    expect(change.options).toEqual(['Silber']);
    expect(change.replaced).toEqual([
      { from: 'Gold', to: 'Silber', count: 400 },
    ]);
    expect(rows.every((row) => row.custom_fields.card === 'Silber')).toBe(true);
    expect(rows[4].custom_fields.site).toBe('s-1');
    // Batch read, lock, locked read, one write per distinct JSON (3), one count.
    expect(queries()).toBe(7);
  });

  it('keeps the old option until a later call has converted the rest', async () => {
    const rows = goldRows(CUSTOM_FIELD_CONVERSION_BATCH_SIZE + 100);
    const { tx } = fakeTx(rows);

    const first = await applyOptionChange(
      tx,
      target,
      previous,
      ['Silber'],
      replacements,
    );
    expect(first.options).toEqual(['Silber', 'Gold']);
    expect(first.retired).toBeNull();
    expect(first.replaced[0].count).toBe(CUSTOM_FIELD_CONVERSION_BATCH_SIZE);

    const second = await applyOptionChange(
      tx,
      target,
      { options: first.options, retired_options: first.retired },
      ['Silber'],
      replacements,
    );
    expect(second.options).toEqual(['Silber']);
    expect(second.replaced[0].count).toBe(100);
  });
});

describe('custom field option conversion with several replacements', () => {
  const stored = {
    options: ['Gold', 'Bronze', 'Silber'],
    retired_options: null,
  };
  const both = [
    { from: 'Gold', to: 'Silber' },
    { from: 'Bronze', to: 'Silber' },
  ];

  it('accepts the identical call again after the first option has finished', async () => {
    const rows = [
      ...goldRows(300),
      ...Array.from({ length: 400 }, (_, i) => ({
        id: `b-${i}`,
        custom_fields: { card: 'Bronze' },
      })),
    ];
    const { tx } = fakeTx(rows);
    const run = (options: unknown) =>
      applyOptionChange(
        tx,
        target,
        { options, retired_options: null },
        ['Silber'],
        both,
      );

    const first = await run(stored.options);
    expect(first.options).toEqual(['Silber', 'Bronze']);

    const second = await run(first.options);
    expect(second.options).toEqual(['Silber']);
    expect(second.retired).toBeNull();
    expect(second.replaced).toEqual([
      { from: 'Bronze', to: 'Silber', count: 200 },
    ]);
    expect(rows.every((row) => row.custom_fields.card === 'Silber')).toBe(true);

    // A retry after a lost response finds nothing left to do.
    const retry = await run(second.options);
    expect(retry.replaced).toEqual([]);
  });

  it.each([
    [{ from: 'Silber', to: 'Silber' }],
    [{ from: 'Gold', to: 'Platin' }],
  ])('rejects %j', async (replacement) => {
    const { tx } = fakeTx([]);

    await expect(
      applyOptionChange(tx, target, stored, ['Silber'], [replacement]),
    ).rejects.toThrow('Each replacement must map');
  });
});

describe('custom field usage', () => {
  it('returns no stored values for a TEXT field', async () => {
    const { tx, customer } = fakeTx(goldRows(300));

    const usage = await loadCustomFieldUsage(tx, target, {
      type: CustomFieldType.TEXT,
      options: null,
      retired_options: null,
    });

    expect(usage).toEqual({ total: 300, values: [] });
    expect(customer.findMany).not.toHaveBeenCalled();
  });

  it('counts each configured and retired SELECT option in the database', async () => {
    const { tx, customer } = fakeTx(goldRows(300));

    const usage = await loadCustomFieldUsage(tx, target, {
      type: CustomFieldType.SELECT,
      options: ['Silber'],
      retired_options: ['Gold'],
    });

    expect(usage.values).toEqual([{ value: 'Gold', count: 300 }]);
    expect(customer.findMany).not.toHaveBeenCalled();
  });
});

describe('custom field options of workshop orders (AUT-4280)', () => {
  const workshopTarget = {
    ...target,
    entity: CustomFieldEntity.WORKSHOP_ORDER,
  };

  /** Only the workshop order table exists, so a query on another table fails. */
  function workshopTx(rows: Row[]) {
    const { customer } = fakeTx(rows);
    return { workshopOrder: customer } as never;
  }

  it('WHEN an option is replaced THEN only workshop orders are converted', async () => {
    const rows = goldRows(3);

    const change = await applyOptionChange(
      workshopTx(rows),
      workshopTarget,
      previous,
      ['Silber'],
      replacements,
    );

    expect(change.replaced).toEqual([{ from: 'Gold', to: 'Silber', count: 3 }]);
    expect(rows.every((row) => row.custom_fields.card === 'Silber')).toBe(true);
  });

  it('WHEN the usage is read THEN workshop orders are counted', async () => {
    const usage = await loadCustomFieldUsage(
      workshopTx(goldRows(2)),
      workshopTarget,
      {
        type: CustomFieldType.SELECT,
        options: ['Gold'],
        retired_options: null,
      },
    );

    expect(usage).toEqual({ total: 2, values: [{ value: 'Gold', count: 2 }] });
  });
});
