import { describe, expect, it, vi } from 'vitest';
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';
import { assertSiteRemovalAllowed } from './site-removal.guard.js';

type Db = Parameters<typeof assertSiteRemovalAllowed>[0];

function makeDb(
  target: { role: LegacyRole; firebaseUid: string } | null,
  usable: string[] = [],
) {
  return {
    tenantMember: {
      findFirst: vi.fn().mockResolvedValue(
        target &&
          memberRow(target.role, {
            user: { firebaseUid: target.firebaseUid },
          }),
      ),
    },
    siteMembership: {
      findMany: vi
        .fn()
        .mockResolvedValue(usable.map((site_id) => ({ site_id }))),
    },
  };
}

const check = (
  db: ReturnType<typeof makeDb>,
  removedSiteIds: string[],
  callerRole = 'ADMIN',
) =>
  assertSiteRemovalAllowed(db as unknown as Db, {
    tenantId: 't1',
    userId: 'u1',
    caller: { userId: 'fb-caller', role: callerRole },
    removedSiteIds,
  });

const admin = { role: 'ADMIN', firebaseUid: 'fb-caller' } as const;

describe('assertSiteRemovalAllowed', () => {
  it('rejects removing the own last usable site and scopes both reads to the tenant', async () => {
    const db = makeDb(admin, ['a']);

    await expect(check(db, ['a'])).rejects.toBeInstanceOf(ConflictException);

    expect(db.tenantMember.findFirst.mock.calls[0][0].where).toEqual({
      tenant_id: 't1',
      user_id: 'u1',
    });
    expect(db.siteMembership.findMany.mock.calls[0][0].where).toEqual({
      tenant_id: 't1',
      user_id: 'u1',
      is_active: true,
      site: { is_active: true },
    });
  });

  it.each([
    ['another usable site remains', ['a', 'b'], ['a']],
    ['the member has no usable site', [], ['archived']],
  ])('allows an own removal when %s', async (_case, usable, removed) => {
    await expect(
      check(makeDb(admin, usable), removed),
    ).resolves.toBeUndefined();
  });

  it('allows removing a colleague’s last site', async () => {
    const db = makeDb({ role: 'TECH', firebaseUid: 'fb-other' }, ['a']);

    await expect(check(db, ['a'])).resolves.toBeUndefined();
  });

  it('lets only an owner take a site from an owner', async () => {
    const owner = { role: 'OWNER', firebaseUid: 'fb-owner' } as const;

    await expect(check(makeDb(owner), ['a'])).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      check(makeDb(owner, ['a']), ['a'], 'OWNER'),
    ).resolves.toBeUndefined();
  });

  it('reads nothing when no site is removed', async () => {
    const db = makeDb(admin, ['a']);

    await check(db, []);

    expect(db.tenantMember.findFirst).not.toHaveBeenCalled();
  });
});
