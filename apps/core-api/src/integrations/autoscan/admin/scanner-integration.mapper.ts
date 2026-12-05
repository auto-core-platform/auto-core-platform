import type { Prisma, ScannerRequestLog } from '@prisma/client';
import type {
  ScannerIntegrationResponseDto,
  ScannerRequestLogEntryResponseDto,
} from './scanner-integration.dto.js';

export const INTEGRATION_INCLUDE = {
  installations: {
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    include: {
      storage_mappings: {
        orderBy: [{ storage_code: 'asc' }, { id: 'asc' }],
      },
    },
  },
  user_links: {
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    include: { user: { select: { email: true } } },
  },
} satisfies Prisma.ScannerIntegrationInclude;

export type IntegrationRow = Prisma.ScannerIntegrationGetPayload<{
  include: typeof INTEGRATION_INCLUDE;
}>;

/** Never copies `access_key_hash`, `token_hash` or any other secret material. */
export function toIntegrationResponse(
  row: IntegrationRow,
): ScannerIntegrationResponseDto {
  return {
    id: row.id,
    name: row.name,
    basicUsername: row.basic_username,
    status: row.revoked_at ? 'REVOKED' : 'ACTIVE',
    enabledModules: row.enabled_modules,
    anonymousReads: row.anonymous_reads,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    rotatedAt: row.rotated_at,
    revokedAt: row.revoked_at,
    installations: row.installations.map((installation) => ({
      id: installation.id,
      installationId: installation.installation_id,
      name: installation.name,
      mappings: installation.storage_mappings.map((mapping) => ({
        id: mapping.id,
        storageCode: mapping.storage_code,
        siteId: mapping.site_id,
        warehouseLocationId: mapping.warehouse_location_id,
        receivingBinId: mapping.receiving_bin_id,
      })),
    })),
    userLinks: row.user_links.map((link) => ({
      id: link.id,
      scannerUserId: link.scanner_user_id,
      userId: link.user_id,
      userEmail: link.user.email,
    })),
  };
}

export function toRequestLogEntry(
  row: ScannerRequestLog,
): ScannerRequestLogEntryResponseDto {
  return {
    id: row.id,
    integrationId: row.integration_id,
    operation: row.operation,
    outcome: row.outcome,
    statusCode: row.status_code,
    reason: row.reason,
    latencyMs: row.latency_ms,
    createdAt: row.created_at,
  };
}
