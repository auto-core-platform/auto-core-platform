import { afterEach, describe, expect, it } from 'vitest';
import { MechanicMediaStorage } from '../mechanic/mechanic-media.storage.js';
import { installInMemoryMechanicMediaStorage } from './in-memory-mechanic-media-storage.js';

describe('installInMemoryMechanicMediaStorage', () => {
  const proto = MechanicMediaStorage.prototype;
  const original = {
    upload: proto.uploadCheckInSignature,
    read: proto.readObjectBytes,
    remove: proto.deleteObjectIfExists,
  };

  afterEach(() => {
    proto.uploadCheckInSignature = original.upload;
    proto.readObjectBytes = original.read;
    proto.deleteObjectIfExists = original.remove;
  });

  function install() {
    const { objects } = installInMemoryMechanicMediaStorage();
    return { storage: new MechanicMediaStorage(), objects };
  }

  it('round-trips a check-in signature without a bucket', async () => {
    const { storage, objects } = install();
    const bytes = Buffer.from('signature-png');

    const stored = await storage.uploadCheckInSignature({
      tenantId: 't-1',
      orderId: 'o-1',
      checkInId: 'c-1',
      bytes,
      objectId: 'sig-1',
    });

    expect(stored.storageKey).toContain('/check-in/c-1/sig-1.png');
    expect(objects.size).toBe(1);
    await expect(
      storage.readObjectBytes(stored.storageBucket, stored.storageKey),
    ).resolves.toEqual(bytes);
  });

  it('rejects reads of unknown objects and forgets deleted ones', async () => {
    const { storage } = install();
    const stored = await storage.uploadCheckInSignature({
      tenantId: 't-1',
      orderId: 'o-1',
      checkInId: 'c-1',
      bytes: Buffer.from('x'),
    });

    await storage.deleteObjectIfExists(stored.storageBucket, stored.storageKey);

    await expect(
      storage.readObjectBytes(stored.storageBucket, stored.storageKey),
    ).rejects.toThrow('In-memory media object not found');
  });
});
