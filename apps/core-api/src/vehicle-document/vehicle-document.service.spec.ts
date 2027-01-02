import { describe, expect, it, vi, type Mock } from 'vitest';
import { VehicleDocumentService } from './vehicle-document.service.js';

const TARGET = {
  tenantId: 't-1',
  workshopOrderId: 'wo-1',
  vehicleId: 'new-car',
};
const row = (id: string, mime: string) => ({
  id,
  mime_type: mime,
  storage_bucket: 'media',
  storage_key: `old/${id}`,
});

type AsyncMock = Mock<(...args: unknown[]) => Promise<unknown>>;
const mock = (value?: unknown): AsyncMock =>
  vi.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue(value);

function build(
  vehicle: { customer_id: string | null } | null = { customer_id: 'holder' },
) {
  const storage = {
    read: mock(Buffer.from('x')),
    store: mock(),
    remove: mock(),
  };
  storage.store.mockImplementation((params) =>
    Promise.resolve({
      bucket: 'media',
      key: `new/${(params as { documentId: string }).documentId.split('-')[0]}`,
    }),
  );
  const rows = [row('a', 'application/pdf'), row('b', 'image/jpeg')];
  const tx = {
    $queryRaw: mock([{ id: 'wo-1' }]),
    workshopOrder: {
      findFirstOrThrow: mock({
        vehicle_id: 'new-car',
        vehicle: { customer_id: 'holder' },
      }),
    },
    vehicleDocument: {
      findMany: mock(rows),
      updateMany: mock({ count: 1 }),
      create: mock(),
    },
  };
  const prisma = {
    vehicle: {
      findFirst: mock(vehicle),
      findFirstOrThrow: mock(vehicle),
    },
    vehicleDocument: {
      findMany: mock(rows),
      create: mock(),
      updateMany: mock({ count: 1 }),
    },
    $transaction: mock(),
  };
  prisma.$transaction.mockImplementation((work) =>
    (work as (client: unknown) => Promise<unknown>)(tx),
  );
  const service = new VehicleDocumentService(prisma as never, storage as never);
  const change = (repoint: (client: never) => Promise<void>) =>
    repoint(tx as never).then(() => 'changed');
  const removed = () =>
    storage.remove.mock.calls.map(([at]) => (at as { key: string }).key);
  return { service, storage, prisma, tx, change, removed };
}

describe('VehicleDocumentService.withFilesMoved (AUT-4038)', () => {
  it('copies to the new vehicle, rewrites the rows and then drops the old objects', async () => {
    const { service, storage, tx, change, removed } = build();

    await expect(service.withFilesMoved(TARGET, change)).resolves.toBe(
      'changed',
    );

    expect(storage.store).toHaveBeenCalledWith(
      expect.objectContaining({ vehicleId: 'new-car', extension: 'pdf' }),
    );
    expect(tx.vehicleDocument.updateMany).toHaveBeenCalledWith({
      where: { id: 'b', tenant_id: 't-1' },
      data: {
        vehicle_id: 'new-car',
        storage_bucket: 'media',
        storage_key: 'new/b',
        holder_customer_id: 'holder',
      },
    });
    expect(removed()).toEqual(['old/a', 'old/b']);
  });

  it('keeps the originals when the change succeeds without rewriting the rows', async () => {
    const { service, removed } = build();

    await service.withFilesMoved(TARGET, () => Promise.resolve('unchanged'));

    expect(removed()).toEqual(['new/a', 'new/b']);
  });

  it('gives every copy its own key, so a failed second move leaves the first one alone', async () => {
    const { service, storage, change, removed } = build();
    const keys: string[] = [];
    storage.store.mockImplementation((params) => {
      const key = `new/${(params as { documentId: string }).documentId}`;
      keys.push(key);
      return Promise.resolve({ bucket: 'media', key });
    });
    await service.withFilesMoved(TARGET, change);
    const first = [...keys];
    storage.remove.mockClear();

    await expect(
      service.withFilesMoved(TARGET, () => Promise.reject(new Error('lost'))),
    ).rejects.toThrow('lost');

    expect(removed()).toEqual(keys.slice(first.length));
    expect(removed().filter((key) => first.includes(key))).toEqual([]);
  });

  it('starts over when a file appeared after the copy, and gives up with a code', async () => {
    const { service, storage, tx, change, removed } = build();
    tx.vehicleDocument.findMany.mockResolvedValue([
      row('late', 'application/pdf'),
    ]);

    await expect(service.withFilesMoved(TARGET, change)).rejects.toMatchObject({
      response: { code: 'VEHICLE_DOCUMENT_MOVE_CONFLICT' },
    });

    expect(storage.store).toHaveBeenCalledTimes(6);
    expect(removed().every((key) => key.startsWith('new/'))).toBe(true);
    expect(tx.vehicleDocument.updateMany).not.toHaveBeenCalled();
  });

  it('keeps the old objects and drops the copies when the change is refused', async () => {
    const { service, removed } = build();
    const refused = new Error('signed');

    await expect(
      service.withFilesMoved(TARGET, () => Promise.reject(refused)),
    ).rejects.toBe(refused);

    expect(removed()).toEqual(['new/a', 'new/b']);
  });

  it('changes nothing in the store when a copy fails', async () => {
    const { service, storage, removed } = build();
    storage.read
      .mockResolvedValueOnce(Buffer.from('x'))
      .mockRejectedValueOnce(new Error('store down'));
    const change = mock();

    await expect(service.withFilesMoved(TARGET, change)).rejects.toThrow(
      'store down',
    );

    expect(change).not.toHaveBeenCalled();
    expect(removed()).toEqual(['new/a']);
  });

  it('writes no object for a vehicle the tenant does not have', async () => {
    const { service, storage } = build(null);
    const notFound = new Error('Vehicle not found');

    await expect(
      service.withFilesMoved(TARGET, () => Promise.reject(notFound)),
    ).rejects.toBe(notFound);

    expect(storage.store).not.toHaveBeenCalled();
  });
});

