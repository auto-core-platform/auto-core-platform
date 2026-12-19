import type { Prisma } from '@prisma/client';

/** The reads the filter needs; satisfied by the Prisma client and by a transaction client. */
type PrivacyVersionReader = {
  privacyDeclarationTemplateVersion: {
    findMany: (args: {
      where: Prisma.PrivacyDeclarationTemplateVersionWhereInput;
      select: { template_id: true; version_number: true };
    }) => Promise<{ template_id: string; version_number: number }[]>;
  };
};

/** Matches no customer; used when no template has a version that requires a new signature. */
const NO_CUSTOMER: Prisma.CustomerWhereInput = { id: { in: [] } };

/**
 * List filter "DSGVO veraltet" (ADR-0049 §6.5), computed and never stored: the customer's latest receipt of a
 * template is older than a non-draft version of that template that requires a new signature.
 */
export async function buildPrivacyStaleWhere(
  db: PrivacyVersionReader,
  tenantId: string,
): Promise<Prisma.CustomerWhereInput> {
  const versions = await db.privacyDeclarationTemplateVersion.findMany({
    where: {
      tenant_id: tenantId,
      requires_resign: true,
      status: { in: ['PUBLISHED', 'RETIRED'] },
    },
    select: { template_id: true, version_number: true },
  });
  const newestByTemplate = new Map<string, number>();
  for (const version of versions) {
    const known = newestByTemplate.get(version.template_id) ?? 0;
    newestByTemplate.set(
      version.template_id,
      Math.max(known, version.version_number),
    );
  }
  if (newestByTemplate.size === 0) return NO_CUSTOMER;
  return {
    OR: [...newestByTemplate].map(([templateId, newest]) => ({
      AND: [
        {
          privacy_notice_receipts: {
            some: {
              template_version: {
                template_id: templateId,
                version_number: { lt: newest },
              },
            },
          },
        },
        {
          privacy_notice_receipts: {
            none: {
              template_version: {
                template_id: templateId,
                version_number: { gte: newest },
              },
            },
          },
        },
      ],
    })),
  };
}
