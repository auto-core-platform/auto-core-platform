import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { DocumentBrandingFooterService } from './document-branding-footer.service.js';
import { DEFAULT_DOCUMENT_BRAND_THEME } from './theme-v1.js';

const theme = (footerText: string) => ({
  ...DEFAULT_DOCUMENT_BRAND_THEME,
  footerText,
});
const entity = {
  name: 'Example Linz GmbH',
  address_street: 'Neue Straße 5',
  address_line2: null,
  address_zip: '4020',
  address_city: 'Linz',
  vat_id: null,
};

function setup(profile: { active_theme: unknown; draft_theme: unknown }) {
  const db = {
    legalEntity: { findFirst: vi.fn().mockResolvedValue(entity) },
    auditLog: {
      findMany: vi
        .fn()
        .mockResolvedValue([{ before: { address_street: 'Landstraße 12' } }]),
    },
    documentBrandProfile: {
      findFirst: vi.fn().mockResolvedValue(profile),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: vi.fn().mockReturnValue({ role: 'ADMIN' }),
  };
  const profiles = {
    withLockedProfile: vi.fn(
      (
        _id: string,
        action: (tx: unknown, row: unknown, tenant: string) => unknown,
      ) => action(db, { id: 'p1', revision: 4, ...profile }, 'tenant-1'),
    ),
    readResponse: vi.fn().mockResolvedValue({ revision: 5 }),
  };
  const service = new DocumentBrandingFooterService(
    db as never,
    tenantContext as never,
    profiles as never,
  );
  return { service, db };
}

describe('DocumentBrandingFooterService', () => {
  it('reports a printed footer with an old street, scoped to the tenant', async () => {
    const { service, db } = setup({
      active_theme: theme('Example Linz GmbH · Landstraße 12'),
      draft_theme: theme('Neue Straße 5'),
    });

    await expect(service.status('entity-1')).resolves.toEqual({
      outdated: true,
    });
    expect(db.legalEntity.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'entity-1', tenant_id: 'tenant-1' },
      }),
    );
    expect(db.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          entity_type: 'LegalEntity',
          entity_id: 'entity-1',
          action: 'UPDATE',
        },
      }),
    );
  });

  it('reports a current or missing footer as fine', async () => {
    const { service } = setup({
      active_theme: theme('Neue Straße 5'),
      draft_theme: null,
    });
    await expect(service.status('entity-1')).resolves.toEqual({
      outdated: false,
    });
  });

  it('rejects an entity of another tenant', async () => {
    const { service, db } = setup({ active_theme: null, draft_theme: null });
    db.legalEntity.findFirst.mockResolvedValue(null);
    await expect(service.status('entity-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rewrites the active and draft footer in one revision', async () => {
    const { service, db } = setup({
      active_theme: theme('A · Landstraße 12'),
      draft_theme: theme('B · Landstraße 12'),
    });

    await service.replaceFormerValues('entity-1');

    expect(db.documentBrandProfile.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'p1',
        tenant_id: 'tenant-1',
        legal_entity_id: 'entity-1',
        revision: 4,
      },
      data: {
        revision: 5,
        active_revision: 5,
        active_theme: theme('A · Neue Straße 5'),
        draft_theme: theme('B · Neue Straße 5'),
      },
    });
  });

  it('writes nothing when no footer holds a former value', async () => {
    const { service, db } = setup({
      active_theme: theme('Neue Straße 5'),
      draft_theme: null,
    });
    await service.replaceFormerValues('entity-1');
    expect(db.documentBrandProfile.updateMany).not.toHaveBeenCalled();
  });
});
