import type { UiAuditSeedContext } from './ui-audit-context.js';

/** AUT-1448: scanner-ready demo codes, so the parts search can be tried by EAN and OEM number. */
export const UI_AUDIT_CATALOG_CODES: {
  sku: string;
  ean: string;
  oemNumbers: string[];
}[] = [
  {
    sku: 'OF-1007-MAH',
    ean: '4009026100071',
    oemNumbers: ['04E-115-561-T', 'HU 7008 Z'],
  },
  {
    sku: 'BP-1026-HEL',
    ean: '4009026100261',
    oemNumbers: ['5Q0 698 151 A'],
  },
];

/** Idempotent: sets the same values on every run and leaves a missing demo article alone. */
export async function seedUiAuditCatalogCodes(
  ctx: UiAuditSeedContext,
): Promise<void> {
  for (const code of UI_AUDIT_CATALOG_CODES) {
    await ctx.prisma.catalogItem.updateMany({
      where: { tenant_id: ctx.tenantId, sku: code.sku },
      data: { ean: code.ean, oem_numbers: code.oemNumbers },
    });
  }
}
