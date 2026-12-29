import { describe, expect, it, jest } from '@jest/globals';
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

type Mock = jest.Mock<(...args: unknown[]) => Promise<unknown>>;
const mock = (value?: unknown): Mock =>
  jest.fn<(...args: unknown[]) => Promise<unknown>>().mockResolvedValue(value);

function build(vehicle: { id: string } | null = { id: 'new-car' }) {
  const storage = {
    read: mock(Buffer.from('x')),
    store: mock(),
    remove: mock(),
  };
  storage.store.mockImplementation((params) =>
    Promise.resolve({
      bucket: 'media',
      key: `new/${(params as { documentId: string }).documentId}`,
    }),
  );
  const prisma = {
    vehicle: { findFirst: mock(vehicle) },
    vehicleDocument: {
      findMany: mock([row('a', 'application/pdf'), row('b', 'image/jpeg')]),
    },
  };
  const tx = { vehicleDocument: { updateMany: mock({ count: 1 }) } };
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
      },
    });
    expect(removed()).toEqual(['old/a', 'old/b']);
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
    const { service, storage, change } = build(null);

    await service.withFilesMoved(TARGET, change);

    expect(storage.store).not.toHaveBeenCalled();
  });
});
