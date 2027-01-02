import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Storage } from '@google-cloud/storage';
import { GcsObjectStorage } from './gcs-object-storage.js';
import { LocalObjectStorage } from './local-object-storage.js';
import {
  createObjectStorage,
  resolveObjectStorageDriver,
} from './object-storage.factory.js';
import type { ObjectStoragePort } from './object-storage.port.js';

/** Minimal in-memory stand-in for the parts of @google-cloud/storage we use. */
function fakeGcsStorage(): Storage {
  const objects = new Map<string, { body: Buffer; contentType: string }>();
  const id = (bucket: string, key: string) => `${bucket}/${key}`;
  const bucket = (name: string) => ({
    file: (key: string) => ({
      save: (body: Buffer, opts: { metadata: { contentType: string } }) => {
        objects.set(id(name, key), {
          body,
          contentType: opts.metadata.contentType,
        });
        return Promise.resolve();
      },
      download: () => {
        const o = objects.get(id(name, key));
        return o
          ? Promise.resolve([o.body])
          : Promise.reject(Object.assign(new Error('missing'), { code: 404 }));
      },
      getMetadata: () => {
        const o = objects.get(id(name, key));
        return o
          ? Promise.resolve([{ contentType: o.contentType }])
          : Promise.reject(Object.assign(new Error('missing'), { code: 404 }));
      },
      delete: () => {
        objects.delete(id(name, key));
        return Promise.resolve();
      },
    }),
    getFiles: ({ prefix }: { prefix: string }) =>
      Promise.resolve([
        [...objects.keys()]
          .filter((k) => k.startsWith(id(name, prefix)))
          .map((k) => ({
            delete: () => {
              objects.delete(k);
              return Promise.resolve();
            },
          })),
      ]),
  });
  return { bucket } as unknown as Storage;
}

describe.each([
  [
    'gcs',
    () =>
      Promise.resolve({
        port: new GcsObjectStorage(fakeGcsStorage()),
        cleanup: () => Promise.resolve(),
      }),
  ],
  [
    'local',
    async () => {
      const root = await mkdtemp(join(tmpdir(), 'acp-storage-'));
      return {
        port: new LocalObjectStorage(root),
        cleanup: () => rm(root, { recursive: true, force: true }),
      };
    },
  ],
])('ObjectStoragePort contract (%s)', (_name, setup) => {
  let port: ObjectStoragePort;
  let cleanup: () => Promise<void>;

  beforeEach(async () => {
    ({ port, cleanup } = await setup());
  });
  afterEach(() => cleanup());

  it('round-trips bytes and content type', async () => {
    const body = Buffer.from('hello');
    await port.putObject({
      bucket: 'b',
      key: 'a/x.pdf',
      body,
      contentType: 'application/pdf',
    });
    const got = await port.getObject({ bucket: 'b', key: 'a/x.pdf' });
    expect(got?.body.equals(body)).toBe(true);
    expect(got?.contentType).toBe('application/pdf');
  });

  it('returns null for a missing object', async () => {
    expect(await port.getObject({ bucket: 'b', key: 'nope' })).toBeNull();
  });

  it('deleteObject is idempotent', async () => {
    await port.putObject({
      bucket: 'b',
      key: 'k',
      body: Buffer.from('1'),
      contentType: 'text/plain',
    });
    await port.deleteObject({ bucket: 'b', key: 'k' });
    await port.deleteObject({ bucket: 'b', key: 'k' });
    expect(await port.getObject({ bucket: 'b', key: 'k' })).toBeNull();
  });

  it('deletePrefix removes only objects under the prefix', async () => {
    const put = (key: string) =>
      port.putObject({
        bucket: 'b',
        key,
        body: Buffer.from(key),
        contentType: 'text/plain',
      });
    await put('t1/i1/page-1');
    await put('t1/i1/page-2');
    await put('t1/i2/page-1');
    await port.deletePrefix({ bucket: 'b', prefix: 't1/i1/' });
    expect(
      await port.getObject({ bucket: 'b', key: 't1/i1/page-1' }),
    ).toBeNull();
    expect(
      await port.getObject({ bucket: 'b', key: 't1/i1/page-2' }),
    ).toBeNull();
    expect(
      await port.getObject({ bucket: 'b', key: 't1/i2/page-1' }),
    ).not.toBeNull();
  });

  it('deletePrefix on a missing prefix is a no-op', async () => {
    await expect(
      port.deletePrefix({ bucket: 'b', prefix: 'none/' }),
    ).resolves.toBeUndefined();
  });
});

describe('LocalObjectStorage path safety', () => {
  it('rejects keys that escape the bucket directory', async () => {
    const root = await mkdtemp(join(tmpdir(), 'acp-storage-'));
    try {
      const port = new LocalObjectStorage(root);
      await expect(
        port.putObject({
          bucket: 'b',
          key: '../evil',
          body: Buffer.from('x'),
          contentType: 'text/plain',
        }),
      ).rejects.toThrow('escapes');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('object storage driver selection', () => {
  it('defaults to gcs', () => {
    expect(resolveObjectStorageDriver({})).toBe('gcs');
    expect(resolveObjectStorageDriver({ STORAGE_DRIVER: 'GCS' })).toBe('gcs');
  });

  it('selects local and requires a root', () => {
    expect(resolveObjectStorageDriver({ STORAGE_DRIVER: 'local' })).toBe(
      'local',
    );
    expect(() => createObjectStorage({ STORAGE_DRIVER: 'local' })).toThrow(
      'STORAGE_LOCAL_ROOT',
    );
    expect(
      createObjectStorage({
        STORAGE_DRIVER: 'local',
        STORAGE_LOCAL_ROOT: '/tmp/x',
      }),
    ).toBeInstanceOf(LocalObjectStorage);
  });

  it('rejects unknown drivers', () => {
    expect(() => resolveObjectStorageDriver({ STORAGE_DRIVER: 's3' })).toThrow(
      'Unsupported',
    );
  });
});
