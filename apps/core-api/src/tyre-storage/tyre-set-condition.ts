import type { PrismaService } from '../prisma/prisma.service.js';
import type {
  TyreEvaluation,
  TyreReasonCode,
} from '../tyre-measurement/tyre-evaluation.js';
import { loadLatestTyreMeasurements } from './tyre-set-latest-measurement.js';
import {
  evaluateRecordedDepths,
  loadRecordedEvaluationContext,
} from './tyre-set-recorded-evaluation.js';

export const TYRE_SET_CONDITIONS = ['LOW_TREAD', 'TOO_OLD'] as const;
export type TyreSetCondition = (typeof TYRE_SET_CONDITIONS)[number];

/** The same findings the Auslagern warning names. */
const CONDITION_CODES: Record<TyreSetCondition, readonly TyreReasonCode[]> = {
  LOW_TREAD: ['TREAD_BELOW_LEGAL_MINIMUM', 'AT_WINTER_TREAD_INSUFFICIENT'],
  TOO_OLD: ['DOT_REPLACEMENT_RECOMMENDED', 'DOT_LEGACY_OVER_20_YEARS'],
};

type ConditionReader = Pick<
  PrismaService,
  'tyreSet' | 'tyreMeasurement' | 'legalEntity' | 'tyreStorageSettings'
>;

/**
 * Ids of the site's sets with that finding, judged like the set page: the latest measurement, else the recorded
 * depths. Disposed sets need no new tyres. Null without a condition (no restriction).
 */
export async function loadTyreSetIdsByCondition(
  prisma: ConditionReader,
  scope: { tenantId: string; siteId: string },
  condition: TyreSetCondition | undefined,
  asOf: Date,
): Promise<string[] | null> {
  if (!condition) return null;
  const sets = await prisma.tyreSet.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      status: { not: 'DISPOSED' },
    },
    select: {
      id: true,
      site_id: true,
      season: true,
      dot_codes: true,
      positions_json: true,
      tread_depth_mm_json: true,
    },
  });
  const latest = await loadLatestTyreMeasurements(
    prisma,
    scope,
    sets.map((set) => set.id),
  );
  const context = await loadRecordedEvaluationContext(prisma, scope, asOf);
  const wanted = CONDITION_CODES[condition];
  return sets
    .filter((set) => {
      const wheels = latest.get(set.id)?.wheels;
      const evaluations = wheels?.length
        ? wheels.map((wheel) => wheel.evaluation as unknown as TyreEvaluation)
        : Object.values(
            (context && evaluateRecordedDepths(set, context)) ?? {},
          );
      return evaluations.some((evaluation) =>
        evaluation.reasonCodes.some((code) => wanted.includes(code)),
      );
    })
    .map((set) => set.id);
}
