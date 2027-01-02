import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { SiteSessionService } from './site-session.service.js';
import { memberRow } from '../permissions/member-row.spec.support.js';

type Member = ReturnType<typeof member>;

function createService(state: {
  site?: boolean;
  legalEntity?: boolean;
  members?: Member[];
  callerIsMember?: boolean;
}) {
  const prisma = {
    user: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'u1',
        firebaseUid: 'fb1',
        active_site_id: null,
      }),
    },
    site: {
      findFirst: vi.fn().mockResolvedValue(state.site ? { id: 's1' } : null),
    },
    legalEntity: {
      findFirst: vi
        .fn()
        .mockResolvedValue(state.legalEntity ? { id: 'le1' } : null),
    },
    tenantMember: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          state.callerIsMember === false ? null : { id: 'm1' },
        ),
      findMany: vi.fn().mockResolvedValue(state.members ?? []),
    },
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('t1'),
    getAuthenticatedUser: vi.fn().mockReturnValue({ userId: 'fb1' }),
  };
  const service = new SiteSessionService(
    prisma as never,
    tenantContext as never,
    {} as never,
  );
  return { service, prisma };
}

const member = (
  role: 'OWNER' | 'ADMIN',
  firstName: string | null,
  lastName: string | null,
) => memberRow(role, { user: { firstName, lastName } });

describe('SiteSessionService.getSiteSetup (AUT-3224)', () => {
  it('reports an empty tenant and names the owners, not the admins', async () => {
    const { service, prisma } = createService({
      members: [
        member('ADMIN', 'Ada', 'Admin'),
        member('OWNER', 'Olga', 'Owner'),
      ],
    });

    await expect(service.getSiteSetup()).resolves.toEqual({
      hasSite: false,
      hasLegalEntity: false,
      contacts: ['Olga Owner'],
    });
    expect(prisma.site.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 't1', is_active: true },
      }),
    );
  });

  it('falls back to at most two admins when no owner has a name', async () => {
    const { service } = createService({
      site: true,
      legalEntity: true,
      members: [
        member('OWNER', null, null),
        member('ADMIN', 'Ada', null),
        member('ADMIN', null, 'Berg'),
        member('ADMIN', 'Carl', 'Dritt'),
      ],
    });

    await expect(service.getSiteSetup()).resolves.toEqual({
      hasSite: true,
      hasLegalEntity: true,
      contacts: ['Ada', 'Berg'],
    });
  });

  it('answers without contacts when nobody has a name', async () => {
    const { service } = createService({});

    await expect(service.getSiteSetup()).resolves.toMatchObject({
      contacts: [],
    });
  });

  it('refuses a caller without an active membership', async () => {
    const { service, prisma } = createService({ callerIsMember: false });

    await expect(service.getSiteSetup()).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(prisma.tenantMember.findMany).not.toHaveBeenCalled();
  });
});
