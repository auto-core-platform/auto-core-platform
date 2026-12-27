import { useCallback, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { checkPurchaseVin, type VehiclePurchase } from '@/api/vehicle-stock'
import { useHandOver } from '@/pages/vehicles/use-hand-over'
import { usePurchaseKnownVehicle } from './use-purchase-known-vehicle'
import { Input } from '@/components/ui/input'
import { PurchaseFieldError } from './PurchaseFieldError'
import { purchaseFieldA11y, type PurchaseIdentityErrors } from './purchase-validation'
import { getErrorBody, getErrorCode } from '@/lib/error-utils'

const VIN_IN_STOCK_CODE = 'VEHICLE_PURCHASE_VIN_IN_STOCK'

type VinInStock = { vin: string; vehicleId: string }

const normalizeVin = (vin: string) => vin.trim().toUpperCase()

/**
 * Tracks whether the entered VIN already is dealer stock: checked on blur, or learned from a 409 on save or receive.
 * For a stored car that receiving takes into stock it also names what ends with that handover (AUT-4697).
 */
export function usePurchaseVinInStock(vin: string, purchase?: Pick<VehiclePurchase, 'status'>) {
  const knownVehicleId = usePurchaseKnownVehicle(vin, purchase)
  const handOver = useHandOver(knownVehicleId)
  const [found, setFound] = useState<VinInStock | null>(null)
  const lastChecked = useRef<string | null>(null)

  /** Resolves true when the VIN is dealer stock. Skips the request for a VIN that was already checked. */
  const checkVin = useCallback(async () => {
    const normalized = normalizeVin(vin)
    if (!normalized) {
      setFound(null)
      return false
    }
    if (lastChecked.current === normalized) return found?.vin === normalized
    try {
      const result = await checkPurchaseVin(normalized)
      lastChecked.current = normalized
      const hit = result.inStock && result.vehicleId ? { vin: normalized, vehicleId: result.vehicleId } : null
      setFound(hit)
      return hit !== null
    } catch {
      // A failed pre-check never blocks the form: save and receive still refuse an in-stock VIN.
      setFound(null)
      return false
    }
  }, [found, vin])

  /** Returns true when the error was the "VIN already in stock" refusal (and now shows the hint). */
  const learnFromError = useCallback(
    (error: unknown) => {
      if (getErrorCode(error) !== VIN_IN_STOCK_CODE) return false
      const vehicleId = getErrorBody(error)?.vehicleId
      if (typeof vehicleId !== 'string') return false
      lastChecked.current = normalizeVin(vin)
      setFound({ vin: normalizeVin(vin), vehicleId })
      return true
    },
    [vin],
  )

  const vehicleId = found && found.vin === normalizeVin(vin) ? found.vehicleId : null
  return { vehicleId, checkVin, learnFromError, knownVehicleId, handOver }
}

export function PurchaseVinField({
  value,
  disabled,
  vehicleId,
  onChange,
  onBlur,
  errors,
}: {
  value: string
  disabled: boolean
  vehicleId: string | null
  onChange: (vin: string) => void
  onBlur: () => void
  errors: PurchaseIdentityErrors
}) {
  const { t } = useTranslation('vehicleStock')
  return (
    <div className="space-y-1 text-sm">
      <label className="block space-y-1">
        <span className="text-muted-foreground">{t('purchase.vin')} *</span>
        <Input
          disabled={disabled}
          value={value}
          {...purchaseFieldA11y(errors, 'vin')}
          aria-invalid={Boolean(vehicleId) || Boolean(errors.vin)}
          aria-describedby={vehicleId ? 'purchase-vin-in-stock' : purchaseFieldA11y(errors, 'vin')['aria-describedby']}
          onBlur={onBlur}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      <PurchaseFieldError field="vin" errors={errors} />
      {vehicleId ? (
        <p id="purchase-vin-in-stock" role="alert" className="text-sm text-destructive">
          {t('purchase.vinInStock')}{' '}
          <Link
            className="inline-flex min-h-11 items-center font-medium underline md:min-h-0"
            to={`/vehicle-stock/${vehicleId}`}
          >
            {t('purchase.vinInStockLink')}
          </Link>
        </p>
      ) : null}
    </div>
  )
}
