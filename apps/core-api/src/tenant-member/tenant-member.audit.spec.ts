import { describe, expect, it } from 'vitest';
import { InternalServerErrorException } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { platformMembershipAuditActor } from './tenant-member.audit.js';

describe('platformMembershipAuditActor', () => {
  it('uses the explicit target tenant even when the caller has no tenant', () => {
    const user = {
      userId: 'u1',
      email: 'root@example.com',
    } as AuthenticatedUser;

    expect(platformMembershipAuditActor(user, 'tenant-target')).toMatchObject({
      tenantId: 'tenant-target',
      user,
    });
  });

  it('rejects a missing authenticated user', () => {
    expect(() => platformMembershipAuditActor(undefined, 't')).toThrow(
      InternalServerErrorException,
    );
  });
});
