import { Prisma } from '@prisma/client';
import { CustomerCreateIdempotencyService } from './customer-create-idempotency.service.js';

type Row = { request_hash: string; response_body: unknown };

function setup() {
  const rows = new Map<string, Row>();
  const keyOf = (w: { tenant_id: string; scope: string; key: string }) =>
    [w.tenant_id, w.scope, w.key].join('|');
  const prisma = {
    httpIdempotencyKey: {
      create: jest.fn(
        ({
          data,
        }: {
          data: {
            tenant_id: string;
            scope: string;
            key: string;
            request_hash: string;
          };
        }) => {
          const id = [data.tenant_id, data.scope, data.key].join('|');
          if (rows.has(id)) {
            throw new Prisma.PrismaClientKnownRequestError('dup', {
              code: 'P2002',
              clientVersion: 'test',
            });
          }
          rows.set(id, {
            request_hash: data.request_hash,
            response_body: null,
          });
          return Promise.resolve();
        },
      ),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: { tenant_id: string; scope: string; key: string };
          data: Row;
        }) => {
          rows.get(keyOf(where))!.response_body = data.response_body;
          return Promise.resolve();
        },
      ),
      deleteMany: jest.fn(
        ({
          where,
        }: {
          where: { tenant_id: string; scope: string; key: string };
        }) => {
          rows.delete(keyOf(where));
          return Promise.resolve();
        },
      ),
      findFirst: jest.fn(
        ({
          where,
        }: {
          where: { tenant_id: string; scope: string; key: string };
        }) => Promise.resolve(rows.get(keyOf(where)) ?? null),
      ),
    },
  };
  const tenantContext = { getTenantId: jest.fn().mockResolvedValue('t-1') };
  const service = new CustomerCreateIdempotencyService(
    prisma as never,
    tenantContext as never,
  );
  return { service, prisma, rows };
}

describe('CustomerCreateIdempotencyService (AUT-2621)', () => {
  it('runs the create on every call when no key is sent (no error, no name uniqueness)', async () => {
    const { service, prisma } = setup();
    const create = jest.fn().mockResolvedValue({ id: 'c-1' });
    await service.run(undefined, { first_name: 'A' }, create);
    await service.run(undefined, { first_name: 'A' }, create);
    expect(create).toHaveBeenCalledTimes(2);
    expect(prisma.httpIdempotencyKey.create).not.toHaveBeenCalled();
  });

  it('returns the stored response for the same key and body, creating one customer', async () => {
    const { service } = setup();
    const create = jest.fn().mockResolvedValue({ id: 'c-1' });
    const first = await service.run('key-1', { a: 1, b: 2 }, create);
    const second = await service.run('key-1', { b: 2, a: 1 }, create);
    expect(first).toEqual({ id: 'c-1' });
    expect(second).toEqual({ id: 'c-1' });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('refuses the same key with another body (422 IDEMPOTENCY_KEY_REUSED)', async () => {
    const { service } = setup();
    const create = jest.fn().mockResolvedValue({ id: 'c-1' });
    await service.run('key-1', { first_name: 'A' }, create);
    await expect(
      service.run('key-1', { first_name: 'B' }, create),
    ).rejects.toMatchObject({
      status: 422,
      response: { code: 'IDEMPOTENCY_KEY_REUSED' },
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('answers 409 while the first request with the key is still running', async () => {
    const { service } = setup();
    let release: (v: unknown) => void = () => undefined;
    const slow = jest.fn(() => new Promise((resolve) => (release = resolve)));
    const first = service.run('key-1', { x: 1 }, slow);
    await new Promise((r) => setImmediate(r));
    await expect(
      service.run('key-1', { x: 1 }, jest.fn()),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'IDEMPOTENCY_KEY_IN_PROGRESS' },
    });
    release({ id: 'c-1' });
    await expect(first).resolves.toEqual({ id: 'c-1' });
  });

  it('frees the key when the create fails, so a retry can run', async () => {
    const { service, rows } = setup();
    await expect(
      service.run('key-1', { x: 1 }, () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
    expect(rows.size).toBe(0);
    const create = jest.fn().mockResolvedValue({ id: 'c-2' });
    await expect(service.run('key-1', { x: 1 }, create)).resolves.toEqual({
      id: 'c-2',
    });
  });

  it.each(['', '   ', 'a'.repeat(129), 'has space', 'ümlaut'])(
    'rejects the invalid key %j with 400 IDEMPOTENCY_KEY_INVALID',
    async (key) => {
      const { service } = setup();
      await expect(service.run(key, {}, jest.fn())).rejects.toMatchObject({
        status: 400,
        response: { code: 'IDEMPOTENCY_KEY_INVALID' },
      });
    },
  );
});
