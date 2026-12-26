import { ConflictException, ForbiddenException } from '@nestjs/common';
import { CostBearer, Prisma } from '@prisma/client';
import {
  assertPayerReferencesPresent,
  missingPayerReferences,
  PAYER_REFERENCE_OVERRIDE_AUDIT_SOURCE,
  payerReferenceOf,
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
  const create = jest.fn().mockResolvedValue({});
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
