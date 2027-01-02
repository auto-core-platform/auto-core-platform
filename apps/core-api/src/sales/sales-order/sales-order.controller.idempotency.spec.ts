import { describe, expect, it, vi } from 'vitest';
import { CustomerCreateIdempotencyService } from '../../customer/customer-create-idempotency.service.js';
import { createIdempotencyKeyStore } from '../../customer/http-idempotency-key.spec.support.js';
import type { CreateSalesOrderDto } from './dto/create-sales-order.dto.js';
import { SalesOrderController } from './sales-order.controller.js';

const store = () => createIdempotencyKeyStore();

function controllerFor(tenantId: string, prisma: object) {
  const idempotency = new CustomerCreateIdempotencyService(
    prisma as never,
    { getTenantId: vi.fn().mockResolvedValue(tenantId) } as never,
  );
  const service = {
    create: vi.fn().mockImplementation(() =>
      Promise.resolve({
        id: `${tenantId}-order-${service.create.mock.calls.length}`,
      }),
    ),
    findOne: vi
      .fn()
      .mockImplementation((id: string) => Promise.resolve({ id })),
  };
  return {
    controller: new SalesOrderController(
      service as never,
      {} as never,
      idempotency,
      {} as never,
    ),
    service,
  };
}

const dto = { customer_id: 'c-1', items: [] } as unknown as CreateSalesOrderDto;

describe('SalesOrderController.create idempotency (AUT-3351)', () => {
  it('creates one order for a repeated key and returns the same order', async () => {
    const { controller, service } = controllerFor('t-1', store().prisma);
    const first = await controller.create(dto, 'draft-key-1');
    const second = await controller.create(dto, 'draft-key-1');
    expect(service.create).toHaveBeenCalledTimes(1);
    expect(second.id).toBe(first.id);
  });

  it('keeps the key per tenant: on one shared store another tenant with the same key creates its own order', async () => {
    const { prisma } = store();
    const a = controllerFor('t-1', prisma);
    const b = controllerFor('t-2', prisma);
    const first = await a.controller.create(dto, 'draft-key-1');
    const other = await b.controller.create(dto, 'draft-key-1');
    expect(b.service.create).toHaveBeenCalledTimes(1);
    expect(other.id).not.toBe(first.id);
  });

  it('creates a new order for every call without a key', async () => {
    const { controller, service } = controllerFor('t-1', store().prisma);
    await controller.create(dto);
    await controller.create(dto);
    expect(service.create).toHaveBeenCalledTimes(2);
  });
});
