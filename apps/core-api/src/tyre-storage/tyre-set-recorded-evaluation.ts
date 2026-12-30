import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { parseTyreDot } from '../tyre-measurement/tyre-dot.js';
import {
  evaluateTyreWheel,
  type TyreEvaluation,
} from '../tyre-measurement/tyre-evaluation.js';
import { validateTyreThresholdOverrides } from '../tyre-measurement/tyre-thresholds.js';

const POSITIONS = ['FL', 'FR', 'RL', 'RR'] as const;

type RecordedEvaluationRow = Pick<
  Prisma.TyreSetGetPayload<object>,
  'season' | 'dot_codes' | 'positions_json' | 'tread_depth_mm_json' | 'site_id'
>;

function positionDotCode(
  row: RecordedEvaluationRow,
  position: string,
): string | null {
  const positions = row.positions_json;
  if (positions && typeof positions === 'object' && !Array.isArray(positions)) {
    const entry = (positions as Record<string, unknown>)[position];
    const mapped =
      entry && typeof entry === 'object'
        ? (entry as Record<string, unknown>).dot_code
        : undefined;
    if (typeof mapped === 'string' && mapped) return mapped;
  }
  const codes = row.dot_codes.map((code) => code.trim());
  const distinct = [...new Set(codes.filter(Boolean))];
  if (distinct.length === 1) return distinct[0] ?? null;
  // Scanner depot lists store one slot per wheel in FL/FR/RL/RR order (ADR-0044 §9).
  const slot = POSITIONS.indexOf(position as (typeof POSITIONS)[number]);
  return codes.length === POSITIONS.length && slot >= 0
    ? codes[slot] || null
    : null;
}

function usableDot(code: string | null, asOf: Date): string | null {
  if (!code) return null;
  try {
    parseTyreDot(code, asOf);
    return code;
  } catch {
    return null;
  }
}

/**
 * Evaluates the stored (unmeasured) tread depths of a set with the same rules,
 * country and tenant overrides as a real measurement, so both views agree.
 * Wheels without a numeric depth are omitted; null when nothing is evaluable.
 */
export async function evaluateRecordedTyreSet(
  prisma: EvaluationContextReader,
  scope: { tenantId: string; siteId: string },
  row: RecordedEvaluationRow,
  asOf: Date,
): Promise<Record<string, TyreEvaluation> | null> {
  if (recordedDepths(row).length === 0) return null;
  const context = await loadRecordedEvaluationContext(prisma, scope, asOf);
  return context ? evaluateRecordedDepths(row, context) : null;
}

type EvaluationContextReader = Pick<
  PrismaService,
  'legalEntity' | 'tyreStorageSettings'
>;

function recordedDepths(row: RecordedEvaluationRow) {
  const depths = (row.tread_depth_mm_json ?? {}) as Record<string, unknown>;
  return POSITIONS.flatMap((position) => {
    const value = depths[position];
    return typeof value === 'number' &&
      Number.isFinite(value) &&
      value >= 0 &&
      value <= 20
      ? [{ position, value }]
      : [];
  });
}

/** Country and tenant thresholds; read once when many sets are evaluated. */
export async function loadRecordedEvaluationContext(
  prisma: EvaluationContextReader,
  scope: { tenantId: string; siteId: string },
  asOf: Date,
) {
  const [legalEntity, settings] = await Promise.all([
    prisma.legalEntity.findFirst({
      where: {
        tenant_id: scope.tenantId,
        sites: { some: { tenant_id: scope.tenantId, id: scope.siteId } },
      },
      select: { country_iso: true },
    }),
    prisma.tyreStorageSettings.findFirst({
      where: { tenant_id: scope.tenantId },
    }),
  ]);
  if (!legalEntity) return null;
  const overrides = validateTyreThresholdOverrides(
    settings?.recommendation_overrides ?? {},
  );
  return {
    country: legalEntity.country_iso,
    weightClass: 'UP_TO_3500_KG' as const,
    asOf,
    overrides,
  };
}

/** Null when the set has no usable depth. */
export function evaluateRecordedDepths(
  row: RecordedEvaluationRow,
  context: NonNullable<
    Awaited<ReturnType<typeof loadRecordedEvaluationContext>>
  >,
): Record<string, TyreEvaluation> | null {
  const entries = recordedDepths(row);
  if (entries.length === 0) return null;
  const result: Record<string, TyreEvaluation> = {};
  for (const { position, value } of entries) {
    result[position] = evaluateTyreWheel(
      {
        treadMiddleMm: value,
        season: row.season,
        dot: usableDot(positionDotCode(row, position), context.asOf),
      },
      context,
    );
  }
  return result;
}
