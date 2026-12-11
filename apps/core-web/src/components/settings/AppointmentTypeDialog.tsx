import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useCreateAppointmentType,
  useUpdateAppointmentType,
  type AppointmentType,
} from '@/api/online-booking'
import { getErrorMessage } from '@/lib/error-utils'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const MAX_NAME_LENGTH = 80
const MAX_DURATION_MINUTES = 600
const ANY_BAY = 'ANY'
const BAY_KINDS = ['LIFT', 'ALIGNMENT', 'WASH', 'OTHER'] as const
type BayKindValue = (typeof BAY_KINDS)[number]

function initialFormValues(editing: AppointmentType | null) {
  return {
    name: editing?.name ?? '',
    duration: String(editing?.defaultDurationMinutes ?? 60),
    bookable: editing?.isOnlineBookable ?? false,
    bayKind: editing?.requiredBayKind ?? ANY_BAY,
  }
}

type AppointmentTypeDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  editing: AppointmentType | null
}

export function AppointmentTypeDialog({ open, onOpenChange, editing }: AppointmentTypeDialogProps) {
  const { t } = useTranslation(['settings', 'common'])
  const createMutation = useCreateAppointmentType()
  const updateMutation = useUpdateAppointmentType()
  const [name, setName] = React.useState('')
  const [duration, setDuration] = React.useState('60')
  const [bookable, setBookable] = React.useState(false)
  const [bayKind, setBayKind] = React.useState<string>(ANY_BAY)
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open) return
    const initial = initialFormValues(editing)
    setName(initial.name)
    setDuration(initial.duration)
    setBookable(initial.bookable)
    setBayKind(initial.bayKind)
    setErrorMessage(null)
  }, [open, editing])

  const minutes = Number(duration)
  const valid =
    name.trim().length > 0 && Number.isInteger(minutes) && minutes >= 1 && minutes <= MAX_DURATION_MINUTES
  const isPending = createMutation.isPending || updateMutation.isPending

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!valid) return
    setErrorMessage(null)
    const data = {
      name: name.trim(),
      defaultDurationMinutes: minutes,
      isOnlineBookable: bookable,
      requiredBayKind: bayKind === ANY_BAY ? null : (bayKind as BayKindValue),
    }
    try {
      if (editing) {
        await updateMutation.mutateAsync({ id: editing.id, data })
      } else {
        await createMutation.mutateAsync(data)
      }
      toast.success(t('settings:onlineBooking.types.saved'))
      onOpenChange(false)
    } catch (error: unknown) {
      setErrorMessage(getErrorMessage(error, t('settings:onlineBooking.saveFailed')))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {editing ? t('settings:onlineBooking.types.editTitle') : t('settings:onlineBooking.types.createTitle')}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="appointment-type-name">{t('settings:onlineBooking.types.name')}</Label>
            <Input
              id="appointment-type-name"
              value={name}
              maxLength={MAX_NAME_LENGTH}
              className="max-sm:min-h-11"
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="appointment-type-duration">{t('settings:onlineBooking.types.duration')}</Label>
            <Input
              id="appointment-type-duration"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_DURATION_MINUTES}
              value={duration}
              className="max-sm:min-h-11"
              onChange={(e) => setDuration(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="appointment-type-bay">{t('settings:onlineBooking.types.requiredBay')}</Label>
            <Select value={bayKind} onValueChange={setBayKind}>
              <SelectTrigger id="appointment-type-bay">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY_BAY}>{t('settings:onlineBooking.types.anyBay')}</SelectItem>
                {BAY_KINDS.map((kind) => (
                  <SelectItem key={kind} value={kind}>
                    {t(`settings:onlineBooking.types.bayKinds.${kind}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex min-h-11 items-center gap-3">
            <Checkbox
              id="appointment-type-bookable"
              checked={bookable}
              onCheckedChange={(value) => setBookable(value === true)}
              className="h-5 w-5"
            />
            <Label htmlFor="appointment-type-bookable">{t('settings:onlineBooking.types.bookable')}</Label>
          </div>
          {errorMessage && (
            <p role="alert" className="text-sm text-destructive">
              {errorMessage}
            </p>
          )}
          <DialogFooter className="max-sm:flex-col-reverse max-sm:gap-2">
            <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={() => onOpenChange(false)}>
              {t('common:actions.cancel')}
            </Button>
            <Button type="submit" className="max-sm:min-h-11" disabled={!valid || isPending}>
              {t('common:actions.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
