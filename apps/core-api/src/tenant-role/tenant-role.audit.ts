import type { Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import {
  buildAuditLogCreateData,
  type AuditActorContext,
} from '../prisma/prisma-audit.extension.js';
import { membershipAuditActor } from '../tenant-member/tenant-member.audit.js';

/** Only `create`: the system transaction client exposes no other write of the log. */
type AuditTx = {
  auditLog: Pick<Prisma.TransactionClient['auditLog'], 'create'>;
};

/** Immutable audit row of an authorization change, written in the transaction of the change (ADR-0034 §4). */
export async function recordRoleAudit(
  tx: AuditTx,
  input: {
    user: AuthenticatedUser | undefined;
    model: 'TenantRole' | 'TenantMemberRoleAssignment';
    entityId: string;
    before: object | null;
    after: object;
  },
): Promise<void> {
  const actor: AuditActorContext = membershipAuditActor(input.user);
  const data = buildAuditLogCreateData({
    actor,
    model: input.model,
    entityId: input.entityId,
    action: input.before ? 'UPDATE' : 'CREATE',
    before: input.before,
    after: input.after,
  });
  if (data) {
    await tx.auditLog.create({
      data: data as Prisma.AuditLogUncheckedCreateInput,
    });
  }
}
