import { vi } from 'vitest';
import { Prisma } from '@prisma/client';

type KeyWhere = { tenant_id: string; scope: string; key: string };
type Row = { request_hash: string; resource_id: string | null };

/** In-memory `httpIdempotencyKey` delegate for specs of code that uses CustomerCreateIdempotencyService. */
export function createIdempotencyKeyStore() {
  const rows = new Map<string, Row>();
  const keyOf = (w: KeyWhere) => [w.tenant_id, w.scope, w.key].join('|');
  const prisma = {
    httpIdempotencyKey: {
      create: vi.fn(
        ({
          data,
        }: {
          data: KeyWhere & { request_hash: string; expires_at: Date };
        }) => {
          if (rows.has(keyOf(data))) {
            throw new Prisma.PrismaClientKnownRequestError('dup', {
              code: 'P2002',
              clientVersion: 'test',
            });
          }
          rows.set(keyOf(data), {
            request_hash: data.request_hash,
            resource_id: null,
          });
          return Promise.resolve();
        },
      ),
      updateMany: vi.fn(({ where, data }: { where: KeyWhere; data: Row }) => {
        rows.get(keyOf(where))!.resource_id = data.resource_id;
        return Promise.resolve();
      }),
      deleteMany: vi.fn(
        ({ where }: { where: Partial<KeyWhere> & { tenant_id: string } }) => {
          if (where.key !== undefined) {
            rows.delete(keyOf(where as KeyWhere));
          }
          return Promise.resolve();
        },
      ),
      findFirst: vi.fn(({ where }: { where: KeyWhere }) =>
        Promise.resolve(rows.get(keyOf(where)) ?? null),
      ),
    },
  };
  return { rows, prisma };
}
