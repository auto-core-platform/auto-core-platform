import { describe, expect, it, vi } from 'vitest';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { CostBearer, Prisma } from '@prisma/client';
import {
  assertPayerReferencesPresent,
  assertSalesOrderNumbersPresent,
  draftSalesOrderRef,
  missingPayerReferences,
  PAYER_REFERENCE_OVERRIDE_AUDIT_SOURCE,
  payerReferenceOf,
  salesOrderNumberFor,
  SALES_ORDER_NUMBER_OVERRIDE_AUDIT_SOURCE,
  salesOrdersMissingNumber,
} from './invoice-payer-reference.helpers.js';

const bare = {
  payer_order_number: null,
  payer_approval_number: null,
  payer_approval_date: null,
  payer_approval_name: null,
};
const demanding = { requires_order_number: true, requires_approval: true };

function run(params: {
  overrideReason?: string;
  role?: string;
  order?: Partial<Record<keyof typeof bare, unknown>>;
  customer?: typeof demanding;
}) {
  const create = vi.fn().mockResolvedValue({});
  const tx = { auditLog: { create } } as unknown as Prisma.TransactionClient;
  const result = assertPayerReferencesPresent(tx, {
    tenantId: 'tenant-1',
    orderId: 'order-1',
    invoice: {
      customer: params.customer ?? demanding,
      workshop_order: { ...bare, ...params.order } as typeof bare,
    },
    overrideReason: params.overrideReason,
    userId: 'user-1',
    role: params.role,
  });
  return { result, create };
}

describe('payer references on an invoice (AUT-4588)', () => {
  it('stops the invoice and names what is missing', async () => {
    const { result } = run({ order: { payer_order_number: 'PO-1' } });

    const error = await result.catch((e: ConflictException) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'WORKSHOP_PAYER_REFERENCE_MISSING',
      missingOrderNumber: false,
      missingApproval: true,
    });
  });

  it.each(['OWNER', 'ADMIN'])(
    'lets %s go on with a reason, kept on the order',
    async (role) => {
      const { result, create } = run({ role, overrideReason: ' Fax folgt ' });

      await expect(result).resolves.toBeUndefined();
      expect(create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          entity_id: 'order-1',
          actor_role: role,
          source: PAYER_REFERENCE_OVERRIDE_AUDIT_SOURCE,
          after: {
            reason: 'Fax folgt',
            missingOrderNumber: true,
            missingApproval: true,
          },
        }),
      });
    },
  );

  it.each(['ACCOUNTING', 'SERVICE_ADVISOR', 'TECH', undefined])(
    'refuses the reason of %s with 403',
    async (role) => {
      const { result, create } = run({ role, overrideReason: 'Fax folgt' });

      await expect(result).rejects.toBeInstanceOf(ForbiddenException);
      expect(create).not.toHaveBeenCalled();
    },
  );

  it('asks nothing of a payer who requires nothing, such as a private customer', async () => {
    const { result, create } = run({
      customer: { requires_order_number: false, requires_approval: false },
    });

    await expect(result).resolves.toBeUndefined();
    expect(create).not.toHaveBeenCalled();
  });

  it('asks nothing for a warranty invoice and prints nothing on it', () => {
    const invoice = {
      cost_bearer: CostBearer.WARRANTY,
      customer: demanding,
      workshop_order: { ...bare, payer_order_number: 'PO-1' },
    };

    expect(missingPayerReferences(invoice)).toBeNull();
    expect(payerReferenceOf(invoice)).toBeNull();
  });

  it('freezes number, approval, day and name for the invoice', () => {
    expect(
      payerReferenceOf({
        workshop_order: {
          payer_order_number: 'PO-1',
          payer_approval_number: 'FR-77',
          payer_approval_date: new Date('2000-01-02T00:00:00.000Z'),
          payer_approval_name: 'Herr Leasing',
        },
      }),
    ).toEqual({
      order_number: 'PO-1',
      approval_number: 'FR-77',
      approval_date: '2000-01-02',
      approval_name: 'Herr Leasing',
    });
    expect(payerReferenceOf({ workshop_order: bare })).toBeNull();
  });
});

