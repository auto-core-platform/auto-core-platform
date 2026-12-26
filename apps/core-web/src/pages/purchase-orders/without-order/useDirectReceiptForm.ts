import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useCheckDirectReceipt, useCreateDirectReceipt, type DirectReceiptCheck } from '@/api/direct-receipt'
import type { Vendor } from '@/api/types'
import { todayInputValue } from '@/lib/date-utils'
import { getErrorMessage } from '@/lib/error-utils'
import { generateId } from '@/lib/id'
import { useOtherBrandConfirm } from '@/features/vendor-brand/use-other-brand-confirm'
import { useReceiveWarehouse } from '../receive-warehouse'
import { rememberVendorId } from '../recent-vendors'
import { blockReason, toPayload, type DraftJob, type DraftLine, type LineChoices } from './direct-receipt-form'

export function useDirectReceiptForm() {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const [supplier, setSupplier] = useState({ id: '', hasBrands: false })
  const vendorId = supplier.id
  const [deliveryNoteNumber, setDeliveryNoteNumber] = useState('')
  const [receivedOn, setReceivedOn] = useState(() => todayInputValue())
  const [job, setJob] = useState<DraftJob | null>(null)
  const [lines, setLines] = useState<DraftLine[]>([])
  const [match, setMatch] = useState<DirectReceiptCheck | null>(null)
  const warehouse = useReceiveWarehouse(true)
  const check = useCheckDirectReceipt()
  const create = useCreateDirectReceipt()
  const otherBrand = useOtherBrandConfirm()
  // One key per content: a retry after a lost answer is booked once, a changed receipt is a new one.
  const sent = useRef<{ content: string; key: string } | null>(null)

  const reason = blockReason({
    vendorId,
    deliveryNoteNumber,
    lines,
    warehouseMissing: warehouse.needsWarehouse && !warehouse.warehouseId,
  })

  const showError = (error: unknown) => toast.error(getErrorMessage(error, t('purchaseOrders.withoutOrder.failed')))

  const book = (choices: LineChoices, confirmOtherBrands?: boolean) => {
    const draft = toPayload({
      vendorId,
      deliveryNoteNumber,
      receivedOn,
      job,
      warehouseRootId: warehouse.warehouseId,
      lines,
      choices,
    })
    const payload = { ...draft, confirmOtherBrands }
    const content = JSON.stringify(payload)
    if (sent.current?.content !== content) sent.current = { content, key: generateId() }
    create.mutate(
      { payload, idempotencyKey: sent.current.key },
      {
        onSuccess: ({ orders }) => {
          toast.success(t('purchaseOrders.withoutOrder.booked', { number: orders.map((o) => o.orderNumber).join(', ') }))
          navigate(`/purchase-orders/${orders[0].id}`)
        },
        onError: (error) => {
          setMatch(null)
          if (!otherBrand.ask(error, () => book(choices, true))) showError(error)
        },
      },
    )
  }

  const submit = () => {
    if (reason) return
    check.mutate(
      { vendorId, deliveryNoteNumber: deliveryNoteNumber.trim(), catalogItemIds: lines.map((line) => line.catalogItemId) },
      {
        onSuccess: (result) => {
          if (result.duplicate || result.openLines.length > 0) setMatch(result)
          else book({})
        },
        onError: showError,
      },
    )
  }

  return {
    vendorId,
    /** The brand rule of a supplier applies to the parts, so a new supplier starts with no lines. */
    pickVendor: (vendor: Vendor) => {
      rememberVendorId(vendor.id)
      if (vendor.id !== vendorId) setLines([])
      setSupplier({ id: vendor.id, hasBrands: Boolean(vendor.supportedBrands?.length) })
    },
    deliveryNoteNumber,
    setDeliveryNoteNumber,
    receivedOn,
    setReceivedOn,
    job,
    setJob,
    lines,
    addLine: (line: DraftLine) => setLines((current) => [...current, line]),
    changeLine: (catalogItemId: string, change: Partial<DraftLine>) =>
      setLines((current) => current.map((l) => (l.catalogItemId === catalogItemId ? { ...l, ...change } : l))),
    removeLine: (catalogItemId: string) =>
      setLines((current) => current.filter((l) => l.catalogItemId !== catalogItemId)),
    warehouse,
    otherBrand,
    vendorHasBrands: supplier.hasBrands,
    reason,
    isBusy: check.isPending || create.isPending,
    submit,
    match,
    closeMatch: () => setMatch(null),
    book,
  }
}

export type DirectReceiptForm = ReturnType<typeof useDirectReceiptForm>
