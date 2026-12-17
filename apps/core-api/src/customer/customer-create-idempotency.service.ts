import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key';
const IDEMPOTENCY_KEY_INVALID_CODE = 'IDEMPOTENCY_KEY_INVALID';
const IDEMPOTENCY_KEY_REUSED_CODE = 'IDEMPOTENCY_KEY_REUSED';
const IDEMPOTENCY_KEY_IN_PROGRESS_CODE = 'IDEMPOTENCY_KEY_IN_PROGRESS';

const SCOPE = 'customers.create';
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

function hashBody(body: unknown): string {
  return createHash('sha256').update(stableStringify(body)).digest('hex');
}

function fail(
  Exception: typeof BadRequestException,
  message: string,
  code: string,
): never {
  throw new Exception({ message, code });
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

  async run<T>(
    rawKey: string | undefined,
    body: unknown,
    create: () => Promise<T>,
  ): Promise<T> {
    if (rawKey === undefined) {
      return create();
    }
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
    const tenantId = await this.tenantContext.getTenantId();
    const requestHash = hashBody(body);
    const where = {
      tenant_id_scope_key: { tenant_id: tenantId, scope: SCOPE, key },
    };

    const claimed = await this.claim(tenantId, key, requestHash);
    if (!claimed) {
      return this.replay<T>(where, requestHash);
    }
    try {
      const result = await create();
      await this.prisma.httpIdempotencyKey.update({
        where,
        data: { response_body: result as Prisma.InputJsonValue },
      });
      return result;
    } catch (error) {
      await this.prisma.httpIdempotencyKey.delete({ where }).catch(() => {
        // The claim is already gone; a retry can run.
      });
      throw error;
    }
  }

  private async claim(
    tenantId: string,
    key: string,
    requestHash: string,
  ): Promise<boolean> {
    try {
      await this.prisma.httpIdempotencyKey.create({
        data: {
          tenant_id: tenantId,
          scope: SCOPE,
          key,
          request_hash: requestHash,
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
    where: {
      tenant_id_scope_key: { tenant_id: string; scope: string; key: string };
    },
    requestHash: string,
  ): Promise<T> {
    const stored = await this.prisma.httpIdempotencyKey.findUnique({ where });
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
    if (stored.response_body === null) {
      fail(
        ConflictException,
        'The request with this Idempotency-Key is still being processed.',
        IDEMPOTENCY_KEY_IN_PROGRESS_CODE,
      );
    }
    return stored.response_body as T;
  }
}