describe('order number on a sales invoice (AUT-4910)', () => {
  const orders = [
    { id: 'order-1', payer_order_number: null },
    { id: 'order-2', payer_order_number: 'PO-2' },
    { id: 'order-3' },
  ];
  const check = (params: {
    requires?: boolean;
    overrideReason?: string;
    role?: string;
    list?: typeof orders;
  }) => {
    const createMany = vi.fn().mockResolvedValue({});
    const tx = {
      auditLog: { createMany },
    } as unknown as Prisma.TransactionClient;
    const result = assertSalesOrderNumbersPresent(tx, {
      tenantId: 'tenant-1',
      recipient: { requires_order_number: params.requires ?? true },
      orders: params.list ?? orders,
      overrideReason: params.overrideReason,
      userId: 'user-1',
      role: params.role,
    });
    return { result, createMany };
  };

  it('refuses with 409 without the number when the recipient has the mark', async () => {
    const { result, createMany } = check({ overrideReason: '  ' });

    await expect(result).rejects.toMatchObject({
      status: 409,
      response: { code: 'SALES_ORDER_NUMBER_MISSING' },
    });
    expect(createMany).not.toHaveBeenCalled();
  });

  it.each(['OWNER', 'ADMIN'])(
    'lets %s issue with a reason, audited on every order without a number',
    async (role) => {
      const { result, createMany } = check({
        role,
        overrideReason: ' Fax folgt ',
      });

      await expect(result).resolves.toBeUndefined();
      const rows = createMany.mock.calls[0][0].data;
      expect(rows.map((row: { entity_id: string }) => row.entity_id)).toEqual([
        'order-1',
        'order-3',
      ]);
      expect(rows[0]).toMatchObject({
        tenant_id: 'tenant-1',
        entity_type: 'SalesOrder',
        actor_user_id: 'user-1',
        actor_role: role,
        source: SALES_ORDER_NUMBER_OVERRIDE_AUDIT_SOURCE,
        after: { reason: 'Fax folgt', missingOrderNumber: true },
      });
    },
  );

  it.each(['ACCOUNTING', 'SALES', 'TECH', undefined])(
    'refuses the reason of %s with 403',
    async (role) => {
      const { result, createMany } = check({
        role,
        overrideReason: 'Fax folgt',
      });

      await expect(result).rejects.toMatchObject({
        status: 403,
        response: { code: 'SALES_ORDER_NUMBER_OVERRIDE_FORBIDDEN' },
      });
      expect(createMany).not.toHaveBeenCalled();
    },
  );

  it('asks nothing without the mark or when every order has its number', async () => {
    await expect(check({ requires: false }).result).resolves.toBeUndefined();
    await expect(check({ list: [orders[1]] }).result).resolves.toBeUndefined();
    expect(salesOrdersMissingNumber(null, orders)).toEqual([]);
  });
});

describe('whose order number it is (AUT-4910)', () => {
  const order = {
    customer_id: 'customer-a',
    bill_to_customer_id: 'customer-b',
    payer_order_number: 'PO-B',
  };

  it("is the bill-to's, else the ordering customer's", () => {
    expect(salesOrderNumberFor(order, 'customer-b')).toBe('PO-B');
    expect(salesOrderNumberFor(order, 'customer-a')).toBeNull();
    expect(
      salesOrderNumberFor(
        { ...order, bill_to_customer_id: null },
        'customer-a',
      ),
    ).toBe('PO-B');
  });

  it('survives B -> C -> B on a draft: a real order is not modified', () => {
    const real = Object.freeze({ ...order });

    expect(
      ['customer-b', 'customer-c', 'customer-b'].map((recipient) =>
        draftSalesOrderRef(real, recipient),
      ),
    ).toMatchObject([
      { payer_order_number: 'PO-B', order_number_applies: true },
      { payer_order_number: null, order_number_applies: false },
      { payer_order_number: 'PO-B', order_number_applies: true },
    ]);
    expect(real).toStrictEqual(order);
  });

  it('keeps a missing order as it is', () => {
    expect(draftSalesOrderRef(null, 'customer-b')).toBeNull();
    expect(draftSalesOrderRef(undefined, 'customer-b')).toBeUndefined();
  });
});
