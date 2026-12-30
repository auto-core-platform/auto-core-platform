import {
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  applyAuditDelete,
  applyAuditDeleteMany,
  applyAuditUpdate,
  applyAuditUpdateMany,
  AUDITED_MODELS,
  createAuditExtension,
} from './prisma-audit.extension.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { DryRunChangeCollector } from '../dry-run/dry-run-change-collector.js';
import { DryRunStorage } from '../dry-run/dry-run.storage.js';
import { PrismaTransactionContext } from './prisma-transaction-context.js';
import { REDACTED_VALUE } from '../audit/audit-redaction.util.js';
import { lockVehicleForPartyWrite } from '../vehicle/vehicle-party.writer.js';
import { emitRealtimeForOperation } from './prisma-dashboard-realtime.extension.js';
import { scheduleVehicleMediaPrefixPurges } from '../vehicle-stock/vehicle-media/vehicle-media-purge.extension.js';
import {
  getVehicleMediaPurgeStorage,
  registerVehicleMediaPurgeStorage,
} from '../vehicle-stock/vehicle-media/vehicle-media-purge.registry.js';
import type { VehicleMediaStorage } from '../vehicle-stock/vehicle-media/vehicle-media.storage.js';

const TENANT_ID = 'tenant-audit-123';

function runWithContext<T>(
  userOverrides?: {
    userId?: string;
    email?: string;
    role?: string;
    tenantId?: string;
  },
  metaOverrides?: {
    requestId?: string;
    traceId?: string;
    auditCorrelationId?: string;
    source?: 'API' | 'JOB' | 'SCRIPT';
    ip?: string;
    userAgent?: string;
  },
  fn?: () => T,
): T {
  const callback = fn ?? (() => undefined as unknown as T);
  return TenantContextStorage.run(() => {
    TenantContextStorage.setUser({
      userId: userOverrides?.userId ?? 'user-1',
      email: userOverrides?.email ?? 'admin@example.com',
      tenantId: userOverrides?.tenantId ?? TENANT_ID,
      role: userOverrides?.role ?? 'ADMIN',
    });
    TenantContextStorage.setRequestMeta({
      requestId: metaOverrides?.requestId ?? 'req-123',
      traceId: metaOverrides?.traceId ?? '00000000-0000-4000-8000-000000000001',
      auditCorrelationId: metaOverrides?.auditCorrelationId,
      source: metaOverrides?.source ?? 'API',
      ip: metaOverrides?.ip ?? '127.0.0.1',
      userAgent: metaOverrides?.userAgent ?? 'Mozilla/5.0 TestBrowser',
    });
    return callback();
  });
}

