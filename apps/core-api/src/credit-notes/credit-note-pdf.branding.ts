import type { DocumentBrandingAssetStorage } from '../document-branding/document-branding-asset-storage.js';
import {
  loadBrandLogoBytes,
  resolveLegalEntityBrandingAndLogo,
} from '../invoices/invoice-pdf-branding.helpers.js';
import type { InvoiceSnapshot } from '../invoices/invoice-snapshot.js';
import { INVOICE_BRANDED_TEMPLATE_VERSION } from '../invoices/invoice-snapshot-v2.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/** The letterhead a credit note renders with: its frozen one, else the seller's current one. */
export async function brandCreditNoteSnapshot(
  prisma: PrismaService,
  brandingStorage: DocumentBrandingAssetStorage | undefined,
  snapshot: InvoiceSnapshot,
  tenantId: string,
  legalEntityId: string,
) {
  const { branding, logoPng } = snapshot.branding
    ? {
        branding: snapshot.branding,
        logoPng: await loadBrandLogoBytes(
          brandingStorage,
          snapshot.branding.logo,
        ),
      }
    : await resolveLegalEntityBrandingAndLogo(
        prisma,
        brandingStorage,
        tenantId,
        legalEntityId,
      );
  const renderSnapshot = branding
    ? {
        ...snapshot,
        template_version: INVOICE_BRANDED_TEMPLATE_VERSION,
        branding,
      }
    : snapshot;
  return { renderSnapshot, logoPng };
}
