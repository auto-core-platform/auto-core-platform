import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { TyreSet } from '@/api/tyre-storage'

const WHEELS = ['FL', 'FR', 'RL', 'RR'] as const
const URGENT_BELOW_MM = 1.6
const RECOMMENDED_BELOW_MM = 4

export type TreadLevel = 'urgent' | 'recommended' | 'good'

export function treadLevel(mm: number): TreadLevel {
  if (mm < URGENT_BELOW_MM) return 'urgent'
  if (mm < RECOMMENDED_BELOW_MM) return 'recommended'
  return 'good'
}

/** DOT "WWYY" (week, year) -> whole years since production, or null when unparsable. */
export function dotAgeYears(dot: string, now: Date = new Date()): number | null {
  const match = /^(\d{2})(\d{2})$/.exec(dot.trim())
  if (!match) return null
  const week = Number(match[1])
  if (week < 1 || week > 53) return null
  const produced = Date.UTC(2000 + Number(match[2]), 0, 1 + (week - 1) * 7)
  const years = Math.floor((now.getTime() - produced) / (365.25 * 24 * 3600 * 1000))
  return years < 0 ? null : years
}

function treadEntries(treadDepthMm: TyreSet['treadDepthMm']) {
  const depths = (treadDepthMm ?? {}) as Partial<Record<(typeof WHEELS)[number], number>>
  return WHEELS.flatMap((position) => {
    const value = depths[position]
    return typeof value === 'number' ? [{ position, value }] : []
  })
}

export function TyreSetRecordedData({ tyreSet }: { tyreSet: TyreSet }) {
  const { t } = useTranslation(['inventory', 'workshop'])
  const emDash = t('inventory:shared.emDash')
  const prefix = 'inventory:tyreStorage.detail.recorded'
  const brandModel = [tyreSet.brand, tyreSet.model].filter(Boolean).join(' ')
  const treads = treadEntries(tyreSet.treadDepthMm)
  const dots = tyreSet.dotCodes ?? []
  const rows: { key: string; label: string; value: React.ReactNode }[] = [
    { key: 'count', label: t(`${prefix}.count`), value: String(tyreSet.tyreCount) },
    { key: 'rim', label: t(`${prefix}.rim`), value: t(`inventory:tyreStorage.detail.rimType.${tyreSet.rimType}`) },
    { key: 'brand', label: t(`${prefix}.brandModel`), value: brandModel || emDash },
    { key: 'dimension', label: t(`${prefix}.dimension`), value: tyreSet.dimension || emDash },
    {
      key: 'dot',
      label: t(`${prefix}.dot`),
      value: dots.length === 0 ? emDash : dots.map((dot) => {
        const age = dotAgeYears(dot)
        return age == null ? dot : `${dot} · ${t(`${prefix}.dotAge`, { count: age })}`
      }).join(', '),
    },
    {
      key: 'tread',
      label: t(`${prefix}.tread`),
      value: treads.length === 0 ? emDash : (
        <ul className="grid grid-cols-2 gap-2" data-testid="recorded-tread">
          {treads.map(({ position, value }) => {
            const level = treadLevel(value)
            const positionLabel = t(`workshop:tyreReport.positions.${position}`)
            return (
              <li
                key={position}
                data-tread-level={level}
                className={cn(
                  'rounded-md border px-2 py-1',
                  level === 'urgent' && 'border-destructive/40 bg-destructive/10 text-destructive',
                  level === 'recommended' && 'border-warning/30 bg-warning/10 text-warning',
                )}
              >
                {level === 'good'
                  ? t(`${prefix}.treadValue`, { position: positionLabel, value: formatNumber(value) })
                  : t(`${prefix}.treadValueFlagged`, {
                      position: positionLabel,
                      value: formatNumber(value),
                      level: t(`${prefix}.treadLevel.${level}`),
                    })}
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