describe('Prisma Audit Extension', () => {
  let mockAuditLogCreate: jest.Mock;
  let mockAuditLogCreateMany: jest.Mock;
  let mockModelFindFirst: jest.Mock;
  let mockModelFindMany: jest.Mock;
  let mockContext: Record<string, unknown>;

  beforeEach(() => {
    mockAuditLogCreate = jest.fn().mockResolvedValue({ id: 'audit-log-1' });
    mockAuditLogCreateMany = jest.fn().mockResolvedValue({ count: 2 });
    mockModelFindFirst = jest.fn();
    mockModelFindMany = jest.fn();
    mockContext = {
      revenueGroup: {
        findFirst: mockModelFindFirst,
        findMany: mockModelFindMany,
      },
      auditLog: {
        create: mockAuditLogCreate,
        createMany: mockAuditLogCreateMany,
      },
      customer: {
        findFirst: mockModelFindFirst,
        findMany: mockModelFindMany,
      },
      vendor: {
        findFirst: mockModelFindFirst,
        findMany: mockModelFindMany,
      },
      salesOrder: {
        findFirst: mockModelFindFirst,
        findMany: mockModelFindMany,
      },
      purchaseOrderItem: {
        findFirst: mockModelFindFirst,
        findMany: mockModelFindMany,
      },
      vehicle: {
        findFirst: mockModelFindFirst,
        findMany: mockModelFindMany,
      },
    };
  });

  describe('applyAuditUpdate', () => {
    describe('AUT-2647: update with select/include', () => {
      const fullBefore = {
        id: 'fs-1',
        tenant_id: TENANT_ID,
        next_workshop_order_number: 5,
        workshop_order_prefix: 'WO-',
        lock_date: '2026-10-31T00:00:00.000Z',
        invoice_prefix: 'RE-',
        dunning_enabled: true,
      };
      const runSelectUpdate = async (
        afterFull: Record<string, unknown>,
        selected: Record<string, unknown>,
        data: Record<string, unknown>,
      ) => {
        const financeFindFirst = jest
          .fn()
          .mockResolvedValueOnce(fullBefore)
          .mockResolvedValueOnce(afterFull);
        const ctx = {
          ...mockContext,
          financeSettings: { findFirst: financeFindFirst },
        };
        const queryFn = jest.fn().mockResolvedValue(selected);
        const result = await runWithContext(undefined, undefined, () =>
          applyAuditUpdate.call(
            ctx,
            ctx,
            'FinanceSettings',
            {
              where: { tenant_id: TENANT_ID },
              data,
              select: Object.fromEntries(
                Object.keys(selected).map((k) => [k, true]),
              ),
            },
            queryFn,
          ),
        );
        return { result, written: mockAuditLogCreate.mock.calls };
      };
      const diffOf = (calls: unknown[][]) =>
        (calls[0][0] as { data: Record<string, unknown> }).data;

      it('counter increment lists only the changed field, not unselected columns', async () => {
        const { result, written } = await runSelectUpdate(
          { ...fullBefore, next_workshop_order_number: 6 },
          { next_workshop_order_number: 6 },
          { next_workshop_order_number: { increment: 1 } },
        );
        expect(result).toEqual({ next_workshop_order_number: 6 });
        const data = diffOf(written);
        expect(data.changed_fields).toEqual(['next_workshop_order_number']);
        expect(data.diff).toEqual({
          next_workshop_order_number: { before: 5, after: 6 },
        });
        expect(data.after).toHaveProperty(
          'lock_date',
          '2026-10-31T00:00:00.000Z',
        );
      });

      it('lists both fields when two selected fields really change', async () => {
        const { written } = await runSelectUpdate(
          {
            ...fullBefore,
            next_workshop_order_number: 6,
            workshop_order_prefix: 'AU-',
          },
          { next_workshop_order_number: 6, workshop_order_prefix: 'AU-' },
          {
            next_workshop_order_number: { increment: 1 },
            workshop_order_prefix: 'AU-',
          },
        );
        expect(diffOf(written).changed_fields).toEqual([
          'next_workshop_order_number',
          'workshop_order_prefix',
        ]);
      });

      it.each([
        ['RevenueGroup', 'revenueGroup', 'update'],
        ['Brand', 'brand', 'update'],
      ])(
        'queries Int-keyed %s with the raw id and keeps the write working',
        async (model, delegateName) => {
          const before = { id: 12, name: 'Old', code: 'x' };
          const after = { id: 12, name: 'New', code: 'x' };
          const findFirst = jest
            .fn()
            .mockResolvedValueOnce(before)
            .mockResolvedValueOnce(after);
          const ctx = { ...mockContext, [delegateName]: { findFirst } };
          const queryFn = jest.fn().mockResolvedValue({ name: 'New' });
          await runWithContext(undefined, undefined, () =>
            applyAuditUpdate.call(
              ctx,
              ctx,
              model,
              {
                where: { id: 12 },
                data: { name: 'New' },
                select: { name: true },
              },
              queryFn,
            ),
          );
          expect(findFirst).toHaveBeenLastCalledWith({ where: { id: 12 } });
          expect(diffOf(mockAuditLogCreate.mock.calls).changed_fields).toEqual([
            'name',
          ]);
        },
      );

      it('falls back to the partial row when the re-read throws', async () => {
        const findFirst = jest
          .fn()
          .mockResolvedValueOnce(fullBefore)
          .mockRejectedValueOnce(new Error('validation'));
        const ctx = { ...mockContext, financeSettings: { findFirst } };
        const queryFn = jest
          .fn()
          .mockResolvedValue({ next_workshop_order_number: 6 });
        const result = await runWithContext(undefined, undefined, () =>
          applyAuditUpdate.call(
            ctx,
            ctx,
            'FinanceSettings',
            {
              where: { tenant_id: TENANT_ID },
              data: { next_workshop_order_number: { increment: 1 } },
              select: { next_workshop_order_number: true },
            },
            queryFn,
          ),
        );
        expect(result).toEqual({ next_workshop_order_number: 6 });
        expect(mockAuditLogCreate).toHaveBeenCalledTimes(1);
      });

      it('still logs a real lock_date change in full', async () => {
        const { written } = await runSelectUpdate(
          { ...fullBefore, lock_date: '2026-11-30T00:00:00.000Z' },
          { lock_date: '2026-11-30T00:00:00.000Z' },
          { lock_date: new Date('2026-11-30T00:00:00.000Z') },
        );
        expect(diffOf(written).diff).toEqual({
          lock_date: {
            before: '2026-10-31T00:00:00.000Z',
            after: '2026-11-30T00:00:00.000Z',
          },
        });
      });
    });

    it('captures before and after snapshots, diff, and writes AuditLog for audited models', async () => {
      const beforeRow = {
        id: 'cust-1',
        name: 'Old Customer Name',
        first_name: 'Hans',
        last_name: 'Huber',
        email: 'old@example.com',
        phone: '123456',
      };
      const afterRow = {
        id: 'cust-1',
        name: 'New Customer Name',
        first_name: 'Hans',
        last_name: 'Huber',
        email: 'new@example.com',
        phone: '123456',
      };

      mockModelFindFirst.mockResolvedValue(beforeRow);
      const queryFn = jest.fn().mockResolvedValue(afterRow);

      const result = await runWithContext(
        { userId: 'user-1', email: 'user@example.com', role: 'MANAGER' },
        {
          requestId: 'req-abc',
          source: 'API',
          ip: '192.168.1.1',
          userAgent: 'Chrome/120',
        },
        () =>
          applyAuditUpdate.call(
            mockContext,
            mockContext,
            'Customer',
            {
              where: { id: 'cust-1' },
              data: { name: 'New Customer Name', email: 'new@example.com' },
            },
            queryFn,
          ),
      );

      expect(result).toEqual(afterRow);
      expect(queryFn).toHaveBeenCalledTimes(1);
      expect(mockModelFindFirst).toHaveBeenCalledWith({
        where: { id: 'cust-1' },
      });

      expect(mockAuditLogCreate).toHaveBeenCalledTimes(1);
      const written = (
        mockAuditLogCreate.mock.calls[0] as [{ data: Record<string, unknown> }]
      )[0].data;
      expect(written.actor_user_id).toBe('user-1');
      expect(written).not.toHaveProperty('actor_email');
      expect(mockAuditLogCreate).toHaveBeenCalledWith({
        data: {
          tenant_id: TENANT_ID,
          entity_type: 'Customer',
          entity_id: 'cust-1',
          entity_label: null,
          action: 'UPDATE',
          actor_user_id: 'user-1',
          actor_role: 'MANAGER',
          actor_type: 'USER',
          request_id: 'req-abc',
          source: 'API',
          ip_address: '192.168.1.1',
          user_agent: 'Chrome/120',
          // AUT-2665: personal customer fields keep their name and a marker, never a value.
          before: {
            id: 'cust-1',
            name: '[OMITTED]',
            first_name: '[OMITTED]',
            last_name: '[OMITTED]',
            email: '[OMITTED]',
            phone: '[OMITTED]',
          },
          after: {
            id: 'cust-1',
            name: '[OMITTED]',
            first_name: '[OMITTED]',
            last_name: '[OMITTED]',
            email: '[OMITTED]',
            phone: '[OMITTED]',
          },
          diff: {
            email: { before: '[OMITTED]', after: '[OMITTED]' },
            name: { before: '[OMITTED]', after: '[OMITTED]' },
          },
          changed_fields: ['email', 'name'],
          redacted_fields: [],
        },
      });
    });

    describe('AUT-4526: update with omit', () => {
      const runOmitUpdate = async (
        omit: Record<string, boolean>,
        rows: { before: object; after: object; result: object },
      ) => {
        mockModelFindFirst
          .mockResolvedValueOnce(rows.before)
          .mockResolvedValueOnce(rows.after);
        const result = await runWithContext(undefined, undefined, () =>
          applyAuditUpdate.call(
            mockContext,
            mockContext,
            'Customer',
            {
              where: { id: 'cust-1' },
              data: { counter_collective_billing: true },
              omit,
            },
            jest.fn().mockResolvedValue(rows.result),
          ),
        );
        const [[written]] = mockAuditLogCreate.mock.calls as [
          [{ data: Record<string, unknown> }],
        ];
        return { result, written: written.data };
      };

      it('reads a column the write asks for on both sides', async () => {
        const omit = { counter_collective_billing: false };
        const off = { id: 'cust-1', counter_collective_billing: false };
        const on = { id: 'cust-1', counter_collective_billing: true };
        const { written } = await runOmitUpdate(omit, {
          before: off,
          after: on,
          result: on,
        });

        expect(mockModelFindFirst.mock.calls).toEqual([
          [{ where: { id: 'cust-1' }, omit }],
          [{ where: { id: 'cust-1' }, omit }],
        ]);
        expect(written).toMatchObject({
          before: off,
          after: on,
          changed_fields: ['counter_collective_billing'],
        });
      });

      it('keeps a column the write leaves out in both snapshots', async () => {
        const before = { id: 'cust-1', type: 'PRIVATE', block_level: 'NONE' };
        const after = { ...before, block_level: 'ALL' };
        const { result, written } = await runOmitUpdate(
          { type: true },
          { before, after, result: { id: 'cust-1', block_level: 'ALL' } },
        );

        expect(result).not.toHaveProperty('type');
        expect(mockModelFindFirst.mock.calls).toEqual([
          [{ where: { id: 'cust-1' } }],
          [{ where: { id: 'cust-1' } }],
        ]);
        expect(written).toMatchObject({
          before,
          after,
          changed_fields: ['block_level'],
        });
      });
    });

    it('prefers auditCorrelationId over requestId for audit request_id', async () => {
      const beforeRow = { id: 'cust-2', name: 'Before' };
      const afterRow = { id: 'cust-2', name: 'After' };
      mockModelFindFirst.mockResolvedValue(beforeRow);
      const queryFn = jest.fn().mockResolvedValue(afterRow);

      await runWithContext(
        undefined,
        {
          requestId: 'req-plain',
          auditCorrelationId: '00000000-0000-4000-8000-00000000abcd',
        },
        () =>
          applyAuditUpdate.call(
            mockContext,
            mockContext,
            'Customer',
            { where: { id: 'cust-2' }, data: { name: 'After' } },
            queryFn,
          ),
      );

      expect(mockAuditLogCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          request_id: '00000000-0000-4000-8000-00000000abcd',
        }),
      });
    });

    it('redacts secret fields in before/after snapshots and logs redacted paths', async () => {
      const beforeRow = {
        id: 'vend-1',
        name: 'Vendor A',
        apiKey: 'secret-key-1',
      };
      const afterRow = {
        id: 'vend-1',
        name: 'Vendor A Updated',
        apiKey: 'secret-key-2',
      };

      mockModelFindFirst.mockResolvedValue(beforeRow);
      const queryFn = jest.fn().mockResolvedValue(afterRow);

      await runWithContext(undefined, undefined, () =>
        applyAuditUpdate.call(
          mockContext,
          mockContext,
          'Bay',
          {
            where: { id: 'vend-1' },
            data: { name: 'Vendor A Updated', apiKey: 'secret-key-2' },
          },
          queryFn,
        ),
      );

      expect(mockAuditLogCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            before: {
              id: 'vend-1',
              name: 'Vendor A',
              apiKey: REDACTED_VALUE,
            },
            after: {
              id: 'vend-1',
              name: 'Vendor A Updated',
              apiKey: REDACTED_VALUE,
            },
            diff: {
              name: { before: 'Vendor A', after: 'Vendor A Updated' },
            },
            changed_fields: ['name'],
            redacted_fields: ['apiKey'],
          }),
        }),
      );
    });

    it('omits private Vehicle identity state from persisted audit snapshots', async () => {
      const beforeRow = {
        id: 'vehicle-1',
        vin: 'WVWZZZ1JZXW000001',
        identity_resolution_token: 'token-before',
        identity_resolution_generation: 1,
      };
      const afterRow = {
        id: 'vehicle-1',
        vin: 'WVWZZZ1JZXW000002',
        identity_resolution_token: 'token-after',
        identity_resolution_generation: 2,
      };

      mockModelFindFirst.mockResolvedValue(beforeRow);
      const queryFn = jest.fn().mockResolvedValue(afterRow);

      await runWithContext(undefined, undefined, () =>
        applyAuditUpdate.call(
          mockContext,
          mockContext,
          'Vehicle',
          {
            where: { id: 'vehicle-1' },
            data: {
              vin: 'WVWZZZ1JZXW000002',
              identity_resolution_token: 'token-after',
              identity_resolution_generation: 2,
            },
          },
          queryFn,
        ),
      );

      const auditData = mockAuditLogCreate.mock.calls[0][0].data;
      expect(auditData.before).toEqual({
        id: 'vehicle-1',
        vin: 'WVWZZZ1JZXW000001',
      });
      expect(auditData.after).toEqual({
        id: 'vehicle-1',
        vin: 'WVWZZZ1JZXW000002',
      });
      expect(auditData).toEqual(
        expect.objectContaining({
          redacted_fields: [
            'identity_resolution_generation',
            'identity_resolution_token',
          ],
        }),
      );
    });

    it('stamps SYSTEM actor_type for JOB source or worker role', async () => {
      const row = { id: 'cust-1', name: 'Customer' };
      mockModelFindFirst.mockResolvedValue(row);
      const queryFn = jest.fn().mockResolvedValue({ ...row, name: 'Updated' });

      await runWithContext(
        { userId: 'cloud-tasks-worker', email: '', role: 'worker' },
        { source: 'JOB' },
        () =>
          applyAuditUpdate.call(
            mockContext,
            mockContext,
            'Customer',
            { where: { id: 'cust-1' }, data: { name: 'Updated' } },
            queryFn,
          ),
      );

      expect(mockAuditLogCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            actor_type: 'SYSTEM',
            source: 'JOB',
          }),
        }),
      );
    });

    it('stamps MIGRATION actor_type for SCRIPT source', async () => {
      const row = { id: 'cust-1', name: 'Customer' };
      mockModelFindFirst.mockResolvedValue(row);
      const queryFn = jest.fn().mockResolvedValue({ ...row, name: 'Updated' });

      await runWithContext(
        { userId: 'script-runner', email: '', role: 'ADMIN' },
        { source: 'SCRIPT' },
        () =>
          applyAuditUpdate.call(
            mockContext,
            mockContext,
            'Customer',
            { where: { id: 'cust-1' }, data: { name: 'Updated' } },
            queryFn,
          ),
      );

      expect(mockAuditLogCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            actor_type: 'MIGRATION',
            source: 'SCRIPT',
          }),
        }),
      );
    });

    it('bypasses non-audited models without calling auditLog.create', async () => {
      const queryFn = jest
        .fn()
        .mockResolvedValue({ id: 'tenant-1', name: 'New Tenant' });

      const result = await runWithContext(undefined, undefined, () =>
        applyAuditUpdate.call(
          mockContext,
          mockContext,
          'Tenant',
          { where: { id: 'tenant-1' }, data: { name: 'New Tenant' } },
          queryFn,
        ),
      );

      expect(result).toEqual({ id: 'tenant-1', name: 'New Tenant' });
      expect(queryFn).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
    });

    it('strictly prevents recursive auditing on AuditLog model', async () => {
      const queryFn = jest.fn().mockResolvedValue({ id: 'audit-log-1' });

      await runWithContext(undefined, undefined, () =>
        applyAuditUpdate.call(
          mockContext,
          mockContext,
          'AuditLog',
          { where: { id: 'audit-log-1' }, data: {} },
          queryFn,
        ),
      );

      expect(queryFn).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
    });

    it('throws InternalServerErrorException when tenant context is missing for audited model', async () => {
      const queryFn = jest.fn();

      await expect(
        applyAuditUpdate.call(
          mockContext,
          mockContext,
          'Customer',
          { where: { id: 'cust-1' }, data: { name: 'New' } },
          queryFn,
        ),
      ).rejects.toThrow(InternalServerErrorException);

      expect(queryFn).not.toHaveBeenCalled();
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
    });

    it('does not write AuditLog when business mutation query throws', async () => {
      mockModelFindFirst.mockResolvedValue({ id: 'cust-1', name: 'Customer' });
      const queryFn = jest
        .fn()
        .mockRejectedValue(new Error('DB update failed'));

      await expect(
        runWithContext(undefined, undefined, () =>
          applyAuditUpdate.call(
            mockContext,
            mockContext,
            'Customer',
            { where: { id: 'cust-1' }, data: { name: 'New' } },
            queryFn,
          ),
        ),
      ).rejects.toThrow('DB update failed');

      expect(mockAuditLogCreate).not.toHaveBeenCalled();
    });
  });

  describe('applyAuditDelete', () => {
    it('captures before snapshot, after null, and writes AuditLog with action DELETE', async () => {
      const beforeRow = {
        id: 'cust-1',
        name: 'Deleted Customer',
        phone: '999999',
      };
      mockModelFindFirst.mockResolvedValue(beforeRow);
      const queryFn = jest.fn().mockResolvedValue(beforeRow);

      const result = await runWithContext(
        { userId: 'user-2', email: 'admin@acme.com', role: 'ADMIN' },
        { requestId: 'req-del-1', source: 'API' },
        () =>
          applyAuditDelete.call(
            mockContext,
            mockContext,
            'Customer',
            { where: { id: 'cust-1' } },
            queryFn,
          ),
      );

      expect(result).toEqual(beforeRow);
      expect(queryFn).toHaveBeenCalledTimes(1);
      expect(mockModelFindFirst).toHaveBeenCalledWith({
        where: { id: 'cust-1' },
      });

      expect(mockAuditLogCreate).toHaveBeenCalledWith({
        data: {
          tenant_id: TENANT_ID,
          entity_type: 'Customer',
          entity_id: 'cust-1',
          entity_label: null,
          action: 'DELETE',
          actor_user_id: 'user-2',
          actor_role: 'ADMIN',
          actor_type: 'USER',
          request_id: 'req-del-1',
          source: 'API',
          ip_address: '127.0.0.1',
          user_agent: 'Mozilla/5.0 TestBrowser',
          before: { id: 'cust-1', name: '[OMITTED]', phone: '[OMITTED]' },
          after: null,
          diff: null,
          changed_fields: [],
          redacted_fields: [],
        },
      });
    });

    it('redacts secrets in before snapshot on delete', async () => {
      const beforeRow = {
        id: 'vend-1',
        name: 'Deleted Vendor',
        authorizationHeader: 'Bearer secret-token',
      };
      mockModelFindFirst.mockResolvedValue(beforeRow);
      const queryFn = jest.fn().mockResolvedValue(beforeRow);

      await runWithContext(undefined, undefined, () =>
        applyAuditDelete.call(
          mockContext,
          mockContext,
          'Bay',
          { where: { id: 'vend-1' } },
          queryFn,
        ),
      );

      expect(mockAuditLogCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: 'DELETE',
            before: {
              id: 'vend-1',
              name: 'Deleted Vendor',
              authorizationHeader: REDACTED_VALUE,
            },
            after: null,
            diff: null,
            changed_fields: [],
            redacted_fields: ['authorizationHeader'],
          }),
        }),
      );
    });

    it('still writes a DELETE audit row when changed fields are empty', async () => {
      mockModelFindFirst.mockResolvedValue({ id: 'veh-1', make: 'VW' });
      const queryFn = jest.fn().mockResolvedValue({ id: 'veh-1', make: 'VW' });

      await runWithContext(undefined, undefined, () =>
        applyAuditDelete.call(
          mockContext,
          mockContext,
          'Vehicle',
          { where: { id: 'veh-1' } },
          queryFn,
        ),
      );

      expect(mockAuditLogCreate).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          entity_type: 'Vehicle',
          entity_id: 'veh-1',
          action: 'DELETE',
          changed_fields: [],
        }),
      });
    });

    it('bypasses non-audited models on delete without writing AuditLog', async () => {
      const queryFn = jest.fn().mockResolvedValue({ id: 'tenant-1' });

      await runWithContext(undefined, undefined, () =>
        applyAuditDelete.call(
          mockContext,
          mockContext,
          'Tenant',
          { where: { id: 'tenant-1' } },
          queryFn,
        ),
      );

      expect(queryFn).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
    });

    it('does not write AuditLog when delete query throws', async () => {
      mockModelFindFirst.mockResolvedValue({ id: 'cust-1' });
      const queryFn = jest.fn().mockRejectedValue(new Error('FK constraint'));

      await expect(
        runWithContext(undefined, undefined, () =>
          applyAuditDelete.call(
            mockContext,
            mockContext,
            'Customer',
            { where: { id: 'cust-1' } },
            queryFn,
          ),
        ),
      ).rejects.toThrow('FK constraint');

      expect(mockAuditLogCreate).not.toHaveBeenCalled();
    });
  });

  describe('applyAuditUpdateMany', () => {
    it('preserves atomic status guard updateMany and writes exactly 1 AuditLog per affected row', async () => {
      const beforeRow = { id: 'so-1', status: 'CONFIRMED', total: 100 };
      const afterRow = { id: 'so-1', status: 'IN_PROGRESS', total: 100 };

      mockModelFindMany
        .mockResolvedValueOnce([beforeRow]) // prefetch before
        .mockResolvedValueOnce([afterRow]); // postfetch after

      const queryFn = jest.fn().mockResolvedValue({ count: 1 });

      const result = await runWithContext(
        { userId: 'user-1', email: 'user@example.com', role: 'MANAGER' },
        { requestId: 'req-guard-1', source: 'API' },
        () =>
          applyAuditUpdateMany.call(
            mockContext,
            mockContext,
            'SalesOrder',
            {
              where: { id: 'so-1', status: 'CONFIRMED' },
              data: { status: 'IN_PROGRESS' },
            },
            queryFn,
          ),
      );

      expect(result).toEqual({ count: 1 });
      expect(queryFn).toHaveBeenCalledTimes(1);
      expect(mockModelFindMany).toHaveBeenNthCalledWith(1, {
        where: { id: 'so-1', status: 'CONFIRMED' },
      });
      expect(mockModelFindMany).toHaveBeenNthCalledWith(2, {
        where: { id: { in: ['so-1'] } },
      });

      expect(mockAuditLogCreate).not.toHaveBeenCalled();
      expect(mockAuditLogCreateMany).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreateMany).toHaveBeenCalledWith({
        data: [
          {
            tenant_id: TENANT_ID,
            entity_type: 'SalesOrder',
            entity_id: 'so-1',
            entity_label: null,
            action: 'UPDATE',
            actor_user_id: 'user-1',
            actor_role: 'MANAGER',
            actor_type: 'USER',
            request_id: 'req-guard-1',
            source: 'API',
            ip_address: '127.0.0.1',
            user_agent: 'Mozilla/5.0 TestBrowser',
            before: beforeRow,
            after: afterRow,
            diff: {
              status: { before: 'CONFIRMED', after: 'IN_PROGRESS' },
            },
            changed_fields: ['status'],
            redacted_fields: [],
          },
        ],
      });
    });

    it('AUT-3465: re-reads Int-keyed rows with their raw number ids', async () => {
      mockModelFindMany
        .mockResolvedValueOnce([{ id: 1, is_default: true }])
        .mockResolvedValueOnce([{ id: 1, is_default: false }]);

      await runWithContext(undefined, undefined, () =>
        applyAuditUpdateMany.call(
          mockContext,
          mockContext,
          'RevenueGroup',
          { where: { is_default: true }, data: { is_default: false } },
          jest.fn().mockResolvedValue({ count: 1 }),
        ),
      );

      expect(mockModelFindMany).toHaveBeenNthCalledWith(2, {
        where: { id: { in: [1] } },
      });
      expect(mockAuditLogCreateMany).toHaveBeenCalledWith({
        data: [expect.objectContaining({ entity_id: '1' })],
      });
    });

    it('AUT-905: multi-row updateMany writes one createMany whose entries equal the former per-row audit records, in row order', async () => {
      const beforeRows = [
        { id: 'poi-1', quantity: 2, unitPrice: 10 },
        { id: 'poi-2', quantity: 5, unitPrice: 20 },
      ];
      const afterRows = [
        { id: 'poi-1', quantity: 3, unitPrice: 10 },
        { id: 'poi-2', quantity: 6, unitPrice: 20 },
      ];

      mockModelFindMany
        .mockResolvedValueOnce(beforeRows)
        .mockResolvedValueOnce(afterRows);

      const queryFn = jest.fn().mockResolvedValue({ count: 2 });

      const result = await runWithContext(undefined, undefined, () =>
        applyAuditUpdateMany.call(
          mockContext,
          mockContext,
          'PurchaseOrderItem',
          {
            where: { po_id: 'po-1' },
            data: { status: 'RECEIVED' },
          },
          queryFn,
        ),
      );

      expect(result).toEqual({ count: 2 });
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
      expect(mockAuditLogCreateMany).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreateMany).toHaveBeenCalledWith({
        data: [
          {
            tenant_id: TENANT_ID,
            entity_type: 'PurchaseOrderItem',
            entity_id: 'poi-1',
            entity_label: null,
            action: 'UPDATE',
            actor_user_id: 'user-1',
            actor_role: 'ADMIN',
            actor_type: 'USER',
            request_id: 'req-123',
            source: 'API',
            ip_address: '127.0.0.1',
            user_agent: 'Mozilla/5.0 TestBrowser',
            before: { id: 'poi-1', quantity: 2, unitPrice: 10 },
            after: { id: 'poi-1', quantity: 3, unitPrice: 10 },
            diff: {
              quantity: { before: 2, after: 3 },
            },
            changed_fields: ['quantity'],
            redacted_fields: [],
          },
          {
            tenant_id: TENANT_ID,
            entity_type: 'PurchaseOrderItem',
            entity_id: 'poi-2',
            entity_label: null,
            action: 'UPDATE',
            actor_user_id: 'user-1',
            actor_role: 'ADMIN',
            actor_type: 'USER',
            request_id: 'req-123',
            source: 'API',
            ip_address: '127.0.0.1',
            user_agent: 'Mozilla/5.0 TestBrowser',
            before: { id: 'poi-2', quantity: 5, unitPrice: 20 },
            after: { id: 'poi-2', quantity: 6, unitPrice: 20 },
            diff: {
              quantity: { before: 5, after: 6 },
            },
            changed_fields: ['quantity'],
            redacted_fields: [],
          },
        ],
      });
    });

    it('writes a Vehicle UPDATE audit row when a business field changes', async () => {
      const beforeRow = {
        id: 'veh-1',
        make: 'VW',
        updatedAt: new Date('2020-01-01T00:00:00.000Z'),
        version: 1,
      };
      const afterRow = {
        id: 'veh-1',
        make: 'Audi',
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        version: 2,
      };
      mockModelFindFirst.mockResolvedValue(beforeRow);
      const queryFn = jest.fn().mockResolvedValue(afterRow);

      await runWithContext(undefined, undefined, () =>
        applyAuditUpdate.call(
          mockContext,
          mockContext,
          'Vehicle',
          { where: { id: 'veh-1' }, data: { make: 'Audi' } },
          queryFn,
        ),
      );

      expect(mockAuditLogCreate).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          entity_type: 'Vehicle',
          entity_id: 'veh-1',
          action: 'UPDATE',
          changed_fields: ['make', 'updatedAt', 'version'],
        }),
      });
    });

    it('writes no audit row for an updatedAt-only update', async () => {
      const beforeRow = {
        id: 'veh-1',
        make: 'VW',
        updatedAt: new Date('2020-01-01T00:00:00.000Z'),
      };
      const afterRow = {
        id: 'veh-1',
        make: 'VW',
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };
      mockModelFindFirst.mockResolvedValue(beforeRow);
      const queryFn = jest.fn().mockResolvedValue(afterRow);

      const result = await runWithContext(undefined, undefined, () =>
        applyAuditUpdate.call(
          mockContext,
          mockContext,
          'Vehicle',
          { where: { id: 'veh-1' }, data: { updatedAt: afterRow.updatedAt } },
          queryFn,
        ),
      );

      expect(result).toEqual(afterRow);
      expect(queryFn).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
    });

    it('still audits a WorkshopTask write that only sets line_items_version', async () => {
      const beforeRow = {
        id: 'task-1',
        line_items_version: 1,
        updatedAt: new Date('2020-01-01T00:00:00.000Z'),
      };
      const afterRow = {
        ...beforeRow,
        line_items_version: 2,
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };
      mockModelFindMany
        .mockResolvedValueOnce([beforeRow])
        .mockResolvedValueOnce([afterRow]);
      const queryFn = jest.fn().mockResolvedValue({ count: 1 });

      await runWithContext(undefined, undefined, () =>
        applyAuditUpdateMany.call(
          mockContext,
          mockContext,
          'WorkshopTask',
          {
            where: { id: 'task-1' },
            data: { line_items_version: { increment: 1 } },
          },
          queryFn,
        ),
      );

      expect(mockAuditLogCreateMany).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreateMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            entity_type: 'WorkshopTask',
            entity_id: 'task-1',
            action: 'UPDATE',
          }),
        ],
      });
    });

    it('keeps a line_items_version write in the dry-run preview', async () => {
      const beforeRow = { id: 'task-1', line_items_version: 1 };
      const afterRow = { id: 'task-1', line_items_version: 2 };
      mockModelFindMany
        .mockResolvedValueOnce([beforeRow])
        .mockResolvedValueOnce([afterRow]);
      const collector = new DryRunChangeCollector();

      await DryRunStorage.run({ isDryRun: true, collector }, () =>
        runWithContext(undefined, undefined, () =>
          applyAuditUpdateMany.call(
            mockContext,
            mockContext,
            'WorkshopTask',
            {
              where: { id: 'task-1' },
              data: { line_items_version: { increment: 1 } },
            },
            async () => ({ count: 1 }),
          ),
        ),
      );

      expect(collector.getChanges()).toEqual([
        {
          entity: 'WorkshopTask',
          id: 'task-1',
          op: 'update',
          provisional: false,
        },
      ]);
      expect(mockAuditLogCreateMany).not.toHaveBeenCalled();
    });

    it('still audits a WorkshopEstimateVersion write that sets version', async () => {
      const beforeRow = { id: 'est-1', version: 1 };
      const afterRow = { id: 'est-1', version: 2 };
      mockModelFindFirst.mockResolvedValue(beforeRow);
      mockContext.workshopEstimateVersion = { findFirst: mockModelFindFirst };

      await runWithContext(undefined, undefined, () =>
        applyAuditUpdate.call(
          mockContext,
          mockContext,
          'WorkshopEstimateVersion',
          { where: { id: 'est-1' }, data: { version: 2 } },
          async () => afterRow,
        ),
      );

      expect(mockAuditLogCreate).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          entity_type: 'WorkshopEstimateVersion',
          entity_id: 'est-1',
          action: 'UPDATE',
          changed_fields: ['version'],
        }),
      });
    });

    it('writes no Vehicle UPDATE audit row for a party-write lock', async () => {
      const beforeRow = {
        id: 'veh-1',
        make: 'VW',
        updatedAt: new Date('2020-01-01T00:00:00.000Z'),
      };
      const afterRow = {
        id: 'veh-1',
        make: 'VW',
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };
      mockModelFindMany
        .mockResolvedValueOnce([beforeRow])
        .mockResolvedValueOnce([afterRow]);

      const tx = {
        vehicle: {
          updateMany: (args: {
            where: Record<string, unknown>;
            data: Record<string, unknown>;
          }) =>
            applyAuditUpdateMany.call(
              mockContext,
              mockContext,
              'Vehicle',
              args,
              async () => ({ count: 1 }),
            ),
        },
      };

      await runWithContext(undefined, undefined, () =>
        lockVehicleForPartyWrite(tx as never, TENANT_ID, 'veh-1'),
      );

      expect(mockAuditLogCreate).not.toHaveBeenCalled();
      expect(mockAuditLogCreateMany).not.toHaveBeenCalled();
    });

    it('records no dry-run change for a party-write lock', async () => {
      const row = {
        id: 'veh-1',
        make: 'VW',
        updatedAt: new Date('2020-01-01T00:00:00.000Z'),
      };
      mockModelFindMany.mockResolvedValue([row]);
      const collector = new DryRunChangeCollector();
      const tx = {
        vehicle: {
          updateMany: (args: {
            where: Record<string, unknown>;
            data: Record<string, unknown>;
          }) =>
            applyAuditUpdateMany.call(
              mockContext,
              mockContext,
              'Vehicle',
              args,
              async () => ({ count: 1 }),
            ),
        },
      };

      await DryRunStorage.run({ isDryRun: true, collector }, () =>
        runWithContext(undefined, undefined, () =>
          lockVehicleForPartyWrite(tx as never, TENANT_ID, 'veh-1'),
        ),
      );

      expect(collector.getChanges()).toEqual([]);
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
      expect(mockAuditLogCreateMany).not.toHaveBeenCalled();
    });

    it('writes no Vehicle UPDATE audit row when a business-field write leaves the row unchanged', async () => {
      const beforeRow = {
        id: 'veh-1',
        make: 'VW',
        customer_id: 'cust-1',
        updatedAt: new Date('2020-01-01T00:00:00.000Z'),
      };
      const afterRow = {
        ...beforeRow,
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };
      mockModelFindMany
        .mockResolvedValueOnce([beforeRow])
        .mockResolvedValueOnce([afterRow]);

      await runWithContext(undefined, undefined, () =>
        applyAuditUpdateMany.call(
          mockContext,
          mockContext,
          'Vehicle',
          {
            where: { id: 'veh-1', tenant_id: TENANT_ID },
            data: { customer_id: 'cust-1' },
          },
          async () => ({ count: 1 }),
        ),
      );

      expect(mockAuditLogCreate).not.toHaveBeenCalled();
      expect(mockAuditLogCreateMany).not.toHaveBeenCalled();
    });

    it('reads snapshots from the active transaction so an in-transaction Vehicle change is audited', async () => {
      const beforeRow = {
        id: 'veh-1',
        make: 'VW',
        customer_id: 'cust-old',
        updatedAt: new Date('2020-01-01T00:00:00.000Z'),
      };
      const afterRow = {
        ...beforeRow,
        customer_id: 'cust-new',
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };
      // The client captured at extension definition only sees committed rows.
      mockModelFindMany.mockResolvedValue([beforeRow]);
      const txFindMany = jest
        .fn()
        .mockResolvedValueOnce([beforeRow])
        .mockResolvedValueOnce([afterRow]);
      const txAuditLogCreateMany = jest.fn().mockResolvedValue({ count: 1 });
      const txClient = {
        vehicle: { findFirst: jest.fn(), findMany: txFindMany },
        auditLog: { createMany: txAuditLogCreateMany },
      };

      await runWithContext(undefined, undefined, () =>
        PrismaTransactionContext.run(txClient as never, () =>
          applyAuditUpdateMany.call(
            mockContext,
            mockContext,
            'Vehicle',
            {
              where: { id: 'veh-1', tenant_id: TENANT_ID },
              data: { customer_id: 'cust-new' },
            },
            async () => ({ count: 1 }),
          ),
        ),
      );

      expect(txFindMany).toHaveBeenNthCalledWith(1, {
        where: { id: 'veh-1', tenant_id: TENANT_ID },
      });
      expect(txFindMany).toHaveBeenNthCalledWith(2, {
        where: { id: { in: ['veh-1'] } },
      });
      expect(mockModelFindMany).not.toHaveBeenCalled();
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
      expect(mockAuditLogCreateMany).not.toHaveBeenCalled();
      expect(txAuditLogCreateMany).toHaveBeenCalledTimes(1);
      expect(txAuditLogCreateMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            entity_type: 'Vehicle',
            entity_id: 'veh-1',
            action: 'UPDATE',
            changed_fields: ['customer_id', 'updatedAt'],
          }),
        ],
      });
    });

    it('writes the audit row through the active transaction client', async () => {
      const beforeRow = { id: 'cust-1', name: 'Old Customer' };
      const afterRow = { id: 'cust-1', name: 'New Customer' };
      const txAuditLogCreate = jest
        .fn()
        .mockResolvedValue({ id: 'tx-audit-2' });
      const txClient = {
        customer: {
          findFirst: jest.fn().mockResolvedValue(beforeRow),
          findMany: jest.fn(),
        },
        auditLog: { create: txAuditLogCreate },
      };

      const result = await runWithContext(undefined, undefined, () =>
        PrismaTransactionContext.run(txClient as never, () =>
          applyAuditUpdate.call(
            mockContext,
            mockContext,
            'Customer',
            {
              where: { id: 'cust-1', tenant_id: TENANT_ID },
              data: { name: 'New Customer' },
            },
            async () => afterRow,
          ),
        ),
      );

      expect(result).toEqual(afterRow);
      expect(txAuditLogCreate).toHaveBeenCalledTimes(1);
      expect(txAuditLogCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          entity_type: 'Customer',
          entity_id: 'cust-1',
          action: 'UPDATE',
        }),
      });
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
    });

    it('reads dry-run snapshots from the dry-run transaction and still records a real change', async () => {
      const beforeRow = {
        id: 'veh-1',
        make: 'VW',
        customer_id: 'cust-old',
        updatedAt: new Date('2020-01-01T00:00:00.000Z'),
      };
      const afterRow = {
        ...beforeRow,
        customer_id: 'cust-new',
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      };
      mockModelFindMany.mockResolvedValue([beforeRow]);
      const txFindMany = jest
        .fn()
        .mockResolvedValueOnce([beforeRow])
        .mockResolvedValueOnce([afterRow]);
      const collector = new DryRunChangeCollector();

      await runWithContext(undefined, undefined, () =>
        DryRunStorage.run(
          {
            isDryRun: true,
            tx: { vehicle: { findMany: txFindMany } } as never,
            collector,
          },
          () =>
            applyAuditUpdateMany.call(
              mockContext,
              mockContext,
              'Vehicle',
              {
                where: { id: 'veh-1', tenant_id: TENANT_ID },
                data: { customer_id: 'cust-new' },
              },
              async () => ({ count: 1 }),
            ),
        ),
      );

      expect(mockAuditLogCreate).not.toHaveBeenCalled();
      expect(mockAuditLogCreateMany).not.toHaveBeenCalled();
      expect(collector.getChanges()).toEqual([
        { entity: 'Vehicle', id: 'veh-1', op: 'update', provisional: false },
      ]);
    });

    it('writes 0 audit logs and returns count 0 when no rows match or atomic status guard fails', async () => {
      mockModelFindMany.mockResolvedValue([]);
      const queryFn = jest.fn().mockResolvedValue({ count: 0 });

      const result = await runWithContext(undefined, undefined, () =>
        applyAuditUpdateMany.call(
          mockContext,
          mockContext,
          'SalesOrder',
          {
            where: { id: 'so-1', status: 'CONFIRMED' },
            data: { status: 'IN_PROGRESS' },
          },
          queryFn,
        ),
      );

      expect(result).toEqual({ count: 0 });
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
      expect(mockAuditLogCreateMany).not.toHaveBeenCalled();
    });

    it('redacts secrets in multi-row updateMany snapshots', async () => {
      const beforeRows = [
        { id: 'vend-1', apiKey: 'key-1', name: 'Vendor 1' },
        { id: 'vend-2', apiKey: 'key-2', name: 'Vendor 2' },
      ];
      const afterRows = [
        { id: 'vend-1', apiKey: 'key-1-new', name: 'Vendor 1 Updated' },
        { id: 'vend-2', apiKey: 'key-2-new', name: 'Vendor 2 Updated' },
      ];

      mockModelFindMany
        .mockResolvedValueOnce(beforeRows)
        .mockResolvedValueOnce(afterRows);

      const queryFn = jest.fn().mockResolvedValue({ count: 2 });

      await runWithContext(undefined, undefined, () =>
        applyAuditUpdateMany.call(
          mockContext,
          mockContext,
          'Bay',
          { where: {}, data: { active: true } },
          queryFn,
        ),
      );

      expect(mockAuditLogCreateMany).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreateMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            before: { id: 'vend-1', apiKey: REDACTED_VALUE, name: 'Vendor 1' },
            after: {
              id: 'vend-1',
              apiKey: REDACTED_VALUE,
              name: 'Vendor 1 Updated',
            },
            redacted_fields: ['apiKey'],
          }),
          expect.objectContaining({
            before: { id: 'vend-2', apiKey: REDACTED_VALUE, name: 'Vendor 2' },
            after: {
              id: 'vend-2',
              apiKey: REDACTED_VALUE,
              name: 'Vendor 2 Updated',
            },
            redacted_fields: ['apiKey'],
          }),
        ],
      });
    });

    it('bypasses non-audited models without writing audit logs in updateMany', async () => {
      const queryFn = jest.fn().mockResolvedValue({ count: 5 });

      const result = await runWithContext(undefined, undefined, () =>
        applyAuditUpdateMany.call(
          mockContext,
          mockContext,
          'Tenant',
          { where: {}, data: {} },
          queryFn,
        ),
      );

      expect(result).toEqual({ count: 5 });
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
      expect(mockAuditLogCreateMany).not.toHaveBeenCalled();
    });

    it('throws InternalServerErrorException when tenant context is missing on updateMany', async () => {
      const queryFn = jest.fn();

      await expect(
        applyAuditUpdateMany.call(
          mockContext,
          mockContext,
          'Customer',
          { where: {}, data: {} },
          queryFn,
        ),
      ).rejects.toThrow(InternalServerErrorException);

      expect(queryFn).not.toHaveBeenCalled();
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
      expect(mockAuditLogCreateMany).not.toHaveBeenCalled();
    });
  });

  describe('applyAuditDeleteMany', () => {
    it('AUT-905: deleteMany writes one createMany with a DELETE audit record per deleted row, in row order (never an aggregate record)', async () => {
      const beforeRows = [
        { id: 'poi-1', quantity: 2, item_name: 'Filter' },
        { id: 'poi-2', quantity: 4, item_name: 'Gasket' },
      ];

      mockModelFindMany.mockResolvedValue(beforeRows);
      const queryFn = jest.fn().mockResolvedValue({ count: 2 });

      const result = await runWithContext(
        { userId: 'user-del', email: 'del@acme.com', role: 'ADMIN' },
        { requestId: 'req-del-many', source: 'API' },
        () =>
          applyAuditDeleteMany.call(
            mockContext,
            mockContext,
            'PurchaseOrderItem',
            { where: { po_id: 'po-1' } },
            queryFn,
          ),
      );

      expect(result).toEqual({ count: 2 });
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
      expect(mockAuditLogCreateMany).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreateMany).toHaveBeenCalledWith({
        data: [
          {
            tenant_id: TENANT_ID,
            entity_type: 'PurchaseOrderItem',
            entity_id: 'poi-1',
            entity_label: null,
            action: 'DELETE',
            actor_user_id: 'user-del',
            actor_role: 'ADMIN',
            actor_type: 'USER',
            request_id: 'req-del-many',
            source: 'API',
            ip_address: '127.0.0.1',
            user_agent: 'Mozilla/5.0 TestBrowser',
            before: beforeRows[0],
            after: null,
            diff: null,
            changed_fields: [],
            redacted_fields: [],
          },
          {
            tenant_id: TENANT_ID,
            entity_type: 'PurchaseOrderItem',
            entity_id: 'poi-2',
            entity_label: null,
            action: 'DELETE',
            actor_user_id: 'user-del',
            actor_role: 'ADMIN',
            actor_type: 'USER',
            request_id: 'req-del-many',
            source: 'API',
            ip_address: '127.0.0.1',
            user_agent: 'Mozilla/5.0 TestBrowser',
            before: beforeRows[1],
            after: null,
            diff: null,
            changed_fields: [],
            redacted_fields: [],
          },
        ],
      });
    });

    it('writes 0 audit logs when deleteMany affects 0 rows', async () => {
      mockModelFindMany.mockResolvedValue([]);
      const queryFn = jest.fn().mockResolvedValue({ count: 0 });

      const result = await runWithContext(undefined, undefined, () =>
        applyAuditDeleteMany.call(
          mockContext,
          mockContext,
          'Customer',
          { where: { id: 'non-existent' } },
          queryFn,
        ),
      );

      expect(result).toEqual({ count: 0 });
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
      expect(mockAuditLogCreateMany).not.toHaveBeenCalled();
    });

    it('redacts secrets in deleteMany before snapshots', async () => {
      const beforeRows = [
        { id: 'vend-1', apiKey: 'secret-1', name: 'Vendor 1' },
      ];
      mockModelFindMany.mockResolvedValue(beforeRows);
      const queryFn = jest.fn().mockResolvedValue({ count: 1 });

      await runWithContext(undefined, undefined, () =>
        applyAuditDeleteMany.call(
          mockContext,
          mockContext,
          'Bay',
          { where: { id: 'vend-1' } },
          queryFn,
        ),
      );

      expect(mockAuditLogCreateMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            action: 'DELETE',
            before: { id: 'vend-1', apiKey: REDACTED_VALUE, name: 'Vendor 1' },
            redacted_fields: ['apiKey'],
          }),
        ],
      });
    });

    it('bypasses non-audited models on deleteMany without writing audit logs', async () => {
      const queryFn = jest.fn().mockResolvedValue({ count: 3 });

      const result = await runWithContext(undefined, undefined, () =>
        applyAuditDeleteMany.call(
          mockContext,
          mockContext,
          'Tenant',
          { where: {} },
          queryFn,
        ),
      );

      expect(result).toEqual({ count: 3 });
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
      expect(mockAuditLogCreateMany).not.toHaveBeenCalled();
    });

    it('throws InternalServerErrorException when tenant context is missing on deleteMany', async () => {
      const queryFn = jest.fn();

      await expect(
        applyAuditDeleteMany.call(
          mockContext,
          mockContext,
          'Customer',
          { where: {} },
          queryFn,
        ),
      ).rejects.toThrow(InternalServerErrorException);

      expect(queryFn).not.toHaveBeenCalled();
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
      expect(mockAuditLogCreateMany).not.toHaveBeenCalled();
    });
  });

  type AuditHookParams = {
    model: string;
    args: Record<string, unknown>;
    query: (args: Record<string, unknown>) => Promise<unknown>;
  };

  function createAuditTestClient(baseClient: Record<string, unknown>) {
    let allModelsHooks: Record<
      string,
      ((params: AuditHookParams) => Promise<unknown>) | undefined
    > = {};
    const proxyClient: Record<string, unknown> = {
      ...baseClient,
      $extends: (def: {
        query: {
          $allModels: Record<
            string,
            ((params: AuditHookParams) => Promise<unknown>) | undefined
          >;
        };
      }) => {
        allModelsHooks = def.query.$allModels;
        return proxyClient;
      },
    };
    const extFactory = createAuditExtension() as unknown as (
      client: Record<string, unknown>,
    ) => unknown;
    extFactory(proxyClient);

    const invokeOp = (
      model: string,
      operation: 'update' | 'delete' | 'upsert' | 'updateMany' | 'deleteMany',
      args: Record<string, unknown>,
      baseQuery: (a: Record<string, unknown>) => Promise<unknown>,
    ): Promise<unknown> => {
      const hook = allModelsHooks[operation];
      if (typeof hook === 'function') {
        return hook.call(proxyClient, { model, args, query: baseQuery });
      }
      return baseQuery(args);
    };

    return { invokeOp };
  }

  describe('upsert auditing via createAuditExtension', () => {
    it('AUT-1009 scenario 1: writes one UPDATE audit entry with diff when FinanceSettings is upserted with a change', async () => {
      const beforeRow = {
        id: 'fs-1',
        tenant_id: TENANT_ID,
        lock_date: null,
        invoice_prefix: 'RE-2026-',
      };
      const afterRow = {
        id: 'fs-1',
        tenant_id: TENANT_ID,
        lock_date: '2026-10-31T00:00:00.000Z',
        invoice_prefix: 'RE-2026-',
      };
      const financeFindFirst = jest.fn().mockResolvedValue(beforeRow);
      const contextWithFinance = {
        ...mockContext,
        financeSettings: { findFirst: financeFindFirst },
      };
      const { invokeOp } = createAuditTestClient(contextWithFinance);
      const queryFn = jest.fn().mockResolvedValue(afterRow);

      const result = await runWithContext(undefined, undefined, () =>
        invokeOp(
          'FinanceSettings',
          'upsert',
          {
            where: { tenant_id: TENANT_ID },
            update: { lock_date: new Date('2026-10-31T00:00:00.000Z') },
            create: { tenant_id: TENANT_ID, invoice_prefix: 'RE-2026-' },
          },
          queryFn,
        ),
      );

      expect(result).toEqual(afterRow);
      expect(mockAuditLogCreate).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: TENANT_ID,
          entity_type: 'FinanceSettings',
          entity_id: 'fs-1',
          action: 'UPDATE',
          before: beforeRow,
          after: afterRow,
          diff: {
            lock_date: {
              before: null,
              after: '2026-10-31T00:00:00.000Z',
            },
          },
          changed_fields: ['lock_date'],
        }),
      });
    });

    it('AUT-1009 scenario 2: writes no audit entry when FinanceSettings.getSettings upserts with update: {} on an existing row', async () => {
      const existingRow = {
        id: 'fs-1',
        tenant_id: TENANT_ID,
        invoice_prefix: 'RE-2026-',
      };
      const contextWithFinance = {
        ...mockContext,
        financeSettings: {
          findFirst: jest.fn().mockResolvedValue(existingRow),
        },
      };
      const { invokeOp } = createAuditTestClient(contextWithFinance);
      const queryFn = jest.fn().mockResolvedValue(existingRow);

      const result = await runWithContext(undefined, undefined, () =>
        invokeOp(
          'FinanceSettings',
          'upsert',
          {
            where: { tenant_id: TENANT_ID },
            update: {},
            create: { tenant_id: TENANT_ID, invoice_prefix: 'RE-2026-' },
          },
          queryFn,
        ),
      );

      expect(result).toEqual(existingRow);
      expect(queryFn).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
    });

    it('AUT-1009 scenario 3: writes one CREATE audit entry when upsert creates a new row', async () => {
      const createdRow = {
        id: 'brand-1',
        tenant_id: TENANT_ID,
        name: 'Audi',
      };
      const contextWithBrand = {
        ...mockContext,
        brand: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
      };
      const { invokeOp } = createAuditTestClient(contextWithBrand);
      const queryFn = jest.fn().mockResolvedValue(createdRow);

      const result = await runWithContext(undefined, undefined, () =>
        invokeOp(
          'Brand',
          'upsert',
          {
            where: { tenant_id_name: { tenant_id: TENANT_ID, name: 'Audi' } },
            update: {},
            create: { tenant_id: TENANT_ID, name: 'Audi' },
          },
          queryFn,
        ),
      );

      expect(result).toEqual(createdRow);
      expect(mockAuditLogCreate).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: TENANT_ID,
          entity_type: 'Brand',
          entity_id: 'brand-1',
          action: 'CREATE',
          before: null,
          after: createdRow,
          diff: null,
          changed_fields: [],
          redacted_fields: [],
        }),
      });
    });

    it('writes an UPDATE entry with empty before image when upsert pre-image findFirst throws (beforeRaw is undefined)', async () => {
      const afterRow = {
        id: 'brand-2',
        tenant_id: TENANT_ID,
        name: 'BMW',
      };
      const contextWithBrand = {
        ...mockContext,
        brand: {
          findFirst: jest.fn().mockRejectedValue(new Error('Unknown argument')),
        },
      };
      const { invokeOp } = createAuditTestClient(contextWithBrand);
      const queryFn = jest.fn().mockResolvedValue(afterRow);

      const result = await runWithContext(undefined, undefined, () =>
        invokeOp(
          'Brand',
          'upsert',
          {
            where: { tenant_id_name: { tenant_id: TENANT_ID, name: 'BMW' } },
            update: { name: 'BMW' },
            create: { tenant_id: TENANT_ID, name: 'BMW' },
          },
          queryFn,
        ),
      );

      expect(result).toEqual(afterRow);
      expect(mockAuditLogCreate).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: TENANT_ID,
          entity_type: 'Brand',
          entity_id: 'brand-2',
          action: 'UPDATE',
          before: {},
          after: afterRow,
        }),
      });
    });

    it('records create in dry-run collector when upsert creates a new row', async () => {
      const createdRow = {
        id: 'brand-dry-1',
        tenant_id: TENANT_ID,
        name: 'BMW',
      };
      const collector = new DryRunChangeCollector();
      const contextWithBrand = {
        ...mockContext,
        brand: { findFirst: jest.fn().mockResolvedValue(null) },
      };
      const { invokeOp } = createAuditTestClient(contextWithBrand);

      await DryRunStorage.run({ isDryRun: true, collector }, () =>
        runWithContext(undefined, undefined, () =>
          invokeOp(
            'Brand',
            'upsert',
            {
              where: { tenant_id_name: { tenant_id: TENANT_ID, name: 'BMW' } },
              update: {},
              create: { tenant_id: TENANT_ID, name: 'BMW' },
            },
            async () => createdRow,
          ),
        ),
      );

      expect(mockAuditLogCreate).not.toHaveBeenCalled();
      expect(collector.getChanges()).toEqual([
        { entity: 'Brand', id: 'brand-dry-1', op: 'create', provisional: true },
      ]);
    });

    it('bypasses non-audited models on upsert without writing AuditLog', async () => {
      const { invokeOp } = createAuditTestClient(mockContext);
      const queryFn = jest.fn().mockResolvedValue({ id: 'tenant-1' });

      const result = await runWithContext(undefined, undefined, () =>
        invokeOp(
          'Tenant',
          'upsert',
          { where: { id: 'tenant-1' }, update: {}, create: { name: 'T' } },
          queryFn,
        ),
      );

      expect(result).toEqual({ id: 'tenant-1' });
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
    });

    it('throws InternalServerErrorException when tenant context is missing on upsert', async () => {
      const { invokeOp } = createAuditTestClient(mockContext);
      const queryFn = jest.fn();

      await expect(
        invokeOp(
          'Brand',
          'upsert',
          { where: { id: 'brand-1' }, update: {}, create: { name: 'Audi' } },
          queryFn,
        ),
      ).rejects.toThrow(InternalServerErrorException);

      expect(queryFn).not.toHaveBeenCalled();
      expect(mockAuditLogCreate).not.toHaveBeenCalled();
    });
  });

  describe('atomicity and transaction wrapping (AUT-1009)', () => {
    it.each([
      ['update', { where: { id: 'cust-1' }, data: { name: 'After' } }],
      ['delete', { where: { id: 'cust-1' } }],
      [
        'upsert',
        {
          where: { id: 'cust-1' },
          update: { name: 'After' },
          create: { name: 'After' },
        },
      ],
      ['updateMany', { where: { id: 'cust-1' }, data: { name: 'After' } }],
      ['deleteMany', { where: { id: 'cust-1' } }],
    ] as const)(
      'scenario 4 (%s): wraps write + audit insert in $transaction outside a transaction and rolls back when audit insert fails',
      async (operation, args) => {
        const beforeRow = { id: 'cust-1', name: 'Before' };
        const afterRow = { id: 'cust-1', name: 'After' };
        const committedWrites: string[] = [];
        const txStagedWrites: string[] = [];

        const txCustomerDelegate = {
          findFirst: jest.fn().mockResolvedValue(beforeRow),
          findMany: jest
            .fn()
            .mockResolvedValueOnce([beforeRow])
            .mockResolvedValueOnce([afterRow]),
          update: jest.fn().mockImplementation(async () => {
            txStagedWrites.push('update');
            return afterRow;
          }),
          delete: jest.fn().mockImplementation(async () => {
            txStagedWrites.push('delete');
            return beforeRow;
          }),
          upsert: jest.fn().mockImplementation(async () => {
            txStagedWrites.push('upsert');
            return afterRow;
          }),
          updateMany: jest.fn().mockImplementation(async () => {
            txStagedWrites.push('updateMany');
            return { count: 1 };
          }),
          deleteMany: jest.fn().mockImplementation(async () => {
            txStagedWrites.push('deleteMany');
            return { count: 1 };
          }),
        };

        const txClient = {
          customer: txCustomerDelegate,
          auditLog: {
            create: jest
              .fn()
              .mockRejectedValue(new Error('audit insert failed')),
            createMany: jest
              .fn()
              .mockRejectedValue(new Error('audit insert failed')),
          },
        };

        const txFn = jest.fn(
          async (cb: (tx: typeof txClient) => Promise<unknown>) => {
            try {
              const res = await cb(txClient);
              committedWrites.push(...txStagedWrites);
              return res;
            } catch (err) {
              txStagedWrites.length = 0;
              throw err;
            }
          },
        );

        const outerCtx = {
          ...mockContext,
          customer: {
            findFirst: jest.fn().mockResolvedValue(beforeRow),
            findMany: jest
              .fn()
              .mockResolvedValueOnce([beforeRow])
              .mockResolvedValueOnce([afterRow]),
          },
          auditLog: {
            create: jest
              .fn()
              .mockRejectedValue(new Error('audit insert failed')),
            createMany: jest
              .fn()
              .mockRejectedValue(new Error('audit insert failed')),
          },
          $transaction: txFn,
        };
        const { invokeOp } = createAuditTestClient(outerCtx);
        const outerQueryFn = jest.fn().mockImplementation(async () => {
          committedWrites.push('outer-non-tx');
          return operation === 'updateMany' || operation === 'deleteMany'
            ? { count: 1 }
            : afterRow;
        });

        await expect(
          runWithContext(undefined, undefined, () =>
            invokeOp('Customer', operation, args, outerQueryFn),
          ),
        ).rejects.toThrow('audit insert failed');

        expect(committedWrites).toEqual([]);
        expect(txFn).toHaveBeenCalledTimes(1);
        expect(outerQueryFn).not.toHaveBeenCalled();
        expect(txCustomerDelegate[operation]).toHaveBeenCalledTimes(1);
      },
    );

    it.each([
      ['update', { where: { id: 'cust-1' }, data: { name: 'After' } }],
      ['delete', { where: { id: 'cust-1' } }],
      [
        'upsert',
        {
          where: { id: 'cust-1' },
          update: { name: 'After' },
          create: { name: 'After' },
        },
      ],
      ['updateMany', { where: { id: 'cust-1' }, data: { name: 'After' } }],
      ['deleteMany', { where: { id: 'cust-1' } }],
    ] as const)(
      'scenario 5 (%s): does not open a nested transaction when already inside PrismaTransactionContext',
      async (operation, args) => {
        const beforeRow = { id: 'cust-1', name: 'Before' };
        const afterRow = { id: 'cust-1', name: 'After' };
        const txAuditCreate = jest.fn().mockResolvedValue({ id: 'audit-1' });
        const txAuditCreateMany = jest.fn().mockResolvedValue({ count: 1 });
        const txClient = {
          customer: {
            findFirst: jest.fn().mockResolvedValue(beforeRow),
            findMany: jest
              .fn()
              .mockResolvedValueOnce([beforeRow])
              .mockResolvedValueOnce([afterRow]),
          },
          auditLog: {
            create: txAuditCreate,
            createMany: txAuditCreateMany,
          },
        };
        const outerTxFn = jest.fn();
        const outerCtx = {
          ...mockContext,
          $transaction: outerTxFn,
        };
        const { invokeOp } = createAuditTestClient(outerCtx);
        const queryFn = jest
          .fn()
          .mockResolvedValue(
            operation === 'updateMany' || operation === 'deleteMany'
              ? { count: 1 }
              : afterRow,
          );

        await runWithContext(undefined, undefined, () =>
          PrismaTransactionContext.run(txClient as never, () =>
            invokeOp('Customer', operation, args, queryFn),
          ),
        );

        expect(outerTxFn).not.toHaveBeenCalled();
        expect(queryFn).toHaveBeenCalledTimes(1);
      },
    );

    it('awaits auditLog.createMany chunks sequentially inside a batch transaction (> 500 rows)', async () => {
      const totalRows = 505;
      const beforeRows = Array.from({ length: totalRows }, (_, i) => ({
        id: `cust-${i}`,
        name: `Before-${i}`,
      }));
      const afterRows = Array.from({ length: totalRows }, (_, i) => ({
        id: `cust-${i}`,
        name: `After-${i}`,
      }));

      let inFlightCreateMany = 0;
      let maxConcurrentCreateMany = 0;
      const chunkSizes: number[] = [];

      const txClient = {
        customer: {
          findMany: jest
            .fn()
            .mockResolvedValueOnce(beforeRows)
            .mockResolvedValueOnce(afterRows),
          updateMany: jest.fn().mockResolvedValue({ count: totalRows }),
        },
        auditLog: {
          createMany: jest
            .fn()
            .mockImplementation(async (args: { data: unknown[] }) => {
              inFlightCreateMany += 1;
              maxConcurrentCreateMany = Math.max(
                maxConcurrentCreateMany,
                inFlightCreateMany,
              );
              chunkSizes.push(args.data.length);
              await Promise.resolve();
              inFlightCreateMany -= 1;
              return { count: args.data.length };
            }),
        },
      };

      const outerCtx = {
        ...mockContext,
        $transaction: jest.fn(
          async (cb: (tx: typeof txClient) => Promise<unknown>) => cb(txClient),
        ),
      };
      const { invokeOp } = createAuditTestClient(outerCtx);

      await runWithContext(undefined, undefined, () =>
        invokeOp(
          'Customer',
          'updateMany',
          { where: { tenant_id: TENANT_ID }, data: { name: 'After' } },
          jest.fn(),
        ),
      );

      expect(chunkSizes).toEqual([500, 5]);
      expect(maxConcurrentCreateMany).toBe(1);
    });

    it('does not open a nested transaction when inside PrismaTransactionContext.runInBatch', async () => {
      const beforeRow = { id: 'cust-1', name: 'Before' };
      const afterRow = { id: 'cust-1', name: 'After' };
      mockModelFindFirst.mockResolvedValue(beforeRow);
      const outerTxFn = jest.fn();
      const outerCtx = {
        ...mockContext,
        $transaction: outerTxFn,
      };
      const queryFn = jest.fn().mockResolvedValue(afterRow);

      await runWithContext(undefined, undefined, () =>
        PrismaTransactionContext.runInBatch(() =>
          applyAuditUpdate.call(
            outerCtx,
            outerCtx,
            'Customer',
            { where: { id: 'cust-1' }, data: { name: 'After' } },
            queryFn,
          ),
        ),
      );

      expect(outerTxFn).not.toHaveBeenCalled();
      expect(queryFn).toHaveBeenCalledTimes(1);
      expect(mockAuditLogCreate).toHaveBeenCalledTimes(1);
    });

    it('defers dashboard realtime emits until the audit transaction commits and suppresses them on rollback', async () => {
      const beforeRow = { id: 'cust-1', name: 'Before' };
      const afterRow = { id: 'cust-1', name: 'After' };
      const emitEntityUpdated = jest.fn();
      let emittedBeforeAuditInsert = false;

      const makeClient = (shouldFailAudit: boolean) => {
        const txClient = {
          customer: {
            findFirst: jest.fn().mockResolvedValue(beforeRow),
            update: jest.fn().mockImplementation(async () => {
              emitRealtimeForOperation(
                { emitEntityUpdated },
                'Customer',
                'update',
                afterRow,
              );
              return afterRow;
            }),
          },
          auditLog: {
            create: jest.fn().mockImplementation(async () => {
              emittedBeforeAuditInsert =
                emitEntityUpdated.mock.calls.length > 0;
              if (shouldFailAudit) {
                throw new Error('audit insert failed');
              }
              return { id: 'audit-1' };
            }),
          },
        };

        return {
          ...mockContext,
          $transaction: jest.fn(
            async (cb: (tx: typeof txClient) => Promise<unknown>) =>
              cb(txClient),
          ),
        };
      };

      await expect(
        runWithContext(undefined, undefined, () =>
          applyAuditUpdate.call(
            makeClient(true),
            makeClient(true),
            'Customer',
            { where: { id: 'cust-1' }, data: { name: 'After' } },
            jest.fn(),
          ),
        ),
      ).rejects.toThrow('audit insert failed');
      expect(emitEntityUpdated).not.toHaveBeenCalled();

      const commitClient = makeClient(false);
      await runWithContext(undefined, undefined, () =>
        applyAuditUpdate.call(
          commitClient,
          commitClient,
          'Customer',
          { where: { id: 'cust-1' }, data: { name: 'After' } },
          jest.fn(),
        ),
      );
      expect(emittedBeforeAuditInsert).toBe(false);
      expect(emitEntityUpdated).toHaveBeenCalledTimes(1);
      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'CUSTOMER',
        action: 'UPDATED',
        entityId: 'cust-1',
      });
    });

    it('schedules vehicle media purge on vehicle delete and flushes only after audit transaction commits', async () => {
      const deleteVehicleMediaPrefix = jest.fn().mockResolvedValue(undefined);
      const storage: VehicleMediaStorage = {
        resolveBucket: () => 'b',
        objectPrefix: () => 'p/',
        readObject: jest.fn(),
        storeProcessedObject: async () => 'k',
        deleteObjects: async () => undefined,
        deleteVehicleMediaPrefix,
        deleteTenantVehicleMediaPrefix: jest.fn(),
      };
      const previousStorage = getVehicleMediaPurgeStorage();
      registerVehicleMediaPurgeStorage(storage);

      try {
        const beforeVehicle = {
          id: 'veh-1',
          tenant_id: TENANT_ID,
          vin: 'VIN123',
        };
        let purgedBeforeAuditInsert = false;

        const makeClient = (shouldFailAudit: boolean) => {
          const txClient = {
            vehicle: {
              findFirst: jest.fn().mockResolvedValue(beforeVehicle),
              delete: jest.fn().mockImplementation(async () => {
                await scheduleVehicleMediaPrefixPurges([
                  { id: 'veh-1', tenant_id: TENANT_ID },
                ]);
                return beforeVehicle;
              }),
            },
            auditLog: {
              create: jest.fn().mockImplementation(async () => {
                purgedBeforeAuditInsert =
                  deleteVehicleMediaPrefix.mock.calls.length > 0;
                if (shouldFailAudit) {
                  throw new Error('audit insert failed');
                }
                return { id: 'audit-1' };
              }),
            },
          };

          return {
            ...mockContext,
            $transaction: jest.fn(
              async (cb: (tx: typeof txClient) => Promise<unknown>) =>
                cb(txClient),
            ),
          };
        };

        await expect(
          runWithContext(undefined, undefined, () =>
            applyAuditDelete.call(
              makeClient(true),
              makeClient(true),
              'Vehicle',
              { where: { id: 'veh-1' } },
              jest.fn(),
            ),
          ),
        ).rejects.toThrow('audit insert failed');
        expect(deleteVehicleMediaPrefix).not.toHaveBeenCalled();

        const commitClient = makeClient(false);
        await runWithContext(undefined, undefined, () =>
          applyAuditDelete.call(
            commitClient,
            commitClient,
            'Vehicle',
            { where: { id: 'veh-1' } },
            jest.fn(),
          ),
        );
        expect(purgedBeforeAuditInsert).toBe(false);
        expect(deleteVehicleMediaPrefix).toHaveBeenCalledTimes(1);
        expect(deleteVehicleMediaPrefix).toHaveBeenCalledWith({
          tenantId: TENANT_ID,
          vehicleId: 'veh-1',
        });
      } finally {
        registerVehicleMediaPurgeStorage(
          previousStorage as VehicleMediaStorage,
        );
      }
    });

    it.each([
      [
        'update',
        applyAuditUpdate,
        { where: { id: 'other-tenant-cust' }, data: { name: 'Hacked' } },
      ],
      [
        'updateMany',
        applyAuditUpdateMany,
        {
          where: { id: 'other-tenant-cust' },
          data: { tenant_id: 'other-tenant' },
        },
      ],
    ] as const)(
      'propagates cross-tenant %s rejection from the extended tx client without writing an audit log',
      async (operation, handler, args) => {
        const txAuditCreate = jest.fn();
        const txAuditCreateMany = jest.fn();
        const txClient = {
          customer: {
            findFirst: jest.fn().mockResolvedValue(null),
            findMany: jest.fn().mockResolvedValue([]),
            [operation]: jest
              .fn()
              .mockRejectedValue(
                new NotFoundException(
                  '[TenantIsolation] Customer record not found for current tenant.',
                ),
              ),
          },
          auditLog: {
            create: txAuditCreate,
            createMany: txAuditCreateMany,
          },
        };

        const extendedClient = {
          ...mockContext,
          $transaction: jest.fn(
            async (cb: (tx: typeof txClient) => Promise<unknown>) =>
              cb(txClient),
          ),
        };

        await expect(
          runWithContext(undefined, undefined, () =>
            handler.call(
              extendedClient,
              extendedClient,
              'Customer',
              args,
              jest.fn(),
            ),
          ),
        ).rejects.toThrow(NotFoundException);

        expect(txAuditCreate).not.toHaveBeenCalled();
        expect(txAuditCreateMany).not.toHaveBeenCalled();
      },
    );
  });

  describe('createAuditExtension', () => {
    it('defines prisma extension', () => {
      const ext = createAuditExtension();
      expect(ext).toBeDefined();
    });

    it('opens $transaction on the extended client passed to createAuditExtension', async () => {
      const beforeRow = { id: 'cust-1', name: 'Before' };
      const afterRow = { id: 'cust-1', name: 'After' };
      const txCustomerUpdate = jest.fn().mockResolvedValue(afterRow);
      const txAuditCreate = jest.fn().mockResolvedValue({ id: 'audit-1' });
      const txClient = {
        customer: {
          findFirst: jest.fn().mockResolvedValue(beforeRow),
          update: txCustomerUpdate,
        },
        auditLog: { create: txAuditCreate },
      };

      const capturedHooks: Record<
        string,
        Record<string, (p: any) => Promise<unknown>>
      > = {};
      interface FakeExtendedClient {
        $transaction: jest.Mock;
        $extends: jest.Mock<
          FakeExtendedClient,
          [
            {
              query: {
                $allModels: Record<string, (p: any) => Promise<unknown>>;
              };
            },
          ]
        >;
      }
      const fakeExtendedClient: FakeExtendedClient = {
        $transaction: jest.fn(
          async (cb: (tx: typeof txClient) => Promise<unknown>) => cb(txClient),
        ),
        $extends: jest.fn(
          (def: {
            query: { $allModels: Record<string, (p: any) => Promise<unknown>> };
          }): FakeExtendedClient => {
            capturedHooks.$allModels = def.query.$allModels;
            return fakeExtendedClient;
          },
        ),
      };

      const extFactory = createAuditExtension() as unknown as (
        client: typeof fakeExtendedClient,
      ) => unknown;
      extFactory(fakeExtendedClient);

      await runWithContext(undefined, undefined, () =>
        capturedHooks.$allModels.update.call(fakeExtendedClient, {
          model: 'Customer',
          args: { where: { id: 'cust-1' }, data: { name: 'After' } },
          query: jest.fn(),
        }),
      );

      expect(fakeExtendedClient.$transaction).toHaveBeenCalledTimes(1);
      expect(txCustomerUpdate).toHaveBeenCalledTimes(1);
      expect(txAuditCreate).toHaveBeenCalledTimes(1);
    });
  });

  describe('AUDITED_MODELS', () => {
    it('includes core tenant ERP models and excludes internal models', () => {
      expect(AUDITED_MODELS.has('Customer')).toBe(true);
      expect(AUDITED_MODELS.has('TenantMember')).toBe(true);
      expect(AUDITED_MODELS.has('Vendor')).toBe(true);
      expect(AUDITED_MODELS.has('Vehicle')).toBe(true);
      expect(AUDITED_MODELS.has('CatalogItem')).toBe(true);
      expect(AUDITED_MODELS.has('PurchaseOrder')).toBe(true);
      expect(AUDITED_MODELS.has('PurchaseInvoice')).toBe(true);
      expect(AUDITED_MODELS.has('PurchaseInvoiceLine')).toBe(true);
      expect(AUDITED_MODELS.has('SalesOrder')).toBe(true);
      expect(AUDITED_MODELS.has('Invoice')).toBe(true);
      expect(AUDITED_MODELS.has('WorkshopOrder')).toBe(true);
      expect(AUDITED_MODELS.has('WorkshopTask')).toBe(true);
      expect(AUDITED_MODELS.has('WorkshopTaskLineItem')).toBe(true);
      expect(AUDITED_MODELS.has('WorkshopMedia')).toBe(true);
      expect(AUDITED_MODELS.has('LaborEntry')).toBe(true);
      expect(AUDITED_MODELS.has('Bay')).toBe(true);
      expect(AUDITED_MODELS.has('Employee')).toBe(true);
      expect(AUDITED_MODELS.has('RevenueGroup')).toBe(true);
      expect(AUDITED_MODELS.has('StorageLocation')).toBe(true);
      expect(AUDITED_MODELS.has('Brand')).toBe(true);
      expect(AUDITED_MODELS.has('VehiclePurchase')).toBe(true);
      expect(AUDITED_MODELS.has('VehicleSale')).toBe(true);
      expect(AUDITED_MODELS.has('VehicleLedgerEntry')).toBe(true);
      expect(AUDITED_MODELS.has('LegalEntity')).toBe(true);
      expect(AUDITED_MODELS.has('Site')).toBe(true);
      expect(AUDITED_MODELS.has('SiteMembership')).toBe(true);
      expect(AUDITED_MODELS.has('WorkshopOpeningHour')).toBe(true);
      expect(AUDITED_MODELS.has('WorkshopHoliday')).toBe(true);
      expect(AUDITED_MODELS.has('CatalogProviderSettings')).toBe(true);
      expect(AUDITED_MODELS.has('CatalogOemConcern')).toBe(true);
      expect(AUDITED_MODELS.has('VehicleMakeAlias')).toBe(true);
      expect(AUDITED_MODELS.has('EmployeeLeaveBalance')).toBe(true);
      expect(AUDITED_MODELS.has('EmployeeWorkSchedule')).toBe(true);
      expect(AUDITED_MODELS.has('LeaveRequest')).toBe(true);
      expect(AUDITED_MODELS.has('PartsReservation')).toBe(true);
      expect(AUDITED_MODELS.has('PartsRequisition')).toBe(true);
      expect(AUDITED_MODELS.has('PartsRequisitionLine')).toBe(true);
      expect(AUDITED_MODELS.has('LoanerVehicle')).toBe(true);
      expect(AUDITED_MODELS.has('LoanerBooking')).toBe(true);
      expect(AUDITED_MODELS.has('AttendanceEvent')).toBe(false);

      expect(AUDITED_MODELS.has('AuditLog')).toBe(false);
      expect(AUDITED_MODELS.has('Tenant')).toBe(false);
      expect(AUDITED_MODELS.has('User')).toBe(false);
      expect(AUDITED_MODELS.has('PlatformAdmin')).toBe(false);
    });
  });
});
