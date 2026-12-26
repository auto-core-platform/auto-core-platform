import { useTranslation } from 'react-i18next'
import { useVehicleNovaStatus } from '@/api/vehicle-nova-status'

/** AUT-4568: a used car whose NoVA status is unknown gets a hint in the sale. It never blocks. */
export function NovaUnknownHint({
  vehicle,
  isDraft,
}: {
  vehicle: { id: string; inventory_role?: string } | undefined
  isDraft: boolean
}) {
  const { t } = useTranslation('vehicleStock')
  const used = isDraft && vehicle?.inventory_role === 'USED'
  const { data } = useVehicleNovaStatus(vehicle?.id ?? '', used)
  if (!used || data?.status !== 'UNKNOWN') return null
  return (
    <p role="status" className="text-sm text-warning">{t('nova.unknownSaleHint')}</p>
  )
}
