import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { translateApiError } from '@/api/api-error'
import { useCreateCheckInAddendum } from '@/api/workshop-check-in'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { getErrorCode } from '@/lib/error-utils'
import { generateId } from '@/lib/id'

import { CheckInAddendumPhotos } from './CheckInAddendumPhotos'
import { CheckInAddendumSignature } from './CheckInAddendumSignature'
import type { CheckInSignaturePadHandle } from './CheckInSignaturePad'
import { CHECK_IN_DAMAGE_TYPES, CHECK_IN_ZONE_IDS } from './check-in-zones'

const REASON_ID = 'check-in-addendum-save-reason'
const NONE = 'NONE'

type Form = {
  text: string
  zoneId: string
  type: string
  signs: boolean
  name: string
  hasInk: boolean
}

/** Why the addendum cannot be saved yet, as a `checkIn.addendum` key. */
function saveBlockerKey({ text, zoneId, type, signs, name, hasInk }: Form) {
  if (!text.trim()) return 'reasonText' as const
  if (Boolean(zoneId) !== Boolean(type)) return 'reasonDamage' as const
  if (signs && !name.trim()) return 'reasonName' as const
  if (signs && !hasInk) return 'reasonSignature' as const
  return null
}

function DamageSelect<T extends string>({
  id,
  label,
  value,
  onChange,
  options,
  optionLabel,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  options: readonly T[]
  optionLabel: (option: T) => string
}) {
  const { t } = useTranslation('workshop')
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || NONE} onValueChange={(next) => onChange(next === NONE ? '' : next)}>
        <SelectTrigger id={id} className="min-h-11">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE} className="min-h-11">
            {t('checkIn.addendum.noDamage')}
          </SelectItem>
          {options.map((option) => (
            <SelectItem key={option} value={option} className="min-h-11">
              {optionLabel(option)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

export function CheckInAddendumDialog({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const { t, i18n } = useTranslation('workshop')
  const create = useCreateCheckInAddendum()
  const [id, setId] = useState(generateId)
  const [form, setForm] = useState<Form>({ text: '', zoneId: '', type: '', signs: false, name: '', hasInk: false })
  const [photos, setPhotos] = useState<File[]>([])
  const [photoRevision, setPhotoRevision] = useState(0)
  const changePhotos = (update: (current: File[]) => File[]) => {
    setPhotos(update)
    setPhotoRevision((revision) => revision + 1)
  }
  const padRef = useRef<CheckInSignaturePadHandle | null>(null)
  const patch = (change: Partial<Form>) => setForm((current) => ({ ...current, ...change }))
  const blocker = saveBlockerKey(form)
  const reason = blocker ? t(`checkIn.addendum.${blocker}`) : null

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (blocker || create.isPending) return
    const image = form.signs ? await padRef.current?.toPngBlob() : null
    if (form.signs && !image) return
    create.mutate(
      {
        orderId,
        id,
        text: form.text.trim(),
        damage: form.zoneId ? { zoneId: form.zoneId, type: form.type } : null,
        photos,
        signature: image ? { name: form.name.trim(), image } : null,
        acknowledgementLocale: i18n.language.startsWith('en') ? 'en' : 'de',
      },
      {
        onSuccess: () => {
          toast.success(t('checkIn.addendum.saved'))
          onClose()
        },
        onError: (error) => {
          const code = getErrorCode(error)
          // An earlier attempt was stored after all: keep the input and save it as a further addendum.
          if (code === 'CHECK_IN_ADDENDUM_CHANGED') setId(generateId())
          toast.error(code ? translateApiError({ response: { data: { code } } }) : t('checkIn.addendum.failed'))
        },
      },
    )
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !create.isPending && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('checkIn.addendum.add')}</DialogTitle>
        </DialogHeader>
        <form className="min-w-0 space-y-4" noValidate onSubmit={(event) => void save(event)}>
          <div className="space-y-1.5">
            <Label htmlFor="check-in-addendum-text" className={REQUIRED_LABEL_CLASS}>
              {t('checkIn.addendum.text')}
            </Label>
            <Textarea
              id="check-in-addendum-text"
              aria-required
              maxLength={2000}
              value={form.text}
              onChange={(event) => patch({ text: event.target.value })}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <DamageSelect
              id="check-in-addendum-zone"
              label={t('checkIn.addendum.zone')}
              value={form.zoneId}
              onChange={(zoneId) => patch({ zoneId })}
              options={CHECK_IN_ZONE_IDS}
              optionLabel={(zone) => t(`checkIn.zones.${zone}`)}
            />
            <DamageSelect
              id="check-in-addendum-type"
              label={t('checkIn.addendum.type')}
              value={form.type}
              onChange={(type) => patch({ type })}
              options={CHECK_IN_DAMAGE_TYPES}
              optionLabel={(type) => t(`checkIn.damageTypes.${type}`)}
            />
          </div>
          <CheckInAddendumPhotos photos={photos} onChange={changePhotos} />
          <div className="flex min-h-11 items-center gap-3">
            <Checkbox
              id="check-in-addendum-signs"
              className="min-h-11 min-w-11"
              checked={form.signs}
              onCheckedChange={(checked) => patch({ signs: checked === true, hasInk: false })}
            />
            <Label htmlFor="check-in-addendum-signs">{t('checkIn.addendum.customerSigns')}</Label>
          </div>
          {form.signs ? (
            <CheckInAddendumSignature
              name={form.name}
              onNameChange={(name) => patch({ name })}
              padRef={padRef}
              inkBasis={JSON.stringify([form.text.trim(), form.zoneId, form.type, photoRevision])}
              onInkChange={(hasInk) => patch({ hasInk })}
            />
          ) : (
            <p className="text-sm text-muted-foreground">{t('checkIn.addendum.unsigned')}</p>
          )}
          <DialogFooter className="gap-2">
            <Button
              data-action-exempt="ui-state"
              type="button"
              variant="outline"
              className="min-h-11"
              disabled={create.isPending}
              onClick={onClose}
            >
              {t('checkIn.addendum.cancel')}
            </Button>
            <div className="flex flex-col gap-1">
              <Button
                type="submit"
                className="min-h-11"
                disabled={Boolean(blocker) || create.isPending}
                aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
              >
                {t('checkIn.addendum.save')}
              </Button>
              <DisabledReason id={REASON_ID} reason={reason} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
