import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';

export type EmailHolder = {
  first_name: string;
  last_name: string;
  company_name?: string | null;
};

/**
 * The other customers of the tenant with this e-mail (AUT-4311). If there are any, the address
 * identifies nobody: records found by address alone must not be taken as this customer's.
 */
export async function findOtherEmailHolders(
  client: PrismaService | Prisma.TransactionClient,
  tenantId: string,
  customerId: string,
  email: string | null | undefined,
): Promise<EmailHolder[]> {
  const address = email?.trim();
  if (!address) return [];
  return client.customer.findMany({
    where: {
      tenant_id: tenantId,
      id: { not: customerId },
      email: { equals: address, mode: 'insensitive' },
    },
    select: { first_name: true, last_name: true, company_name: true },
  });
}

/** True when the requester name is this holder's: "first last", "last first" or the company name. */
export function isHolderName(name: string, holder: EmailHolder): boolean {
  const fold = (value: string) =>
    value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-AT');
  const own = fold(name);
  return [
    `${holder.first_name} ${holder.last_name}`,
    `${holder.last_name} ${holder.first_name}`,
    holder.company_name ?? '',
  ].some((candidate) => fold(candidate) === own);
}

/**
 * The one holder an automatic match may take: the only one, or the only one with this name.
 * Several hits without a unique name pick nobody (AUT-4311).
 */
export function pickEmailHolder<T extends EmailHolder>(
  holders: T[],
  name: string,
): T | null {
  if (holders.length <= 1) return holders[0] ?? null;
  const sameName = holders.filter((holder) => isHolderName(name, holder));
  return sameName.length === 1 ? sameName[0] : null;
}
