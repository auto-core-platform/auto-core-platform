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
  'season' | 'dot_codes' | 'tread_depth_mm_json' | 'site_id'
>;

function usableDot(codes: string[], asOf: Date): string | null {
  const code = codes[0];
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
  prisma: Pick<PrismaService, 'legalEntity' | 'tyreStorageSettings'>,
  scope: { tenantId: string; siteId: string },
  row: RecordedEvaluationRow,
  asOf: Date,
): Promise<Record<string, TyreEvaluation> | null> {
  const depths = (row.tread_depth_mm_json ?? {}) as Record<string, unknown>;
  const entries = POSITIONS.flatMap((position) => {
    const value = depths[position];
    return typeof value === 'number' &&
      Number.isFinite(value) &&
      value >= 0 &&
      value <= 20
      ? [{ position, value }]
      : [];
  });
  if (entries.length === 0) return null;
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
  const dot = usableDot(row.dot_codes, asOf);
  const result: Record<string, TyreEvaluation> = {};
  for (const { position, value } of entries) {
    result[position] = evaluateTyreWheel(
      { treadMiddleMm: value, season: row.season, dot },
      {
        country: legalEntity.country_iso,
        weightClass: 'UP_TO_3500_KG',
        asOf,
        overrides,
      },
    );
  }
  return result;
}
