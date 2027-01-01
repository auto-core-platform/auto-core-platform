import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import type { PermissionId } from '../permissions/permission-catalogue.js';

const CLOSING_POST: PermissionId = 'finance.closing.post';

/**
 * AUT-4900: whether the caller is a person who may book into a month in closing. Read from the request and not passed
 * in, so no booking can forget it. Jobs, API keys, connectors and MCP agents have no member permissions: they are
 * refused.
 */
export function mayPostInClosing(): boolean {
  return (
    TenantContextStorage.getMemberPermissions()?.has(CLOSING_POST) ?? false
  );
}
