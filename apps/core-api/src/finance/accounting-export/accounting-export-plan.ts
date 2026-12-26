import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  buildManifestDocuments,
  collectUniqueBlockers,
  flattenBookingRows,
} from './accounting-export-candidates.js';
import { groupBookingRows } from './accounting-export-row-grouping.js';
import { computePreviewHash } from './accounting-export-hash.js';
import {
  exportProfileCanGenerate,
  resolveAccountingExportSerializer,
} from './accounting-export-serializer.registry.js';
import type { ValidatedExportContext } from './accounting-export-context.js';
import type {
  GenerateAccountingExportDto,
  PreviewAccountingExportDto,
} from './dto/accounting-export.dto.js';

/** Booking rows, blockers, manifest and preview hash derived from a validated context. */
export function planAccountingExport(
  dto: PreviewAccountingExportDto,
  context: ValidatedExportContext,
) {
  const bookingRows = groupBookingRows(
    flattenBookingRows(context.candidates),
    context.profile.serializer_params,
  );
  const blockers = [
    ...collectUniqueBlockers(context.candidates),
    ...context.ownershipBlockers,
    ...context.profileBlockers,
  ];
  const manifest = buildManifestDocuments(context.candidates);
  const previewHash = computePreviewHash({
    legalEntityId: dto.legalEntityId,
    dateFrom: dto.dateFrom,
    dateTo: dto.dateTo,
    profileVersion: context.profile.version,
    siteIds: context.sites.map((site) => site.id),
    documents: manifest,
    leftOutIds: context.leftOut.documents.map((document) => document.id),
  });
  return { bookingRows, blockers, manifest, previewHash };
}

export type AccountingExportPlan = ReturnType<typeof planAccountingExport>;

/** Pre-serialisation guards of generate(), in their original order. */
export function assertExportGeneratable(
  dto: GenerateAccountingExportDto,
  context: ValidatedExportContext,
  plan: AccountingExportPlan,
): void {
  if (plan.previewHash !== dto.previewHash) {
    throw new ConflictException({
      code: 'EXPORT_PREVIEW_STALE',
      message: 'Preview hash is stale. Run preview again before generating.',
    });
  }

  if (context.profile.version !== dto.profileVersion) {
    throw new ConflictException({
      code: 'EXPORT_PREVIEW_STALE',
      message: 'Accounting profile version is stale.',
    });
  }

  if (
    !exportProfileCanGenerate(
      context.profile.profile_code,
      context.profile.is_enabled,
    )
  ) {
    throw new UnprocessableEntityException({
      code: 'EXPORT_PROFILE_DISABLED',
      message: 'Accounting export profile is not enabled.',
    });
  }

  assertExportContentAllowed(dto, context, plan);
}

function assertExportContentAllowed(
  dto: GenerateAccountingExportDto,
  context: ValidatedExportContext,
  plan: AccountingExportPlan,
): void {
  if (plan.blockers.length > 0) {
    throw new UnprocessableEntityException({
      code: 'EXPORT_BLOCKED',
      message: 'Export contains blocking documents.',
      blockers: plan.blockers,
    });
  }

  if (plan.bookingRows.length === 0) {
    throw new UnprocessableEntityException({
      code: 'EXPORT_EMPTY_PERIOD',
      message: 'No booking rows are available for the selected period.',
    });
  }

  const serializerLimits = resolveAccountingExportSerializer(
    context.profile.profile_code,
  ).limits;
  if (context.candidates.length > serializerLimits.maxDocumentsPerRun) {
    throw new UnprocessableEntityException({
      code: 'EXPORT_RANGE_TOO_LARGE',
      message: 'Export range exceeds the maximum document count.',
    });
  }

  if (context.overlaps.length > 0 && !dto.acknowledgeOverlap) {
    throw new UnprocessableEntityException({
      code: 'EXPORT_OVERLAP_NOT_ACKNOWLEDGED',
      message: 'Overlapping export runs require acknowledgement.',
      overlaps: context.overlaps,
    });
  }
}
