import { CircleCheck, TriangleAlert, OctagonAlert } from 'lucide-react'
import { InfoHint } from '@/components/ui/info-hint'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { components } from '@/api/generated/openapi'
import { StatusBadge } from '@/components/status/StatusBadge'
import { NEUTRAL, statusClassMap } from '@/components/status/status-class-map'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { TyreWheelDamages } from './TyreWheelDamages'
import sketchSvg from '@/features/workshop/check-in/assets/check-in-vehicle-sketch-v1.svg?raw'

export type TyreReportWheel = Omit<components['schemas']['TyreWheelResponseDto'], 'id' | 'mediaId' | 'damages'> & {
  id?: string
  mediaId?: string | null
  damages?: string[]
}
export type TyreReportMeasurement = {
  worstStatus: components['schemas']['TyreMeasurementResponseDto']['worstStatus']
  wheels: TyreReportWheel[]
}
type Wheel = TyreReportWheel
const POINTS = ['treadInnerMm', 'treadMiddleMm', 'treadOuterMm'] as const
const STATUS_ICONS = { GOOD: CircleCheck, RECOMMENDED: TriangleAlert, URGENT: OctagonAlert }
const WHEEL_PLACEMENT = {
  FL: '@5xl:col-start-1 @5xl:row-start-1', FR: '@5xl:col-start-3 @5xl:row-start-1',
  RL: '@5xl:col-start-1 @5xl:row-start-2', RR: '@5xl:col-start-3 @5xl:row-start-2',
  SPARE: '@5xl:col-start-2 @5xl:row-start-3',
}

const REASON_SEVERITY: Record<string, number> = {
  TREAD_BELOW_LEGAL_MINIMUM: 100,
  AT_WINTER_TREAD_INSUFFICIENT: 90,
  DE_ALPINE_MISSING: 80,
  TREAD_REPLACEMENT_RECOMMENDED: 50,
  DOT_REPLACEMENT_RECOMMENDED: 40,
  DOT_LEGACY_OVER_20_YEARS: 30,
  DOT_CONDITION_CHECK_RECOMMENDED: 20,
  AT_WINTER_RULE_NOTICE: 10,
  UNSUPPORTED_COUNTRY: 5,
}

function getWorstReasonCode(wheel: Wheel): Wheel['evaluation']['reasonCodes'][number] | null {
  const { evaluation } = wheel
  if (evaluation.status !== 'URGENT' && evaluation.status !== 'RECOMMENDED') {
    return null
  }
  const codes = evaluation.reasonCodes ?? []
  if (codes.length === 0) {
    return null
  }
  const sortedCodes = [...codes].sort(
    (a, b) => (REASON_SEVERITY[b] ?? 0) - (REASON_SEVERITY[a] ?? 0),
  )
  return sortedCodes[0] ?? null
}

export function getWheelReasonLine(
  wheel: Wheel,
  t: TFunction<'workshop', undefined>,
): string | null {
  const worstReason = getWorstReasonCode(wheel)
  if (!worstReason) {
    return null
  }
  const thresholds = wheel.evaluation.thresholds
  let value: string | undefined
  if (worstReason === 'TREAD_BELOW_LEGAL_MINIMUM') {
    value = formatNumber(thresholds?.ordinaryMinimumMm ?? 1.6)
  } else if (worstReason === 'AT_WINTER_TREAD_INSUFFICIENT') {
    value = formatNumber(thresholds?.legalMinimumMm ?? 4)
  }
  return t(`tyreReport.reasons.${worstReason}`, { value })
}

function formatDotAge(
  dot: Wheel['evaluation']['dot'],
  hasDot: boolean,
  t: TFunction<'workshop', undefined>,
): string {
  if (!dot || !hasDot) return '—'
  if (dot.ageMonths == null) {
    return t('tyreReport.minimumAge', { count: dot.minimumAgeMonths })
  }
  return t('tyreReport.age', { count: dot.ageMonths })
}

function getWheelStatusLabel(
  evaluation: Wheel['evaluation'],
  tEnums: TFunction<'enums', undefined>,
): string {
  if (evaluation.status) {
    return tEnums(`tyreMeasurementStatus.${evaluation.status}`)
  }
  return tEnums(`tyreEvaluationState.${evaluation.state}`)
}

type MetadataFieldKey =
  | 'brand'
  | 'model'
  | 'size'
  | 'dot'
  | 'season'
  | 'construction'
  | 'winterMarking'
  | 'age'

type MetadataEntry = {
  key: MetadataFieldKey
  label: string
  value: string
}

