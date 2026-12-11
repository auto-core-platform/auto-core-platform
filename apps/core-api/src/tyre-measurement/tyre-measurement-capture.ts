import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  evaluateTyreWheel,
  type TyreEvaluationContext,
} from './tyre-evaluation.js';
import type { CreateTyreWheelDto } from './tyre-measurement.dto.js';

const CAPTURE_ERRORS: Readonly<Record<string, { code: string }>> = {
  TYRE_DOT_INVALID_FORMAT: { code: 'TYRE_DOT_INVALID_FORMAT' },
  TYRE_DOT_INVALID_WEEK: { code: 'TYRE_DOT_INVALID_WEEK' },
  TYRE_DOT_FUTURE_DATE: { code: 'TYRE_DOT_FUTURE_DATE' },
  TYRE_EVALUATION_DATE_INVALID: { code: 'TYRE_EVALUATION_DATE_INVALID' },
  TYRE_TREAD_INVALID: { code: 'TYRE_TREAD_INVALID' },
  TYRE_THRESHOLDS_INVALID: { code: 'TYRE_THRESHOLDS_INVALID' },
};

function mediaColumns(
  mediaId: string | null | undefined,
  source: 'workshop' | 'storage',
): { media_id: string | null; storage_media_id: string | null } {
  const id = mediaId ?? null;
  return source === 'storage'
    ? { media_id: null, storage_media_id: id }
    : { media_id: id, storage_media_id: null };
}

export function captureTyreWheel(
  wheel: CreateTyreWheelDto,
  context: TyreEvaluationContext,
  /** Counter photos (Einlagern) live in `tyre_storage_media`; work-order photos in `workshop_media`. */
  mediaSource: 'workshop' | 'storage' = 'workshop',
): Prisma.TyreWheelReadingUncheckedCreateWithoutMeasurementInput {
  try {
    return {
      position: wheel.position,
      tread_inner_mm: wheel.treadInnerMm ?? null,
      tread_middle_mm: wheel.treadMiddleMm,
      tread_outer_mm: wheel.treadOuterMm ?? null,
      brand: wheel.brand ?? null,
      model: wheel.model ?? null,
      size: wheel.size ?? null,
      dot: wheel.dot ?? null,
      season: wheel.season,
      construction: wheel.construction ?? 'RADIAL',
      winter_marking: wheel.winterMarking ?? 'NONE',
      ...mediaColumns(wheel.mediaId, mediaSource),
      damages: wheel.damages ?? [],
      evaluation: evaluateTyreWheel(wheel, context),
    };
  } catch (error) {
    if (
      error instanceof Error &&
      Object.hasOwn(CAPTURE_ERRORS, error.message)
    ) {
      throw new BadRequestException({
        ...CAPTURE_ERRORS[error.message],
        position: wheel.position,
      });
    }
    throw error;
  }
}
