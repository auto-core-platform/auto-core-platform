import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useVendorHistory } from '@/api/vendors'
import type { VendorHistoryChange, VendorHistoryEntry } from '@/api/types'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatDate, formatDateTime } from '@/lib/format/display'

/** Name first, the email only as addition (AUT-3726). */
function actorText(entry: VendorHistoryEntry, t: TFunction<'finance'>) {
  if (entry.actorName && entry.actorEmail) return `${entry.actorName} (${entry.actorEmail})`
  return entry.actorName ?? entry.actorEmail ?? t('vendors.detail.history.unknownActor')
}

function valueText(change: VendorHistoryChange, value: string | null, t: TFunction<'finance'>) {
  if (value === null) return t('vendors.detail.history.noValue')
  if (change.field !== 'isActive') return value
  return t(value === 'true' ? 'vendors.detail.history.active' : 'vendors.detail.history.inactive')
}

function changeText(change: VendorHistoryChange, t: TFunction<'finance'>) {
  const field = t(`vendors.detail.history.fields.${change.field}`)
  if (!change.hasValues) return t('vendors.detail.history.fieldOnly', { field })
  return t('vendors.detail.history.valueChange', {
    field,
    from: valueText(change, change.oldValue, t),
    to: valueText(change, change.newValue, t),
  })
}

/** The creation is one line, with the first IBAN if one was set. */
function headline(entry: VendorHistoryEntry, t: TFunction<'finance'>) {
  const values = { actor: actorText(entry, t), date: formatDateTime(entry.occurredAt) }
  if (entry.action === 'UPDATE') return t('vendors.detail.history.changed', values)
  const iban = entry.changes.find((change) => change.field === 'iban')?.newValue
  return iban
    ? t('vendors.detail.history.createdIban', { ...values, iban })
    : t('vendors.detail.history.created', values)
}

function HistoryEntry({ entry }: { entry: VendorHistoryEntry }) {
  const { t } = useTranslation('finance')
  return (
    <li className='min-w-0 break-words text-sm text-muted-foreground'>
      <span className='block text-foreground'>{headline(entry, t)}</span>
      {entry.action === 'UPDATE' &&
        entry.changes.map((change) => (
          <span key={change.field} className='block'>
            {changeText(change, t)}
          </span>
        ))}
      {entry.confirmation ? (
        <span className='block'>
          {t('vendors.detail.history.confirmedBy', {
            name: entry.confirmation.contactName,
            date: formatDate(entry.confirmation.confirmedOn),
          })}
        </span>
      ) : null}
    </li>
  )
}

function HistoryBody({ vendorId }: { vendorId: string }) {
  const { t } = useTranslation('finance')
  const { data, isLoading, isError } = useVendorHistory(vendorId)
  if (isLoading) return null
  if (isError) {
    return (
      <p role='alert' className='text-sm text-destructive'>
        {t('vendors.detail.history.loadFailed')}
      </p>
    )
  }
  if (!data?.length) {
    return <p className='text-sm text-muted-foreground'>{t('vendors.detail.history.empty')}</p>
  }
  return (
    <ul className='grid gap-3' data-testid='vendor-history'>
      {data.map((entry) => (
        <HistoryEntry key={`${entry.action}-${entry.occurredAt}`} entry={entry} />
      ))}
    </ul>
  )
}

/** Who created the vendor and changed its master data, newest first (AUT-3726). */
export function VendorHistoryCard({ vendorId }: { vendorId: string }) {
  const { t } = useTranslation('finance')
  return (
    <Card data-testid='vendor-history-card'>
      <CardHeader>
        <CardTitle className='text-base font-semibold'>{t('vendors.detail.history.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <HistoryBody vendorId={vendorId} />
      </CardContent>
    </Card>
  )
}
