import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import type { ObjectStoragePort } from './object-storage.port.js';

const CONTENT_TYPE_SUFFIX = '.content-type';

/** Filesystem driver: `<root>/<bucket>/<key>`, content type in a sidecar file. */
export class LocalObjectStorage implements ObjectStoragePort {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  async putObject(params: {
    bucket: string;
    key: string;
    body: Buffer;
    contentType: string;
  }): Promise<void> {
    const path = this.resolvePath(params.bucket, params.key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, params.body);
    await writeFile(path + CONTENT_TYPE_SUFFIX, params.contentType);
  }

  async getObject(params: { bucket: string; key: string }) {
    const path = this.resolvePath(params.bucket, params.key);
    try {
      const body = await readFile(path);
      const contentType = await readFile(
        path + CONTENT_TYPE_SUFFIX,
        'utf8',
      ).catch(() => null);
      return { body, contentType };
    } catch (error) {
      if (isNotFound(error)) {
        return null;
      }
      throw error;
    }
  }

  async deleteObject(params: { bucket: string; key: string }): Promise<void> {
    const path = this.resolvePath(params.bucket, params.key);
    await rm(path, { force: true });
    await rm(path + CONTENT_TYPE_SUFFIX, { force: true });
  }

  async deletePrefix(params: {
    bucket: string;
    prefix: string;
  }): Promise<void> {
    const base = this.resolvePath(params.bucket, params.prefix);
    // A prefix ending in "/" names a directory; otherwise match siblings by name.
    if (params.prefix.endsWith('/') || params.prefix === '') {
      await rm(base, { recursive: true, force: true });
      return;
    }
    const dir = dirname(base);
    const name = base.slice(dir.length + 1);
    const entries = await readdir(dir).catch(() => [] as string[]);
    await Promise.all(
      entries
        .filter((entry) => entry.startsWith(name))
        .map((entry) =>
          rm(resolve(dir, entry), { recursive: true, force: true }),
        ),
    );
  }

  private resolvePath(bucket: string, key: string): string {
    const bucketRoot = resolve(this.root, bucket);
    const path = resolve(bucketRoot, key);
    const insideRoot =
      bucketRoot.startsWith(this.root + sep) &&
      (path === bucketRoot || path.startsWith(bucketRoot + sep));
    if (!insideRoot) {
      throw new Error('Object path escapes the storage root');
    }
    return path;
  }
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'EISDIR')
  );
}
