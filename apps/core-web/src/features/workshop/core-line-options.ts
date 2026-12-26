import type { CoreLineKind } from '@/api/workshop-core-lines'
import type { CoreLineSettings } from '@/components/workshop/line-tax-rates-context'

type Line = { id: string; linkedLineId?: string | null; lineKind?: string | null }

/** AUT-644: the linked lines a part line can still get, by the legal entity of the order. */
export function coreLineOptions(part: Line, lines: readonly Line[], settings: CoreLineSettings): CoreLineKind[] {
  const present = new Set(lines.filter((line) => line.linkedLineId === part.id).map((line) => line.lineKind))
  const offered: CoreLineKind[] = ['CORE_CHARGE', 'BATTERY_DEPOSIT']
  if (settings.country === 'AT' && settings.coreValueAt) offered.push('CORE_VALUE_AT')
  return offered.filter((kind) => !present.has(kind))
}

/** The server knows a default for the core charge (catalog) and for the German battery deposit. */
export function coreLineAmountRequired(kind: CoreLineKind, settings: CoreLineSettings): boolean {
  if (kind === 'CORE_VALUE_AT') return true
  return kind === 'BATTERY_DEPOSIT' && settings.country === 'AT'
}

/** Lines whose deposit can be dropped by deleting them, when the old part is handed over at once. */
export function isDepositLine(line: Line): boolean {
  return Boolean(line.linkedLineId) && (line.lineKind === 'CORE_CHARGE' || line.lineKind === 'BATTERY_DEPOSIT')
}
