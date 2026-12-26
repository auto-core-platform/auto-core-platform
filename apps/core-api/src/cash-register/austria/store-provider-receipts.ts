import { Prisma, type CashRegister } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { AtProviderReceipt } from './austrian-setup.types.js';

/** Keeps the receipts the provider created itself, with the latest result of their check. */
export async function storeProviderReceipts(
  prisma: PrismaService,
  register: CashRegister,
  receipts: AtProviderReceipt[],
): Promise<void> {
  for (const receipt of receipts) {
    const checked = {
      check_result: receipt.check,
      checked_at: receipt.check === 'PENDING' ? null : new Date(),
      answer: receipt.answer as Prisma.InputJsonValue,
    };
    await prisma.registerReceipt.upsert({
      where: {
        tenant_id_register_id_provider_receipt_id: {
          tenant_id: register.tenant_id,
          register_id: register.id,
          provider_receipt_id: receipt.id,
        },
      },
      create: {
        tenant_id: register.tenant_id,
        site_id: register.site_id,
        register_id: register.id,
        provider_receipt_id: receipt.id,
        receipt_number: receipt.number,
        receipt_type: receipt.type,
        signed_at: receipt.signedAt,
        ...checked,
      },
      update: checked,
    });
  }
}
