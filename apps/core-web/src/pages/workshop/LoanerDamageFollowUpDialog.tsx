import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateLoanerVehicle } from '@/api/loaner-vehicles'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { getErrorMessage } from '@/lib/error-utils'

type Props = {
  /** Vehicle with newly recorded damage; null = closed. */
  vehicleId: string | null
  count: number
  onClose: () => void
}

/** After a return with new damage: send the vehicle to the workshop or open a damage order. */
export function LoanerDamageFollowUpDialog({ vehicleId, count, onClose }: Props) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const update = useUpdateLoanerVehicle()

  async function toWorkshop() {
    if (!vehicleId) return
    try {
      await update.mutateAsync({ id: vehicleId, data: { status: 'MAINTENANCE' } })
      toast.success(t('loaner.toast.vehicleMaintenance'))
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.toast.saveFailed')))
    }
  }

  return (
    <Dialog open={Boolean(vehicleId)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-w-md' data-testid='loaner-damage-followup'>
        <DialogHeader>
          <DialogTitle>{t('loaner.damage.followUpTitle', { count })}</DialogTitle>
        </DialogHeader>
        <div className='flex flex-col gap-2'>
          <Button className='h-11' disabled={update.isPending} onClick={toWorkshop}>
            {t('loaner.damage.followUpWorkshop')}
          </Button>
          <Button
            variant='outline'
            className='h-11'
            onClick={() => {
              onClose()
              navigate('/workshop/orders')
            }}
          >
            {t('loaner.damage.followUpOrder')}
          </Button>
        </div>
        <DialogFooter>
          <Button variant='ghost' className='h-11' onClick={onClose}>
            {t('loaner.damage.followUpLater')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** State of the follow-up offer after a return with new damage. */
export function useLoanerDamageFollowUp() {
  const [followUp, setFollowUp] = useState<{ vehicleId: string; count: number } | null>(null)
  return {
    followUp,
    offer: (vehicleId: string, count: number) => setFollowUp({ vehicleId, count }),
  }
}
