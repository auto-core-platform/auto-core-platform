import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { Storage } from '@google-cloud/storage';

/** Head of a tenant's hash chain, held outside the database (AUT-2668). */
export type AuditAnchor = {
  tenantId: string;
  chainIndex: number;
  hash: string;
  anchoredAt: string;
};

export const AUDIT_ANCHOR_STORE = Symbol('AUDIT_ANCHOR_STORE');

/**
 * Append-only: there is deliberately no overwrite or delete. Writing an existing position fails, so the application
 * can never replace an anchor, only add newer ones.
 */
export interface AuditAnchorStore {
  append(anchor: AuditAnchor): Promise<void>;
  /** The anchor with the highest chain index of the tenant, null when none exists. */
  latest(tenantId: string): Promise<AuditAnchor | null>;
}

export class AuditAnchorExistsError extends Error {
  constructor(tenantId: string, chainIndex: number) {
    super(`Audit anchor ${tenantId}/${chainIndex} already exists`);
  }
}

const KEY_WIDTH = 10;
const MAX_INDEX = 10 ** KEY_WIDTH - 1;

/** Keys list ascending, so the index is inverted: the newest anchor is the first key of the tenant prefix. */
function tenantPrefix(tenantId: string): string {
  return `audit-anchors/${tenantId}/`;
}

function anchorFileName(chainIndex: number): string {
  return `${String(MAX_INDEX - chainIndex).padStart(KEY_WIDTH, '0')}.json`;
}

export function auditAnchorKey(tenantId: string, chainIndex: number): string {
  return `${tenantPrefix(tenantId)}${anchorFileName(chainIndex)}`;
}

function parseAnchor(body: Buffer): AuditAnchor {
  return JSON.parse(body.toString('utf8')) as AuditAnchor;
}

/** GCS driver: create-only writes (`ifGenerationMatch: 0`); the bucket should carry a retention policy. */
export class GcsAuditAnchorStore implements AuditAnchorStore {
  constructor(
    private readonly bucket: string,
    private readonly storage: Storage = new Storage(),
  ) {}

  async append(anchor: AuditAnchor): Promise<void> {
    try {
      await this.storage
        .bucket(this.bucket)
        .file(auditAnchorKey(anchor.tenantId, anchor.chainIndex))
        .save(JSON.stringify(anchor), {
          resumable: false,
          preconditionOpts: { ifGenerationMatch: 0 },
          metadata: {
            contentType: 'application/json',
            cacheControl: 'private, no-store',
          },
        });
    } catch (error) {
      if (isStatus(error, 412)) {
        throw new AuditAnchorExistsError(anchor.tenantId, anchor.chainIndex);
      }
      throw error;
    }
  }

  async latest(tenantId: string): Promise<AuditAnchor | null> {
    const [files] = await this.storage
      .bucket(this.bucket)
      .getFiles({ prefix: tenantPrefix(tenantId), maxResults: 1 });
    const first = files[0];
    if (!first) return null;
    const [body] = await first.download();
    return parseAnchor(body);
  }
}

/** Filesystem driver for self-hosted installs and tests; `wx` makes every write create-only. */
export class LocalAuditAnchorStore implements AuditAnchorStore {
  private readonly root: string;

  constructor(root: string, bucket: string) {
    this.root = resolve(root, bucket);
  }

  async append(anchor: AuditAnchor): Promise<void> {
    const dir = this.dir(anchor.tenantId);
    await mkdir(dir, { recursive: true });
    try {
      await writeFile(
        resolve(dir, anchorFileName(anchor.chainIndex)),
        JSON.stringify(anchor),
        { flag: 'wx' },
      );
    } catch (error) {
      if (isCode(error, 'EEXIST')) {
        throw new AuditAnchorExistsError(anchor.tenantId, anchor.chainIndex);
      }
      throw error;
    }
  }

  async latest(tenantId: string): Promise<AuditAnchor | null> {
    const dir = this.dir(tenantId);
    const names = await readdir(dir).catch((error: unknown) => {
      if (isCode(error, 'ENOENT')) return [] as string[];
      throw error;
    });
    const first = names.sort()[0];
    if (!first) return null;
    return parseAnchor(await readFile(resolve(dir, first)));
  }

  private dir(tenantId: string): string {
    const dir = resolve(this.root, tenantPrefix(tenantId));
    if (!dir.startsWith(this.root + sep)) {
      throw new Error('Anchor path escapes the storage root');
    }
    return dir;
  }
}

/** Null when no `AUDIT_ANCHOR_BUCKET` is configured: the anchor is then reported as not set up. */
export function createAuditAnchorStore(
  env: NodeJS.ProcessEnv = process.env,
): AuditAnchorStore | null {
  const bucket = env.AUDIT_ANCHOR_BUCKET?.trim();
  if (!bucket) return null;
  if (env.STORAGE_DRIVER?.trim().toLowerCase() === 'local') {
    const root = env.STORAGE_LOCAL_ROOT?.trim();
    if (!root) {
      throw new Error(
        'STORAGE_LOCAL_ROOT is required when STORAGE_DRIVER=local',
      );
    }
    return new LocalAuditAnchorStore(root, bucket);
  }
  return new GcsAuditAnchorStore(bucket);
}

function isCode(error: unknown, code: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === code
  );
}

function isStatus(error: unknown, status: number): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    Number(error.code) === status
  );
}
