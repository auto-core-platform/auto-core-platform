import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { createVehiclePageActions } from '@/features/actions/customer-vehicle-page-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'

export function VehicleVinCopy({ vin }: { vin: string }) {
  const { t } = useTranslation('vehicles')
  const access = useAccess()
  const { copyVin } = createVehiclePageActions(t)

  return (
    <span className='inline-flex items-center gap-1'>
      <span className='whitespace-nowrap'>{t('detail.vinLabel', { vin })}</span>
      <RegistryActionButton
        variant='ghost'
        size='icon'
        className='h-8 w-8 max-sm:h-11 max-sm:w-11 [&_svg]:mr-0'
        aria-label={copyVin.label}
        label=''
        action={copyVin}
        record={{ vin }}
        runContext={undefined}
        access={access}
      />
    </span>
  )
}
