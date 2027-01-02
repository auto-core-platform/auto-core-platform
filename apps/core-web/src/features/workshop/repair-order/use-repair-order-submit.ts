import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { fetchRepairOrderFile, usePrintRepairOrder, useSignRepairOrder, type RepairOrderDraft } from '@/api/workshop-repair-order'
import type { CheckInSignaturePadHandle } from '@/features/workshop/check-in/CheckInSignaturePad'
import { printPdf } from '@/features/workshop/check-in/print-pdf'
import { blobToDataUrl } from '@/lib/blob-to-data-url'
import { getErrorMessage } from '@/lib/error-utils'
import {
  initialRepairOrderForm,
  priceBlocker,
  repairOrderPayload,
  signBlocker,
  type RepairOrderForm,
} from './repair-order-form'
import type { RepairOrderEntry } from './repair-order-param'

/** State of the sign dialog, and the two ways out of it: sign on the screen or print for paper. */
export function useRepairOrderSubmit({
  orderId,
  orderNumber,
  draft,
  entry,
  onClose,
}: {
  orderId: string
  orderNumber: string
  draft: RepairOrderDraft
  entry: RepairOrderEntry
  onClose: () => void
}) {
  const { t, i18n } = useTranslation('workshop')
  const [form, setForm] = useState(() => initialRepairOrderForm(draft, i18n.language))
  const [hasInk, setHasInk] = useState(false)
  // Longer than the request: the signature image before it and the PDF after it count too.
  const [working, setWorking] = useState(false)
  const padRef = useRef<CheckInSignaturePadHandle | null>(null)
  const sign = useSignRepairOrder(orderId)
  const print = usePrintRepairOrder(orderId)

  // A signature never counts for content the customer has not seen: a changed order clears the pad.
  const shown = useRef(draft.contentSha256)
  useEffect(() => {
    if (shown.current === draft.contentSha256) return
    shown.current = draft.contentSha256
    padRef.current?.clear()
    setHasInk(false)
  }, [draft.contentSha256])

  async function whileWorking(run: () => Promise<void>) {
    setWorking(true)
    try {
      await run()
    } finally {
      setWorking(false)
    }
  }

  async function submit() {
    const blob = await padRef.current?.toPngBlob()
    if (!blob) return
    try {
      await sign.mutateAsync({
        ...repairOrderPayload(form),
        signature: await blobToDataUrl(blob),
        signedByName: form.name.trim(),
        contentSha256: draft.contentSha256,
        channel: entry === 'check-in' ? 'CHECK_IN' : 'TABLET',
      })
      toast.success(t('repairOrder.signed'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('repairOrder.signFailed')))
    }
  }

  async function printSheet() {
    try {
      await printPdf(async () => {
        const { id } = await print.mutateAsync(repairOrderPayload(form))
        return fetchRepairOrderFile(orderId, id, 'pdf')
      }, `${t('repairOrder.fileName')}-${orderNumber}.pdf`)
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('repairOrder.printFailed')))
    }
  }

  const missing = signBlocker(form, hasInk)
  return {
    form,
    set: (change: Partial<RepairOrderForm>) => setForm((previous) => ({ ...previous, ...change })),
    padRef,
    setHasInk,
    reason: missing ? t(`repairOrder.missing.${missing}`) : null,
    canPrint: priceBlocker(form) === null,
    busy: working || sign.isPending || print.isPending,
    submit: () => whileWorking(submit),
    printSheet: () => whileWorking(printSheet),
  }
}
