import type { DisplayLanguage } from '../common/i18n/display-language.js';
import {
  plainBranding,
  type TypstDocument,
} from '../pdf-typst/typst-document.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/** Who writes to the supplier: the legal entity of the site. */
export async function loadSiteBuyer(
  prisma: PrismaService,
  scope: { tenantId: string; siteId: string },
): Promise<{ name: string; email: string | null }> {
  const site = await prisma.site.findFirst({
    where: { id: scope.siteId, tenant_id: scope.tenantId },
    select: {
      name: true,
      legal_entity: { select: { name: true, email: true } },
    },
  });
  return {
    name: site?.legal_entity.name ?? site?.name ?? '',
    email: site?.legal_entity.email ?? null,
  };
}

/** A message to the supplier as a PDF: the same words as the e-mail. */
export function buildMessageDocument(
  tenantId: string,
  language: DisplayLanguage,
  { subject, text }: { subject: string; text: string },
): TypstDocument {
  return {
    snapshot: {
      schema_version: 2,
      tenant_id: tenantId,
      locale: language,
      title: subject,
      issued_on: new Date().toISOString().slice(0, 10),
      footer: { label: subject, page_numbers: true },
      watermark: null,
      branding: plainBranding(),
      blocks: [
        { type: 'title', text: subject },
        { type: 'text', text },
      ],
    },
  };
}
