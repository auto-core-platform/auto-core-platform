import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useVehicleNovaStatus } from '@/api/vehicle-nova-status'
import { useActionAccess } from '@/features/actions/use-action-access'

/** AUT-4568: a used car whose NoVA status is unknown gets a hint in the sale. It never blocks. */
export function NovaUnknownHint({
  vehicle,
  isDraft,
}: {
  vehicle: { id: string; inventory_role?: string } | undefined
  isDraft: boolean
}) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  // A role without stock access (ACCOUNTING) reads the sale, but the API refuses it the status.
  const used = isDraft && can(access, 'vehicle_stock.read') && vehicle?.inventory_role === 'USED'
  const { data } = useVehicleNovaStatus(vehicle?.id ?? '', used)
  if (!used || data?.status !== 'UNKNOWN') return null
  return (
    <p role="status" className="text-sm text-warning">{t('nova.unknownSaleHint')}</p>
  )
}

/** AUT-4555: a new car is usually sold with NoVA. A hint only; the sale can be issued without it. */
export function NovaMissingHint({
  vehicle,
  sale,
  isDraft,
}: {
  vehicle: { inventory_role?: string } | undefined
  sale: { lines?: ReadonlyArray<{ line_type: string }> } | undefined
  isDraft: boolean
}) {
  const { t } = useTranslation('vehicleStock')
  if (!isDraft || vehicle?.inventory_role !== 'NEW' || !sale) return null
  if (sale.lines?.some((line) => line.line_type === 'NOVA')) return null
  return (
    <p role="status" className="text-sm text-warning">{t('sale.nova.missingHint')}</p>
  )
}
