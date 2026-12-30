import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatNumber } from '@/lib/format'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { TyreSet } from '@/api/tyre-storage'
import { formatAxleValue } from './tyre-axle-spec'

const WHEELS = ['FL', 'FR', 'RL', 'RR'] as const
type Evaluation = NonNullable<TyreSet['recordedEvaluation']>[string]

function treadEntries(treadDepthMm: TyreSet['treadDepthMm']) {
  const depths = (treadDepthMm ?? {}) as Partial<Record<(typeof WHEELS)[number], number>>
  return WHEELS.flatMap((position) => {
    const value = depths[position]
    return typeof value === 'number' ? [{ position, value }] : []
  })
}

/** Badge status from the backend evaluation (season, country and tenant limits); none when OK or unevaluated. */
function badgeStatus(evaluation: Evaluation | undefined): 'URGENT' | 'RECOMMENDED' | null {
  const status = evaluation?.status
  return status === 'URGENT' || status === 'RECOMMENDED' ? status : null
}

/** Backend evaluations carry the parsed DOT, not its code: match by production week and year. */
function matchesDot(dot: string, evaluation: Evaluation): boolean {
  const parsed = evaluation.dot
  const digits = /(\d{4}|\d{3})$/.exec(dot.trim())?.[1]
  if (!parsed || !digits) return false
  if (parsed.productionWeek !== Number(digits.slice(0, 2))) return false
  return digits.length === 3
    ? parsed.productionYear === null
    : parsed.productionYear === 2000 + Number(digits.slice(2))
}

function DotLine({ dot, evaluated }: { dot: string; evaluated: Evaluation[] }) {
  const { t } = useTranslation(['inventory', 'workshop'])
  const matches = evaluated.filter((evaluation) => matchesDot(dot, evaluation))
  const parsed = matches[0]?.dot
  const replace = matches.some((evaluation) => evaluation.reasonCodes.includes('DOT_REPLACEMENT_RECOMMENDED'))
  let age = ''
  if (parsed?.ageMonths != null) age = ` · ${t('workshop:tyreReport.age', { count: parsed.ageMonths })}`
  else if (parsed) age = ` · ${t('workshop:tyreReport.minimumAge', { count: parsed.minimumAgeMonths })}`
  return (
    <>
      <span>{`${dot}${age}`}</span>
      {replace ? <StatusBadge status="RECOMMENDED" label={t('inventory:tyreStorage.detail.recorded.dotReplace')} /> : null}
    </>
  )
}

export function TyreSetRecordedData({ tyreSet }: { tyreSet: TyreSet }) {
  const { t } = useTranslation(['inventory', 'workshop'])
  const emDash = t('inventory:shared.emDash')
  const prefix = 'inventory:tyreStorage.detail.recorded'
  const { t: tInventory } = useTranslation('inventory')
  const brandModel = [tyreSet.brand, tyreSet.model].map((value) => formatAxleValue(value, tInventory)).filter(Boolean).join(tyreSet.brand?.includes(' · ') ? ' · ' : ' ')
  const treads = treadEntries(tyreSet.treadDepthMm)
  const dots = [...new Set((tyreSet.dotCodes ?? []).map((code) => code.trim()).filter(Boolean))]
  const evaluations = tyreSet.recordedEvaluation ?? {}
  const evaluated = Object.values(evaluations)
  const rows: { key: string; label: string; value: React.ReactNode }[] = [
    { key: 'count', label: t(`${prefix}.count`), value: String(tyreSet.tyreCount) },
    { key: 'rim', label: t(`${prefix}.rim`), value: t(`inventory:tyreStorage.detail.rimType.${tyreSet.rimType ?? 'UNKNOWN'}`) },
    { key: 'brand', label: t(`${prefix}.brandModel`), value: brandModel || emDash },
    { key: 'dimension', label: t(`${prefix}.dimension`), value: formatAxleValue(tyreSet.dimension, tInventory) || emDash },
    {
      key: 'dot',
      label: t(`${prefix}.dot`),
      value: dots.length === 0 ? emDash : (
        <ul className="space-y-1">
          {dots.map((dot) => (
            <li key={dot} className="flex flex-wrap items-center gap-2">
              <DotLine dot={dot} evaluated={evaluated} />
            </li>
          ))}
        </ul>
      ),
    },
    {
      key: 'tread',
      label: t(`${prefix}.tread`),
      value: treads.length === 0 ? emDash : (
        <ul className="grid gap-2 sm:grid-cols-2" data-testid="recorded-tread">
          {treads.map(({ position, value }) => {
            const evaluation = evaluations[position]
            const status = badgeStatus(evaluation)
            const positionLabel = t(`workshop:tyreReport.positions.${position}`)
            return (
              <li key={position} className="flex flex-wrap items-center gap-2">
                <span data-tread-status={evaluation?.status ?? 'NONE'}>
                  {t(`${prefix}.treadValue`, { position: positionLabel, value: formatNumber(value) })}
                </span>
                {status ? (
                  <StatusBadge status={status} label={t(`${prefix}.treadLevel.${status}`)} />
                ) : null}
              </li>
            )
          })}
        </ul>
      ),
    },
    { key: 'condition', label: t(`${prefix}.condition`), value: tyreSet.conditionNotes || emDash },
  ]

  return (
    <Card data-testid="tyre-set-recorded-data">
      <CardHeader>
        <CardTitle>{t(`${prefix}.title`)}</CardTitle>
        <p className="text-sm text-muted-foreground">{t(`${prefix}.source`)}</p>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-3 text-sm sm:grid-cols-[10rem_1fr]">
          {rows.map((row) => (
            <div key={row.key} className="contents">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  )
}