describe('VehicleDocumentService.upload (AUT-4038)', () => {
  const file = { originalname: 'a.pdf', buffer: Buffer.from('%PDF-1.4 a') };
  const created = {
    id: 'a',
    category: 'OTHER',
    createdAt: new Date(),
    uploaded_by: null,
    deleted_by: null,
    deletedAt: null,
    workshop_order_id: 'wo-1',
    workshop_order: { order_number: 'WO-1' },
    holder_customer_id: 'holder',
    vehicle: { customer_id: 'holder' },
  };

  it('stores the file under the new vehicle when the order changed it meanwhile', async () => {
    const { service, storage, tx, removed } = build();
    tx.vehicleDocument.create.mockResolvedValue(created);

    await service.upload(
      { ...TARGET, vehicleId: 'old-car' },
      'user-1',
      file,
      undefined,
    );

    expect(storage.store.mock.calls).toEqual([
      [expect.objectContaining({ vehicleId: 'old-car' })],
      [expect.objectContaining({ vehicleId: 'new-car' })],
    ]);
    expect(removed()).toHaveLength(1);
    expect(tx.vehicleDocument.create).toHaveBeenCalledTimes(1);
    expect(tx.vehicleDocument.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          vehicle_id: 'new-car',
          holder_customer_id: 'holder',
        }),
      }),
    );
  });
});

describe('VehicleDocumentService at the vehicle (AUT-3649)', () => {
  const scope = { tenantId: 't-1', vehicleId: 'car', siteIds: ['site-a'] };
  const stored = (holder: string | null, current: string | null) => ({
    id: 'a',
    category: 'OTHER',
    createdAt: new Date(),
    uploaded_by: null,
    deleted_by: null,
    deletedAt: null,
    workshop_order_id: null,
    workshop_order: null,
    holder_customer_id: holder,
    vehicle: { customer_id: current },
  });
  const ownOrdersOrNone = [
    { workshop_order_id: null },
    { workshop_order: { is: { site_id: { in: ['site-a'] } } } },
  ];

  it.each([
    ['added under the current holder', 'anna', 'anna', false],
    ['added before a holder change', 'anna', 'ben', true],
    ['added before the holder was removed', 'anna', null, true],
    ['added without a holder', null, 'ben', false],
  ])('marks a file %s: %s -> %s', async (_case, holder, current, marked) => {
    const { service, prisma } = build();
    prisma.vehicleDocument.findMany.mockResolvedValue([
      stored(holder, current),
    ]);

    const [document] = await service.list(scope);

    expect(document.previousHolder).toBe(marked);
  });

  it('lists the files of the vehicle and of orders at readable sites only', async () => {
    const { service, prisma } = build();
    prisma.vehicleDocument.findMany.mockResolvedValue([]);

    await service.list(scope);

    expect(prisma.vehicleDocument.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 't-1', vehicle_id: 'car', OR: ownOrdersOrNone },
      }),
    );
  });

  it('adds a file without an order and remembers the holder', async () => {
    const { service, prisma } = build();
    prisma.vehicleDocument.create.mockResolvedValue(stored('holder', 'holder'));

    await service.upload(
      scope,
      'user-1',
      { originalname: 'z.pdf', buffer: Buffer.from('%PDF-1.4 z') },
      undefined,
    );

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.vehicleDocument.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          vehicle_id: 'car',
          holder_customer_id: 'holder',
        }),
      }),
    );
  });

  it('lets an order change only its own files', async () => {
    const { service, prisma } = build();

    await service.remove(TARGET, 'a', 'user-1');

    expect(prisma.vehicleDocument.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 't-1',
          workshop_order_id: 'wo-1',
          id: 'a',
          deleted_at: null,
        },
      }),
    );
  });
});
