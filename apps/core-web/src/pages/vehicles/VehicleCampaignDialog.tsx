import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCreateVehicleCampaign } from '@/api/vehicle-notices'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { CAMPAIGN_NOTICE_TYPES, formatVehicleNoticeType, type CampaignNoticeType } from './vehicle-notice-model'

type FormState = { type: CampaignNoticeType; code: string; title: string; dueDate: string }

const EMPTY_FORM: FormState = { type: 'RECALL', code: '', title: '', dueDate: '' }
const REASON_ID = 'campaign-save-reason'

type CampaignFieldsProps = {
  form: FormState
  onChange: (form: FormState) => void
  /** The date text is not a real day: the parent must not save, or the due date would be lost. */
  onDueInvalidChange: (invalid: boolean) => void
}

function CampaignFields({ form, onChange, onDueInvalidChange }: CampaignFieldsProps) {
  const { t } = useTranslation('vehicles')
  return (
    <>
      <div className='space-y-2'>
        <Label htmlFor='campaign-type'>{t('campaign.type')}</Label>
        <Select value={form.type} onValueChange={(type) => onChange({ ...form, type: type as CampaignNoticeType })}>
          <SelectTrigger id='campaign-type'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CAMPAIGN_NOTICE_TYPES.map((option) => (
              <SelectItem key={option} value={option}>
                {formatVehicleNoticeType(option)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className='space-y-2'>
        <Label htmlFor='campaign-code' className={REQUIRED_LABEL_CLASS}>
          {t('campaign.code')}
        </Label>
        <Input
          id='campaign-code'
          aria-required='true'
          maxLength={100}
          value={form.code}
          onChange={(event) => onChange({ ...form, code: event.target.value })}
        />
      </div>
      <div className='space-y-2'>
        <Label htmlFor='campaign-title' className={REQUIRED_LABEL_CLASS}>
          {t('campaign.title')}
        </Label>
        <Input
          id='campaign-title'
          aria-required='true'
          maxLength={255}
          value={form.title}
          onChange={(event) => onChange({ ...form, title: event.target.value })}
        />
      </div>
      <div className='space-y-2'>
        <Label htmlFor='campaign-due'>{t('campaign.due')}</Label>
        <DateField
          id='campaign-due'
          value={form.dueDate}
          onChange={(dueDate) => onChange({ ...form, dueDate })}
          onInvalidChange={onDueInvalidChange}
        />
      </div>
    </>
  )
}

/** The translation key of what still blocks saving, or null. */
function blockedReason(form: FormState, dueInvalid: boolean) {
  if (!form.code.trim() || !form.title.trim()) return 'campaign.missing' as const
  return dueInvalid ? ('campaign.dueInvalid' as const) : null
}

function CampaignForm({ vehicleId, onClose }: { vehicleId: string; onClose: () => void }) {
  const { t } = useTranslation('vehicles')
  const create = useCreateVehicleCampaign(vehicleId)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [error, setError] = useState<string | null>(null)
  const [dueInvalid, setDueInvalid] = useState(false)
  const reasonKey = blockedReason(form, dueInvalid)
  const reason = reasonKey ? t(reasonKey) : null

  const save = async () => {
    setError(null)
    try {
      await create.mutateAsync({
        type: form.type,
        external_ref: form.code.trim(),
        title: form.title.trim(),
        due_date: form.dueDate || null,
      })
      toast.success(t('campaign.saved'))
      onClose()
    } catch (saveError: unknown) {
      setError(getErrorMessage(saveError, t('campaign.saveFailed')))
    }
  }

  return (
    <div className='space-y-4'>
      <CampaignFields
        form={form}
        onDueInvalidChange={setDueInvalid}
        onChange={(next) => {
          setError(null)
          setForm(next)
        }}
      />
      {error ? (
        <p role='alert' className='text-sm text-destructive'>
          {error}
        </p>
      ) : null}
      <DialogFooter className='flex-row items-start justify-end gap-2'>
        <Button variant='outline' onClick={onClose}>
          {t('notices.dialog.cancel')}
        </Button>
        <div className='flex flex-col items-end gap-1'>
          <Button
            onClick={() => void save()}
            disabled={Boolean(reason) || create.isPending}
            aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
          >
            {t('notices.dialog.save')}
          </Button>
          <DisabledReason id={REASON_ID} reason={reason} />
        </div>
      </DialogFooter>
    </div>
  )
}

export function VehicleCampaignDialog({
  vehicleId,
  open,
  onOpenChange,
}: {
  vehicleId: string
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation('vehicles')
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-md' fullScreenOnPhone>
        <DialogHeader>
          <DialogTitle>{t('campaign.add')}</DialogTitle>
        </DialogHeader>
        {open ? <CampaignForm vehicleId={vehicleId} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  )
}
