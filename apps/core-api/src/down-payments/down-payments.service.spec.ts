import { describe, expect, it, jest } from '@jest/globals';
import { Prisma, SalesOrderStatus } from '@prisma/client';
import { DownPaymentsService } from './down-payments.service.js';

const at = (day: string) => new Date(`${day}T00:00:00.000Z`);

describe('DownPaymentsService.create (AUT-3338)', () => {
  const completeSeller = {
    name: 'Autohaus',
    address_street: 'Weg 1',
    address_zip: '10115',
    address_city: 'Berlin',
    vat_id: 'DE123456789',
    tax_number: null,
    iban: 'DE89370400440532013000',
    email: 'info@example.com',
    phone: '+49 30 1',
    seller_contact_name: 'Kasse',
    electronic_address: 'info@example.com',
    electronic_address_scheme: 'EM',
    payment_means_code: '58',
  };

  it.each([
    ['an inactive profile', {}, 'E_INVOICE_PROFILE_INACTIVE'],
    [
      'an active profile',
      {
        ...completeSeller,
        eInvoiceSetting: {
          entitled: true,
          enabled: true,
          profile_codes: ['XRECHNUNG_CII_3_0'],
        },
      },
      'DOWN_PAYMENT_E_INVOICE_UNSUPPORTED',
    ],
  ])(
    'refuses a customer who needs an e-invoice (%s) before a number is allocated',
    async (_name, seller, code) => {
      const invoiceCreate = jest.fn();
      const tx = {
        salesOrder: {
          findFirst: async () => ({
            id: 'so-1',
            order_number: 'SO-1',
            status: SalesOrderStatus.CONFIRMED,
            vehicle: null,
            customer: { id: 'c-1', type: 'COMPANY', address_country: 'DE' },
            items: [
              {
                id: 'item-1',
                quantity: new Prisma.Decimal(1),
                unit_price: new Prisma.Decimal(1000),
                tax_rate: new Prisma.Decimal(19),
                line_discount_type: null,
                line_discount_value: null,
              },
            ],
          }),
        },
        invoiceDownPayment: { findMany: async () => [] },
        tenantSettings: {
          findFirst: async () => null,
          findUnique: async () => null,
        },
        tenant: { findFirst: async () => null, findUnique: async () => null },
        legalEntity: {
          findFirst: async () => ({
            country_iso: 'DE',
            eInvoiceSetting: null,
            eInvoiceApprovals: [],
            eInvoiceRecipients: [
              {
                customer_type: 'B2B',
                established_in_germany: true,
                required_profile: 'XRECHNUNG_CII_3_0',
                preferred_profile: null,
                pdf_consent_at: null,
              },
            ],
            ...seller,
          }),
        },
        invoice: { create: invoiceCreate },
      };
      const service = new DownPaymentsService(
        {
          $transaction: (run: (client: unknown) => unknown) => run(tx),
        } as never,
        { getTenantId: async () => 'tenant-1' } as never,
        {} as never,
        {
          lockCommitmentContext: async () => ({
            ownership: { siteId: 'site-1', legalEntityId: 'le-1' },
            issueDate: at('2027-03-01'),
          }),
        } as never,
        {} as never,
      );

      // A required format that a down payment invoice cannot be written in.
      await expect(
        service.create({ salesOrderId: 'so-1', amount: '500.00' } as never),
      ).rejects.toMatchObject({
        response: { code },
      });
      expect(invoiceCreate).not.toHaveBeenCalled();
    },
  );
});

