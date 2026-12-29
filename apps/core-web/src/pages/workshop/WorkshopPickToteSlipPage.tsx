import { stripLeadingNoBrand } from '@/lib/part-line-text'
import { useEffect, useMemo, useState } from 'react'
import { flushSync } from 'react-dom'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useWorkshopOrder } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { QrCode } from '@/components/QrCode'
import { Button } from '@/components/ui/button'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { formatDateTime, formatQuantity } from '@/lib/format/display'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import type { WorkshopPickDrawerLine } from '@/features/workshop/pick-quantities'
import {
  createToteSlipPrintAction,
  TOTE_SLIP_MECHANIC_PARAM,
  TOTE_SLIP_STAGED_BY_PARAM,
  TOTE_SLIP_TOTE_PARAM,
  toteSlipPages,
} from '@/features/workshop/tote-slip'
import { getToteSlipLines } from '@/features/workshop/tote-slip-lines'

const SLIP_PRINT_CSS = `
/* CSS has no A6 keyword: an invalid size falls back to the A4 of the route wrapper. */
@page { size: 105mm 148mm; margin: 6mm; }
@media print {
  .tote-slip-actions { display: none !important; }
  body { background: white; }
}
`

function SlipField({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <div className='min-w-0'>
      <dt className='text-xs text-muted-foreground print:text-[7pt] print:leading-tight'>{label}</dt>
      <dd
        className={
          big
            ? 'text-2xl font-bold tracking-wide print:text-[15pt] print:leading-tight'
            : 'text-sm font-medium print:truncate print:text-[8pt] print:leading-tight'
        }
      >
        {value}
      </dd>
    </div>
  )
}

/** The print time, refreshed when the print dialog opens so that a page left open stays right. */
function usePrintedAt() {
  const [printedAt, setPrintedAt] = useState(() => new Date())
  useEffect(() => {
    const stamp = () => flushSync(() => setPrintedAt(new Date()))
    window.addEventListener('beforeprint', stamp)
    return () => window.removeEventListener('beforeprint', stamp)
  }, [])
  return printedAt
}

function SlipActions({ orderId }: { orderId: string }) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const printAction = useMemo(() => createToteSlipPrintAction(t('toteSlip.print')), [t])
  return (
    <div className='tote-slip-actions flex justify-end gap-2'>
      <Button variant='outline' className='min-h-11' asChild>
        <Link to={APP_ROUTE_PATHS.workshopPickList}>{t('toteSlip.back')}</Link>
      </Button>
      <RegistryActionButton
        action={printAction}
        record={{ orderId }}
        runContext={{}}
        access={access}
        className='min-h-11'
        showIcon={false}
      />
    </div>
  )
}

/** Scanned with a phone camera, the code opens the order. */
function SlipCode({ orderId }: { orderId: string }) {
  const { t } = useTranslation('workshop')
  const url = `${window.location.origin}${APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', encodeURIComponent(orderId))}`
  return (
    <figure className='flex flex-col items-center'>
      <QrCode value={url} label={t('toteSlip.qrAlt')} quietZone={2} className='h-24 w-24 print:h-[20mm] print:w-[20mm]' />
      <figcaption className='text-xs text-muted-foreground print:text-[7pt]'>{t('toteSlip.qrHint')}</figcaption>
    </figure>
  )
}

function SlipHeader({ order, printedAt }: { order: WorkshopOrder; printedAt: Date }) {
  const { t } = useTranslation('workshop')
  const [searchParams] = useSearchParams()
  const emDash = t('toteSlip.emDash')
  const param = (name: string) => searchParams.get(name) || emDash
  const vehicle = [order.vehicle.make, order.vehicle.model].filter(Boolean).join(' ')
  return (
    <header className='space-y-2 border-b border-border pb-2 print:space-y-1 print:pb-1'>
      <div className='flex items-start justify-between gap-2'>
        <div className='min-w-0 space-y-1 print:space-y-0'>
          <h1 className='text-lg font-semibold print:text-[9pt] print:leading-tight'>{t('toteSlip.title')}</h1>
          <dl className='space-y-1 print:space-y-0'>
            <SlipField label={t('toteSlip.order')} value={order.order_number} big />
            <SlipField label={t('toteSlip.plate')} value={order.vehicle.plate || emDash} big />
          </dl>
        </div>
        <SlipCode orderId={order.id} />
      </div>
      <dl className='grid grid-cols-2 gap-2 print:grid-cols-3 print:gap-x-2 print:gap-y-0'>
        <SlipField label={t('toteSlip.vehicle')} value={vehicle || emDash} />
        <SlipField
          label={t('toteSlip.appointment')}
          value={order.scheduled_start_at ? formatDateTime(order.scheduled_start_at) : emDash}
        />
        <SlipField label={t('toteSlip.mechanic')} value={param(TOTE_SLIP_MECHANIC_PARAM)} />
        <SlipField label={t('toteSlip.tote')} value={param(TOTE_SLIP_TOTE_PARAM)} />
        <SlipField label={t('toteSlip.stagedBy')} value={param(TOTE_SLIP_STAGED_BY_PARAM)} />
        <SlipField label={t('toteSlip.printedAt')} value={formatDateTime(printedAt)} />
      </dl>
    </header>
  )
}

