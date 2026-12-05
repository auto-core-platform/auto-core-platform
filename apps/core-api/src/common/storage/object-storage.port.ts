/**
 * Provider-neutral object storage. GCS is the default driver; `local` stores
 * objects on a filesystem path for self-hosted installs without GCP access.
 */
export type ObjectStorageDriverName = 'gcs' | 'local';

export interface ObjectStoragePort {
  putObject(params: {
    bucket: string;
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<void>;
  /** Returns null when the object does not exist. */
  getObject(params: {
    bucket: string;
    key: string;
  }): Promise<{ body: Buffer; contentType: string | null } | null>;
  /** Deleting a missing object is not an error. */
  deleteObject(params: { bucket: string; key: string }): Promise<void>;
  deletePrefix(params: { bucket: string; prefix: string }): Promise<void>;
}
