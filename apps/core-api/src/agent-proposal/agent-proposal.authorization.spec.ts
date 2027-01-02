import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  AGENT_PROPOSAL_ACTION_NOT_PERMITTED,
  AgentProposalAuthorization,
  approvalBlockedCode,
  assertRoleMayApprove,
  assertSupervisorAccess,
  assertTenantWideSupervisor,
} from './agent-proposal.authorization.js';

describe('AgentProposalAuthorization', () => {
  const createMockTenantContext = (user?: {
    userId: string;
    email: string;
    tenantId: string;
    role?: string;
  }) =>
    ({
      getAuthenticatedUser: vi.fn().mockReturnValue(user),
    }) as unknown as TenantContextService;

  it('allows OWNER, ADMIN and SALES (service advisor) roles', () => {
    for (const role of ['OWNER', 'ADMIN', 'SALES']) {
      const tenantContext = createMockTenantContext({
        userId: 'u-1',
        email: 'user@example.com',
        tenantId: 't-1',
        role,
      });

      expect(() => assertSupervisorAccess(tenantContext)).not.toThrow();

      const auth = new AgentProposalAuthorization(tenantContext);
      expect(() => auth.assertSupervisor()).not.toThrow();
    }
  });

  it('rejects TECH, ACCOUNTING, DEMO and the retired ADVISOR role with ForbiddenException', () => {
    for (const role of ['TECH', 'ACCOUNTING', 'DEMO', 'ADVISOR']) {
      const tenantContext = createMockTenantContext({
        userId: `u-${role.toLowerCase()}`,
        email: `${role.toLowerCase()}@example.com`,
        tenantId: 't-1',
        role,
      });

      expect(() => assertSupervisorAccess(tenantContext)).toThrow(
        ForbiddenException,
      );
    }
  });

  it('rejects unauthenticated or missing tenant membership', () => {
    const noUserContext = ({
      getAuthenticatedUser: vi.fn().mockReturnValue(undefined),
    }) as unknown as TenantContextService;

    expect(() => assertSupervisorAccess(noUserContext)).toThrow(
      ForbiddenException,
    );

    const noTenantContext = ({
      getAuthenticatedUser: vi.fn().mockReturnValue({
        userId: 'u-platform',
        email: 'p@example.com',
        role: 'ADMIN',
      }),
    }) as unknown as TenantContextService;

    expect(() => assertSupervisorAccess(noTenantContext)).toThrow(
      ForbiddenException,
    );
  });

  it('blocks approval of admin-only target actions for SALES with its own code', () => {
    expect(approvalBlockedCode('SALES', 'decision.import_row_match')).toBe(
      AGENT_PROPOSAL_ACTION_NOT_PERMITTED,
    );
    expect(approvalBlockedCode('SALES', 'workshop_order.complete')).toBeNull();
    expect(approvalBlockedCode('ADMIN', 'decision.document_sort')).toBeNull();
    expect(() => assertRoleMayApprove('SALES', 'decision.document_sort')).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: AGENT_PROPOSAL_ACTION_NOT_PERMITTED,
        }),
      }),
    );
    expect(() => assertRoleMayApprove('OWNER', 'decision.document_sort')).not.toThrow();
  });

  it('keeps seeding proposals for OWNER and ADMIN only', () => {
    const ctx = (role: string) =>
      createMockTenantContext({
        userId: 'u',
        email: 'u@example.com',
        tenantId: 't-1',
        role,
      });
    expect(() => assertTenantWideSupervisor(ctx('ADMIN'))).not.toThrow();
    expect(() => assertTenantWideSupervisor(ctx('SALES'))).toThrow(
      ForbiddenException,
    );
  });
});
