import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { downscalePhoto } from '@/pages/workshop/loaner-damage'
import { ARRIVAL_MAX_DAMAGES, type ArrivalDamageDraft } from './arrival-form'

type Props = {
  damages: ArrivalDamageDraft[]
  onChange: (update: (damages: ArrivalDamageDraft[]) => ArrivalDamageDraft[]) => void
}

function DamageRow({ damage, onChange }: { damage: ArrivalDamageDraft; onChange: Props['onChange'] }) {
  const { t } = useTranslation('vehicleStock')
  const [photoFailed, setPhotoFailed] = useState(false)
  const patch = (change: Partial<ArrivalDamageDraft>) =>
    onChange((damages) => damages.map((entry) => (entry.key === damage.key ? { ...entry, ...change } : entry)))

  /** Only the latest pick of this damage may land. */
  const photoRequest = useRef(0)

  async function addPhoto(file: File | undefined) {
    if (!file) return
    const request = ++photoRequest.current
    setPhotoFailed(false)
    patch({ photoPending: true })
    try {
      const photo = await downscalePhoto(file)
      if (request === photoRequest.current) patch({ photo, photoPending: false })
    } catch {
      if (request !== photoRequest.current) return
      patch({ photoPending: false })
      setPhotoFailed(true)
    }
  }

  return (
    <li className="space-y-2 rounded-md border border-muted p-3">
      <Label htmlFor={`damage-place-${damage.key}`}>{t('arrival.place')}</Label>
      <Input
        id={`damage-place-${damage.key}`}
        className="min-h-11"
        maxLength={100}
        aria-required
        value={damage.place}
        onChange={(event) => patch({ place: event.target.value })}
      />
      <Label htmlFor={`damage-note-${damage.key}`}>{t('arrival.note')}</Label>
      <Input
        id={`damage-note-${damage.key}`}
        className="min-h-11"
        maxLength={500}
        value={damage.note}
        onChange={(event) => patch({ note: event.target.value })}
      />
      <Label htmlFor={`damage-photo-${damage.key}`}>{t('arrival.photo')}</Label>
      <Input
        id={`damage-photo-${damage.key}`}
        type="file"
        accept="image/*"
        capture="environment"
        className="min-h-11"
        onChange={(event) => void addPhoto(event.target.files?.[0])}
      />
      {damage.photo && <img src={damage.photo} alt={t('arrival.photo')} className="h-32 rounded-md object-cover" />}
      {photoFailed && (
        <p role="alert" className="text-sm text-destructive">
          {t('arrival.photoFailed')}
        </p>
      )}
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        data-action-exempt="ui-state"
        onClick={() => onChange((damages) => damages.filter((entry) => entry.key !== damage.key))}
      >
        {t('arrival.removeDamage')}
      </Button>
    </li>
  )
}

export function ArrivalDamageFields({ damages, onChange }: Props) {
  const { t } = useTranslation('vehicleStock')
  return (
    <fieldset className="space-y-3">
      <legend className="mb-1 font-medium">{t('arrival.damages')}</legend>
      <ul className="space-y-3">
        {damages.map((damage) => (
          <DamageRow key={damage.key} damage={damage} onChange={onChange} />
        ))}
      </ul>
      {damages.length < ARRIVAL_MAX_DAMAGES && (
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full"
          data-action-exempt="ui-state"
          onClick={() => onChange((current) => [...current, { key: crypto.randomUUID(), place: '', note: '' }])}
        >
          {t('arrival.addDamage')}
        </Button>
      )}
    </fieldset>
  )
}
