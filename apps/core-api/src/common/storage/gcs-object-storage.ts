import { Storage } from '@google-cloud/storage';
import type { ObjectStoragePort } from './object-storage.port.js';

export class GcsObjectStorage implements ObjectStoragePort {
  constructor(private readonly storage: Storage = new Storage()) {}

  async putObject(params: {
    bucket: string;
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<void> {
    await this.storage
      .bucket(params.bucket)
      .file(params.key)
      .save(params.body, {
        resumable: false,
        validation: 'crc32c',
        metadata: {
          contentType: params.contentType,
          cacheControl: 'private, no-store',
        },
      });
  }

  async getObject(params: { bucket: string; key: string }) {
    const file = this.storage.bucket(params.bucket).file(params.key);
    try {
      const [[body], [metadata]] = await Promise.all([
        file.download(),
        file.getMetadata(),
      ]);
      return { body, contentType: (metadata.contentType as string) ?? null };
    } catch (error) {
      if (isNotFound(error)) {
        return null;
      }
      throw error;
    }
  }

  async deleteObject(params: { bucket: string; key: string }): Promise<void> {
    await this.storage
      .bucket(params.bucket)
      .file(params.key)
      .delete({ ignoreNotFound: true });
  }

  async deletePrefix(params: {
    bucket: string;
    prefix: string;
  }): Promise<void> {
    const [files] = await this.storage
      .bucket(params.bucket)
      .getFiles({ prefix: params.prefix });
    await Promise.all(
      files.map((file) => file.delete({ ignoreNotFound: true })),
    );
  }
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    Number(error.code) === 404
  );
}
