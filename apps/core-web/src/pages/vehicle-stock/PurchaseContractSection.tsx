import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { can } from '@/access/access'
import {
  downloadPurchaseContract,
  useCreatePurchaseContract,
  usePurchaseContract,
  type PurchaseContractState,
} from '@/api/vehicle-purchase-contract'
import type { VehiclePurchase } from '@/api/vehicle-stock'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import {
  createPurchaseContractActions,
  type PurchaseContractContext,
} from '@/features/actions/vehicle-purchase-contract-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { PurchaseContractFields } from './PurchaseContractFields'
import { PurchaseContractSignedCopy } from './PurchaseContractSignedCopy'
import { PurchaseContractVersions } from './PurchaseContractVersions'
import {
  contractFormFrom,
  contractGap,
  contractPayload,
  type PurchaseContractForm,
} from './purchase-contract-form'

type Props = {
  purchase: VehiclePurchase | undefined
  /** Stores what the purchase form shows; `false` when it could not. */
  settle: () => Promise<boolean>
}

/** What "create" and "download" do on this purchase. */
function useContractRunContext({
  purchase,
  form,
  settle,
  create,
  onCreated,
}: {
  purchase: VehiclePurchase
  form: PurchaseContractForm
  settle: Props['settle']
  create: ReturnType<typeof useCreatePurchaseContract>['mutateAsync']
  onCreated: () => void
}) {
  const { t } = useTranslation('vehicleStock')
  const { id, purchase_number: number } = purchase
  return useMemo<PurchaseContractContext>(
    () => ({
      create: async () => {
        try {
          if (!(await settle())) return
          await create(contractPayload(form))
          onCreated()
          toast.success(t('purchaseContract.created'))
        } catch (error) {
          toast.error(getErrorMessage(error, t('purchaseContract.createFailed')))
        }
      },
      download: async (version) => {
        try {
          await downloadPurchaseContract(id, version, `ankaufvertrag-${number}-v${version}.pdf`)
        } catch (error) {
          toast.error(getErrorMessage(error, t('purchaseContract.downloadFailed')))
        }
      },
      // The signed copy has its own controls and run context.
      pickSigned: () => undefined,
      openSigned: () => undefined,
    }),
    [create, form, id, number, onCreated, settle, t],
  )
}

/** The one button that prints a version, with the reason while it cannot. */
function ContractCreateButton({
  record,
  runContext,
  actions,
  loading,
  reason,
}: {
  record: { id: string; ready: boolean }
  runContext: PurchaseContractContext
  actions: ReturnType<typeof createPurchaseContractActions>
  loading: boolean
  reason: string | null
}) {
  const access = useActionAccess()
  const reasonId = useId()
  return (
    <div className="flex flex-col items-start gap-1">
      <RegistryActionButton
        action={actions.create}
        record={record}
        runContext={runContext}
        access={access}
        loading={loading}
        className="min-h-11"
        aria-describedby={disabledReasonDescribedBy(reasonId, reason) || undefined}
      />
      <DisabledReason id={reasonId} reason={reason} />
    </div>
  )
}

/** Typed input wins over later refetches; a saved card shows what the server stored. */
function useContractForm(details: PurchaseContractState['details']) {
  const [edited, setEdited] = useState<PurchaseContractForm | null>(null)
  const form = useMemo(() => edited ?? contractFormFrom(details), [edited, details])
  const change = useCallback((patch: Partial<PurchaseContractForm>) => setEdited({ ...form, ...patch }), [form])
  const reset = useCallback(() => setEdited(null), [])
  return { form, change, reset }
}

function ContractCard({ purchase, state, settle }: { purchase: VehiclePurchase; state: PurchaseContractState; settle: Props['settle'] }) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const { mutateAsync, isPending } = useCreatePurchaseContract(purchase.id)
  const { form, change, reset } = useContractForm(state.details)
  const open = purchase.status !== 'CANCELLED'
  const writable = open && can(access, 'vehicle_purchase.update')
  const gap = contractGap(form, purchase.mileage)
  const reason = writable && gap ? t(`purchaseContract.missing.${gap}`) : null

  const actions = useMemo(() => createPurchaseContractActions(t), [t])
  const definitions = useMemo(() => [actions.create], [actions])
  const ready = writable && !gap && !isPending
  const createRecord = useMemo(() => ({ id: purchase.id, ready }), [purchase.id, ready])

  const runContext = useContractRunContext({ purchase, form, settle, create: mutateAsync, onCreated: reset })
  usePublishCurrentRecordActions('vehicle_purchase', createRecord, definitions, runContext, access, t('purchase.title'))

  return (
    <div className="space-y-4">
      {open ? <PurchaseContractFields form={form} disabled={!writable} onChange={change} /> : null}
      {writable ? (
        <ContractCreateButton record={createRecord} runContext={runContext} actions={actions} loading={isPending} reason={reason} />
      ) : null}
      <PurchaseContractVersions purchaseId={purchase.id} state={state} actions={actions} runContext={runContext} />
      <PurchaseContractSignedCopy purchaseId={purchase.id} signed={state.signed_copy} canUpload={writable} actions={actions} />
    </div>
  )
}

/** "Ankaufvertrag" on a direct vehicle purchase; a trade-in is part of its sales contract (AUT-4509). */
export function PurchaseContractSection({ purchase, settle }: Props) {
  const { t } = useTranslation('vehicleStock')
  const direct = purchase !== undefined && (purchase.acquisition_kind ?? 'DIRECT') === 'DIRECT'
  const contract = usePurchaseContract(purchase?.id ?? '', direct)
  if (!purchase || !direct) return null

  return (
    <section className="space-y-4 rounded-md border p-4" aria-labelledby="purchase-contract-heading" data-testid="purchase-contract">
      <h2 id="purchase-contract-heading" className="text-base font-semibold">{t('purchaseContract.title')}</h2>
      {contract.data ? <ContractCard key={purchase.id} purchase={purchase} state={contract.data} settle={settle} /> : null}
      {contract.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          <span>{t('purchaseContract.loadFailed')}</span>
          <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={() => void contract.refetch()}>
            {t('purchaseContract.retry')}
          </Button>
        </div>
      ) : null}
    </section>
  )
}
