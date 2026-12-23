import {
  AuditLogAction,
  type CustomerConsent,
  type Prisma,
} from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';

/** Audit row of a new consent ledger event: ids and state, never the address or the wording. */
export function auditConsentCreated(
  audit: AuditService,
  tx: Prisma.TransactionClient,
  created: CustomerConsent,
  source: string,
  detail: Prisma.InputJsonObject,
): Promise<void> {
  return audit.recordTenantMutation(
    {
      entityType: 'CustomerConsent',
      entityId: created.id,
      action: AuditLogAction.CREATE,
      after: {
        id: created.id,
        purpose: created.purpose,
        channel: created.channel,
        status: created.status,
        sequence: created.sequence,
        source: created.source,
        ...detail,
      },
      source,
    },
    tx,
  );
}
