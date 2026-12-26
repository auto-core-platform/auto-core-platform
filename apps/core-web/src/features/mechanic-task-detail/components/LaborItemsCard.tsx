import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { MechanicTaskDetail } from '@/api/mechanic'
import { formatQuantityLocalized } from '@/lib/format'

type LaborLine = MechanicTaskDetail['lineItems'][number]

/** Generic placeholder item numbers (e.g. seed/import "AW" = Arbeitswert) carry no information for the mechanic. */
const PLACEHOLDER_LABOR_CODES = new Set(['AW'])

function manufacturerCode(lineItem: LaborLine): string | null {
  const code = lineItem.itemNo?.trim()
  if (!code || PLACEHOLDER_LABOR_CODES.has(code.toUpperCase()) || code === lineItem.description) return null
  return code
}

export function LaborItemsCard({ laborItems }: { laborItems: LaborLine[] }) {
  const { t, i18n } = useTranslation('workshop')
  if (laborItems.length === 0) return null

  return (
    <Card data-testid="mechanic-labor-card">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{t('mechanic.taskDetail.labor.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y divide-border">
          {laborItems.map((lineItem) => {
            const code = manufacturerCode(lineItem)
            // AUT-4352: a fixed-price line counts units; 0 planned hours means no time is stored.
            const hours = lineItem.plannedHours ?? lineItem.qty
            return (
              <li key={lineItem.id} className="flex items-center justify-between py-3">
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{lineItem.description}</span>
                  {code && <span className="block text-xs text-muted-foreground">{code}</span>}
                </span>
                {hours > 0 && (
                  <span className="text-sm text-muted-foreground ml-4 shrink-0">
                    {t('mechanic.taskDetail.labor.hours', {
                      count: hours,
                      hours: formatQuantityLocalized(hours, i18n.language),
                    })}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      </CardContent>
    </Card>
  )
}
