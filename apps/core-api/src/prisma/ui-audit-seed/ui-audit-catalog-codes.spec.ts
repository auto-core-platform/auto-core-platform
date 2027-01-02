import { describe, expect, it, vi } from 'vitest';
import type { UiAuditSeedContext } from './ui-audit-context.js';
import {
  UI_AUDIT_CATALOG_CODES,
  seedUiAuditCatalogCodes,
} from './ui-audit-catalog-codes.js';
import { normalizeCatalogCode } from '../../inventory/catalog-code-match.js';

describe('UI audit catalog codes (AUT-1448)', () => {
  it('gives at least two articles an EAN and OEM numbers', () => {
    expect(UI_AUDIT_CATALOG_CODES.length).toBeGreaterThanOrEqual(2);
    for (const code of UI_AUDIT_CATALOG_CODES) {
      expect(code.ean).toMatch(/^\d{13}$/);
      expect(code.oemNumbers.length).toBeGreaterThan(0);
      expect(normalizeCatalogCode(code.oemNumbers[0]).length).toBeGreaterThan(
        3,
      );
    }
    const eans = UI_AUDIT_CATALOG_CODES.map((code) => code.ean);
    expect(new Set(eans).size).toBe(eans.length);
  });

  it('writes tenant-scoped, idempotent updates', async () => {
    const updateMany = vi.fn<(args: unknown) => Promise<{ count: number }>>();
    updateMany.mockResolvedValue({ count: 1 });
    const ctx = {
      tenantId: 'tenant-1',
      prisma: { catalogItem: { updateMany } },
    } as unknown as UiAuditSeedContext;
    await seedUiAuditCatalogCodes(ctx);
    await seedUiAuditCatalogCodes(ctx);
    expect(updateMany).toHaveBeenCalledTimes(UI_AUDIT_CATALOG_CODES.length * 2);
    expect(updateMany.mock.calls[0][0]).toEqual({
      where: { tenant_id: 'tenant-1', sku: 'OF-1007-MAH' },
      data: {
        ean: '4009026100071',
        oem_numbers: ['04E-115-561-T', 'HU 7008 Z'],
      },
    });
  });
});
