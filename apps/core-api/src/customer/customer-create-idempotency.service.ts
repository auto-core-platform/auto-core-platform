import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DryRunStorage } from '../dry-run/dry-run.storage.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
const IDEMPOTENCY_KEY_INVALID_CODE = 'IDEMPOTENCY_KEY_INVALID';
const IDEMPOTENCY_KEY_REUSED_CODE = 'IDEMPOTENCY_KEY_REUSED';
const IDEMPOTENCY_KEY_IN_PROGRESS_CODE = 'IDEMPOTENCY_KEY_IN_PROGRESS';

export const CUSTOMER_CREATE_IDEMPOTENCY_SCOPE = 'customers.create';
const SCOPE = CUSTOMER_CREATE_IDEMPOTENCY_SCOPE;
const TTL_MS = 24 * 60 * 60 * 1000;
const MAX_KEY_LENGTH = 128;
const KEY_PATTERN = /^[\x21-\x7e]+$/;

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries
      .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function hashIdempotencyBody(body: unknown): string {
  return createHash('sha256').update(stableStringify(body)).digest('hex');
}

function fail(
  Exception: typeof BadRequestException,
  message: string,
  code: string,
): never {
  throw new Exception({ message, code });
}

/** The trimmed key; refuses one that is not 1 to 128 printable characters. */
export function parseIdempotencyKey(rawKey: string): string {
  const key = rawKey.trim();
  if (
    key.length === 0 ||
    key.length > MAX_KEY_LENGTH ||
    !KEY_PATTERN.test(key)
  ) {
    fail(
      BadRequestException,
      'Idempotency-Key must be 1 to 128 printable characters.',
      IDEMPOTENCY_KEY_INVALID_CODE,
    );
  }
  return key;
}

/**
 * AUT-2621: `POST /customers` honours an optional `Idempotency-Key`. The same key with the same body returns the
 * stored response and creates no second customer; the same key with another body is refused. Without a key the
 * request runs as before (no name uniqueness).
 */
@Injectable()
export class CustomerCreateIdempotencyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /**
   * `scope` separates other resources that reuse the store (default: customers). `create` makes the customer, `idOf` reads its id, `load` re-reads the customer for a replay (a deleted customer
   * answers 404 there). Only the id is stored. A dry run never touches the store.
   */
  async run<T>(
    rawKey: string | undefined,
    body: unknown,
    create: () => Promise<T>,
    idOf: (result: T) => string,
    load: (id: string) => Promise<T>,
    scope: string = SCOPE,
  ): Promise<T> {
    if (rawKey === undefined || DryRunStorage.isDryRun()) {
      return create();
    }
    const key = parseIdempotencyKey(rawKey);
    const tenantId = await this.tenantContext.getTenantId();
    const requestHash = hashIdempotencyBody(body);
    const where = { tenant_id: tenantId, scope, key };

    await this.purgeExpired(tenantId);
    const claimed = await this.claim(tenantId, scope, key, requestHash);
    if (!claimed) {
      return this.replay<T>(where, requestHash, load);
    }
    let result: T;
    try {
      result = await create();
    } catch (error) {
      await this.prisma.httpIdempotencyKey.deleteMany({ where }).catch(() => {
        // The claim is already gone; a retry can run.
      });
      throw error;
    }
    // The customer exists now: a failure here keeps the claim (a retry answers 409 until it expires) instead of
    // freeing the key for a second customer.
    await this.prisma.httpIdempotencyKey.updateMany({
      where,
      data: { resource_id: idOf(result) },
    });
    return result;
  }

  /** Rows live one day; expired rows of the tenant are removed on the next keyed request. */
  private async purgeExpired(tenantId: string): Promise<void> {
    await this.prisma.httpIdempotencyKey.deleteMany({
      where: { tenant_id: tenantId, expires_at: { lt: new Date() } },
    });
  }

  private async claim(
    tenantId: string,
    scope: string,
    key: string,
    requestHash: string,
  ): Promise<boolean> {
    try {
      await this.prisma.httpIdempotencyKey.create({
        data: {
          tenant_id: tenantId,
          scope,
          key,
          request_hash: requestHash,
          expires_at: new Date(Date.now() + TTL_MS),
        },
      });
      return true;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return false;
      }
      throw error;
    }
  }

  private async replay<T>(
    where: { tenant_id: string; scope: string; key: string },
    requestHash: string,
    load: (id: string) => Promise<T>,
  ): Promise<T> {
    const stored = await this.prisma.httpIdempotencyKey.findFirst({ where });
    if (!stored) {
      fail(
        ConflictException,
        'The request with this Idempotency-Key is still being processed.',
        IDEMPOTENCY_KEY_IN_PROGRESS_CODE,
      );
    }
    if (stored.request_hash !== requestHash) {
      fail(
        UnprocessableEntityException,
        'This Idempotency-Key was already used with a different request body.',
        IDEMPOTENCY_KEY_REUSED_CODE,
      );
    }
    if (stored.resource_id === null) {
      fail(
        ConflictException,
        'The request with this Idempotency-Key is still being processed.',
        IDEMPOTENCY_KEY_IN_PROGRESS_CODE,
      );
    }
    return load(stored.resource_id);
  }
}
