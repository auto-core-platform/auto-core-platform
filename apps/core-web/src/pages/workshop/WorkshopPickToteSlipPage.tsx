import { stripLeadingNoBrand } from '@/lib/part-line-text'
import { useEffect, useMemo } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useWorkshopOrder } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { Button } from '@/components/ui/button'
import { useDocumentTitle } from '@/hooks/useDocumentTitle'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useQuantityWithUnit } from '@/lib/inventory-unit'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { getPickDrawerLines } from '@/features/workshop/pick-quantities'
import { createToteSlipPrintAction, TOTE_SLIP_MECHANIC_PARAM, TOTE_SLIP_TOTE_PARAM } from '@/features/workshop/tote-slip'

const SLIP_PRINT_CSS = `
@page { size: A6; margin: 6mm; }
@media print {
  .tote-slip-actions { display: none !important; }
  body { background: white; }
}
`

function SlipField({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <div>
      <dt className='text-xs text-muted-foreground'>{label}</dt>
      <dd className={big ? 'text-3xl font-bold tracking-wide' : 'text-base font-medium'}>{value}</dd>
    </div>
  )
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

function SlipHeader({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const [searchParams] = useSearchParams()
  const emDash = t('toteSlip.emDash')
  return (
    <dl className='grid grid-cols-2 gap-3 border-b border-border pb-3'>
      <SlipField label={t('toteSlip.plate')} value={order.vehicle.plate || emDash} big />
      <SlipField label={t('toteSlip.order')} value={order.order_number} big />
      <SlipField label={t('toteSlip.mechanic')} value={searchParams.get(TOTE_SLIP_MECHANIC_PARAM) || emDash} />
      <SlipField label={t('toteSlip.tote')} value={searchParams.get(TOTE_SLIP_TOTE_PARAM) || emDash} />
    </dl>
  )
}

function SlipParts({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation('workshop')
  const withUnit = useQuantityWithUnit()
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])
  const stagedLines = getPickDrawerLines(order).filter((line) => line.pickedQuantity > 0)
  return (
    <section className='space-y-2'>
      <h2 className='text-base font-medium'>{t('toteSlip.parts')}</h2>
      {stagedLines.length === 0 ? (
        <p className='text-sm text-muted-foreground'>{t('toteSlip.noParts')}</p>
      ) : (
        <table className='w-full text-sm'>
          <thead>
            <tr className='border-b border-border text-left text-muted-foreground'>
              <th className='py-1 pr-2 font-normal'>{t('toteSlip.itemNo')}</th>
              <th className='py-1 pr-2 font-normal'>{t('toteSlip.partName')}</th>
              <th className='py-1 text-right font-normal'>{t('toteSlip.qty')}</th>
            </tr>
          </thead>
          <tbody>
            {stagedLines.map((line) => (
              <tr key={line.workshopTaskLineItemId} className='border-b border-border'>
                <td className='py-1 pr-2'>{line.itemNo}</td>
                <td className='py-1 pr-2'>{stripLeadingNoBrand(line.description)}</td>
                <td className='py-1 text-right font-medium'>{withUnit(line.pickedQuantity, line.unit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

/** Tote slip (A6): order, plate, mechanic and staged parts, printed without the app shell. */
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
        <h1 className='text-lg font-semibold'>{t('toteSlip.title')}</h1>
        <SlipHeader order={order} />
        <SlipParts order={order} />
      </div>
    </>
  )
}
