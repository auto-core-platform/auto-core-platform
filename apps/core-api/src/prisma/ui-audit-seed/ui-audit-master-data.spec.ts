import { upsertBays } from './ui-audit-master-data.js';
import type { UiAuditSeedContext } from './ui-audit-context.js';

type BayRow = { id: string; name: string; is_active: boolean };

function buildCtx(rows: BayRow[]) {
  const bay = {
    findUnique: jest.fn(
      async ({
        where,
      }: {
        where: { tenant_id_site_id_name: { name: string } };
      }) =>
        rows.find((r) => r.name === where.tenant_id_site_id_name.name) ?? null,
    ),
    create: jest.fn(async ({ data }: { data: { name: string } }) => {
      const row = { id: `new-${data.name}`, name: data.name, is_active: true };
      rows.push(row);
      return row;
    }),
    update: jest.fn(async ({ where }: { where: { id: string } }) => {
      const row = rows.find((r) => r.id === where.id);
      if (row) row.is_active = true;
      return row;
    }),
  };
  const ctx = {
    tenantId: 't1',
    prisma: { bay },
  } as unknown as UiAuditSeedContext;
  return { ctx, bay };
}

describe('upsertBays', () => {
  it('creates missing bays, then writes nothing on the repeat run', async () => {
    const rows: BayRow[] = [];
    const first = buildCtx(rows);
    const ids = await upsertBays(first.ctx, 's1', ['A', 'B']);
    expect(first.bay.create).toHaveBeenCalledTimes(2);

    const second = buildCtx(rows);
    const again = await upsertBays(second.ctx, 's1', ['A', 'B']);
    expect(again).toEqual(ids);
    expect(second.bay.create).not.toHaveBeenCalled();
    expect(second.bay.update).not.toHaveBeenCalled();
  });

  it('reactivates a deactivated bay', async () => {
    const rows: BayRow[] = [
      { id: 'b1', name: 'A', is_active: false },
      { id: 'b2', name: 'B', is_active: true },
    ];
    const { ctx, bay } = buildCtx(rows);
    const ids = await upsertBays(ctx, 's1', ['A', 'B']);
    expect(ids).toEqual(['b1', 'b2']);
    expect(bay.update).toHaveBeenCalledTimes(1);
    expect(bay.update).toHaveBeenCalledWith({
      where: { id: 'b1' },
      data: { is_active: true },
    });
  });
});
