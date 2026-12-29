import type { Prisma } from '@prisma/client';

/** Name of the member who cancelled the order, for the order header (AUT-4028). */
export async function loadCancelledByName(
  db: Pick<Prisma.TransactionClient, 'user'>,
  tenantId: string,
  userId: string | null | undefined,
): Promise<string | null> {
  if (!userId) return null;
  const user = await db.user.findFirst({
    where: { id: userId, memberships: { some: { tenant_id: tenantId } } },
    select: { firstName: true, lastName: true, email: true },
  });
  if (!user) return null;
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ');
  return name || user.email;
}
