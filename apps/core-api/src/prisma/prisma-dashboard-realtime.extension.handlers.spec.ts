import { PrismaTransactionContext } from './prisma-transaction-context.js';
import { DashboardRealtimeSiteStorage } from '../dashboard-realtime/dashboard-realtime-site.storage.js';
import { DryRunChangeCollector } from '../dry-run/dry-run-change-collector.js';
import { DryRunStorage } from '../dry-run/dry-run.storage.js';
import {
  TENANT_ID,
  buildAllModelsHandlers,
  runWithTenant,
} from './prisma-dashboard-realtime.spec.support.js';

const MUTATIONS = [
  ['create', 'CREATED'],
  ['update', 'UPDATED'],
  ['updateMany', 'UPDATED'],
  ['delete', 'DELETED'],
  ['deleteMany', 'DELETED'],
] as const;

describe('createDashboardRealtimeExtension handlers', () => {
  it('registers the dashboard-realtime extension with one handler per write operation', () => {
    const { name, handlers } = buildAllModelsHandlers();

    expect(name).toBe('dashboard-realtime');
    expect(Object.keys(handlers).sort()).toEqual([
      'create',
      'createMany',
      'delete',
      'deleteMany',
      'update',
      'updateMany',
      'upsert',
    ]);
  });

  describe.each(MUTATIONS)('%s', (operation, action) => {
    it(`emits ${action} with the result id and returns the query result`, async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const result = { id: 'cust-1' };
      const args = { where: { id: 'cust-1' } };
      const query = jest.fn().mockResolvedValue(result);

      const returned = await runWithTenant(() =>
        handlers[operation].call(undefined, { model: 'Customer', args, query }),
      );

      expect(query).toHaveBeenCalledWith(args);
      expect(returned).toBe(result);
      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'CUSTOMER',
        action,
        entityId: 'cust-1',
      });
    });

    it('emits only after the query has resolved', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      let resolveQuery: (value: { id: string }) => void = () => undefined;
      const query = jest.fn(
        () =>
          new Promise<{ id: string }>((resolve) => {
            resolveQuery = resolve;
          }),
      );

      const pending = runWithTenant(() =>
        handlers[operation].call(undefined, {
          model: 'Customer',
          args: {},
          query,
        }),
      );
      await new Promise((resolve) => setImmediate(resolve));
      expect(emitEntityUpdated).not.toHaveBeenCalled();

      resolveQuery({ id: 'cust-1' });
      await pending;
      expect(emitEntityUpdated).toHaveBeenCalledTimes(1);
    });

    it('does not emit when the query rejects', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const query = jest.fn().mockRejectedValue(new Error('write failed'));

      await expect(
        runWithTenant(() =>
          handlers[operation].call(undefined, {
            model: 'Customer',
            args: {},
            query,
          }),
        ),
      ).rejects.toThrow('write failed');
      expect(emitEntityUpdated).not.toHaveBeenCalled();
    });

    it('emits nothing for models outside the realtime entity map', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const query = jest.fn().mockResolvedValue({ id: 'tenant-1' });

      await runWithTenant(() =>
        handlers[operation].call(undefined, {
          model: 'Tenant',
          args: {},
          query,
        }),
      );
      expect(emitEntityUpdated).not.toHaveBeenCalled();
    });

    it('still runs the query but emits nothing without a tenant in context', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const query = jest.fn().mockResolvedValue({ id: 'cust-2' });

      const returned = await handlers[operation].call(undefined, {
        model: 'Customer',
        args: {},
        query,
      });
      expect(query).toHaveBeenCalledTimes(1);
      expect(returned).toEqual({ id: 'cust-2' });
      expect(emitEntityUpdated).not.toHaveBeenCalled();
    });
  });

  describe('FISCAL_RECEIPT enrichment', () => {
    it('includes siteId from an included payment relation on update', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const query = jest.fn().mockResolvedValue({
        id: 'fr-1',
        state: 'SIGNED',
        payment: { site_id: 'site-9' },
      });

      await runWithTenant(() =>
        handlers.update.call(undefined, {
          model: 'FiscalReceipt',
          args: { where: { id: 'fr-1' }, data: { state: 'SIGNED' } },
          query,
        }),
      );

      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'FISCAL_RECEIPT',
        action: 'UPDATED',
        entityId: 'fr-1',
        siteId: 'site-9',
        status: 'SIGNED',
      });
    });
  });

  describe('WORKSHOP_ORDER enrichment (AUT-2705)', () => {
    it('scopes a workshop order write to the site room of the order', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const query = jest
        .fn()
        .mockResolvedValue({ id: 'order-1', site_id: 'site-A' });

      await runWithTenant(() =>
        handlers.update.call(undefined, {
          model: 'WorkshopOrder',
          args: { where: { id: 'order-1' }, data: { status: 'IN_PROGRESS' } },
          query,
        }),
      );

      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'WORKSHOP_ORDER',
        action: 'UPDATED',
        entityId: 'order-1',
        siteId: 'site-A',
      });
    });
  });

  describe('site of the order for workshop rows (AUT-2705)', () => {
    const parentWith = (site: string | null, fails = false) => ({
      $parent: {
        workshopOrder: {
          findMany: jest
            .fn()
            .mockResolvedValue(site ? [{ site_id: site }] : []),
          findFirst: jest
            .fn()
            .mockImplementation(() =>
              fails
                ? Promise.reject(new Error('not committed'))
                : Promise.resolve(site ? { site_id: site } : null),
            ),
        },
        workshopTask: {
          findFirst: jest.fn().mockResolvedValue({
            workshop_order: { site_id: site },
          }),
          findMany: jest
            .fn()
            .mockResolvedValue([{ workshop_order: { site_id: site } }]),
        },
      },
    });

    it.each([
      ['WorkshopTask', { id: 'r1', workshop_order_id: 'o1' }, 'WORKSHOP_TASK'],
      [
        'WorkshopMedia',
        { id: 'r1', workshop_order_id: 'o1' },
        'WORKSHOP_MEDIA',
      ],
      [
        'WorkshopTaskLineItem',
        { id: 'r1', workshop_task_id: 't1' },
        'WORKSHOP_TASK_LINE_ITEM',
      ],
      ['LaborEntry', { id: 'r1', workshop_task_id: 't1' }, 'LABOR_ENTRY'],
    ])(
      'sends a back-office %s write without request scope to the site room of its order',
      async (model, row, type) => {
        const { handlers, emitEntityUpdated } = buildAllModelsHandlers();

        await runWithTenant(() =>
          handlers.update.call(parentWith('site-B'), {
            model,
            args: { where: { id: 'r1' }, data: {} },
            query: jest.fn().mockResolvedValue(row),
          }),
        );

        expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
          type,
          action: 'UPDATED',
          entityId: 'r1',
          siteId: 'site-B',
        });
      },
    );

    it('drops the event instead of sending it tenant-wide when the order site cannot be read', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();

      await runWithTenant(() =>
        handlers.update.call(parentWith('site-B', true), {
          model: 'WorkshopTask',
          args: { where: { id: 'r1' }, data: {} },
          query: jest
            .fn()
            .mockResolvedValue({ id: 'r1', workshop_order_id: 'o1' }),
        }),
      );

      expect(emitEntityUpdated).not.toHaveBeenCalled();
    });

    it('sends a back-office updateMany on tasks to the site room of the order named in where', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const parent = parentWith('site-B');

      await runWithTenant(() =>
        handlers.updateMany.call(parent, {
          model: 'WorkshopTask',
          args: {
            where: { id: 't1', workshop_order_id: 'o1' },
            data: { status: 'PAUSED' },
          },
          query: jest.fn().mockResolvedValue({ count: 1 }),
        }),
      );

      expect(parent.$parent.workshopOrder.findFirst).toHaveBeenCalledWith({
        where: { id: 'o1' },
        select: { site_id: true },
      });
      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'WORKSHOP_TASK',
        action: 'UPDATED',
        entityId: undefined,
        siteId: 'site-B',
      });
    });

    it('resolves a bulk task write by task id and a bulk line-item delete by task reference', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();

      await runWithTenant(async () => {
        await handlers.updateMany.call(parentWith('site-B'), {
          model: 'WorkshopTask',
          args: { where: { id: 't1' }, data: {} },
          query: jest.fn().mockResolvedValue({ count: 1 }),
        });
        await handlers.deleteMany.call(parentWith('site-C'), {
          model: 'WorkshopTaskLineItem',
          args: { where: { workshop_task_id: 't1' } },
          query: jest.fn().mockResolvedValue({ count: 2 }),
        });
      });

      expect(emitEntityUpdated.mock.calls.map((c) => c[1].siteId)).toEqual([
        'site-B',
        'site-C',
      ]);
    });

    it('sends a bulk updateMany with where.id.in to the site room of the tasks', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const parent = parentWith('site-B');

      await runWithTenant(() =>
        handlers.updateMany.call(parent, {
          model: 'WorkshopTask',
          args: {
            where: { id: { in: ['t1', 't2'] }, status: 'WAITING_CUSTOMER' },
            data: { status: 'IN_PROGRESS' },
          },
          query: jest.fn().mockResolvedValue({ count: 2 }),
        }),
      );

      expect(parent.$parent.workshopTask.findMany).toHaveBeenCalledWith({
        where: { id: { in: ['t1', 't2'] } },
        select: { workshop_order: { select: { site_id: true } } },
      });
      expect(emitEntityUpdated).toHaveBeenCalledTimes(1);
      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'WORKSHOP_TASK',
        action: 'UPDATED',
        entityId: undefined,
        siteId: 'site-B',
      });
    });

    it('emits once per site when the tasks of a bulk write belong to different sites', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const parent = parentWith('site-B');
      parent.$parent.workshopTask.findMany.mockResolvedValue([
        { workshop_order: { site_id: 'site-B' } },
        { workshop_order: { site_id: 'site-C' } },
        { workshop_order: { site_id: 'site-B' } },
      ]);

      await runWithTenant(() =>
        handlers.updateMany.call(parent, {
          model: 'WorkshopTask',
          args: { where: { id: { in: ['t1', 't2', 't3'] } }, data: {} },
          query: jest.fn().mockResolvedValue({ count: 3 }),
        }),
      );

      expect(emitEntityUpdated.mock.calls.map((c) => c[1].siteId)).toEqual([
        'site-B',
        'site-C',
      ]);
    });

    it('sends a task deleteMany to the site room of the order named in where, although the task row is already gone', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const parent = parentWith('site-B');
      parent.$parent.workshopTask.findMany.mockResolvedValue([]);

      await runWithTenant(() =>
        handlers.deleteMany.call(parent, {
          model: 'WorkshopTask',
          args: { where: { id: 't1', workshop_order_id: 'o1' } },
          query: jest.fn().mockResolvedValue({ count: 1 }),
        }),
      );

      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'WORKSHOP_TASK',
        action: 'DELETED',
        entityId: undefined,
        siteId: 'site-B',
      });
    });

    it('drops a bulk write whose where has no usable reference', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();

      await runWithTenant(() =>
        handlers.updateMany.call(parentWith('site-B'), {
          model: 'WorkshopTask',
          args: { where: { status: 'OPEN' }, data: {} },
          query: jest.fn().mockResolvedValue({ count: 3 }),
        }),
      );

      expect(emitEntityUpdated).not.toHaveBeenCalled();
    });

    it('resolves the site of an order created in the same open transaction', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const txClient = {
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue({ site_id: 'site-TX' }),
        },
      };
      // The pool client cannot see the uncommitted order.
      const poolClient = parentWith(null, true);

      await runWithTenant(() =>
        PrismaTransactionContext.run(txClient as never, () =>
          handlers.create.call(poolClient, {
            model: 'WorkshopTask',
            args: { data: {} },
            query: jest
              .fn()
              .mockResolvedValue({ id: 'r1', workshop_order_id: 'o-new' }),
          }),
        ),
      );

      expect(poolClient.$parent.workshopOrder.findFirst).not.toHaveBeenCalled();
      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'WORKSHOP_TASK',
        action: 'CREATED',
        entityId: 'r1',
        siteId: 'site-TX',
      });
    });
  });

  describe('request site scope (AUT-2705)', () => {
    it('sends a task write of a guarded mechanic request to the site room of the order', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const query = jest.fn().mockResolvedValue({ id: 'task-1' });

      await runWithTenant(() => {
        DashboardRealtimeSiteStorage.enter('site-A');
        return handlers.update.call(undefined, {
          model: 'WorkshopTask',
          args: { where: { id: 'task-1' }, data: { status: 'DONE' } },
          query,
        });
      });

      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'WORKSHOP_TASK',
        action: 'UPDATED',
        entityId: 'task-1',
        siteId: 'site-A',
      });
    });
  });

  describe('TYRE_SET enrichment', () => {
    it('scopes a tyre set write to its own site room', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const query = jest
        .fn()
        .mockResolvedValue({ id: 'set-1', site_id: 'site-A' });

      await runWithTenant(() =>
        handlers.update.call(undefined, {
          model: 'TyreSet',
          args: { where: { id: 'set-1' }, data: { bin_label: 'A1' } },
          query,
        }),
      );

      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'TYRE_SET',
        action: 'UPDATED',
        entityId: 'set-1',
        siteId: 'site-A',
      });
    });

    it('never carries customer fields into the payload (AUT-2493)', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const query = jest.fn().mockResolvedValue({
        id: 'set-1',
        site_id: 'site-A',
        customer_id: 'cust-1',
        customer: {
          first_name: 'A',
          last_name: 'B',
          phone: '+43 1',
          email: 'a@b.test',
        },
      });

      await runWithTenant(() =>
        handlers.update.call(undefined, {
          model: 'TyreSet',
          args: { where: { id: 'set-1' }, data: { bin_label: 'A1' } },
          query,
        }),
      );

      const payload = emitEntityUpdated.mock.calls[0][1] as Record<
        string,
        unknown
      >;
      expect(Object.keys(payload).sort()).toEqual([
        'action',
        'entityId',
        'siteId',
        'type',
      ]);
    });

    it('does not emit for id-less bulk results', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const query = jest.fn().mockResolvedValue({ count: 3 });

      await runWithTenant(() =>
        handlers.updateMany.call(undefined, {
          model: 'TyreSet',
          args: { where: {}, data: { bin_label: null } },
          query,
        }),
      );

      expect(emitEntityUpdated).not.toHaveBeenCalled();
    });
  });

  describe('createMany', () => {
    it('never emits realtime events, even outside dry run', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const query = jest.fn().mockResolvedValue({ count: 2 });

      const returned = await runWithTenant(() =>
        handlers.createMany.call(undefined, {
          model: 'Customer',
          args: { data: [{ id: 'cust-1' }, { id: 'cust-2' }] },
          query,
        }),
      );

      expect(returned).toEqual({ count: 2 });
      expect(emitEntityUpdated).not.toHaveBeenCalled();
    });

    it('records each row with an id in the dry-run collector without emitting', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const collector = new DryRunChangeCollector();
      const query = jest.fn().mockResolvedValue({ count: 2 });

      await DryRunStorage.run({ isDryRun: true, collector }, () =>
        runWithTenant(() =>
          handlers.createMany.call(undefined, {
            model: 'Customer',
            args: {
              data: [{ id: 'cust-1' }, { name: 'no id' }, { id: 'cust-2' }],
            },
            query,
          }),
        ),
      );

      expect(collector.getChanges()).toEqual([
        { entity: 'Customer', id: 'cust-1', op: 'create', provisional: true },
        { entity: 'Customer', id: 'cust-2', op: 'create', provisional: true },
      ]);
      expect(emitEntityUpdated).not.toHaveBeenCalled();
    });

    it('treats a single data object as one record and records nothing without data', async () => {
      const { handlers } = buildAllModelsHandlers();
      const collector = new DryRunChangeCollector();
      const query = jest.fn().mockResolvedValue({ count: 0 });

      await DryRunStorage.run({ isDryRun: true, collector }, () =>
        runWithTenant(async () => {
          await handlers.createMany.call(undefined, {
            model: 'Customer',
            args: { data: { id: 'cust-9' } },
            query,
          });
          await handlers.createMany.call(undefined, {
            model: 'Customer',
            args: {},
            query,
          });
        }),
      );

      expect(collector.getChanges()).toEqual([
        { entity: 'Customer', id: 'cust-9', op: 'create', provisional: true },
      ]);
    });
  });

  describe('upsert', () => {
    it('checks for an existing row before the query, then emits UPDATED when one exists', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const calls: string[] = [];
      const findFirst = jest.fn(async () => {
        calls.push('findFirst');
        return { id: 'cust-1' };
      });
      const query = jest.fn(async () => {
        calls.push('query');
        return { id: 'cust-1' };
      });
      const where = { id: 'cust-1' };

      await runWithTenant(() =>
        handlers.upsert.call(
          { customer: { findFirst } },
          {
            model: 'Customer',
            args: { where, create: {}, update: {} },
            query,
          },
        ),
      );

      expect(findFirst).toHaveBeenCalledWith({ where, select: { id: true } });
      expect(calls).toEqual(['findFirst', 'query']);
      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'CUSTOMER',
        action: 'UPDATED',
        entityId: 'cust-1',
      });
    });

    it('emits CREATED when no row matches the where clause', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const findFirst = jest.fn().mockResolvedValue(null);
      const query = jest.fn().mockResolvedValue({ id: 'cust-new' });

      await runWithTenant(() =>
        handlers.upsert.call(
          { customer: { findFirst } },
          { model: 'Customer', args: { where: { id: 'cust-new' } }, query },
        ),
      );

      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'CUSTOMER',
        action: 'CREATED',
        entityId: 'cust-new',
      });
    });

    it('looks up the delegate by raw model name when no camelCase delegate exists', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const findFirst = jest.fn().mockResolvedValue(null);
      const query = jest.fn().mockResolvedValue({ id: 'wo-1' });

      await runWithTenant(() =>
        handlers.upsert.call(
          { WorkshopOrder: { findFirst } },
          { model: 'WorkshopOrder', args: { where: {} }, query },
        ),
      );

      expect(findFirst).toHaveBeenCalledTimes(1);
      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'WORKSHOP_ORDER',
        action: 'CREATED',
        entityId: 'wo-1',
      });
    });

    it('emits CREATED without a pre-check when the context has no findFirst delegate', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const query = jest.fn().mockResolvedValue({ id: 'cust-3' });

      await runWithTenant(() =>
        handlers.upsert.call(
          {},
          { model: 'Customer', args: { where: {} }, query },
        ),
      );

      expect(query).toHaveBeenCalledTimes(1);
      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'CUSTOMER',
        action: 'CREATED',
        entityId: 'cust-3',
      });
    });

    it('records an upsert as update when the row exists and as create when it does not, in dry run', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const collector = new DryRunChangeCollector();

      await DryRunStorage.run({ isDryRun: true, collector }, () =>
        runWithTenant(async () => {
          await handlers.upsert.call(
            {
              customer: {
                findFirst: jest.fn().mockResolvedValue({ id: 'cust-1' }),
              },
            },
            {
              model: 'Customer',
              args: { where: { id: 'cust-1' } },
              query: jest.fn().mockResolvedValue({ id: 'cust-1' }),
            },
          );
          await handlers.upsert.call(
            { customer: { findFirst: jest.fn().mockResolvedValue(null) } },
            {
              model: 'Customer',
              args: { where: { id: 'cust-new' } },
              query: jest.fn().mockResolvedValue({ id: 'cust-new' }),
            },
          );
        }),
      );

      expect(collector.getChanges()).toEqual([
        { entity: 'Customer', id: 'cust-1', op: 'update', provisional: false },
        { entity: 'Customer', id: 'cust-new', op: 'create', provisional: true },
      ]);
      expect(emitEntityUpdated).not.toHaveBeenCalled();
    });

    it('emits slim SAVED_VIEW payload with entityId and listPath only (no name or href)', async () => {
      const { handlers, emitEntityUpdated } = buildAllModelsHandlers();
      const query = jest.fn().mockResolvedValue({
        id: 'sv-1',
        list_path: '/sales/invoices',
        name: 'Sensitive view name',
        href: '/sales/invoices?search=secret',
      });

      await runWithTenant(() =>
        handlers.create.call(undefined, {
          model: 'SavedView',
          args: { data: {} },
          query,
        }),
      );

      expect(emitEntityUpdated).toHaveBeenCalledWith(TENANT_ID, {
        type: 'SAVED_VIEW',
        action: 'CREATED',
        entityId: 'sv-1',
        listPath: '/sales/invoices',
      });
    });
  });
});
