import type { Prisma } from '@prisma/client';
import { lockRequisitionRows } from '../parts-requisition/parts-requisition-lifecycle.locking.js';
import { lockSingleTenantTableRow } from '../purchase/purchase-lock.helpers.js';
import { lockSites } from '../site/document-retarget.helpers.js';
import { lockEntityRows } from '../workshop/workshop-pick-parts.service.js';
import { lockWorkshopRows } from '../workshop/workshop-task.helpers.js';

describe('lock helper runtime allowlists (S36)', () => {
  const createTx = () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    return {
      tx: { $queryRaw: queryRaw } as unknown as Prisma.TransactionClient,
      queryRaw,
    };
  };

  it.each([
    [
      'lockSingleTenantTableRow (table)',
      (tx: Prisma.TransactionClient) =>
        lockSingleTenantTableRow(
          tx,
          'users; DROP TABLE users' as never,
          'tenant-1',
          'id-1',
        ),
    ],
    [
      'lockSingleTenantTableRow (strength)',
      (tx: Prisma.TransactionClient) =>
        lockSingleTenantTableRow(
          tx,
          'purchase_orders',
          'tenant-1',
          'id-1',
          'FOR UPDATE; DROP TABLE users' as never,
        ),
    ],
    [
      'lockRequisitionRows (table)',
      (tx: Prisma.TransactionClient) =>
        lockRequisitionRows(
          tx,
          'users; DROP TABLE users' as never,
          'tenant-1',
          ['id-1'],
        ),
    ],
    [
      'lockEntityRows (table)',
      (tx: Prisma.TransactionClient) =>
        lockEntityRows(tx, 'users; DROP TABLE users' as never, 'tenant-1', [
          'id-1',
        ]),
    ],
    [
      'lockWorkshopRows (table)',
      (tx: Prisma.TransactionClient) =>
        lockWorkshopRows({
          tx,
          tableName: 'users; DROP TABLE users' as never,
          tenantId: 'tenant-1',
          ids: ['id-1'],
        }),
    ],
    [
      'lockSites (strength)',
      (tx: Prisma.TransactionClient) =>
        lockSites(tx, 'tenant-1', ['site-1'], 'FOR SHARE; --' as never),
    ],
  ])('rejects disallowed input in %s without querying', async (_, invoke) => {
    const { tx, queryRaw } = createTx();

    await expect(invoke(tx)).rejects.toBeInstanceOf(RangeError);
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
