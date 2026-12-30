import type { TyreSet } from '@/api/tyre-storage'

type Evaluation = NonNullable<TyreSet['recordedEvaluation']>[string]

export type TyreOutboundWarning = {
  /** Lowest tread over all evaluated wheels, in mm. */
  minTreadMm: number
  /** Oldest tyre of the set in months, when a DOT age is known. */
  ageMonths: number | null
  belowWinter: boolean
  /** Winter limit of the flagged wheels' profile (4-6 mm), as the report shows it. */
  winterLimitMm: number
  /** Red state without a tread or age finding, e.g. DE winter tyre marked only M+S. */
  urgentOther: boolean
  belowLegal: boolean
  tooOld: boolean
  /** The set, when the caller has the whole record: the notice then offers to call, quote and note the call. */
  tyreSet?: TyreSet
}

/** Same reason codes as the report (Gutachten) and the recorded data on the detail page. */
function reasons(evaluations: Evaluation[]) {
  const codes = new Set(evaluations.flatMap((evaluation) => evaluation.reasonCodes))
  const belowLegal = codes.has('TREAD_BELOW_LEGAL_MINIMUM')
  const belowWinter = codes.has('AT_WINTER_TREAD_INSUFFICIENT')
  return {
    belowLegal,
    belowWinter,
    tooOld: codes.has('DOT_REPLACEMENT_RECOMMENDED') || codes.has('DOT_LEGACY_OVER_20_YEARS'),
    urgentOther: !belowLegal && !belowWinter && evaluations.some((evaluation) => evaluation.status === 'URGENT'),
  }
}

function winterLimit(evaluations: Evaluation[]): number {
  const limits = evaluations
    .filter((evaluation) => evaluation.reasonCodes.includes('AT_WINTER_TREAD_INSUFFICIENT'))
    .map((evaluation) => evaluation.thresholds?.legalMinimumMm ?? 4)
  return limits.length ? Math.max(...limits) : 4
}

function evaluationsOf(tyreSet: Pick<TyreSet, 'latestMeasurement' | 'recordedEvaluation'>): Evaluation[] {
  const wheels = tyreSet.latestMeasurement?.wheels
  if (wheels?.length) return wheels.map((wheel) => wheel.evaluation)
  return Object.values(tyreSet.recordedEvaluation ?? {})
}

/** Known safety findings of a tyre set for the Auslagern dialog; null when nothing is wrong. */
export function tyreOutboundWarning(action: string, tyreSet: Pick<TyreSet, 'latestMeasurement' | 'recordedEvaluation'>): TyreOutboundWarning | null {
  return action === 'check-out' ? tyreSetFindings(tyreSet) : null
}

/** The same findings outside the dialog: set page and list of actions. */
export function tyreSetFindings(tyreSet: Pick<TyreSet, 'latestMeasurement' | 'recordedEvaluation'>): TyreOutboundWarning | null {
  const evaluations = evaluationsOf(tyreSet)
  const found = reasons(evaluations)
  if (!found.belowLegal && !found.belowWinter && !found.tooOld && !found.urgentOther) return null
  const ages = evaluations.flatMap((evaluation) => (evaluation.dot?.ageMonths == null ? [] : [evaluation.dot.ageMonths]))
  return {
    ...found,
    tyreSet: 'id' in tyreSet ? (tyreSet as TyreSet) : undefined,
    winterLimitMm: winterLimit(evaluations),
    minTreadMm: Math.min(...evaluations.map((evaluation) => evaluation.minimumTreadMm)),
    ageMonths: ages.length ? Math.max(...ages) : null,
  }
}
