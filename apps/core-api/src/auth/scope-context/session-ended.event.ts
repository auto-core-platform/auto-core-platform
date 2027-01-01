/** AUT-2746: emitted by logout; realtime sockets and MCP sessions of that user in these tenants must close. */
export const SESSION_ENDED_EVENT = 'auth.session-ended';

export type SessionEndedEvent = {
  userId: string;
  tenantIds: readonly string[];
  allTenants?: boolean;
};

/** S28: emitted when a tenant is deactivated so connected realtime sockets disconnect immediately. */
export const TENANT_ACCESS_REVOKED_EVENT = 'auth.tenant_access_revoked';

export type TenantAccessRevokedEvent = {
  tenantId: string;
};
