import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { can, type Access } from '@/access/access'
import type { Customer } from '@/api/types'
import { useSaveVehicleSaleFinancing, type VehicleSaleFinancing } from '@/api/vehicle-sale-financing'
import type { VehicleSale } from '@/api/vehicle-stock'
import { RecordTransferDialog } from '@/components/finance/TransferPaymentDialogs'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import {
  createVehicleSaleFinancingActions,
  type VehicleSaleFinancingActionContext,
  type VehicleSaleFinancingActionRecord,
} from '@/features/actions/vehicle-sale-financing-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatIsoDateOnly } from '@/lib/format'
import { VehicleSaleFinancingDialog } from './VehicleSaleFinancingDialog'

type Props = {
  sale: VehicleSale | undefined
  /** The buyer as on the form: the driver of a new leasing sale. */
  buyer: Customer | null
  price: number
  /** Saves a pending change of the sale first. */
  beforeSave: () => Promise<unknown>
  /** Remounts the page, so that the buyer field shows who is billed now. */
  onSaved: () => void
}

type Dialog = 'edit' | 'otherBank' | 'bankPayment' | null

function actionRecord(sale: VehicleSale, pending: boolean): VehicleSaleFinancingActionRecord {
  const { financing } = sale
  const invoiced = sale.status === 'INVOICED'
  return {
    id: sale.id,
    open: sale.status === 'DRAFT' || invoiced,
    financed: Boolean(financing),
    refused: financing?.state === 'REFUSED',
    invoicedLeasing: invoiced && financing?.kind === 'LEASING',
    bankOwes: invoiced && Boolean(sale.invoice) && Number(financing?.bank_open ?? 0) > 0,
    pending,
  }
}

function driverName({ driver }: VehicleSaleFinancing): string {
  if (!driver) return '—'
  return driver.company_name || `${driver.first_name} ${driver.last_name}`.trim()
}

/** Who still owes what on a loan. */
function OpenLine({ financing }: { financing: VehicleSaleFinancing }) {
  const { t } = useTranslation('vehicleStock')
  const { customer_open: customer, bank_open: bank } = financing
  return (
    <p data-testid="vehicle-sale-financing-open">
      {customer === null
        ? t('sale.financing.openUnknown')
        : t('sale.financing.openLine', { customer: formatCurrency(customer), bank: formatCurrency(bank ?? 0) })}
    </p>
  )
}

/** How the sale is paid, in a few lines. */
function FinancingSummary({ financing }: { financing: VehicleSaleFinancing }) {
  const { t } = useTranslation('vehicleStock')
  const loan = financing.kind === 'LOAN'
  const who = loan ? (financing.bank_name ?? '—') : t('sale.financing.driverLine', { name: driverName(financing) })
  return (
    <div className="space-y-1 break-words">
      <p>{[t(`sale.financing.kind.${financing.kind}`), who, t(`sale.financing.state.${financing.state}`)].join(' · ')}</p>
      {financing.contract_number ? <p>{t('sale.financing.contractLine', { number: financing.contract_number })}</p> : null}
      {financing.approval_valid_until ? (
        <p>{t('sale.financing.validUntilLine', { date: formatIsoDateOnly(financing.approval_valid_until.slice(0, 10)) })}</p>
      ) : null}
      {loan ? <OpenLine financing={financing} /> : null}
    </div>
  )
}

function FinancingWarnings({ financing }: { financing: VehicleSaleFinancing }) {
  const { t } = useTranslation('vehicleStock')
  return (
    <>
      {financing.state === 'REFUSED' ? (
        <Alert variant="destructive" data-testid="vehicle-sale-financing-refused">
          <AlertDescription>{t('sale.financing.refused')}</AlertDescription>
        </Alert>
      ) : null}
      {financing.approval_expires_before_handover ? (
        <Alert variant="destructive" data-testid="vehicle-sale-financing-expiry">
          <AlertDescription>{t('sale.financing.expiresBeforeHandover')}</AlertDescription>
        </Alert>
      ) : null}
    </>
  )
}