/** Header of a follow-up page: enough to match the sheet to its order. */
function SlipPageHeader({ order, page, total }: { order: WorkshopOrder; page: number; total: number }) {
  const { t } = useTranslation('workshop')
  return (
    <header className='flex justify-between gap-2 border-b border-border pb-2 font-bold print:text-[10pt]'>
      <span>{order.order_number}</span>
      <span className='font-normal'>{t('toteSlip.page', { page, total })}</span>
    </header>
  )
}

/** `nothingStaged` is about the whole order: one page without staged lines says nothing about the others. */
function SlipParts({ lines, nothingStaged }: { lines: WorkshopPickDrawerLine[]; nothingStaged: boolean }) {
  const { t } = useTranslation('workshop')
  const withUnit = useQuantityWithUnit()
  const stagedLines = lines.filter((line) => line.pickedQuantity > 0)
  const openParts = lines
    .filter((line) => line.openQuantity > 0)
    .map((line) =>
      t('toteSlip.openItem', {
        qty: withUnit(line.openQuantity, line.unit),
        part: stripLeadingNoBrand(line.description),
      }),
    )
  return (
    <section className='space-y-2 print:space-y-1'>
      <h2 className='text-base font-medium print:text-[9pt]'>{t('toteSlip.parts')}</h2>
      {nothingStaged ? <p className='text-sm text-muted-foreground print:text-[8pt]'>{t('toteSlip.noParts')}</p> : null}
      {stagedLines.length > 0 ? (
        <table className='w-full text-sm print:table-fixed print:text-[8pt] print:leading-tight'>
          <thead>
            <tr className='border-b border-border text-left text-muted-foreground'>
              <th className='py-1 pr-2 font-normal print:w-[31%] print:py-0'>{t('toteSlip.itemNo')}</th>
              <th className='py-1 pr-2 font-normal print:py-0'>{t('toteSlip.partName')}</th>
              <th className='py-1 text-right font-normal print:w-[21%] print:py-0'>{t('toteSlip.qty')}</th>
            </tr>
          </thead>
          <tbody>
            {stagedLines.map((line) => (
              <tr key={line.workshopTaskLineItemId} className='border-b border-border'>
                <td className='py-1 pr-2 print:break-all print:py-px print:text-[7pt]'>{line.itemNo}</td>
                <td className='py-1 pr-2 print:truncate print:py-px'>{stripLeadingNoBrand(line.description)}</td>
                <td className='py-1 text-right font-medium print:py-px'>
                  {t('toteSlip.ofRequired', {
                    picked: formatQuantity(line.pickedQuantity),
                    required: withUnit(line.requiredQuantity, line.unit),
                  })}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {openParts.length > 0 ? (
        <p className='text-sm font-medium print:text-[7.5pt] print:leading-tight'>
          {t('toteSlip.open', { parts: openParts.join(', ') })}
        </p>
      ) : null}
    </section>
  )
}

function SlipSheets({ order }: { order: WorkshopOrder }) {
  const printedAt = usePrintedAt()
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])
  const slipLines = getToteSlipLines(order)
  const nothingStaged = slipLines.every((line) => line.pickedQuantity <= 0)
  const pages = toteSlipPages(slipLines)
  return pages.map((lines, index) => (
    <div
      key={index}
      className={index === 0 ? 'space-y-4 print:space-y-1' : 'space-y-4 break-before-page print:space-y-1'}
      data-testid='tote-slip-page'
    >
      {index === 0 ? (
        <SlipHeader order={order} printedAt={printedAt} />
      ) : (
        <SlipPageHeader order={order} page={index + 1} total={pages.length} />
      )}
      <SlipParts lines={lines} nothingStaged={nothingStaged} />
    </div>
  ))
}

/** Tote slip (A6): order, vehicle, staged and open parts and a code to the order, printed without the app shell. */
export default function WorkshopPickToteSlipPage() {
  const { t } = useTranslation('workshop')
  const { orderId = '' } = useParams<{ orderId: string }>()
  const { data: order, isLoading, isError } = useWorkshopOrder(orderId)
  useDocumentTitle(order?.order_number)

  if (isLoading) return <p className='p-8 text-muted-foreground'>{t('toteSlip.loading')}</p>
  if (isError || !order) return <p className='p-8 text-destructive'>{t('toteSlip.notFound')}</p>

  return (
    <>
      <style>{SLIP_PRINT_CSS}</style>
      <div className='mx-auto max-w-md space-y-4 p-4 print:max-w-none print:p-0' data-testid='tote-slip'>
        <SlipActions orderId={orderId} />
        <SlipSheets order={order} />
      </div>
    </>
  )
}
