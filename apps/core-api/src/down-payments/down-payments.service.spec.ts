import { describe, expect, it, jest } from '@jest/globals';
import { Prisma, SalesOrderStatus } from '@prisma/client';
import { DownPaymentsService } from './down-payments.service.js';

const at = (day: string) => new Date(`${day}T00:00:00.000Z`);

describe('DownPaymentsService.create (AUT-3338)', () => {
  it('refuses a customer who needs a structured e-invoice before a number is allocated', async () => {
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
            { total: new Prisma.Decimal(1000), tax_rate: new Prisma.Decimal(19) },
          ],
        }),
      },
      invoiceDownPayment: { findMany: async () => [] },
      tenantSettings: { findFirst: async () => null, findUnique: async () => null },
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
        }),
      },
      invoice: { create: invoiceCreate },
    };
    const service = new DownPaymentsService(
      { $transaction: (run: (client: unknown) => unknown) => run(tx) } as never,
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

    // A required format the business cannot write yet: refused by the gate that every issue path uses.
    await expect(
      service.create({ salesOrderId: 'so-1', amount: '500.00' } as never),
    ).rejects.toMatchObject({
      response: { code: 'E_INVOICE_PROFILE_INACTIVE' },
    });
    expect(invoiceCreate).not.toHaveBeenCalled();
  });
});
