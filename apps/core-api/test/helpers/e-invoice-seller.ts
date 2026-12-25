import type { PrismaService } from '../../src/prisma/prisma.service.js';

/** The seller master data that both German e-invoice profiles need. */
export async function completeEInvoiceSeller(
  prisma: PrismaService,
  legalEntityId: string,
): Promise<void> {
  await prisma.legalEntity.update({
    where: { id: legalEntityId },
    data: {
      country_iso: 'DE',
      vat_id: 'DE123456789',
      iban: 'DE89370400440532013000',
      email: 'buchhaltung@example.com',
      phone: '+49 30 1234567',
      seller_contact_name: 'Erika Muster',
      electronic_address: 'rechnung@example.com',
      electronic_address_scheme: 'EM',
      payment_means_code: '58',
    },
  });
}