describe('DownPaymentsService.create rounding (AUT-4724)', () => {
  /** A service over the reported order; the invoice insert stops the run once the amount is known. */
  function reportedOrder() {
    const items = [
      '135.88',
      '200.11',
      '1676.40',
      '151.26',
      '73.50',
      '6.50',
    ].map((net, index) => ({
      id: `item-${index}`,
      quantity: new Prisma.Decimal(1),
      unit_price: new Prisma.Decimal(net),
      total: new Prisma.Decimal(net),
      tax_rate: new Prisma.Decimal(19),
      line_discount_type: null,
      line_discount_value: null,
    }));
    const invoiceCreate = jest.fn(async (_args: unknown) => {
      throw new Error('stop after the amount');
    });
    const tx = {
      salesOrder: {
        findFirst: async () => ({
          id: 'so-1',
          order_number: 'SO-1',
          status: SalesOrderStatus.CONFIRMED,
          vehicle: null,
          customer: { id: 'c-1', type: 'PRIVATE', address_country: 'AT' },
          items,
        }),
      },
      invoiceDownPayment: { findMany: async () => [] },
      tenantSettings: {
        findFirst: async () => null,
        findUnique: async () => null,
      },
      tenant: { findFirst: async () => null, findUnique: async () => null },
      legalEntity: {
        findFirst: async () => ({
          country_iso: 'AT',
          eInvoiceSetting: null,
          eInvoiceApprovals: [],
          eInvoiceRecipients: [],
        }),
      },
      invoice: { create: invoiceCreate },
    };
    const service = new DownPaymentsService(
      {
        $transaction: (run: (client: unknown) => unknown) => run(tx),
      } as never,
      { getTenantId: async () => 'tenant-1' } as never,
      {} as never,
      {
        lockCommitmentContext: async () => ({
          ownership: { siteId: 'site-1', legalEntityId: 'le-1' },
          issueDate: at('2027-03-01'),
        }),
      } as never,
      {} as never,
    );

    return { service, invoiceCreate };
  }

  it('asks exactly 2,669.94 for 100 % of the reported order', async () => {
    const { service, invoiceCreate } = reportedOrder();

    await expect(
      service.create({ salesOrderId: 'so-1', percent: 100 }),
    ).rejects.toThrow('stop after the amount');

    const [{ data }] = invoiceCreate.mock.calls[0] as [
      { data: { total_gross: Prisma.Decimal } },
    ];
    expect(data.total_gross.toFixed(2)).toBe('2669.94');
  });

  it('refuses one cent more than the invoice of the reported order', async () => {
    const { service, invoiceCreate } = reportedOrder();

    await expect(
      service.create({ salesOrderId: 'so-1', amount: 2669.95 }),
    ).rejects.toMatchObject({
      response: { code: 'DOWN_PAYMENT_EXCEEDS_TOTAL' },
    });
    expect(invoiceCreate).not.toHaveBeenCalled();
  });

  it('asks for a fixed amount below the total as it was typed', async () => {
    const { service, invoiceCreate } = reportedOrder();

    await expect(
      service.create({ salesOrderId: 'so-1', amount: 500 }),
    ).rejects.toThrow('stop after the amount');

    const [{ data }] = invoiceCreate.mock.calls[0] as [
      { data: { total_gross: Prisma.Decimal } },
    ];
    expect(data.total_gross.toFixed(2)).toBe('500.00');
  });
});

describe('DownPaymentsService.list (AUT-4741)', () => {
  it('counts only settled money as paid, like the open amount of the invoice', async () => {
    const payment = (status: string, amount: string) => ({
      status,
      amount: new Prisma.Decimal(amount),
    });
    const service = new DownPaymentsService(
      {
        invoiceDownPayment: {
          findMany: async () => [
            {
              id: 'dp-1',
              invoice_id: 'inv-1',
              settled_invoice: null,
              invoice: {
                invoice_number: 'RE-1',
                date: at('2027-03-01'),
                total_net: new Prisma.Decimal('416.67'),
                total_tax: new Prisma.Decimal('83.33'),
                total_gross: new Prisma.Decimal('500'),
                fully_credited_at: null,
                status: 'PARTIALLY_PAID',
                tax_mode: 'STANDARD',
                payments: [
                  payment('SETTLED', '150'),
                  payment('SETTLED_EXTERNAL', '50'),
                  payment('PENDING', '100'),
                  payment('UNKNOWN', '20'),
                ],
              },
            },
          ],
        },
      } as never,
      { getTenantId: async () => 'tenant-1' } as never,
      { listAuthorizedSiteIds: async () => ['site-1'] } as never,
      {} as never,
      {} as never,
    );

    const { items } = await service.list({ salesOrderId: 'so-1' });

    expect(items).toEqual([
      expect.objectContaining({
        status: 'OPEN',
        received: '320.00',
        paid: '200.00',
      }),
    ]);
  });
});
