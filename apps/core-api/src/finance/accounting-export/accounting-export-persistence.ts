import { markVehicleBookingsExported } from './accounting-export-vehicle-purchases.js';
import { markCustomerPaymentsExported } from './accounting-export-customer-payments.js';
import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditActorType,
  AuditLogAction,
  Prisma,
  type AccountingExport,
} from '@prisma/client';
import { lockFinanceSettings } from '../fiscal-lock.helpers.js';
import { loadDeliveredKeys } from './accounting-export-delivery.js';
import { manifestKey } from './accounting-export-manifest.js';
import type { TenantContextService } from '../../common/services/tenant-context.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { ValidatedExportContext } from './accounting-export-context.js';
import type { AccountingExportPlan } from './accounting-export-plan.js';
import { assertClosedExportPeriod } from './accounting-export-period.js';
import { assertCompleteAccountingExportScope } from './accounting-export-scope.js';
import { exportProfileCanGenerate } from './accounting-export-serializer.registry.js';
import type { AccountingExportProfileSnapshot } from './accounting-export.types.js';
import type { GenerateAccountingExportDto } from './dto/accounting-export.dto.js';
import { loadExportLockDate } from '../legal-entity-finance-settings.helpers.js';

export type PersistAccountingExportInput = {
  dto: GenerateAccountingExportDto;
  tenantId: string;
  currentUserId: string;
  exportId: string;
  createdAt: Date;
  requestHash: string;
  /** Builds the file name once the per-entity running number is known (AUT-2596). */
  buildFilename: (input: {
    legalEntityName: string;
    sequence: number;
  }) => string;
  context: ValidatedExportContext;
  profileSnapshot: AccountingExportProfileSnapshot;
  manifest: AccountingExportPlan['manifest'];
  serialized: {
    bytes: Buffer;
    sha256: string;
    byteLength: number;
    rowCount: number;
  };
};

/** Re-validates scope, lock date and profile inside the transaction, then writes export + audit row. */
export async function persistAccountingExport(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  input: PersistAccountingExportInput,
): Promise<AccountingExport> {
  const {
    dto,
    tenantId,
    currentUserId,
    exportId,
    createdAt,
    requestHash,
    context,
    profileSnapshot,
    manifest,
    serialized,
  } = input;

  return prisma.$transaction(async (tx) => {
    await assertCompleteAccountingExportScope(
      prisma,
      tenantId,
      currentUserId,
      context.sites,
    );

    assertClosedExportPeriod(
      context.dateTo,
      await loadExportLockDate(tx, tenantId, dto.legalEntityId),
    );

    const profile = await tx.legalEntityAccountingProfile.findFirst({
      where: {
        tenant_id: tenantId,
        legal_entity_id: dto.legalEntityId,
      },
    });
    if (!profile || profile.version !== dto.profileVersion) {
      throw new ConflictException({
        code: 'EXPORT_PREVIEW_STALE',
        message: 'Accounting profile version changed during generation.',
      });
    }

    if (!exportProfileCanGenerate(profile.profile_code, profile.is_enabled)) {
      throw new UnprocessableEntityException({
        code: 'EXPORT_PROFILE_DISABLED',
        message: 'Accounting export profile is not enabled.',
      });
    }

    // Same lock the bank export takes, so parallel runs of one entity get distinct numbers.
    await lockFinanceSettings(tx, tenantId);
    // AUT-4672: a parallel run may have written some of this since the context was read.
    const delivered = await loadDeliveredKeys(tx, tenantId, dto.legalEntityId);
    if (manifest.some((entry) => delivered.has(manifestKey(entry)))) {
      throw new ConflictException({
        code: 'EXPORT_PREVIEW_STALE',
        message: 'Preview hash is stale. Run preview again before generating.',
      });
    }
    const entity = await tx.legalEntity.findFirst({
      where: { id: dto.legalEntityId, tenant_id: tenantId },
      select: { name: true },
    });
    const last = await tx.accountingExport.aggregate({
      where: { tenant_id: tenantId, legal_entity_id: dto.legalEntityId },
      _max: { file_sequence: true },
    });
    const fileSequence = (last._max.file_sequence ?? 0) + 1;
    const filename = input.buildFilename({
      legalEntityName: entity?.name ?? '',
      sequence: fileSequence,
    });

    const row = await tx.accountingExport.create({
      data: {
        id: exportId,
        tenant_id: tenantId,
        legal_entity_id: dto.legalEntityId,
        created_by_user_id: currentUserId,
        date_from: context.dateFrom,
        date_to: context.dateTo,
        profile_snapshot: profileSnapshot as Prisma.InputJsonValue,
        document_manifest: manifest,
        site_ids: context.sites.map((site) => site.id),
        file_bytes: new Uint8Array(serialized.bytes),
        file_sha256: serialized.sha256,
        byte_length: serialized.byteLength,
        row_count: serialized.rowCount,
        document_count: context.candidates.length,
        left_out: context.leftOut,
        idempotency_key: dto.idempotencyKey,
        request_hash: requestHash,
        file_name: filename,
        file_sequence: fileSequence,
        createdAt,
      },
    });

    // AUT-2915: records that the write-off was written to a file.
    // Counter bookings carry a suffixed id that matches no row.
    const writeOffIds = context.candidates
      .filter(
        (candidate) =>
          candidate.kind === 'WRITE_OFF' && candidate.rows.length > 0,
      )
      .map(({ id }) => id);
    if (writeOffIds.length > 0) {
      await tx.invoiceWriteOff.updateMany({
        where: {
          tenant_id: tenantId,
          id: { in: writeOffIds },
          exported_at: null,
        },
        data: { exported_at: createdAt },
      });
    }

    // AUT-4417, AUT-4531: vehicle bookings and customer payments are written exactly once.
    const claimed =
      (await markVehicleBookingsExported(
        tx,
        tenantId,
        context.candidates,
        createdAt,
      )) &&
      (await markCustomerPaymentsExported(
        tx,
        tenantId,
        context.candidates,
        createdAt,
      ));
    if (!claimed) {
      throw new ConflictException({
        code: 'EXPORT_PREVIEW_STALE',
        message: 'Preview hash is stale. Run preview again before generating.',
      });
    }

    await createGeneratedAuditLog(tx, tenantContext, input, row.id, filename);

    return row;
  });
}

type AuditTx = Pick<Prisma.TransactionClient, 'auditLog'>;

async function createGeneratedAuditLog(
  tx: AuditTx,
  tenantContext: TenantContextService,
  input: PersistAccountingExportInput,
  rowId: string,
  filename: string,
): Promise<void> {
  await tx.auditLog.create({
    data: {
      tenant_id: input.tenantId,
      entity_type: 'AccountingExport',
      entity_id: rowId,
      action: AuditLogAction.CREATE,
      actor_user_id: input.currentUserId,
      actor_role: tenantContext.getAuthenticatedUser()?.role ?? null,
      actor_type: AuditActorType.USER,
      after: {
        event: 'accounting_export.generated',
        legalEntityId: input.dto.legalEntityId,
        dateFrom: input.context.dateFrom.toISOString().slice(0, 10),
        dateTo: input.context.dateTo.toISOString().slice(0, 10),
        sha256: input.serialized.sha256,
        filename,
        documentCount: input.context.candidates.length,
        rowCount: input.serialized.rowCount,
      },
    },
  });
}
