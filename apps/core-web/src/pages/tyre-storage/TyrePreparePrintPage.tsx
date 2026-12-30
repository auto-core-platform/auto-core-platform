import { useEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Check, Printer } from 'lucide-react'

import { prepareOwnerNotice } from '@/features/tyre-storage/tyre-owner'
import { TyreOwnerWarning } from '@/features/tyre-storage/TyreOwnerWarning'
import { useTyrePrepareList, type TyrePrepareItem } from '@/api/tyre-prepare'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatPrepareBin, neededPrepareItems, prepareRowKey, sortPrepareItems } from '@/features/tyre-prepare/tyre-prepare-model'
import { PREPARE_PRINT_CSS } from '@/features/tyre-prepare/tyre-prepare-print-css'
import { TyrePrepareSetIdentity } from '@/features/tyre-prepare/TyrePrepareSetIdentity'
import { formatIsoDateOnly, formatTimeInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { ensureNamespaceLoaded } from '@/lib/i18n'

const CELL = 'border border-foreground px-1 py-1 text-left align-top'


function conditionText(item: TyrePrepareItem, t: TFunction<'inventory'>): string | null {
  const parts = [
    item.worstStatus === 'URGENT' || item.worstStatus === 'RECOMMENDED' ? t(`tyreStorage.list.due.urgency.${item.worstStatus}`) : null,
    item.dotWarning ? t('tyreStorage.prepare.dotWarning') : null,
  ]
  return parts.filter(Boolean).join(' · ') || null
}

function TextCell({ value }: { value: string | null | undefined }) {
  const { t } = useTranslation('inventory')
  return <td className={CELL}>{value ?? t('shared.emDash')}</td>
}

function PrintRow({ item }: { item: TyrePrepareItem }) {
  const { t } = useTranslation('inventory')
  const emDash = t('shared.emDash')
  return (
    <tr>
      <td className={CELL}>{formatTimeInZone(item.scheduledStartAt, DEFAULT_TIME_ZONE) ?? emDash}</td>
      <td className={CELL}>{item.bayName ?? emDash}</td>
      <td className={CELL}>{item.orderNumber}</td>
      <td className={CELL}>{item.plate ?? emDash}</td>
      <TextCell value={item.customerName} />
      <TextCell value={item.occasion} />
      <td className={CELL}>
        {item.setLabel}
        <TyrePrepareSetIdentity item={item} />
        <TyreOwnerWarning notice={prepareOwnerNotice(item.otherOwner)} />
        {item.needsSetChoice ? <span className="block font-bold">{t('tyreStorage.prepare.clarifySet')}</span> : null}
      </td>
      <td className={`${CELL} text-lg font-bold`}>{formatPrepareBin(item, emDash)}</td>
      <td className={CELL}>{conditionText(item, t) ?? emDash}</td>
      <td className={CELL}>
        <span
          data-testid="prepare-print-box"
          className="inline-block size-5 border-2 border-foreground"
          role="img"
          aria-label={item.prepared ? t('tyreStorage.prepare.prepared') : t('tyreStorage.prepare.notPrepared')}
        >
          {item.prepared ? <Check className="size-4" aria-hidden /> : null}
        </span>
      </td>
    </tr>
  )
}

/** "Reifen vorbereiten" on paper: same columns as the list plus a tick box, sorted by Regal · Fach. */
export default function TyrePreparePrintPage() {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])
  const [params] = useSearchParams()
  const { data, isLoading, isError } = useTyrePrepareList(params.get('date') ?? undefined)
  const items = useMemo(() => sortPrepareItems(neededPrepareItems(data?.items ?? []), 'bin'), [data])

  if (isLoading) return <p className="p-8 text-muted-foreground">{t('tyreStorage.prepare.loading')}</p>
  if (isError || !data) return <p className="p-8 text-destructive">{t('tyreStorage.prepare.loadFailed')}</p>

  // Portal to <body>: the sheet is anchored to the page, not to the shell's content area next to the sidebar.
  return createPortal(
    <>
      <style>{PREPARE_PRINT_CSS}</style>
      <div id="prepare-print-sheet" className="fixed inset-0 z-50 space-y-4 overflow-auto bg-background p-8 text-foreground">
        <div className="prepare-print-actions flex justify-end">
          <Button type="button" data-action-id={ENTITY_ACTION_IDS.workshopTyrePreparePrint} className="min-h-11 gap-2" onClick={() => window.print()}>
            <Printer className="size-4" aria-hidden />
            {t('tyreStorage.prepare.print')}
          </Button>
        </div>
        <h1 className="text-xl font-semibold">
          {t('tyreStorage.prepare.title')} · {formatIsoDateOnly(data.targetDate)}
        </h1>
        {data.state === 'TYRE_PREPARE_TOO_MANY' ? <p>{t('tyreStorage.prepare.tooMany')}</p> : null}
        {data.state === 'OK' && items.length === 0 ? <p>{t('tyreStorage.prepare.empty')}</p> : null}
        {items.length > 0 ? (
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr>
                {(['time', 'bay', 'order', 'plate', 'customer', 'occasion', 'set', 'bin', 'condition', 'done'] as const).map((column) => (
                  <th key={column} scope="col" className={CELL}>
                    {t(`tyreStorage.prepare.columns.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <PrintRow key={prepareRowKey(item)} item={item} />
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
    </>,
    document.body,
  )
}
