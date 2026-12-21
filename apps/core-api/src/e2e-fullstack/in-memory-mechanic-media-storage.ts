import { MechanicMediaStorage } from '../mechanic/mechanic-media.storage.js';

const IN_MEMORY_BUCKET = 'e2e-fullstack-workshop-media';

/**
 * Full-stack harness only: keeps check-in signatures in memory so a check-in can be completed
 * without a GCS bucket (AUT-2718 two-session e2e). The class is provided by several modules,
 * so the prototype is patched; other media methods stay untouched.
 */
export function installInMemoryMechanicMediaStorage() {
  const proto = MechanicMediaStorage.prototype;
  const objects = new Map<string, Buffer>();

  proto.uploadCheckInSignature = (params) => {
    const storageKey = `tenants/${params.tenantId}/orders/${params.orderId}/check-in/${params.checkInId}/${params.objectId ?? crypto.randomUUID()}.png`;
    objects.set(`${IN_MEMORY_BUCKET}:${storageKey}`, Buffer.from(params.bytes));
    return Promise.resolve({
      storageBucket: IN_MEMORY_BUCKET,
      storageKey,
    });
  };

  proto.readObjectBytes = (storageBucket, storageKey) => {
    const bytes = objects.get(`${storageBucket}:${storageKey}`);
    if (!bytes) {
      return Promise.reject(new Error('In-memory media object not found'));
    }
    return Promise.resolve(Buffer.from(bytes));
  };

  proto.deleteObjectIfExists = (storageBucket, storageKey) => {
    objects.delete(`${storageBucket}:${storageKey}`);
    return Promise.resolve();
  };

  return { objects };
}
