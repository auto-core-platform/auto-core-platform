import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatNumber } from '@/lib/format'
import { StatusBadge } from '@/components/status/StatusBadge'
import type { TyreSet } from '@/api/tyre-storage'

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

export function TyreSetRecordedData({ tyreSet }: { tyreSet: TyreSet }) {
  const { t } = useTranslation(['inventory', 'workshop'])
  const emDash = t('inventory:shared.emDash')
  const prefix = 'inventory:tyreStorage.detail.recorded'
  const brandModel = [tyreSet.brand, tyreSet.model].filter(Boolean).join(' ')
  const treads = treadEntries(tyreSet.treadDepthMm)
  const dots = tyreSet.dotCodes ?? []
  const evaluations = tyreSet.recordedEvaluation ?? {}
  const evaluated = Object.values(evaluations)
  const dotAgeMonths = evaluated.find((e) => e.dot)?.dot?.ageMonths ?? null
  const dotReplace = evaluated.some((e) => e.reasonCodes.includes('DOT_REPLACEMENT_RECOMMENDED'))
  const rows: { key: string; label: string; value: React.ReactNode }[] = [
    { key: 'count', label: t(`${prefix}.count`), value: String(tyreSet.tyreCount) },
    { key: 'rim', label: t(`${prefix}.rim`), value: t(`inventory:tyreStorage.detail.rimType.${tyreSet.rimType}`) },
    { key: 'brand', label: t(`${prefix}.brandModel`), value: brandModel || emDash },
    { key: 'dimension', label: t(`${prefix}.dimension`), value: tyreSet.dimension || emDash },
    {
      key: 'dot',
      label: t(`${prefix}.dot`),
      value: dots.length === 0 ? emDash : (
        <span className="flex flex-wrap items-center gap-2">
          <span>
            {dots.map((dot, index) =>
              index === 0 && dotAgeMonths != null
                ? `${dot} · ${t('workshop:tyreReport.age', { count: dotAgeMonths })}`
                : dot,
            ).join(', ')}
          </span>
          {dotReplace ? <StatusBadge status="RECOMMENDED" label={t(`${prefix}.dotReplace`)} /> : null}
        </span>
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
