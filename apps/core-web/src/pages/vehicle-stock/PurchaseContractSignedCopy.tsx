import { useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  downloadSignedPurchaseContract,
  useUploadSignedPurchaseContract,
  type PurchaseContractState,
} from '@/api/vehicle-purchase-contract'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import type {
  createPurchaseContractActions,
  PurchaseContractContext,
} from '@/features/actions/vehicle-purchase-contract-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'

/** The scan or photo of the contract both parties signed. A new upload replaces it. */
export function PurchaseContractSignedCopy({
  purchaseId,
  signed,
  canUpload,
  canDownload,
  actions,
}: {
  purchaseId: string
  signed: PurchaseContractState['signed_copy']
  canUpload: boolean
  canDownload: boolean
  actions: ReturnType<typeof createPurchaseContractActions>
}) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const { mutateAsync, isPending } = useUploadSignedPurchaseContract(purchaseId)
  const fileInput = useRef<HTMLInputElement>(null)
  const filename = signed?.filename
  const record = useMemo(() => ({ id: purchaseId, signed: filename !== undefined }), [purchaseId, filename])
  const runContext = useMemo<PurchaseContractContext>(
    () => ({
      create: () => undefined,
      download: () => undefined,
      pickSigned: () => fileInput.current?.click(),
      openSigned: async () => {
        try {
          await downloadSignedPurchaseContract(purchaseId, filename ?? 'contract')
        } catch (error) {
          toast.error(getErrorMessage(error, t('purchaseContract.downloadFailed')))
        }
      },
    }),
    [filename, purchaseId, t],
  )
  const definitions = useMemo(
    () => [...(canUpload ? [actions.uploadSigned] : []), ...(canDownload ? [actions.openSigned] : [])],
    [actions, canDownload, canUpload],
  )
  usePublishCurrentRecordActions('vehicle_purchase', record, definitions, runContext, access, t('purchase.title'))

  const upload = async (file: File) => {
    try {
      await mutateAsync(file)
      toast.success(t('purchaseContract.signed.saved'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('purchaseContract.signed.uploadFailed')))
    }
  }

  return (
    <div className="space-y-2" data-testid="purchase-contract-signed">
      <h3 className="text-sm font-medium">{t('purchaseContract.signed.title')}</h3>
      <p className="break-all text-sm text-muted-foreground">
        {signed
          ? t('purchaseContract.signed.stored', { name: signed.filename, date: formatDate(signed.uploadedAt) })
          : t('purchaseContract.signed.none')}
      </p>
      <div className="flex flex-wrap gap-2">
        {canUpload ? (
          <RegistryActionButton action={actions.uploadSigned} record={record} runContext={runContext} access={access} loading={isPending} className="min-h-11" />
        ) : null}
        {signed && canDownload ? (
          <RegistryActionButton action={actions.openSigned} record={record} runContext={runContext} access={access} className="min-h-11" />
        ) : null}
      </div>
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,image/jpeg,image/png"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('purchaseContract.signed.file')}
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void upload(file)
        }}
      />
    </div>
  )
}

/** Shown next to "receive": the car can be received without the copy, but should not go unnoticed. */
export function SignedCopyWarning({ show }: { show: boolean }) {
  const { t } = useTranslation('vehicleStock')
  if (!show) return null
  return (
    <p role="status" className="text-sm text-muted-foreground" data-testid="signed-copy-warning">
      {t('purchaseContract.signed.missingWarning')}
    </p>
  )
}
