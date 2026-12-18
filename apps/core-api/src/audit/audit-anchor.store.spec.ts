import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  AuditAnchorExistsError,
  auditAnchorKey,
  createAuditAnchorStore,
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
    expect(await readdir(join(root, 'anchors', 'audit-anchors', 'tenant-1'))).toHaveLength(1);
  });

  it('offers no way to overwrite or delete an anchor', () => {
    expect(Object.getOwnPropertyNames(Object.getPrototypeOf(store)).sort()).toEqual(
      ['append', 'constructor', 'dir', 'latest'],
    );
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
      createAuditAnchorStore({ AUDIT_ANCHOR_BUCKET: 'b', STORAGE_DRIVER: 'local' }),
    ).toThrow(/STORAGE_LOCAL_ROOT/);
  });
});
