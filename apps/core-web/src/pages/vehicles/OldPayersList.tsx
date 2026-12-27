import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useEndOldPayers, useOldPayers, type VehicleOldPayer } from '@/api/vehicle-old-payers'
import { PageHeader } from '@/components/layout/PageHeader'
import { PageNav } from '@/components/ui/page-nav'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { createOldPayerActions } from '@/features/actions/old-payer-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnly } from '@/lib/format'
import { formatPartyCustomerName, formatVehiclePartyRole } from './vehicle-party-model'

const END_REASON_ID = 'old-payers-end-reason'

function OldPayerRow({ row, checked, onToggle }: { row: VehicleOldPayer; checked: boolean; onToggle: () => void }) {
  const { t } = useTranslation('vehicles')
  const vehicle = [row.make, row.model, row.plate].filter(Boolean).join(' · ')
  const since = (day: string | null) =>
    day ? t('oldPayers.since', { date: formatIsoDateOnly(day) }) : t('oldPayers.sinceUnknown')
  return (
    <li className='flex items-start gap-2 rounded-md border p-3 text-sm'>
      <span className='flex size-11 shrink-0 items-center justify-center'>
        <Checkbox checked={checked} onCheckedChange={onToggle} aria-label={t('oldPayers.select', { vehicle })} />
      </span>
      <div className='min-w-0 flex-1 break-words'>
        <Link className='inline-flex min-h-11 items-center font-medium underline' to={`/vehicles/${row.vehicle_id}`}>
          {vehicle}
        </Link>
        <p>
          {t('oldPayers.payer')}: {formatPartyCustomerName(row.payer)} ({formatVehiclePartyRole(row.role)}),{' '}
          {since(row.payer_since)}
        </p>
        <p className='text-muted-foreground'>
          {t('oldPayers.owner')}: {formatPartyCustomerName(row.owner)}, {since(row.owner_since)}
        </p>
      </div>
    </li>
  )
}

function useOldPayerSelection(rows: VehicleOldPayer[], onEnded: () => void) {
  const { t } = useTranslation('vehicles')
  const { mutateAsync, isPending } = useEndOldPayers()
  const [chosen, setChosen] = useState<string[]>([])
  const selected = chosen.filter((id) => rows.some((row) => row.party_id === id))
  const end = async () => {
    try {
      const result = await mutateAsync(selected)
      setChosen([])
      onEnded()
      toast.success(t('oldPayers.ended', { count: result.ended }))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('oldPayers.endFailed')))
    }
  }
  return {
    selected,
    isPending,
    end: () => void end(),
    toggle: (id: string) =>
      setChosen((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id])),
    toggleAll: () => setChosen(selected.length === rows.length ? [] : rows.map((row) => row.party_id)),
  }
}

function OldPayers({ rows, onEnded }: { rows: VehicleOldPayer[]; onEnded: () => void }) {
  const { t } = useTranslation('vehicles')
  const selection = useOldPayerSelection(rows, onEnded)
  const access = useAccess()
  const action = createOldPayerActions(t).end
  const count = selection.selected.length
  const reason = count === 0 ? t('oldPayers.endReason') : null
  if (rows.length === 0) return <p className='text-sm text-muted-foreground'>{t('oldPayers.empty')}</p>
  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap items-center gap-3'>
        <label className='flex min-h-11 items-center gap-2 text-sm'>
          <Checkbox checked={count === rows.length} onCheckedChange={selection.toggleAll} />
          {t('oldPayers.selectAll')}
        </label>
        <span className='text-sm text-muted-foreground'>{t('oldPayers.selected', { count })}</span>
        <div>
          <RegistryActionButton
            variant='default'
            className='min-h-11'
            action={action}
            record={count}
            runContext={{ onEnd: selection.end }}
            access={access}
            whenUnavailable='disable'
            disabled={selection.isPending}
            aria-describedby={disabledReasonDescribedBy(END_REASON_ID, reason)}
          />
          <DisabledReason id={END_REASON_ID} reason={reason} />
        </div>
      </div>
      <ul className='space-y-2'>
        {rows.map((row) => (
          <OldPayerRow
            key={row.party_id}
            row={row}
            checked={selection.selected.includes(row.party_id)}
            onToggle={() => selection.toggle(row.party_id)}
          />
        ))}
      </ul>
    </div>
  )
}

/** AUT-4697: cars whose payer started before the present owner, to correct several at once. */
export default function OldPayersList() {
  const { t } = useTranslation(['vehicles'])
  const [page, setPage] = useState(1)
  const query = useOldPayers(page)
  const pageCount = query.data ? Math.max(1, Math.ceil(query.data.total / query.data.limit)) : 1
  return (
    <div className='space-y-4'>
      <PageHeader
        title={t('oldPayers.title')}
        badge={<InfoHint label={t('oldPayers.infoAria')}>{t('oldPayers.info')}</InfoHint>}
      />
      {query.isError ? (
        <div role='alert' className='space-y-2 text-sm text-destructive'>
          <p>{t('oldPayers.loadError')}</p>
          <Button variant='outline' className='min-h-11' data-action-exempt='ui-state' onClick={() => void query.refetch()}>
            {t('oldPayers.retry')}
          </Button>
        </div>
      ) : null}
      {/* "Select all" covers the shown page; after ending, the list starts again at page 1. */}
      {query.data ? <OldPayers key={page} rows={query.data.data} onEnded={() => setPage(1)} /> : null}
      {pageCount > 1 ? <PageNav page={page} pageCount={pageCount} onPage={setPage} /> : null}
    </div>
  )
}
