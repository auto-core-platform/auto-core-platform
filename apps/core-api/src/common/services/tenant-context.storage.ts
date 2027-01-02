import { AsyncLocalStorage } from 'node:async_hooks';
import type { AuthenticatedUser } from '../../auth/types/authenticated-user.js';

/** The originating context for an auditable operation. */
export type AuditSource = 'API' | 'JOB' | 'SCRIPT';

/** Request-level metadata stored alongside the authenticated user. */
export type RequestMeta = {
  /** Correlation ID – propagated from inbound `x-request-id` or server-generated. */
  requestId: string;
  /** Agent trace ID – propagated from inbound `x-trace-id` or server-generated. */
  traceId: string;
  /**
   * When set, audit log rows use this value as `request_id` so they join to
   * {@link AgentActionLog} rows on `trace_id` without changing non-agent flows.
   */
  auditCorrelationId?: string;
  /** How this operation was triggered. */
  source: AuditSource;
  /** Client IP address (undefined for non-HTTP contexts). */
  ip?: string;
  /** User-Agent string (undefined for non-HTTP contexts). */
  userAgent?: string;
};

type TenantRequestContext = {
  user?: AuthenticatedUser;
  /** What the signed-in member of this request may do. Absent in jobs, for API keys and over MCP. */
  memberPermissions?: ReadonlySet<string>;
  /** Permissions of the member's custom roles, and whether they alone open this operation (AUT-4919). */
  customGrant?: { permissions: ReadonlySet<string>; operation: boolean };
  /** Set when only role assignments of these sites open the operation (AUT-4917). */
  permittedSiteIds?: ReadonlySet<string>;
  requestMeta?: RequestMeta;
};

const tenantContextStorage = new AsyncLocalStorage<TenantRequestContext>();

export class TenantContextStorage {
  static run<T>(callback: () => T): T {
    return tenantContextStorage.run({}, callback);
  }

  static setUser(user: AuthenticatedUser) {
    const store = tenantContextStorage.getStore();
    if (store) {
      store.user = user;
      store.memberPermissions = undefined;
      store.customGrant = undefined;
      store.permittedSiteIds = undefined;
    }
  }

  static getUser(): AuthenticatedUser | undefined {
    return tenantContextStorage.getStore()?.user;
  }

  /** Only `PermissionGuard` sets them, after it admitted a member (AUT-4900). */
  static setMemberPermissions(permissions: ReadonlySet<string>): void {
    const store = tenantContextStorage.getStore();
    if (store) {
      store.memberPermissions = permissions;
    }
  }

  static getMemberPermissions(): ReadonlySet<string> | undefined {
    return tenantContextStorage.getStore()?.memberPermissions;
  }

  /** Only `PermissionGuard` sets it, after it admitted a member. */
  static setCustomRoleGrant(grant: TenantRequestContext['customGrant']): void {
    const store = tenantContextStorage.getStore();
    if (store) {
      store.customGrant = grant;
    }
  }

  /**
   * AUT-4919: true when the member's custom roles alone grant the operation of this request. A service that also
   * checks a role name accepts this, because a custom role has no name it could match. False over MCP, in jobs
   * and for a site-bound assignment.
   */
  static isGrantedByCustomRole(): boolean {
    return tenantContextStorage.getStore()?.customGrant?.operation ?? false;
  }

  /** What the member's custom roles add, for a check inside an operation that asks for another permission. */
  static getCustomRolePermissions(): ReadonlySet<string> {
    return (
      tenantContextStorage.getStore()?.customGrant?.permissions ?? new Set()
    );
  }

  /** Only `PermissionGuard` sets them; every site lookup of the request is narrowed to them. */
  static setPermittedSiteIds(siteIds: ReadonlySet<string>): void {
    const store = tenantContextStorage.getStore();
    if (store) {
      store.permittedSiteIds = siteIds;
    }
  }

  /** True while only site assignments open the request's operation. */
  static isSiteRestricted(): boolean {
    return tenantContextStorage.getStore()?.permittedSiteIds !== undefined;
  }

  /** False only for a request that site assignments opened, and a site outside them. */
  static isSitePermitted(siteId: string): boolean {
    return (
      tenantContextStorage.getStore()?.permittedSiteIds?.has(siteId) ?? true
    );
  }

  static setRequestMeta(meta: RequestMeta): void {
    const store = tenantContextStorage.getStore();
    if (store) {
      store.requestMeta = meta;
    }
  }

  static getRequestMeta(): RequestMeta | undefined {
    return tenantContextStorage.getStore()?.requestMeta;
  }
}

/** The tenant-bound identity of the public estimate approval route (ADR-0025 §7). It is not a staff user. */
export const PUBLIC_ESTIMATE_APPROVAL_ROLE = 'PUBLIC_ESTIMATE_APPROVAL';

/** The tenant-bound identity of the public online booking routes (ADR-0041). It is not a staff user. */
export const PUBLIC_ONLINE_BOOKING_ROLE = 'PUBLIC_ONLINE_BOOKING';