function buildWheelMetadata(wheel: Wheel, t: TFunction<'workshop', undefined>): MetadataEntry[] {
  return [
    { key: 'brand', label: t('tyreReport.fields.brand'), value: wheel.brand || '—' },
    { key: 'model', label: t('tyreReport.fields.model'), value: wheel.model || '—' },
    { key: 'size', label: t('tyreReport.fields.size'), value: wheel.size || '—' },
    { key: 'dot', label: t('tyreReport.fields.dot'), value: wheel.dot || '—' },
    { key: 'season', label: t('tyreReport.fields.season'), value: t(`tyreReport.seasons.${wheel.season}`) },
    { key: 'construction', label: t('tyreReport.fields.construction'), value: t(`tyreReport.constructions.${wheel.construction}`) },
    { key: 'winterMarking', label: t('tyreReport.fields.winterMarking'), value: t(`tyreReport.markings.${wheel.winterMarking}`) },
    { key: 'age', label: t('tyreReport.ageLabel'), value: formatDotAge(wheel.evaluation.dot, Boolean(wheel.dot), t) },
  ]
}

function findMajorityValue(values: string[]): string | null {
  if (values.length === 1) return values[0] ?? null
  const counts = new Map<string, number>()
  for (const value of values) {
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  for (const [value, count] of counts) {
    if (count > values.length / 2) return value
  }
  return null
}

function splitSetAndWheelMetadata(
  wheels: Wheel[],
  t: TFunction<'workshop', undefined>,
): { setFields: MetadataEntry[]; wheelFields: MetadataEntry[][] } {
  if (wheels.length === 0) return { setFields: [], wheelFields: [] }
  const perWheel = wheels.map((wheel) => buildWheelMetadata(wheel, t))
  const setFields: MetadataEntry[] = []
  const majorityByKey = new Map<MetadataFieldKey, string>()

  for (let index = 0; index < perWheel[0].length; index++) {
    const entry = perWheel[0][index]
    const majority = findMajorityValue(perWheel.map((entries) => entries[index].value))
    if (majority !== null) {
      setFields.push({ key: entry.key, label: entry.label, value: majority })
      majorityByKey.set(entry.key, majority)
    }
  }

  const wheelFields = perWheel.map((entries) =>
    entries.filter((entry) => {
      const setValue = majorityByKey.get(entry.key)
      return setValue === undefined || entry.value !== setValue
    }),
  )

  return { setFields, wheelFields }
}

function UnevenWearHint({ show }: { show: boolean }) {
  const { t } = useTranslation('workshop')
  if (!show) return null
  return <p data-testid="tyre-uneven-wear" className="text-center text-sm text-muted-foreground">{t('tyreReport.unevenWear')}</p>
}

/** True when every wheel has the set's worst status: the set-level badge already says it, so wheels skip their own label. */
function wheelsShareSetStatus(measurement: TyreReportMeasurement): boolean {
  const { worstStatus, wheels } = measurement
  return Boolean(worstStatus) && wheels.length > 0 && wheels.every((wheel) => wheel.evaluation.status === worstStatus)
}

/** GOOD is an icon only; a status the set badge already names is an icon too. */
function isIconOnlyStatus(statusKey: string, hideStatusLabel: boolean): boolean {
  return statusKey === 'GOOD' || hideStatusLabel
}

function TyreWheelCard({
  wheel,
  metadataFields,
  photoUrl,
  hideStatusLabel = false,
}: {
  wheel: Wheel
  metadataFields: MetadataEntry[]
  photoUrl?: string
  hideStatusLabel?: boolean
}) {
  const { t } = useTranslation('workshop')
  const { t: tEnums } = useTranslation('enums')
  const { evaluation } = wheel
  const Icon = evaluation.status ? STATUS_ICONS[evaluation.status] : TriangleAlert
  const position = t(`tyreReport.positions.${wheel.position}`)
  const statusKey = evaluation.status ?? 'NOT_EVALUATED'
  const cardBorderClass = statusClassMap[statusKey] ?? NEUTRAL
  const statusLabel = getWheelStatusLabel(evaluation, tEnums)
  const worstReason = getWorstReasonCode(wheel)
  const reasonLine = getWheelReasonLine(wheel, t)
  const reasonDetail = worstReason === 'AT_WINTER_RULE_NOTICE'
    ? t('tyreReport.reasonDetails.AT_WINTER_RULE_NOTICE')
    : null

  return (
    <article aria-label={position} className={cn('@container min-w-0 space-y-3 rounded-md border-2 p-4', cardBorderClass)}>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{position}</h3>
        <span className="inline-flex items-center gap-1">
          {isIconOnlyStatus(statusKey, hideStatusLabel) ? (
            <Icon className="h-4 w-4" aria-label={statusLabel} />
          ) : (
            <>
              <Icon className="h-4 w-4" aria-hidden="true" />
              <StatusBadge status={statusKey} label={statusLabel} />
            </>
          )}
        </span>
      </header>
      <p className="text-center text-sm">
        <span className="text-muted-foreground">{t('tyreReport.minimumTread')}</span>{' '}
        <span data-testid="tyre-minimum-tread" className="font-semibold tabular-nums">
          {`${formatNumber(evaluation.minimumTreadMm)} mm`}
        </span>
      </p>
      <UnevenWearHint show={evaluation.unevenWear === true} />
      <dl className="grid grid-cols-3 gap-2 text-center">
        {POINTS.map((point) => {
          const isWorst = wheel[point] === evaluation.minimumTreadMm
          return (
            <div key={point}>
              <dt className="text-xs text-muted-foreground">{t(`tyreReport.fields.${point}`)}</dt>
              <dd data-worst-point={isWorst ? 'true' : undefined}
                className={cn('tabular-nums', isWorst && 'font-bold underline underline-offset-4')}>
                {wheel[point] == null ? '—' : `${formatNumber(wheel[point])} mm`}
              </dd>
            </div>
          )
        })}
      </dl>
      {metadataFields.length > 0 && (
        <dl className="grid min-w-0 grid-cols-1 gap-x-3 gap-y-1 break-words text-sm text-foreground @[350px]:grid-cols-2 [&>div]:min-w-0">
          {metadataFields.map((field) => (
            <div key={field.key} className="min-w-0">
              <dt className="text-muted-foreground">{field.label}</dt>
              <dd className="break-words">{field.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <TyreWheelDamages damages={wheel.damages} />
      {photoUrl && <img src={photoUrl} alt={t('tyreReport.photo', { position })} referrerPolicy="no-referrer" className="h-24 w-24 rounded-md object-cover" />}
      {reasonLine && (
        <div className="flex items-center gap-1.5">
          <p className="min-w-0 text-sm font-medium text-foreground">{reasonLine}</p>
          {reasonDetail && (
            <InfoHint label={t('tyreReport.reasonInfoAria')}>
                {reasonDetail}
              </InfoHint>
          )}
        </div>
      )}
    </article>
  )
}

export function TyreStatusMark({ worstStatus }: Pick<TyreReportMeasurement, 'worstStatus'>) {
  const { t: tEnums } = useTranslation('enums')
  if (worstStatus === 'GOOD') return <CircleCheck className="h-5 w-5 text-success" aria-label={tEnums('tyreMeasurementStatus.GOOD')} />
  const label = worstStatus ? tEnums(`tyreMeasurementStatus.${worstStatus}`) : tEnums('tyreEvaluationState.UNSUPPORTED_COUNTRY')
  return <StatusBadge status={worstStatus ?? 'NOT_EVALUATED'} label={label} />
}

function TyreReportHeader({ worstStatus }: Pick<TyreReportMeasurement, 'worstStatus'>) {
  const { t } = useTranslation('workshop')
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <h2 className="text-xl font-semibold">{t('tyreReport.title')}</h2>
        <InfoHint label={t('tyreReport.minimumTread')} data-testid="tyre-report-footnote">{t('tyreReport.footnote')}</InfoHint>
      </div>
      <TyreStatusMark worstStatus={worstStatus} />
    </div>
  )
}

type TyreReportProps = {
  measurement: TyreReportMeasurement
  mediaUrls?: Record<string, string>
  /** Without title and status where the line above already says them. */
  titled?: boolean
}

export function TyreReport({ measurement, mediaUrls = {}, titled = true }: TyreReportProps) {
  const { t } = useTranslation('workshop')
  const { setFields, wheelFields } = splitSetAndWheelMetadata(measurement.wheels, t)
  const sharedStatus = wheelsShareSetStatus(measurement)

  return (
    <div className="@container min-w-0 space-y-4">
      {titled ? <TyreReportHeader worstStatus={measurement.worstStatus} /> : null}
      {setFields.length > 0 && (
        <dl
          data-testid="tyre-report-set-summary"
          className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-2 rounded-md border border-border bg-card p-4 text-sm @xl:grid-cols-4"
        >
          {setFields.map((field) => (
            <div key={field.key} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{field.label}</dt>
              <dd className="min-w-0 break-words font-medium text-foreground">{field.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div data-testid="tyre-wheel-layout" className="grid min-w-0 grid-cols-1 gap-4 @xl:grid-cols-2 @5xl:grid-cols-3">
        <div aria-hidden="true" className="mx-auto w-full max-w-40 self-center @xl:col-span-2 @5xl:col-span-1 @5xl:col-start-2 @5xl:row-start-1 @5xl:row-span-2 [&_svg]:h-auto [&_svg]:w-full" dangerouslySetInnerHTML={{ __html: sketchSvg }} />
        {measurement.wheels.map((wheel, index) => {
          const mediaKey = wheel.mediaId !== undefined ? wheel.mediaId : wheel.position
          return (
            <div key={wheel.id ?? wheel.position} className={WHEEL_PLACEMENT[wheel.position]}>
              <TyreWheelCard
                wheel={wheel}
                metadataFields={wheelFields[index] ?? []}
                photoUrl={mediaKey ? mediaUrls[mediaKey] : undefined}
                hideStatusLabel={sharedStatus}
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}
