import { describe, expect, it, vi } from 'vitest';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { applyTenantIsolation } from './tenant-isolation.extension.js';

const TENANT_ID = 'tenant-alpha';
const OTHER_TENANT_ID = 'tenant-beta';

function runWithTenant<T>(fn: () => Promise<T>): Promise<T> {
  return TenantContextStorage.run(() => {
    TenantContextStorage.setUser({
      userId: 'user-1',
      tenantId: TENANT_ID,
      role: 'ADMIN',
      email: 'admin@alpha.test',
    });
    return fn();
  });
}

function call(
  model: string,
  operation: string,
  args: unknown,
  query = vi.fn(async (a: Record<string, unknown>) => a),
) {
  return applyTenantIsolation.call(
    undefined,
    undefined,
    model,
    operation,
    args,
    query,
  );
}

describe('tenant-isolation.extension security regressions (S1, S2, S19, S20)', () => {
  describe('S1: NOT / relation / non-compound tenant_id spoofing in where', () => {
    it('always injects top-level tenant_id on update when where contains NOT: { tenant_id }', async () => {
      const query = vi.fn(async (a: Record<string, unknown>) => a);
      await runWithTenant(() =>
        call(
          'Customer',
          'update',
          {
            where: { id: 'foreign-cust', NOT: { tenant_id: 'other' } },
            data: { notes: 'tampered' },
          },
          query,
        ),
      );
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'foreign-cust',
            tenant_id: TENANT_ID,
          }),
        }),
      );
    });

    it('always injects top-level tenant_id on delete when where contains OR/relation with tenant_id', async () => {
      const query = vi.fn(async (a: Record<string, unknown>) => a);
      await runWithTenant(() =>
        call(
          'Customer',
          'delete',
          {
            where: {
              id: 'foreign-cust',
              tenant: { tenant_id: OTHER_TENANT_ID },
            },
          },
          query,
        ),
      );
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'foreign-cust',
            tenant_id: TENANT_ID,
          }),
        }),
      );
    });

    it('rejects upsert when NOT: { tenant_id } tries to spoof a compound unique selector', async () => {
      await expect(
        runWithTenant(() =>
          call('Customer', 'upsert', {
            where: { id: 'foreign-cust', NOT: { tenant_id: OTHER_TENANT_ID } },
            create: { first_name: 'A' },
            update: { first_name: 'B' },
          }),
        ),
      ).rejects.toThrow(/tenant-scoped unique selector/i);
    });

    it('rejects upsert when non-unique id + top-level tenant_id are passed', async () => {
      await expect(
        runWithTenant(() =>
          call('Customer', 'upsert', {
            where: { id: 'foreign-cust', tenant_id: OTHER_TENANT_ID },
            create: { first_name: 'A' },
            update: { first_name: 'B' },
          }),
        ),
      ).rejects.toThrow(/tenant-scoped unique selector/i);
    });
  });

  describe('S2: multi-key relation mutation & empty set bypass', () => {
    it('rejects { disconnect: undefined, connect: { id } } on non-allowlisted relation', async () => {
      await expect(
        runWithTenant(() =>
          call('WorkshopOrder', 'update', {
            where: { id: 'order-1' },
            data: {
              customer: {
                disconnect: undefined,
                connect: { id: 'foreign-cust' },
              },
            },
          }),
        ),
      ).rejects.toThrow(/Nested relation write/i);
    });

    it('rejects { set: [] } on non-allowlisted relation', async () => {
      await expect(
        runWithTenant(() =>
          call('Customer', 'update', {
            where: { id: 'cust-1' },
            data: {
              vehicles: {
                set: [],
              },
            },
          }),
        ),
      ).rejects.toThrow(/Nested relation write/i);
    });
  });

  describe('S19: Tenant relation reassignment and global User mutation blocking', () => {
    it('rejects data.tenant.connect in update', async () => {
      await expect(
        runWithTenant(() =>
          call('Customer', 'update', {
            where: { id: 'cust-1' },
            data: {
              tenant: { connect: { id: OTHER_TENANT_ID } },
            },
          }),
        ),
      ).rejects.toThrow(/tenant relation/i);
    });

    it('rejects data.tenant.update in upsert update', async () => {
      await expect(
        runWithTenant(() =>
          call('StorageLocation', 'upsert', {
            where: { tenant_id_code: { tenant_id: TENANT_ID, code: 'A1' } },
            create: { code: 'A1', name: 'Loc', type: 'warehouse' },
            update: { tenant: { update: { is_active: false } } },
          }),
        ),
      ).rejects.toThrow(/tenant relation/i);
    });

    it('rejects nested update on User relation', async () => {
      await expect(
        runWithTenant(() =>
          call('InventoryTransaction', 'update', {
            where: { id: 'tx-1' },
            data: {
              created_by: { update: { firstName: 'Evil' } },
            },
          }),
        ),
      ).rejects.toThrow(/Nested relation write/i);
    });
  });

  describe('S20: nested User.employees read scoping & GLOBAL_MODELS nested writes', () => {
    it('injects tenant_id into nested User.employees select on tenant-scoped model reads', async () => {
      const query = vi.fn(async (a: Record<string, unknown>) => a);
      await runWithTenant(() =>
        call(
          'InventoryTransaction',
          'findMany',
          {
            select: {
              id: true,
              created_by: {
                select: {
                  firstName: true,
                  employees: { select: { tenant_id: true, name: true } },
                },
              },
            },
          },
          query,
        ),
      );
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            created_by: expect.objectContaining({
              select: expect.objectContaining({
                employees: expect.objectContaining({
                  where: { tenant_id: TENANT_ID },
                }),
              }),
            }),
          }),
        }),
      );
    });

    it('injects tenant_id into User.employees select when querying GLOBAL_MODELS inside tenant context', async () => {
      const query = vi.fn(async (a: Record<string, unknown>) => a);
      await runWithTenant(() =>
        call(
          'User',
          'findFirst',
          {
            where: { id: 'user-1' },
            select: {
              firstName: true,
              employees: true,
            },
          },
          query,
        ),
      );
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            employees: { where: { tenant_id: TENANT_ID } },
          }),
        }),
      );
    });

    it('blocks nested tenant-scoped write on GLOBAL_MODEL User when tenant context is active', async () => {
      await expect(
        runWithTenant(() =>
          call('User', 'update', {
            where: { id: 'user-1' },
            data: {
              memberships: { deleteMany: {} },
            },
          }),
        ),
      ).rejects.toThrow(/Nested relation write/i);
    });

    it('allows GLOBAL_MODEL scalar reads outside tenant context (prisma-warmup)', async () => {
      const query = vi.fn(async () => ({ id: TENANT_ID }));
      const result = await call(
        'Tenant',
        'findFirst',
        { select: { id: true } },
        query,
      );
      expect(result).toEqual({ id: TENANT_ID });
    });
  });
});
