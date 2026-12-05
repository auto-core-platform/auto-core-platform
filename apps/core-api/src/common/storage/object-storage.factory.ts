import { GcsObjectStorage } from './gcs-object-storage.js';
import { LocalObjectStorage } from './local-object-storage.js';
import type {
  ObjectStorageDriverName,
  ObjectStoragePort,
} from './object-storage.port.js';

export function resolveObjectStorageDriver(
  env: NodeJS.ProcessEnv = process.env,
): ObjectStorageDriverName {
  const raw = env.STORAGE_DRIVER?.trim().toLowerCase();
  if (!raw || raw === 'gcs') {
    return 'gcs';
  }
  if (raw === 'local') {
    return 'local';
  }
  throw new Error(`Unsupported STORAGE_DRIVER "${raw}" (use "gcs" or "local")`);
}

export function createObjectStorage(
  env: NodeJS.ProcessEnv = process.env,
): ObjectStoragePort {
  if (resolveObjectStorageDriver(env) === 'local') {
    const root = env.STORAGE_LOCAL_ROOT?.trim();
    if (!root) {
      throw new Error(
        'STORAGE_LOCAL_ROOT is required when STORAGE_DRIVER=local',
      );
    }
    return new LocalObjectStorage(root);
  }
  return new GcsObjectStorage();
}
