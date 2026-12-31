import { useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { normalizeApiError } from '@/api/api-error'
import { useFinalizeVehicleSale, type ConfirmedVehicleSale } from '@/api/vehicle-stock'
import type { VehicleSaleTradeInHandle } from '@/components/vehicle-stock/VehicleSaleTradeInSection'
import { getErrorMessage } from '@/lib/error-utils'
import { invoiceNumberTakenNotice } from '@/lib/invoice-number-taken'
import { taxCaseAccountPath } from '@/lib/tax-case-account'
import { shorteningSaveErrorMessage } from '@/lib/vehicle-sale-warranty'
import type { VehicleSaleDraft } from './useVehicleSaleAutosave'
import { tradeInPurchasePath } from './trade-in-intake'
import { useAccess } from '@/access/use-access'
import { holdsForInvalidDate } from '@/components/ui/date-guard'

const SALE_DRAFT_CHANGED_CODE = 'VEHICLE_SALE_DRAFT_CHANGED'

/** True when the server refused the draft as changed and the current values are loaded. */
async function reloadedAsChanged(error: unknown, onSaleChanged: () => Promise<boolean>) {
  return normalizeApiError(error)?.code === SALE_DRAFT_CHANGED_CODE && onSaleChanged()
}

/** How long the invoice toast keeps the "book in" action of a trade-in. */
const BOOK_IN_TOAST_MS = 20_000

/** Invoices the sale once every edit still in flight is saved; `isFinalizing` locks the form meanwhile. */
export function useVehicleSaleInvoicing() {
  const { t } = useTranslation(['vehicleStock', 'common'])
  const navigate = useNavigate()
  const access = useAccess()
  const finalizeSale = useFinalizeVehicleSale()
  const [isFinalizing, setIsFinalizing] = useState(false)
  const finalizingRef = useRef(false)

  /** A taken invoice number opens the number series (AUT-3468), a tax case without account its row (AUT-4866). */
  const showFinalizeError = (error: unknown) => {
    const message = getErrorMessage(error, t('sale.finalizeFailed'))
    const numberPath = invoiceNumberTakenNotice(error)?.settingsPath
    const path = numberPath ?? taxCaseAccountPath(error)
    if (!path) {
      toast.error(message)
      return
    }
    const label = numberPath ? t('common:invoiceNumber.openSettings') : t('common:taxCaseAccount.open')
    toast.error(message, { action: { label, onClick: () => navigate(path) } })
  }

  /** A traded-in car still to be booked in gets the action on the success message (AUT-3586). */
  const showInvoiced = (purchaseId: string | null | undefined, toBookIn: { make: string; model: string } | null) => {
    const path = toBookIn && tradeInPurchasePath(access, purchaseId)
    if (!path) {
      toast.success(t('sale.invoicedSuccess'))
      return
    }
    toast.success(t('sale.invoicedSuccess'), {
      duration: BOOK_IN_TOAST_MS,
      action: {
        label: t('sale.tradeIn.bookIn', { vehicle: `${toBookIn.make} ${toBookIn.model}` }),
        onClick: () => navigate(path),
      },
    })
  }

  const finalize = async (
    draft: VehicleSaleDraft,
    tradeInRef: RefObject<VehicleSaleTradeInHandle | null>,
    confirmed: ConfirmedVehicleSale,
    /** Loads the current values after the server refused them as changed; false when that fails. */
    onSaleChanged: () => Promise<boolean>,
    keepPartyIds: string[] = [],
    /** The traded-in car, unless it is booked in already. */
    toBookIn: { make: string; model: string } | null = null,
  ) => {
    const { saleId } = draft
    if (!saleId || finalizingRef.current || holdsForInvalidDate()) return
    finalizingRef.current = true
    setIsFinalizing(true)
    try {
      await draft.settlePendingSave()
      await draft.saveIfChanged()
      // A trade-in typed inside the autosave window must be saved first, or the invoice would bill the full price.
      await tradeInRef.current?.flush()
      const result = await finalizeSale.mutateAsync({ id: saleId, confirmed, ...(keepPartyIds.length > 0 && { keepPartyIds }) })
      showInvoiced(result.trade_in_purchase_id, toBookIn)
      navigate(result.invoice?.id ? `/sales/invoices/${result.invoice.id}` : '/vehicle-stock')
    } catch (error) {
      // The page remounts with the current values and says why, so no toast then.
      if (await reloadedAsChanged(error, onSaleChanged)) return
      draft.setShorteningSaveError(shorteningSaveErrorMessage(error))
      showFinalizeError(error)
    } finally {
      finalizingRef.current = false
      setIsFinalizing(false)
    }
  }

  return { isFinalizing, finalizingRef, finalize }
}
