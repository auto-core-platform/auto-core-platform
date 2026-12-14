import type { TyreSet } from '@/api/tyre-storage'

type Evaluation = NonNullable<TyreSet['recordedEvaluation']>[string]

export type TyreOutboundWarning = {
  /** Lowest tread over all evaluated wheels, in mm. */
  minTreadMm: number
  /** Oldest tyre of the set in months, when a DOT age is known. */
  ageMonths: number | null
  belowWinter: boolean
  belowLegal: boolean
  tooOld: boolean
}

/** Same reason codes as the report (Gutachten) and the recorded data on the detail page. */
function reasons(evaluations: Evaluation[]) {
  const codes = new Set(evaluations.flatMap((evaluation) => evaluation.reasonCodes))
  return {
    belowLegal: codes.has('TREAD_BELOW_LEGAL_MINIMUM'),
    belowWinter: codes.has('AT_WINTER_TREAD_INSUFFICIENT'),
    tooOld: codes.has('DOT_REPLACEMENT_RECOMMENDED') || codes.has('DOT_LEGACY_OVER_20_YEARS'),
  }
}

function evaluationsOf(tyreSet: Pick<TyreSet, 'latestMeasurement' | 'recordedEvaluation'>): Evaluation[] {
  const wheels = tyreSet.latestMeasurement?.wheels
  if (wheels?.length) return wheels.map((wheel) => wheel.evaluation)
  return Object.values(tyreSet.recordedEvaluation ?? {})
}

/** Known safety findings of a tyre set for the Auslagern dialog; null when nothing is wrong. */
export function tyreOutboundWarning(action: string, tyreSet: Pick<TyreSet, 'latestMeasurement' | 'recordedEvaluation'>): TyreOutboundWarning | null {
  if (action !== 'check-out') return null
  const evaluations = evaluationsOf(tyreSet)
  const found = reasons(evaluations)
  if (!found.belowLegal && !found.belowWinter && !found.tooOld) return null
  const ages = evaluations.flatMap((evaluation) => (evaluation.dot?.ageMonths == null ? [] : [evaluation.dot.ageMonths]))
  return {
    ...found,
    minTreadMm: Math.min(...evaluations.map((evaluation) => evaluation.minimumTreadMm)),
    ageMonths: ages.length ? Math.max(...ages) : null,
  }
}
