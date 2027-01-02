import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useHidePickerlVehicle, useUnhidePickerlVehicle, type PickerlHideReason } from '@/api/vehicles'

export const PICKERL_HIDE_REASONS: readonly PickerlHideReason[] = [
  'DEREGISTERED',
  'SOLD_OR_OTHER_KEEPER',
  'OTHER_WORKSHOP',
  'CUSTOMER_DECLINED',
]

/** Shows a hidden vehicle on the Pickerl due list again and reports the result as a toast. */
export function useUnhidePickerlAction() {
  const { t } = useTranslation('vehicles')
  const { mutate } = useUnhidePickerlVehicle()
  return useCallback(
    (vehicleId: string) =>
      mutate(vehicleId, {
        onSuccess: () => toast.success(t('pickerlDue.unhideSuccess')),
        onError: () => toast.error(t('pickerlDue.unhideError')),
      }),
    [mutate, t],
  )
}

type HidePickerlDialogProps = {
  vehicleId: string
  plate: string
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function HidePickerlDialog({ vehicleId, plate, open, onOpenChange }: HidePickerlDialogProps) {
  const { t } = useInspectionTranslation(['vehicles', 'common'])
  const [reason, setReason] = useState<PickerlHideReason | ''>('')
  const [note, setNote] = useState('')
  const hideMutation = useHidePickerlVehicle()
  const canSubmit = reason !== '' && !hideMutation.isPending

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSubmit) return
    try {
      await hideMutation.mutateAsync({ vehicleId, reason, note: note.trim() || undefined })
      toast.success(t('pickerlDue.hideDialog.saveSuccess'))
      onOpenChange(false)
    } catch {
      toast.error(t('pickerlDue.hideDialog.saveError'))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[440px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {t('pickerlDue.hideDialog.title')} · {plate}
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <Label htmlFor="pickerl-hide-reason">{t('pickerlDue.hideDialog.reason')}</Label>
              <InfoHint label={t('pickerlDue.hideDialog.reasonHintAria')}>
                {t('pickerlDue.hideDialog.reasonHint')}
              </InfoHint>
            </div>
            <Select value={reason} onValueChange={(value) => setReason(value as PickerlHideReason)}>
              <SelectTrigger id="pickerl-hide-reason" className="max-sm:min-h-11">
                <SelectValue placeholder={t('pickerlDue.hideDialog.reasonPlaceholder')} />
              </SelectTrigger>
              <SelectContent>
                {PICKERL_HIDE_REASONS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {t(`pickerlDue.hideDialog.reasons.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="pickerl-hide-note">{t('pickerlDue.hideDialog.note')}</Label>
            <Input
              id="pickerl-hide-note"
              className="max-sm:min-h-11"
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={() => onOpenChange(false)}>
              {t('common:actions.cancel')}
            </Button>
            <Button type="submit" className="max-sm:min-h-11" disabled={!canSubmit}>
              {hideMutation.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {t('pickerlDue.hideDialog.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
