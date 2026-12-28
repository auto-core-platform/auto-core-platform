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
