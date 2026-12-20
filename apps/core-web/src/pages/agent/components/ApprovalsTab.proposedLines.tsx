import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { AgentProposal } from '@/api/agent-proposals'
import { formatCurrency, formatNumber } from '@/lib/format'
import {
  resolveLineAmountTaxBasis,
  type AmountTaxBasis,
} from '../agent-proposal-tax-basis'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

export interface ProposedLine {
  name: string | null
  type: 'PART' | 'LABOR' | 'FEE'
  quantity: number | null
  unitPriceEur: number | null
  amountEur: number | null
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const toFiniteOrNull = (value: number) => (Number.isFinite(value) ? value : null)

/**
 * Reads the proposed line the way the approval writes it: quantity defaults to
 * 1, type defaults to PART, and the unit price is unit_price_cents, else
 * unit_price or unitPrice. Accepts the nested `line_item` and the flat form.
 */
export function getProposedLine(payload: Record<string, unknown>): ProposedLine {
  const line = isRecord(payload.line_item) ? payload.line_item : payload
  const quantity = Number(line.quantity ?? 1)
  const unitPriceEur =
    line.unit_price_cents !== undefined
      ? Number(line.unit_price_cents) / 100
      : Number(line.unit_price ?? line.unitPrice ?? 0)
  return {
    name: typeof line.description === 'string' ? line.description : null,
    type:
      line.type === 'LABOR'
        ? 'LABOR'
        : line.type === 'FEE'
          ? 'FEE'
          : 'PART',
    quantity: toFiniteOrNull(quantity),
    unitPriceEur: toFiniteOrNull(unitPriceEur),
    amountEur: toFiniteOrNull(unitPriceEur * quantity),
  }
}

/** Formats an EUR amount followed by its net/gross label, or a dash when there is no amount. */
export function useFormatMoneyWithTaxBasis() {
  const { t } = useTranslation('agent')
  return (amountEur: number | null | undefined, basis: AmountTaxBasis | null) => {
    if (amountEur == null) return '—'
    const basisLabel =
      basis === 'NET'
        ? t('approvals.amountNet')
        : basis === 'GROSS'
          ? t('approvals.amountGross')
          : t('approvals.taxBasisNotSet')
    return `${formatCurrency(amountEur)} (${basisLabel})`
  }
}

function lineTypeLabel(t: TFunction<'agent'>, type: ProposedLine['type']) {
  return type === 'LABOR'
    ? t('approvals.lineTypeLabor')
    : type === 'FEE'
      ? t('approvals.lineTypeFee')
      : t('approvals.lineTypePart')
}

export function useLineTypeLabel() {
  const { t } = useTranslation('agent')
  return (type: ProposedLine['type']) => lineTypeLabel(t, type)
}

/** "Teil: Bremsscheiben vorne · € 179,80": names the position, so cards of one order group differ. */
export function proposedLineTitle(t: TFunction<'agent'>, payload: Record<string, unknown>) {
  const line = getProposedLine(payload)
  return t('approvals.lineTitle', {
    type: lineTypeLabel(t, line.type),
    name: line.name ?? t('approvals.unnamedLine'),
    amount: line.amountEur === null ? '—' : formatCurrency(line.amountEur),
  })
}

export function useProposedLineTitle() {
  const { t } = useTranslation('agent')
  return (payload: Record<string, unknown>) => proposedLineTitle(t, payload)
}

/** Quantity, unit price and amount as a list, for cards in an order group (no wide table on phones). */
function ProposedLineList({
  proposal,
  line,
}: {
  proposal: AgentProposal
  line: ProposedLine
}) {
  const { t } = useTranslation('agent')
  const formatMoney = useFormatMoneyWithTaxBasis()
  const basis = resolveLineAmountTaxBasis(proposal)
  // The title carries the amount; the unit price only adds information when quantity is not 1.
  const rows: Array<[string, string]> = [
    [t('approvals.lineQuantity'), line.quantity === null ? '—' : formatNumber(line.quantity)],
    ...(line.quantity === 1
      ? []
      : [[t('approvals.lineUnitPrice'), formatMoney(line.unitPriceEur, basis)] as [string, string]]),
  ]
  return (
    <dl
      className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs"
      data-testid={`proposed-lines-${proposal.id}`}
    >
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="break-words text-right font-mono text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function ProposedLinesTable({
  proposal,
  payload,
  compact = false,
}: {
  proposal: AgentProposal
  payload: Record<string, unknown>
  compact?: boolean
}) {
  const { t } = useTranslation('agent')
  const formatMoney = useFormatMoneyWithTaxBasis()
  const typeLabel = useLineTypeLabel()
  const line = getProposedLine(payload)
  if (compact) return <ProposedLineList proposal={proposal} line={line} />
  const basis = resolveLineAmountTaxBasis(proposal)
  const lineTypeLabel = typeLabel(line.type)

  return (
    <div className="space-y-2" data-testid={`proposed-lines-${proposal.id}`}>
      <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
        {t('approvals.proposedLines')}
      </div>
      <Table className="text-xs text-foreground">
        <TableHeader>
          <TableRow>
            <TableHead className="h-8 pr-3">{t('approvals.lineName')}</TableHead>
            <TableHead className="h-8 pr-3">{t('approvals.lineType')}</TableHead>
            <TableHead className="h-8 pr-3 text-right">{t('approvals.lineQuantity')}</TableHead>
            <TableHead className="h-8 pr-3 text-right">{t('approvals.lineUnitPrice')}</TableHead>
            <TableHead className="h-8 text-right">{t('approvals.amount')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell className="py-1.5 pr-3 font-medium text-foreground">
              {line.name ?? t('approvals.unnamedLine')}
            </TableCell>
            <TableCell className="py-1.5 pr-3">{lineTypeLabel}</TableCell>
            <TableCell className="py-1.5 pr-3 text-right font-mono">
              {line.quantity === null ? '—' : formatNumber(line.quantity)}
            </TableCell>
            <TableCell className="py-1.5 pr-3 text-right font-mono">
              {formatMoney(line.unitPriceEur, basis)}
            </TableCell>
            <TableCell className="py-1.5 text-right font-mono font-semibold text-success">
              {formatMoney(line.amountEur, basis)}
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>
  )
}
