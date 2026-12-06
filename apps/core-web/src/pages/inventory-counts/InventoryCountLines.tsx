import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { InventoryCountEntry, InventoryCountLine } from '@/api/inventory-counts'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatDateTime, formatNumber } from '@/lib/format'
import { lineDifference, lineDifferenceValue } from './inventory-count-logic'

type LineActions = {
  canEnter: boolean
  isWriting: boolean
  onEnter: (lineId: string, quantity: number) => Promise<unknown>
}

function Stat({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-sm font-medium tabular-nums" data-testid={testId}>
        {value}
      </dd>
    </div>
  )
}

function EntryTrail({ entries }: { entries: InventoryCountEntry[] }) {
  const { t } = useTranslation('inventory')
  return (
    <ol className="space-y-1 text-sm" aria-label={t('inventoryCounts.detail.trail')}>
      {entries.map((entry) => (
        <li key={entry.id} className="flex flex-wrap gap-x-3 gap-y-0.5" data-testid="inventory-count-entry">
          <span className="font-medium tabular-nums">{formatNumber(entry.quantity)}</span>
          <span>{entry.countedByUserName ?? t('inventoryCounts.detail.unknownCounter')}</span>
          <span className="text-muted-foreground">{formatDateTime(entry.countedAt)}</span>
          <span className="text-muted-foreground">
            {entry.installationId ? t('inventoryCounts.detail.sourceScanner') : t('inventoryCounts.detail.sourceWeb')}
          </span>
        </li>
      ))}
    </ol>
  )
}

function EntryForm({ line, actions }: { line: InventoryCountLine; actions: LineActions }) {
  const { t } = useTranslation(['inventory', 'common'])
  const [value, setValue] = useState('')

  const submit = async () => {
    const quantity = Number(value)
    if (value.trim() === '' || !Number.isFinite(quantity) || quantity < 0) {
      toast.error(t('inventory:inventoryCounts.detail.invalidQuantity'))
      return
    }
    try {
      await actions.onEnter(line.id, quantity)
      setValue('')
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('inventory:inventoryCounts.errors.entryFailed')))
    }
  }

  return (
    <form
      className="flex gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <Input
        type="number"
        inputMode="decimal"
        min="0"
        step="0.001"
        className="min-h-11 w-28"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        aria-label={t('inventory:inventoryCounts.detail.countedAria', { sku: line.sku, location: line.locationCode })}
      />
      <Button type="submit" className="min-h-11" disabled={actions.isWriting}>
        {t('inventory:inventoryCounts.detail.enter')}
      </Button>
    </form>
  )
}

function LineCard({ line, actions }: { line: InventoryCountLine; actions: LineActions }) {
  const { t } = useTranslation('inventory')
  const dash = t('shared.emDash')
  const difference = lineDifference(line)
  const value = lineDifferenceValue(line)
  return (
    <li className="space-y-3 rounded-md border border-border p-3" data-testid="inventory-count-line">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <p className="font-medium">
          {line.sku} <span className="font-normal text-muted-foreground">{line.itemName}</span>
        </p>
        <p className="text-sm text-muted-foreground">{line.locationCode}</p>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat
          label={t('inventoryCounts.detail.expected')}
          value={line.expectedQtySnapshot == null ? t('inventoryCounts.detail.hidden') : formatNumber(line.expectedQtySnapshot)}
          testId="inventory-count-expected"
        />
        <Stat label={t('inventoryCounts.detail.counted')} value={line.countedQty == null ? dash : formatNumber(line.countedQty)} />
        <Stat
          label={t('inventoryCounts.detail.difference')}
          value={difference == null ? dash : formatNumber(difference, { signDisplay: 'exceptZero' })}
        />
        <Stat label={t('inventoryCounts.detail.value')} value={value == null ? dash : formatCurrency(value)} />
      </dl>
      {actions.canEnter ? <EntryForm line={line} actions={actions} /> : null}
      {line.entries.length > 0 ? (
        <Collapsible>
          <CollapsibleTrigger asChild>
            <Button type="button" variant="ghost" size="sm" className="min-h-11 px-2">
              {t('inventoryCounts.detail.showTrail', { count: line.entries.length })}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2">
            <EntryTrail entries={line.entries} />
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </li>
  )
}

export function InventoryCountLines({ lines, actions }: { lines: InventoryCountLine[]; actions: LineActions }) {
  return (
    <ul className="space-y-3">
      {lines.map((line) => (
        <LineCard key={line.id} line={line} actions={actions} />
      ))}
    </ul>
  )
}
