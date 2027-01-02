import { describe, expect, it, vi } from 'vitest';
import { DashboardRealtimeDeferStorage } from '../dashboard-realtime/dashboard-realtime-defer.storage.js';
import { runWithDeferredDashboardRealtimeEmits } from './prisma-dashboard-realtime.extension.js';
import {
  buildAllModelsHandlers,
  runWithTenant,
  TENANT_ID,
} from './prisma-dashboard-realtime.spec.support.js';

const SIGNAL = { type: 'WORKSHOP_CAPACITY', action: 'UPDATED', bulk: true };

const SOURCE_MODELS = [
  'Bay',
  'Employee',
  'EmployeeWorkSchedule',
  'LeaveRequest',
  'Site',
  'WorkshopHoliday',
  'WorkshopOpeningHour',
];

type Harness = ReturnType<typeof buildAllModelsHandlers>;

function write(
  { handlers }: Harness,
  operation: string,
  model: string,
  result: unknown,
  args: unknown = { where: { id: 'row-1' }, data: { name: 'x' } },
) {
  return handlers[operation].call(
    {},
    { model, args, query: vi.fn().mockResolvedValue(result) },
  );
}

function signals({ emitCapacitySignal }: Harness): unknown[][] {
  return emitCapacitySignal.mock.calls as unknown[][];
}

describe('workshop capacity signal (AUT-3829)', () => {
  it.each(SOURCE_MODELS)(
    'WHEN a %s row is written THEN the tenant gets the signal without any id or field',
    async (model) => {
      const harness = buildAllModelsHandlers();

      await runWithTenant(() =>
        write(harness, 'create', model, {
          id: 'row-1',
          leave_type: 'SICK',
          note: 'private',
        }),
      );

      expect(signals(harness)).toEqual([[TENANT_ID, SIGNAL]]);
    },
  );

  it.each([
    'create',
    'update',
    'upsert',
    'delete',
    'updateMany',
    'deleteMany',
    'createMany',
  ])('WHEN a holiday is written by %s THEN the signal is sent', async (op) => {
    const harness = buildAllModelsHandlers();

    await runWithTenant(() =>
      write(harness, op, 'WorkshopHoliday', { id: 'h-1', count: 1 }),
    );

    expect(signals(harness)).toEqual([[TENANT_ID, SIGNAL]]);
  });

  it.each(['updateMany', 'deleteMany', 'createMany'])(
    'WHEN %s matches no row THEN nothing is sent',
    async (operation) => {
      const harness = buildAllModelsHandlers();

      await runWithTenant(() =>
        write(harness, operation, 'WorkshopOpeningHour', { count: 0 }),
      );

      expect(signals(harness)).toEqual([]);
    },
  );

  it('WHEN one transaction writes several sources THEN one signal follows the commit', async () => {
    const harness = buildAllModelsHandlers();

    await runWithTenant(() =>
      runWithDeferredDashboardRealtimeEmits(async () => {
        await write(harness, 'update', 'Site', { id: 'site-a' });
        await write(harness, 'updateMany', 'WorkshopOpeningHour', { count: 1 });
        expect(signals(harness)).toEqual([]);
      }),
    );

    expect(signals(harness)).toEqual([[TENANT_ID, SIGNAL]]);
  });

  it('WHEN the transaction fails THEN nothing is sent', async () => {
    const harness = buildAllModelsHandlers();

    await expect(
      runWithTenant(() =>
        runWithDeferredDashboardRealtimeEmits(async () => {
          await write(harness, 'create', 'WorkshopHoliday', { id: 'h-1' });
          throw new Error('rollback');
        }),
      ),
    ).rejects.toThrow('rollback');

    expect(signals(harness)).toEqual([]);
  });

  it('WHEN a bay is only locked, another model is written or emits are deferred THEN nothing is sent', async () => {
    const harness = buildAllModelsHandlers();

    await runWithTenant(async () => {
      await write(
        harness,
        'updateMany',
        'Bay',
        { count: 1 },
        { where: { id: 'bay-1' }, data: { updatedAt: new Date() } },
      );
      await write(harness, 'create', 'Customer', { id: 'c-1' });
      await DashboardRealtimeDeferStorage.runDeferred(() =>
        write(harness, 'create', 'Bay', { id: 'bay-1' }),
      );
    });

    expect(signals(harness)).toEqual([]);
  });
});
