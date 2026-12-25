import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { fetchVehicleNovaDocument, useVehicleNovaStatus, type VehicleNovaEntry } from '@/api/vehicle-nova-status'
import { Button } from '@/components/ui/button'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { createVehicleNovaDocumentAction } from '@/features/actions/vehicle-nova-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format'
import { openDocumentInNewTab } from '@/lib/open-document'
import { NovaStatusForm } from './NovaStatusForm'

function NovaEntryFacts({ entry }: { entry: VehicleNovaEntry }) {
  const { t } = useTranslation('vehicleStock')
  const facts = [
    entry.paid_on ? formatDate(entry.paid_on) : null,
    entry.amount ? formatCurrency(entry.amount) : null,
    entry.source ? t(`nova.sources.${entry.source}`) : null,
    entry.reason,
  ].filter(Boolean)
  return (
    <>
      <span className="font-medium">{t(`nova.status.${entry.status}`)}</span>
      {facts.length > 0 ? <span className="break-words"> · {facts.join(' · ')}</span> : null}
    </>
  )
}

function HistoryRow({ vehicleId, entry }: { vehicleId: string; entry: VehicleNovaEntry }) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const action = useMemo(() => createVehicleNovaDocumentAction(t), [t])
  const record = useMemo(() => ({ id: entry.id }), [entry.id])
  const runContext = useMemo(
    () => ({
      open: () => {
        openDocumentInNewTab(() => fetchVehicleNovaDocument(vehicleId, entry.id), entry.document_filename ?? 'nova').catch(
          (error: unknown) => toast.error(getErrorMessage(error, t('nova.loadFailed'))),
        )
      },
    }),
    [entry.document_filename, entry.id, t, vehicleId],
  )
  return (
    <li data-testid="nova-history-entry" className="text-sm">
      <div>
        <NovaEntryFacts entry={entry} />
      </div>
      <div className="text-xs text-muted-foreground">
        {[formatDateTime(entry.created_at), entry.created_by_name].filter(Boolean).join(' · ')}
      </div>
      {entry.document_filename ? (
        <RegistryActionButton
          action={action}
          record={record}
          runContext={runContext}
          access={access}
          showIcon={false}
          variant="link"
          className="min-h-11 px-0"
        />
      ) : null}
    </li>
  )
}

/** AUT-4568: whether NoVA was paid for this car, with the history of every change. Austrian companies only. */
export function NovaStatusPanel({ vehicleId }: { vehicleId: string }) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const { data, isError } = useVehicleNovaStatus(vehicleId)
  const [editing, setEditing] = useState(false)
  const current = data?.entries[0]

  return (
    <div className="space-y-3 rounded-lg border p-4" data-testid="nova-status-panel">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{t('nova.title')}</h2>
      {isError ? (
        <div role="alert" className="text-sm text-destructive">{t('nova.loadFailed')}</div>
      ) : null}
      {data ? (
        <>
          <div className="text-sm" data-testid="nova-status-current">
            {current ? <NovaEntryFacts entry={current} /> : <span className="font-medium">{t('nova.status.UNKNOWN')}</span>}
          </div>
          {editing ? (
            <NovaStatusForm vehicleId={vehicleId} current={data.status} onDone={() => setEditing(false)} />
          ) : can(access, 'vehicle_stock.update') ? (
            <Button type="button" variant="outline" className="max-sm:min-h-11" data-action-exempt="ui-state" onClick={() => setEditing(true)}>
              {t('nova.change')}
            </Button>
          ) : null}
          {data.entries.length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-xs text-muted-foreground">{t('nova.history')}</h3>
              <ul className="space-y-2">
                {data.entries.map((entry) => (
                  <HistoryRow key={entry.id} vehicleId={vehicleId} entry={entry} />
                ))}
              </ul>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
