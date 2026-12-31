import type { PrismaService } from '../prisma/prisma.service.js';

/** AUT-4526: platform flag of the counter collective invoice, off by default. */
export async function isCollectiveBillingEnabled(
  prisma: Pick<PrismaService, 'tenant'>,
  tenantId: string,
): Promise<boolean> {
  const tenant = await prisma.tenant.findFirst({
    where: { id: tenantId },
    select: { counter_collective_billing_enabled: true },
  });
  return tenant?.counter_collective_billing_enabled ?? false;
}
