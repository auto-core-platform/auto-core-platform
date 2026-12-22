import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../src/prisma/prisma.service.js';

/**
 * AUT-3315: issuing dates an invoice today, whatever the draft said. Fixtures that need an issued invoice on a
 * fixed day set it on the issued row and its snapshot.
 */
export async function backdateIssuedInvoice(
  tenantPrisma: PrismaService,
  invoiceId: string,
  day: string,
): Promise<void> {
  const issued = await tenantPrisma.invoice.findFirstOrThrow({
    where: { id: invoiceId },
  });
  await tenantPrisma.invoice.update({
    where: { id: issued.id },
    data: {
      date: new Date(`${day}T12:00:00.000Z`),
      snapshot: {
        ...(issued.snapshot as Prisma.InputJsonObject),
        date: day,
      },
    },
  });
}
