import { Prisma } from '@prisma/client';
import { CustomerCreateIdempotencyService } from '../../customer/customer-create-idempotency.service.js';
import type { CreateSalesOrderDto } from './dto/create-sales-order.dto.js';
import { SalesOrderController } from './sales-order.controller.js';

type Where = { tenant_id: string; scope: string; key: string };

function setup(tenantId = 't-1') {
  const rows = new Map<
    string,
    { request_hash: string; resource_id: string | null }
  >();
  const idOf = (w: Where) => [w.tenant_id, w.scope, w.key].join('|');
  const prisma = {
    httpIdempotencyKey: {
      create: jest.fn(
        ({ data }: { data: Where & { request_hash: string } }) => {
          if (rows.has(idOf(data))) {
            return Promise.reject(
              new Prisma.PrismaClientKnownRequestError('dup', {
                code: 'P2002',
                clientVersion: 'test',
              }),
            );
          }
          rows.set(idOf(data), {
            request_hash: data.request_hash,
            resource_id: null,
          });
          return Promise.resolve();
        },
      ),
      updateMany: jest.fn(
        ({ where, data }: { where: Where; data: { resource_id: string } }) => {
          rows.get(idOf(where))!.resource_id = data.resource_id;
          return Promise.resolve();
        },
      ),
      deleteMany: jest.fn(({ where }: { where: Where }) => {
        if (where.key !== undefined) rows.delete(idOf(where));
        return Promise.resolve();
      }),
      findFirst: jest.fn(({ where }: { where: Where }) =>
        Promise.resolve(rows.get(idOf(where)) ?? null),
      ),
    },
  };
  const idempotency = new CustomerCreateIdempotencyService(
    prisma as never,
    { getTenantId: jest.fn().mockResolvedValue(tenantId) } as never,
  );
  const service = {
    create: jest
      .fn()
      .mockImplementation(() =>
        Promise.resolve({ id: `order-${service.create.mock.calls.length}` }),
      ),
    findOne: jest
      .fn()
      .mockImplementation((id: string) => Promise.resolve({ id })),
  };
  const controller = new SalesOrderController(
    service as never,
    {} as never,
    idempotency,
  );
  return { controller, service, rows };
}

const dto = { customer_id: 'c-1', items: [] } as unknown as CreateSalesOrderDto;

describe('SalesOrderController.create idempotency (AUT-3351)', () => {
  it('creates one order for a repeated key and returns the same order', async () => {
    const { controller, service } = setup();
    const first = await controller.create(dto, 'draft-key-1');
    const second = await controller.create(dto, 'draft-key-1');
    expect(service.create).toHaveBeenCalledTimes(1);
    expect(second.id).toBe(first.id);
  });

  it('keeps the key per tenant: another tenant with the same key creates its own order', async () => {
    const a = setup('t-1');
    const b = setup('t-2');
    await a.controller.create(dto, 'draft-key-1');
    await b.controller.create(dto, 'draft-key-1');
    expect(a.service.create).toHaveBeenCalledTimes(1);
    expect(b.service.create).toHaveBeenCalledTimes(1);
    expect([...a.rows.keys()][0]).toContain('t-1|');
    expect([...b.rows.keys()][0]).toContain('t-2|');
  });

  it('creates a new order for every call without a key', async () => {
    const { controller, service } = setup();
    await controller.create(dto);
    await controller.create(dto);
    expect(service.create).toHaveBeenCalledTimes(2);
  });
});
