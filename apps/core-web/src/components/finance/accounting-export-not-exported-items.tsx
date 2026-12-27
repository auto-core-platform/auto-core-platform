import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useNotExportedItems, type NotExportedItem, type NotExportedTarget } from '@/api/useAccountingExportNotExported'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatIsoDateOnlyLocalized, formatQuantityLocalized } from '@/lib/format/display'
import { itemReason } from './accounting-export-not-exported-csv'

const PAGE_SIZE = 50

/** The single items of one row, each linking to its source. */
export function NotExportedItems({ target }: { target: NotExportedTarget }) {
  const { t } = useTranslation('finance')
  const { legalEntityId, month, kind } = target
  const items = useNotExportedItems({ legalEntityId, month, kind })
  const [visible, setVisible] = useState(PAGE_SIZE)

  if (items.error) {
    return (
      <p role="alert" className="mt-2 text-sm text-destructive">
        {getErrorMessage(items.error, t('accountingExportReadiness.notExported.loadError'))}
      </p>
    )
  }
  if (!items.data) {
    return <p className="mt-2 text-sm text-muted-foreground">{t('accountingExportReadiness.notExported.loading')}</p>
  }

  return (
    <>
      <ul className="mt-2 divide-y text-sm">
        {items.data.slice(0, visible).map((item) => (
          <ItemRow key={item.id} item={item} />
        ))}
      </ul>
      {items.data.length > visible ? (
        <Button
          type="button"
          variant="ghost"
          className="min-h-11"
          data-action-exempt="ui-state"
          onClick={() => setVisible((value) => value + PAGE_SIZE)}
        >
          {t('accountingExportReadiness.notExported.more')}
        </Button>
      ) : null}
    </>
  )
}

function ItemRow({ item }: { item: NotExportedItem }) {
  const { t, i18n } = useTranslation('finance')
  const details = [
    formatIsoDateOnlyLocalized(item.date, i18n.language),
    item.party,
    itemReason(item, t),
    item.quantity === null
      ? null
      : t('accountingExportReadiness.notExported.quantity', {
          value: formatQuantityLocalized(item.quantity, i18n.language),
        }),
    item.discount && Number(item.discount) !== 0
      ? t('accountingExportReadiness.notExported.discount', { value: formatCurrency(item.discount) })
      : null,
  ]
  return (
    <li className="flex items-center justify-between gap-3 py-1">
      <div className="min-w-0">
        <Link to={item.href} className="inline-flex min-h-11 max-w-full items-center break-all font-medium underline underline-offset-4">
          {item.reference || item.id}
        </Link>
        <p className="text-muted-foreground">{details.filter(Boolean).join(' · ')}</p>
      </div>
      <p className="shrink-0 tabular-nums">
        {item.amount === null ? t('accountingExportReadiness.notExported.noCost') : formatCurrency(item.amount)}
      </p>
    </li>
  )
}
