import { ForbiddenException, Injectable } from '@nestjs/common';
import { forbiddenPermission } from '../permissions/forbidden-permission.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';

/**
 * Tenant roles that see and decide agent proposals (AUT-2792). The service
 * advisor is the tenant role SALES; there is no separate advisor role.
 */
export const SUPERVISOR_ROLES = new Set(['OWNER', 'ADMIN', 'SALES']);

/** Roles that see every proposal of the tenant. SALES is scoped to its sites. */
const FULL_SCOPE_ROLES = new Set(['OWNER', 'ADMIN']);

export const AGENT_PROPOSAL_ACTION_NOT_PERMITTED =
  'AGENT_PROPOSAL_ACTION_NOT_PERMITTED';

/**
 * Pending actions whose target module is closed to SALES (bank import and
 * document sorting). An approval never extends rights: SALES sees these cards
 * but cannot approve them.
 */
const ADMIN_ONLY_ACTION_TYPES = new Set<string>([
  'decision.import_row_match',
  'decision.document_sort',
]);

export function assertSupervisorAccess(
  tenantContext: TenantContextService,
): void {
  readSupervisorRole(tenantContext);
}

/** Role of the authenticated supervisor; 403 for anyone else (TECH, ACCOUNTING, DEMO). */
export function readSupervisorRole(
  tenantContext: TenantContextService,
): string {
  const user = tenantContext.getAuthenticatedUser();
  if (!user || !user.tenantId) {
    throw forbiddenPermission();
  }

  const role = 'role' in user ? user.role : undefined;
  if (!role || !SUPERVISOR_ROLES.has(role)) {
    throw forbiddenPermission();
  }
  return role;
}

/** True when the role only sees proposals of its own sites and its own submissions. */
export function isSiteScopedSupervisor(role: string): boolean {
  return !FULL_SCOPE_ROLES.has(role);
}

/** Seeding proposals stays with OWNER and ADMIN; a site-scoped supervisor gets the plain 403. */
export function assertTenantWideSupervisor(
  tenantContext: TenantContextService,
): void {
  if (isSiteScopedSupervisor(readSupervisorRole(tenantContext))) {
    throw forbiddenPermission();
  }
}

/** Code the card shows when the role may not approve this action, else null. */
export function approvalBlockedCode(
  role: string,
  actionType: string,
): string | null {
  return isSiteScopedSupervisor(role) && ADMIN_ONLY_ACTION_TYPES.has(actionType)
    ? AGENT_PROPOSAL_ACTION_NOT_PERMITTED
    : null;
}

/** 403 `AGENT_PROPOSAL_ACTION_NOT_PERMITTED` when the role may not do the target action itself. */
export function assertRoleMayApprove(role: string, actionType: string): void {
  if (approvalBlockedCode(role, actionType)) {
    throw new ForbiddenException({
      code: AGENT_PROPOSAL_ACTION_NOT_PERMITTED,
      message: 'This action cannot be approved with your role.',
    });
  }
}

@Injectable()
export class AgentProposalAuthorization {
  constructor(private readonly tenantContext: TenantContextService) {}

  assertSupervisor(): void {
    assertSupervisorAccess(this.tenantContext);
  }
}