function useFinancingRunContext(saleId: string, beforeSave: Props['beforeSave'], onSaved: Props['onSaved'], open: (dialog: Dialog) => void) {
  const { t } = useTranslation('vehicleStock')
  const { mutateAsync, isPending } = useSaveVehicleSaleFinancing(saleId)
  // The page hands in new callbacks on every render; the published actions must stay the same.
  const page = useRef({ beforeSave, onSaved })
  useEffect(() => {
    page.current = { beforeSave, onSaved }
  })
  const runContext = useMemo<VehicleSaleFinancingActionContext>(
    () => ({
      edit: () => open('edit'),
      otherBank: () => open('otherBank'),
      recordBankPayment: () => open('bankPayment'),
      customerPays: async () => {
        try {
          await page.current.beforeSave()
          await mutateAsync(null)
        } catch (error) {
          toast.error(getErrorMessage(error, t('sale.financing.failed')))
          return
        }
        page.current.onSaved()
      },
    }),
    [mutateAsync, open, t],
  )
  return { runContext, pending: isPending }
}

function FinancingButtons({ record, runContext, access, financed }: {
  record: VehicleSaleFinancingActionRecord
  runContext: VehicleSaleFinancingActionContext
  access: Access
  financed: boolean
}) {
  const { t } = useTranslation('vehicleStock')
  const actions = useMemo(() => createVehicleSaleFinancingActions(t), [t])
  const definitions = useMemo(() => Object.values(actions), [actions])
  usePublishCurrentRecordActions('vehicle_sale', record, definitions, runContext, access, t('sale.title'))
  const shared = { record, runContext, access, className: 'min-h-11 max-sm:w-full' }
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      <RegistryActionButton action={actions.edit} label={financed ? t('sale.financing.change') : undefined} {...shared} />
      <RegistryActionButton action={actions.otherBank} {...shared} />
      <RegistryActionButton action={actions.customerPays} {...shared} />
      <RegistryActionButton action={actions.recordBankPayment} {...shared} />
    </div>
  )
}

function FinancingDialogs({ dialog, close, sale, buyer, price, beforeSave, onSaved }: Props & { sale: VehicleSale; dialog: Dialog; close: () => void }) {
  const financing = sale.financing ?? null
  if (dialog === 'bankPayment') {
    return sale.invoice ? (
      <RecordTransferDialog
        fromFinancer
        invoiceId={sale.invoice.id}
        outstanding={Number(financing?.bank_open ?? 0)}
        open
        onOpenChange={(open) => (open ? undefined : close())}
      />
    ) : null
  }
  if (!dialog) return null
  return (
    <VehicleSaleFinancingDialog
      saleId={sale.id}
      initial={financing}
      buyer={buyer}
      price={price}
      invoiced={sale.status === 'INVOICED'}
      otherBank={dialog === 'otherBank'}
      beforeSave={beforeSave}
      onClose={close}
      onSaved={() => {
        close()
        onSaved()
      }}
    />
  )
}

function FinancingCard({ sale, buyer, price, beforeSave, onSaved }: Props & { sale: VehicleSale }) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const [dialog, setDialog] = useState<Dialog>(null)
  const { runContext, pending } = useFinancingRunContext(sale.id, beforeSave, onSaved, setDialog)
  const record = useMemo(() => actionRecord(sale, pending), [sale, pending])
  const financing = sale.financing ?? null
  return (
    <section className="space-y-3 rounded-md border p-4 text-sm" data-testid="vehicle-sale-financing">
      <h2 className="font-medium">{t('sale.financing.heading')}</h2>
      {financing ? <FinancingSummary financing={financing} /> : <p>{t('sale.financing.ownMoney')}</p>}
      {financing ? <FinancingWarnings financing={financing} /> : null}
      <FinancingButtons record={record} runContext={runContext} access={access} financed={Boolean(financing)} />
      <FinancingDialogs dialog={dialog} close={() => setDialog(null)} sale={sale} buyer={buyer} price={price} beforeSave={beforeSave} onSaved={onSaved} />
    </section>
  )
}

/** AUT-4600: who pays the sale. A sale paid with own money needs nothing here. */
export function VehicleSaleFinancingSection(props: Props) {
  const access = useActionAccess()
  const { sale } = props
  if (!sale || sale.status === 'CANCELLED') return null
  if (!sale.financing && !can(access, 'vehicle_sale.update')) return null
  return <FinancingCard {...props} sale={sale} />
}
