import type { TFunction } from 'i18next'
import { TriangleAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { formatNumber } from '@/lib/format'
import type { TyreOutboundWarning } from './tyre-outbound-warning'
import { TyreReplacementFollowUp } from './TyreReplacementFollowUp'

function findings(warning: TyreOutboundWarning, t: TFunction<['inventory']>): string[] {
  const lines: string[] = []
  if (warning.belowLegal) lines.push(t('inventory:tyreStorage.actionDialog.outboundWarning.belowLegal'))
  else if (warning.belowWinter) lines.push(t('inventory:tyreStorage.actionDialog.outboundWarning.belowWinter', { value: formatNumber(warning.winterLimitMm) }))
  if (warning.urgentOther) lines.push(t('inventory:tyreStorage.actionDialog.outboundWarning.urgent'))
  lines.push(t('inventory:tyreStorage.actionDialog.outboundWarning.values', { tread: formatNumber(warning.minTreadMm) }))
  if (warning.tooOld) lines.push(warning.ageMonths === null ? t('inventory:tyreStorage.actionDialog.outboundWarning.tooOld') : t('inventory:tyreStorage.actionDialog.outboundWarning.age', { count: warning.ageMonths }))
  return lines
}

/** Event note that records the decision to release despite the warning. */
export function outboundWarningNote(warning: TyreOutboundWarning | null | undefined, note: string, t: TFunction<['inventory']>): string {
  if (!warning) return note
  const mark = t('inventory:tyreStorage.actionDialog.outboundWarning.noteMark', { details: findings(warning, t).join(', ') })
  return note ? `${note} · ${mark}` : mark
}

export function TyreOutboundWarningNotice({ warning, title }: { warning?: TyreOutboundWarning | null; title?: string }) {
  const { t } = useTranslation(['inventory'])
  if (!warning) return null
  return (
    <Alert variant="destructive" data-testid="tyre-outbound-warning">
      <TriangleAlert className="h-4 w-4" aria-hidden />
      <AlertTitle as="h3">{title ?? t('inventory:tyreStorage.actionDialog.outboundWarning.title')}</AlertTitle>
      <AlertDescription className="space-y-1">
        <ul className="list-disc pl-4">
          {findings(warning, t).map((line) => <li key={line}>{line}</li>)}
        </ul>
        {warning.tyreSet ? <TyreReplacementFollowUp tyreSet={warning.tyreSet} /> : null}
      </AlertDescription>
    </Alert>
  )
}
