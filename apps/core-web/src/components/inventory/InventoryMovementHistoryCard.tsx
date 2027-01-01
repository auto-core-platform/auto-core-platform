import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { InventoryItemDetail, InventoryMovementSummary } from '@/api/inventory'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatIsoDateOnly, formatIsoMonth } from '@/lib/format'
import { useQuantityWithUnit } from '@/lib/inventory-unit'

type Props = { item: Pick<InventoryItemDetail, 'unit' | 'movement_summary'> }

function MovementDate({ label, value }: { label: string; value: InventoryMovementSummary['last_issue'] }) {
  const { t } = useTranslation('inventory')
  return (
    <div className="min-w-0 space-y-1">
      <dt className="text-xs font-medium text-muted-foreground uppercase">{label}</dt>
      <dd className="font-semibold tabular-nums">{value.acp ? formatIsoDateOnly(value.acp) : '–'}</dd>
      {value.before_acp ? (
        <dd className="text-sm tabular-nums text-muted-foreground">
          {formatIsoDateOnly(value.before_acp)} · {t('movementHistory.beforeAcp')}
        </dd>
      ) : null}
    </div>
  )
}

function MovementMonths({ months, unit }: { months: InventoryMovementSummary['months']; unit: InventoryItemDetail['unit'] }) {
  const { t } = useTranslation('inventory')
  const quantityWithUnit = useQuantityWithUnit()
  return (
    <Collapsible>
      <CollapsibleTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="group min-h-11 px-2" data-action-exempt="ui-state">
          <ChevronRight className="h-4 w-4 transition-transform group-data-[state=open]:rotate-90" aria-hidden />
          {t('movementHistory.issuedPerMonth')}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-2">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('movementHistory.month')}</TableHead>
              <TableHead className="text-right">{t('movementHistory.acp')}</TableHead>
              <TableHead className="text-right">{t('movementHistory.beforeAcp')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {months.map((row) => (
              <TableRow key={row.month}>
                <TableCell className="tabular-nums">{formatIsoMonth(row.month)}</TableCell>
                <TableCell className="text-right tabular-nums">{quantityWithUnit(Number(row.acp), unit)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {row.before_acp === null ? '–' : quantityWithUnit(Number(row.before_acp), unit)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** Last movements and issues per month at the active site, ACP beside the figures taken over ("vor ACP"). Hidden when nothing was taken over. */
export function InventoryMovementHistoryCard({ item }: Props) {
  const { t } = useTranslation('inventory')
  const summary = item.movement_summary
  if (!summary) return null

  return (
    <Card data-testid="inventory-movement-history">
      <CardHeader className="space-y-0">
        <CardTitle className="text-base font-semibold">{t('movementHistory.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <MovementDate label={t('movementHistory.lastIssue')} value={summary.last_issue} />
          <MovementDate label={t('movementHistory.lastReceipt')} value={summary.last_receipt} />
          <MovementDate label={t('movementHistory.firstReceipt')} value={summary.first_receipt} />
        </dl>
        {summary.months.length > 0 ? <MovementMonths months={summary.months} unit={item.unit} /> : null}
      </CardContent>
    </Card>
  )
}
