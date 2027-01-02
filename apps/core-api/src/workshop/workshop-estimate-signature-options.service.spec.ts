import { describe, expect, it, vi, type Mock } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { WorkshopEstimateSignatureOptionsService } from './workshop-estimate-signature-options.service.js';

const TABLET = { id: 'c1', name: 'Annahme 1', active: true, type: 'CLIENT' };

function setup(input: {
  version?: unknown;
  connection?: unknown;
  clients?: Mock;
}) {
  const prisma = {
    workshopEstimateVersion: {
      findFirst: vi.fn().mockResolvedValue(
        input.version === undefined
          ? {
              legal_entity_id: 'le1',
              estimate: {
                workshop_order: {
                  customer: {
                    email: 'kunde@example.com',
                    contact_email_ok: true,
                  },
                },
              },
            }
          : input.version,
      ),
    },
    autosignConnection: {
      findFirst: vi.fn().mockResolvedValue(input.connection ?? null),
    },
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'user-1' }) },
    tenantMember: { findFirst: vi.fn().mockResolvedValue({ id: 'tm-1' }) },
    siteMembership: { findFirst: vi.fn().mockResolvedValue({ id: 'sm-1' }) },
  };
  const provider = {
    listClients: input.clients ?? vi.fn().mockResolvedValue([TABLET]),
  };
  const service = new WorkshopEstimateSignatureOptionsService(
    prisma as never,
    {
      getTenantId: vi.fn().mockResolvedValue('t1'),
      getAuthenticatedUser: () => ({ role: 'ADMIN', userId: 'u-1' }),
    } as never,
    { getSiteId: vi.fn().mockResolvedValue('s1') } as never,
    provider as never,
    { resolve: vi.fn().mockReturnValue({}) } as never,
  );
  return { service, provider };
}

const connection = (over: Record<string, unknown> = {}) => ({
  enabled_kinds: ['WORKSHOP_ESTIMATE'],
  site_ids: [],
  paused_at: null,
  default_client_id_by_site: { s1: 'c1' },
  ...over,
});

describe('WorkshopEstimateSignatureOptionsService (AUT-2735)', () => {
  it('WHEN the connection is usable THEN tablets, default tablet and the email flag are returned', async () => {
    const { service } = setup({ connection: connection() });
    await expect(service.options('v1')).resolves.toEqual({
      connection: 'READY',
      tablets: [TABLET],
      tabletsUnavailable: false,
      defaultClientId: 'c1',
      customerHasEmail: true,
      legalEntityId: 'le1',
    });
  });

  it('WHEN no connection exists for the seller THEN NONE and autosign is not asked', async () => {
    const { service, provider } = setup({});
    await expect(service.options('v1')).resolves.toMatchObject({
      connection: 'NONE',
      tablets: [],
    });
    expect(provider.listClients).not.toHaveBeenCalled();
  });

  it('WHEN the connection is paused THEN PAUSED', async () => {
    const { service } = setup({
      connection: connection({ paused_at: new Date() }),
    });
    await expect(service.options('v1')).resolves.toMatchObject({
      connection: 'PAUSED',
    });
  });

  it('WHEN the connection does not cover the site THEN NONE', async () => {
    const { service } = setup({
      connection: connection({ site_ids: ['other'] }),
    });
    await expect(service.options('v1')).resolves.toMatchObject({
      connection: 'NONE',
    });
  });

  it('WHEN autosign is unreachable THEN the dialog gets an empty list and a flag, not an error', async () => {
    const { service } = setup({
      connection: connection(),
      clients: vi.fn().mockRejectedValue(new Error('down')),
    });
    await expect(service.options('v1')).resolves.toMatchObject({
      connection: 'READY',
      tablets: [],
      tabletsUnavailable: true,
    });
  });

  it('WHEN the customer has no confirmed email THEN customerHasEmail is false', async () => {
    const { service } = setup({
      connection: connection(),
      version: {
        legal_entity_id: 'le1',
        estimate: {
          workshop_order: {
            customer: { email: null, contact_email_ok: false },
          },
        },
      },
    });
    await expect(service.options('v1')).resolves.toMatchObject({
      customerHasEmail: false,
    });
  });

  it('WHEN the version is unknown THEN 404', async () => {
    const { service } = setup({ version: null });
    await expect(service.options('v1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
