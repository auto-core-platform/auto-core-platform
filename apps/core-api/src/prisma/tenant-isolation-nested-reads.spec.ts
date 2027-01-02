import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  GLOBAL_MODELS,
  GLOBAL_MODEL_TO_ONE_RELATIONS,
  applyTenantIsolation,
} from './tenant-isolation.extension.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

const TENANT_ID = 'tenant-a';
const SCOPED = { where: { tenant_id: TENANT_ID } };

/** Runs the read as tenant A and returns the arguments that reach Prisma. */
async function scopedArgs(
  model: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const query = vi.fn().mockResolvedValue([]);
  await TenantContextStorage.run(() => {
    TenantContextStorage.setUser({
      userId: 'user-1',
      email: 'test@example.com',
      tenantId: TENANT_ID,
      role: 'ADMIN',
    });
    return applyTenantIsolation.call({}, {}, model, 'findMany', args, query);
  });
  return query.mock.calls[0][0] as Record<string, unknown>;
}

const schema = readFileSync(
  join(process.cwd(), 'prisma', 'schema.prisma'),
  'utf8',
);
const modelBodies = new Map(
  [...schema.matchAll(/^model (\w+) \{\n([\s\S]*?)^\}/gm)].map((match) => [
    match[1],
    match[2],
  ]),
);

const globalModelRelations = [...GLOBAL_MODELS].flatMap((model) =>
  [...modelBodies.get(model)!.matchAll(/^\s+(\w+)\s+(\w+)(\[\])?/gm)]
    .filter(([, , target]) => modelBodies.has(target))
    .map(([, field, target, list]) => ({
      name: `${model}.${field}`,
      target,
      isList: Boolean(list),
    })),
);

/** Lists that stay unlimited because their target has no tenant_id. Add one only on purpose. */
const LISTS_WITHOUT_TENANT_ID = [
  'MasterPart.fitments',
  'Tenant.activeUsers',
  'User.landingDemoSignInGrants',
];

describe('tenant isolation of nested reads below global models (AUT-4930)', () => {
  it('knows every to-one relation of the global models in schema.prisma', () => {
    expect([...GLOBAL_MODEL_TO_ONE_RELATIONS].sort()).toEqual(
      globalModelRelations
        .filter((relation) => !relation.isList)
        .map((relation) => relation.name)
        .sort(),
    );
  });

  it('knows every list of the global models that cannot be limited by tenant_id', () => {
    expect(
      globalModelRelations
        .filter(
          ({ isList, target }) =>
            isList && !/^\s+tenant_id\s/m.test(modelBodies.get(target)!),
        )
        .map((relation) => relation.name)
        .sort(),
    ).toEqual(LISTS_WITHOUT_TENANT_ID);
  });

  it('limits lists below include and select to the active tenant', async () => {
    await expect(
      scopedArgs('Tenant', { include: { customers: true } }),
    ).resolves.toEqual({ include: { customers: SCOPED } });
    await expect(
      scopedArgs('Tenant', {
        select: { customers: { where: { tenant_id: 'tenant-b' }, take: 1 } },
      }),
    ).resolves.toEqual({ select: { customers: { ...SCOPED, take: 1 } } });
    await expect(
      scopedArgs('User', { select: { paymentsRecorded: true } }),
    ).resolves.toEqual({ select: { paymentsRecorded: SCOPED } });
  });

  it('limits lists below a global model that is reached from a tenant model', async () => {
    await expect(
      scopedArgs('TenantMember', {
        include: { user: { include: { paymentsRecorded: true } } },
      }),
    ).resolves.toEqual({
      ...SCOPED,
      include: { user: { include: { paymentsRecorded: SCOPED } } },
    });
  });

  it('limits _count to the active tenant', async () => {
    await expect(
      scopedArgs('Tenant', {
        include: {
          _count: {
            select: {
              customers: true,
              vehicles: { where: { tenant_id: 'tenant-b' } },
            },
          },
        },
      }),
    ).resolves.toEqual({
      include: { _count: { select: { customers: SCOPED, vehicles: SCOPED } } },
    });
  });

  it('spells out _count: true, without the to-one relations', async () => {
    const args = (await scopedArgs('Tenant', {
      include: { _count: true },
    })) as { include: { _count: { select: Record<string, unknown> } } };

    const { select } = args.include._count;
    expect(select.customers).toEqual(SCOPED);
    expect(select.activeUsers).toBe(true);
    expect(select).not.toHaveProperty('financeSettings');
  });

  it('adds no where that Prisma would reject', async () => {
    const toOne = { include: { financeSettings: true } };
    await expect(scopedArgs('Tenant', toOne)).resolves.toEqual(toOne);

    // LandingDemoSignInGrant has no tenant_id column.
    const withoutTenantId = { include: { landingDemoSignInGrants: true } };
    await expect(scopedArgs('User', withoutTenantId)).resolves.toEqual(
      withoutTenantId,
    );
  });

  it('leaves lists below a tenant model to their scoped parent row', async () => {
    await expect(
      scopedArgs('Customer', { include: { vehicles: true, _count: true } }),
    ).resolves.toEqual({
      ...SCOPED,
      include: { vehicles: true, _count: true },
    });
  });
});
