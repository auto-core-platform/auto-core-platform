import { NotFoundException } from '@nestjs/common';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from '@jest/globals';
import { recipientRow } from './collective-source.spec.support.js';

// This path is read by jest at run time, before the module under test is loaded.
jest.unstable_mockModule('../../site/document-retarget.helpers.js', () => ({
  lockLegalEntityAndAssertActive: jest.fn(async () => undefined),
  lockSitesBeforeFinanceSettings: jest.fn(async () => undefined),
}));

const { CollectiveInvoiceRecipientService } =
  await import('./collective-invoice-recipient.service.js');

const dto = { creditNoteId: 'note-1', recipientCustomerId: 'customer-2' };

const openDelivery = (number: number, recipient = 'customer-1') => ({
  id: `delivery-${number}`,
  sales_order_id: `order-${number}`,
  recipient_customer_id: recipient,
});

function setup(
  options: { deliveries?: object[]; recipient?: object | null } = {},
) {
  const { deliveries = [openDelivery(1), openDelivery(2)] } = options;
  const recipient =
    options.recipient === null
      ? null
      : recipientRow({
          id: 'customer-2',
          is_walk_in: false,
          vat_id: null,
          ...options.recipient,
        });
  const reads = <T>(value: T) => jest.fn(async (_args: unknown) => value);
  const writes = () => jest.fn(async (_args: unknown) => ({ count: 1 }));
  const tx = {
    $queryRaw: jest.fn(async () => []),
    salesDelivery: { findMany: reads(deliveries), updateMany: writes() },
    salesOrder: { updateMany: writes() },
    salesOrderItem: { count: reads(0) },
    customer: {
      findFirst: reads(recipient),
      findFirstOrThrow: reads(recipient),
    },
    legalEntity: {
      findFirstOrThrow: reads({ country_iso: 'AT', vat_id: 'ATU12345678' }),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (run: (client: typeof tx) => unknown) =>
      run(tx),
    ),
    creditNote: {
      findFirst: reads<object | null>({
        site_id: 'site-1',
        legal_entity_id: 'entity-1',
      }),
    },
  };
  const audit = {
    recordTenantMutation: jest.fn(async (_row: object, _tx: unknown) => {}),
  };
  const service = new CollectiveInvoiceRecipientService(
    prisma as never,
    { getTenantId: async () => 'tenant-1' } as never,
    { listAuthorizedSiteIds: async () => ['site-1'] } as never,
    audit as never,
  );
  return { tx, prisma, audit, service };
}

const refusal = (code: string) => ({ response: { code } });

describe('CollectiveInvoiceRecipientService (AUT-4541)', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-15T10:00:00.000Z') });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('writes the recipient on the orders and the deliveries and logs old and new', async () => {
    const { tx, audit, service } = setup();
    await service.change(dto);

    const orders = {
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      id: { in: ['order-1', 'order-2'] },
    };
    expect(tx.salesOrder.updateMany.mock.calls).toEqual([
      // Its own order needs no separate payer.
      [
        {
          where: { ...orders, customer_id: 'customer-2' },
          data: { bill_to_customer_id: null, payer_order_number: null },
        },
      ],
      [
        {
          where: { ...orders, customer_id: { not: 'customer-2' } },
          data: {
            bill_to_customer_id: 'customer-2',
            payer_order_number: null,
          },
        },
      ],
    ]);
    expect(tx.salesDelivery.updateMany).toHaveBeenCalledWith({
      where: { ...orders, id: { in: ['delivery-1', 'delivery-2'] } },
      data: { recipient_customer_id: 'customer-2' },
    });
    expect(audit.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        entityType: 'CreditNote',
        entityId: 'note-1',
        source: 'collective_recipient_change',
        before: { recipient_customer_id: 'customer-1' },
        after: { recipient_customer_id: 'customer-2' },
      }),
      tx,
    );
  });

  it("AUT-4910: clears the customer's order number on every order whose recipient changes", async () => {
    const { tx, service } = setup();
    await service.change(dto);

    expect(tx.salesOrder.updateMany).toHaveBeenCalledTimes(2);
    for (const [args] of tx.salesOrder.updateMany.mock.calls) {
      expect(args).toMatchObject({ data: { payer_order_number: null } });
    }
  });

  it('changes nothing when the recipient is already set', async () => {
    const { tx, audit, service } = setup({
      deliveries: [openDelivery(1, 'customer-2')],
    });
    await service.change(dto);
    expect(tx.salesOrder.updateMany).not.toHaveBeenCalled();
    expect(audit.recordTenantMutation).not.toHaveBeenCalled();
  });

  it('hides a credit note of another site', async () => {
    const { prisma, service } = setup();
    prisma.creditNote.findFirst.mockResolvedValue(null);
    await expect(service.change(dto)).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.creditNote.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'note-1',
          tenant_id: 'tenant-1',
          site_id: { in: ['site-1'] },
        },
      }),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    [
      'nothing is open',
      { deliveries: [] },
      'COLLECTIVE_RECIPIENT_NOT_CHANGEABLE',
    ],
    [
      'the customer is unknown',
      { recipient: null },
      'CUSTOMER_BILL_TO_NOT_FOUND',
    ],
    [
      'it is the walk-in customer',
      { recipient: { is_walk_in: true } },
      'COLLECTIVE_RECIPIENT_NOT_ALLOWED',
    ],
    [
      'the goods would leave the country',
      { recipient: { address_country: 'CH' } },
      'COLLECTIVE_RECIPIENT_NOT_ALLOWED',
    ],
  ])('refuses when %s', async (_name, options, code) => {
    const { tx, service } = setup(options);
    await expect(service.change(dto)).rejects.toMatchObject(refusal(code));
    expect(tx.salesOrder.updateMany).not.toHaveBeenCalled();
    expect(tx.salesDelivery.updateMany).not.toHaveBeenCalled();
  });
});
