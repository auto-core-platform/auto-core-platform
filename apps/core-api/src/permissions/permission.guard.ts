import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  isApiKeyPrincipal,
  type AuthenticatedUser,
} from '../auth/types/authenticated-user.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { OPERATION_TABLE } from './operation-table.js';
import type { OperationEntry } from './operation-types.js';
import {
  PermissionResolver,
  isMemberAllowed,
  isOperationAllowed,
  type EffectiveAccess,
  type OperationRequest,
} from './permission-resolver.js';
import { forbiddenPermission } from './forbidden-permission.js';
import { SITE_BOUND_OPERATIONS } from './site-bound-operations.js';

type MemberRequest = Request & { user?: AuthenticatedUser };

function requestOf(request: MemberRequest): OperationRequest {
  return {
    method: request.method,
    path: request.path ?? request.url?.split('?')[0] ?? '',
  };
}

/** What the custom roles add on their own; a DEMO member gets nothing beyond the demo mask. */
function customRoleGrant(
  operation: OperationEntry,
  access: EffectiveAccess,
  request: OperationRequest,
) {
  const permissions = access.customPermissions;
  if (!permissions?.size || access.roles?.includes('DEMO')) return undefined;
  return {
    permissions,
    operation:
      operation.kind === 'protected' &&
      isOperationAllowed(operation, { role: null, permissions }, request),
  };
}

/** Kinds a tenant principal is authorized for here; every other kind is left to its own guard. */
const MEMBER_ROUTE_KINDS: ReadonlySet<OperationEntry['kind']> = new Set([
  'protected',
  'session',
  'api_key',
]);

/**
 * Authorizes a request from the 1a operation table.
 * A granted permission is necessary only: tenant, site, employee and business-state checks stay in the services.
 * Routes outside tenant roles keep their own guard (public and MCP transport, Cloud Tasks and cron workers,
 * platform admin, tenant API key scope). A tenant principal is never a worker, and a tenant API key
 * (ADR-0026) is never a tenant member.
 */
@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly resolver: PermissionResolver) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const id = `${context.getClass().name}.${context.getHandler().name}`;
    const operation = OPERATION_TABLE[id];
    if (!operation) {
      throw new ForbiddenException('This operation is not classified.');
    }
    const request = context.switchToHttp().getRequest<MemberRequest>();
    return this.isLeftToOwnGuard(operation, request.user)
      ? true
      : this.authorizeTenantPrincipal(id, operation, request);
  }

  private async authorizeTenantPrincipal(
    id: string,
    operation: OperationEntry,
    request: MemberRequest,
  ): Promise<boolean> {
    const { user } = request;
    if (!user?.tenantId || !MEMBER_ROUTE_KINDS.has(operation.kind)) {
      throw forbiddenPermission();
    }
    if (isApiKeyPrincipal(user)) {
      return this.admitApiKey(operation);
    }
    const access = await this.resolveMember(user);
    if (!isMemberAllowed(operation, access, requestOf(request))) {
      await this.admitAtSites(id, operation, request, user);
    }
    TenantContextStorage.setMemberPermissions(access.permissions);
    TenantContextStorage.setCustomRoleGrant(
      customRoleGrant(operation, access, requestOf(request)),
    );
    return true;
  }

  /**
   * AUT-4917: a role assignment bound to a site opens a site-aware operation for the documents of that site
   * only, whatever site the page head shows: the request's site lookups are narrowed to the sites that allow
   * it. Additional checks inside the operation still see the assignments without a site.
   */
  private async admitAtSites(
    id: string,
    operation: OperationEntry,
    request: MemberRequest,
    user: AuthenticatedUser,
  ): Promise<void> {
    const sites = SITE_BOUND_OPERATIONS.has(id)
      ? [...(await this.resolver.resolveSiteAccess(user))]
          .filter(([, access]) =>
            isMemberAllowed(operation, access, requestOf(request)),
          )
          .map(([siteId]) => siteId)
      : [];
    if (sites.length === 0) {
      throw forbiddenPermission();
    }
    TenantContextStorage.setPermittedSiteIds(new Set(sites));
  }

  /** The key's scope was checked by the API key guard; on every other route the key is not a member. */
  private admitApiKey(operation: OperationEntry): true {
    if (operation.kind !== 'api_key') {
      throw new ForbiddenException('A tenant member session is required.');
    }
    return true;
  }

  /** Public routes and the MCP transport admit every caller; worker and platform routes admit non-tenant callers. */
  private isLeftToOwnGuard(
    operation: OperationEntry,
    user: AuthenticatedUser | undefined,
  ): boolean {
    switch (operation.kind) {
      case 'public':
      case 'mcp_gateway':
        return true;
      case 'service_job':
        return !user?.tenantId;
      case 'platform_admin':
        return user?.platformRole === 'SUPER_ADMIN';
      default:
        return false;
    }
  }

  private async resolveMember(
    user: AuthenticatedUser,
  ): Promise<EffectiveAccess> {
    const access = await this.resolver.resolveUser(user);
    if (!access) {
      throw new ForbiddenException('Active tenant membership is required.');
    }
    return access;
  }
}
