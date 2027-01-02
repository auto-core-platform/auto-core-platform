import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Storage } from '@google-cloud/storage';
import {
  AuditAnchorExistsError,
  auditAnchorKey,
  createAuditAnchorStore,
  GcsAuditAnchorStore,
  LocalAuditAnchorStore,
  type AuditAnchor,
} from './audit-anchor.store.js';

const anchor = (chainIndex: number, hash: string): AuditAnchor => ({
  tenantId: 'tenant-1',
  chainIndex,
  hash,
  anchoredAt: '2026-12-18T10:00:00.000Z',
});

describe('LocalAuditAnchorStore (AUT-2668)', () => {
  let root: string;
  let store: LocalAuditAnchorStore;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'audit-anchor-'));
    store = new LocalAuditAnchorStore(root, 'anchors');
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('returns null for a tenant without anchors', async () => {
    await expect(store.latest('tenant-1')).resolves.toBeNull();
  });

  it('returns the anchor with the highest chain index, per tenant', async () => {
    await store.append(anchor(9, 'h9'));
    await store.append(anchor(10, 'h10'));
    await store.append(anchor(2, 'h2'));
    await store.append({ ...anchor(99, 'other'), tenantId: 'tenant-2' });

    await expect(store.latest('tenant-1')).resolves.toMatchObject({
      chainIndex: 10,
      hash: 'h10',
    });
  });

  it('never overwrites an anchor: a second write for the same position fails and keeps the original', async () => {
    await store.append(anchor(5, 'original'));

    await expect(store.append(anchor(5, 'forged'))).rejects.toBeInstanceOf(
      AuditAnchorExistsError,
    );
    await expect(store.latest('tenant-1')).resolves.toMatchObject({
      hash: 'original',
    });
    expect(
      await readdir(join(root, 'anchors', 'audit-anchors', 'tenant-1')),
    ).toHaveLength(1);
  });
});

describe('auditAnchorKey / createAuditAnchorStore', () => {
  it('sorts the newest anchor first', () => {
    expect(auditAnchorKey('t', 10) < auditAnchorKey('t', 9)).toBe(true);
  });

  it('is off without a bucket and local with STORAGE_DRIVER=local', () => {
    expect(createAuditAnchorStore({})).toBeNull();
    expect(
      createAuditAnchorStore({
        AUDIT_ANCHOR_BUCKET: 'b',
        STORAGE_DRIVER: 'local',
        STORAGE_LOCAL_ROOT: '/tmp/x',
      }),
    ).toBeInstanceOf(LocalAuditAnchorStore);
    expect(() =>
      createAuditAnchorStore({
        AUDIT_ANCHOR_BUCKET: 'b',
        STORAGE_DRIVER: 'local',
      }),
    ).toThrow(/STORAGE_LOCAL_ROOT/);
  });
});

const resolves = (value?: unknown) =>
  vi.fn<() => Promise<unknown>>().mockResolvedValue(value);
const rejects = (error: unknown) =>
  vi.fn<() => Promise<unknown>>().mockRejectedValue(error);

describe('GcsAuditAnchorStore (AUT-2668)', () => {
  const build = (save: unknown, getFiles: unknown = vi.fn()) => {
    const file = vi.fn((_key: string) => ({ save }));
    const bucket = vi.fn((_name: string) => ({ file, getFiles }));
    return {
      store: new GcsAuditAnchorStore('anchor-bucket', {
        bucket,
      } as unknown as Storage),
      file,
      bucket,
      getFiles,
    };
  };

  it('writes create-only (ifGenerationMatch 0) to the inverted key of the anchor bucket', async () => {
    const save = resolves(undefined);
    const { store, file, bucket } = build(save);

    await store.append(anchor(5, 'h5'));

    expect(bucket).toHaveBeenCalledWith('anchor-bucket');
    expect(file).toHaveBeenCalledWith(auditAnchorKey('tenant-1', 5));
    expect(save).toHaveBeenCalledWith(
      JSON.stringify(anchor(5, 'h5')),
      expect.objectContaining({ preconditionOpts: { ifGenerationMatch: 0 } }),
    );
  });

  it.each([
    [
      'a 412 precondition failure (anchor exists)',
      { code: 412 },
      AuditAnchorExistsError,
    ],
    ['a string 412 code', { code: '412' }, AuditAnchorExistsError],
    ['a permission error', { code: 403 }, Object],
    ['a plain error', new Error('network'), Error],
  ])('maps %s', async (_name, failure, expected) => {
    const { store } = build(rejects(failure));

    const result = await store.append(anchor(5, 'h5')).catch((e: unknown) => e);

    expect(result).toBeInstanceOf(expected);
    if (expected === AuditAnchorExistsError) return;
    expect(result).toBe(failure);
  });

  it('reads the newest anchor: lists the tenant prefix with maxResults 1 and parses the first file', async () => {
    const download = resolves([Buffer.from(JSON.stringify(anchor(9, 'h9')))]);
    const getFiles = resolves([[{ download }]]);
    const { store } = build(vi.fn(), getFiles);

    await expect(store.latest('tenant-1')).resolves.toEqual(anchor(9, 'h9'));
    expect(getFiles).toHaveBeenCalledWith({
      prefix: 'audit-anchors/tenant-1/',
      maxResults: 1,
    });
  });

  it('returns null when the tenant has no anchor', async () => {
    const { store } = build(vi.fn(), resolves([[]]));

    await expect(store.latest('tenant-1')).resolves.toBeNull();
  });
});
