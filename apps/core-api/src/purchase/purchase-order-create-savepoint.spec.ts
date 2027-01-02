import { runPurchaseOrderCreateInSavepoint } from './purchase-order-create-savepoint.js';

describe('purchase-order-create-savepoint (S36)', () => {
  it('rejects non-integer and negative attempts before touching the transaction', async () => {
    const executeRawUnsafe = jest.fn();
    const tx = { $executeRawUnsafe: executeRawUnsafe } as never;

    await expect(
      runPurchaseOrderCreateInSavepoint(tx, -1, async () => 'ok'),
    ).rejects.toThrow(RangeError);
    await expect(
      runPurchaseOrderCreateInSavepoint(tx, 1.5, async () => 'ok'),
    ).rejects.toThrow(RangeError);
    await expect(
      runPurchaseOrderCreateInSavepoint(tx, Number.NaN, async () => 'ok'),
    ).rejects.toThrow(RangeError);
    expect(executeRawUnsafe).not.toHaveBeenCalled();
  });

  it('issues SAVEPOINT and RELEASE SAVEPOINT on success', async () => {
    const executeRawUnsafe = jest.fn().mockResolvedValue(0);
    const tx = { $executeRawUnsafe: executeRawUnsafe } as never;

    await expect(
      runPurchaseOrderCreateInSavepoint(tx, 2, async () => 'created'),
    ).resolves.toBe('created');
    expect(executeRawUnsafe.mock.calls).toEqual([
      ['SAVEPOINT po_number_alloc_2'],
      ['RELEASE SAVEPOINT po_number_alloc_2'],
    ]);
  });

  it('rolls back without releasing when fn throws', async () => {
    const executeRawUnsafe = jest.fn().mockResolvedValue(0);
    const tx = { $executeRawUnsafe: executeRawUnsafe } as never;

    await expect(
      runPurchaseOrderCreateInSavepoint(tx, 3, async () => {
        throw new Error('collision');
      }),
    ).rejects.toThrow('collision');
    expect(executeRawUnsafe.mock.calls).toEqual([
      ['SAVEPOINT po_number_alloc_3'],
      ['ROLLBACK TO SAVEPOINT po_number_alloc_3'],
    ]);
  });
});
